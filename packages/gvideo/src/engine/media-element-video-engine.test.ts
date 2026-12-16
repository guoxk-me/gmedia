import type { VideoSource, VideoStreamHandle } from '../source/video-source'
import { describe, expect, it, vi } from 'vitest'
import { HttpVideoSource } from '../source/http-video-source'
import { FakeTimeRanges, FakeVideoElement } from '../test-support/fake-media'
import { MediaElementVideoEngine } from './media-element-video-engine'

function pending<Payload>() {
  let resolve!: (payload: Payload) => void
  const promise = new Promise<Payload>((settle) => { resolve = settle })
  return { promise, resolve }
}

function nativePlayer() {
  const element = new FakeVideoElement()
  const engine = new MediaElementVideoEngine(element.asVideoElement())
  return { engine, element }
}

async function loadMetadata(engine: MediaElementVideoEngine, element: FakeVideoElement, url = '/film.mp4') {
  const loading = engine.load(new HttpVideoSource(url))
  await vi.waitFor(() => expect(element.src).toBe(url), { interval: 1 })
  element.receiveMetadata()
  await loading
}

describe('native video sessions', () => {
  it('rejects detached construction outside a DOM and defaults to muted inline video', () => {
    expect(() => new MediaElementVideoEngine()).toThrow(expect.objectContaining({ code: 'ENGINE_ERROR' }))
    const { engine, element } = nativePlayer()
    expect(engine.getVideoElement()).toBe(element)
    expect(engine.isMuted()).toBe(true)
    expect(engine.isPlaysInline()).toBe(true)
    expect(engine.getPreload()).toBe('metadata')
  })

  it('loads explicit metadata with preload none, applies CORS, and keeps the configured playback speed', async () => {
    const { engine, element } = nativePlayer()
    engine.setPreload('none')
    engine.setPlaybackRate(1.5)
    const source = new HttpVideoSource({ url: '/movie', crossOrigin: 'anonymous' })
    const loading = engine.load(source)
    await vi.waitFor(() => expect(element.src).toBe('/movie'), { interval: 1 })
    expect(element.crossOrigin).toBe('anonymous')
    expect(element.preload).toBe('metadata')
    expect(engine.getPreload()).toBe('none')
    element.receiveMetadata()
    await loading
    expect(element.preload).toBe('none')
    expect(engine.getPlaybackRate()).toBe(1.5)
    expect(engine.getMetadata()).toEqual({ width: 640, height: 360, duration: 120, readyState: 1 })
    await loadMetadata(engine, element)
    expect(element.crossOrigin).toBeNull()
    engine.dispose()
  })

  it('cancels an unfinished open immediately and releases its late resource exactly once', async () => {
    const { engine, element } = nativePlayer()
    const opened = pending<VideoStreamHandle>()
    const source: VideoSource = { kind: 'url', open: vi.fn(() => opened.promise), close: vi.fn(async () => {}) }
    const first = engine.load(source)
    await vi.waitFor(() => expect(source.open).toHaveBeenCalledOnce())
    const cancelled = expect(first).rejects.toMatchObject({ code: 'LOAD_ABORTED' })
    await loadMetadata(engine, element, '/winner')
    await cancelled
    expect(source.close).not.toHaveBeenCalled()
    opened.resolve({ url: '/stale' })
    await vi.waitFor(() => expect(source.close).toHaveBeenCalledOnce())
    expect(element.src).toBe('/winner')
    engine.dispose()
  })

  it('waits for the previous close before reopening the same source', async () => {
    const { engine, element } = nativePlayer()
    const closed = pending<void>()
    const source: VideoSource = {
      kind: 'url',
      open: vi.fn(async () => ({ url: '/movie' })),
      close: vi.fn(() => closed.promise),
    }
    const first = engine.load(source)
    await vi.waitFor(() => expect(element.src).toBe('/movie'), { interval: 1 })
    const cancelled = expect(first).rejects.toMatchObject({ code: 'LOAD_ABORTED' })
    const next = engine.load(source)
    await cancelled
    await vi.waitFor(() => expect(source.close).toHaveBeenCalledOnce())
    expect(source.open).toHaveBeenCalledTimes(1)
    expect(element.src).toBe('')
    closed.resolve()
    await vi.waitFor(() => expect(element.src).toBe('/movie'), { interval: 1 })
    expect(source.open).toHaveBeenCalledTimes(2)
    element.receiveMetadata()
    await next
    engine.dispose()
  })

  it('keeps an active source owned by its original engine', async () => {
    const { engine, element } = nativePlayer()
    const other = nativePlayer()
    const source = new HttpVideoSource('/shared')
    const loading = engine.load(source)
    await expect(other.engine.load(source)).rejects.toMatchObject({ code: 'SOURCE_UNAVAILABLE' })
    await vi.waitFor(() => expect(element.src).toBe('/shared'), { interval: 1 })
    element.receiveMetadata()
    await loading
    engine.dispose()
    other.engine.dispose()
  })

  it('releases failed opens and rejects with a stable source error', async () => {
    const { engine } = nativePlayer()
    const cause = new Error('offline')
    const source: VideoSource = { kind: 'url', open: vi.fn().mockRejectedValue(cause), close: vi.fn(async () => {}) }
    await expect(engine.load(source)).rejects.toMatchObject({ code: 'SOURCE_UNAVAILABLE', cause })
    await vi.waitFor(() => expect(source.close).toHaveBeenCalledOnce())
    engine.dispose()
  })

  it.each([[1, 'LOAD_ABORTED'], [2, 'NETWORK_ERROR'], [3, 'DECODE_FAILED'], [4, 'UNSUPPORTED_FORMAT'], [9, 'ENGINE_ERROR']])(
    'maps browser MediaError code %s to %s', async (code, expectedCode) => {
      const { engine, element } = nativePlayer()
      const onError = vi.fn()
      engine.on('error', onError)
      const loading = engine.load(new HttpVideoSource('/broken'))
      await vi.waitFor(() => expect(element.src).toBe('/broken'), { interval: 1 })
      const cause = { code, message: 'media failure' } as MediaError
      element.error = cause
      element.dispatchEvent(new Event('error'))
      await expect(loading).rejects.toMatchObject({ name: 'GVideoError', code: expectedCode, cause })
      expect(onError.mock.calls[0][0]).toBeInstanceOf(Error)
      expect(element.src).toBe('')
      engine.dispose()
    },
  )

  it.each(['load', 'seek'])('ignores a detached network failure during the next %s but reports a new failure', async (operation) => {
    const { engine, element } = nativePlayer()
    const errors = vi.fn()
    engine.on('error', errors)
    await loadMetadata(engine, element, '/old')
    const detached = { code: 2, message: 'Old connection failed' } as MediaError
    element.error = detached
    const loading = engine.load(new HttpVideoSource('/replacement'))
    await vi.waitFor(() => expect(element.src).toBe('/replacement'), { interval: 1 })
    if (operation === 'seek') {
      element.receiveMetadata()
      await loading
    }
    const pending = operation === 'load' ? loading : engine.seek(4)
    const failure = pending.catch((error: unknown) => error)
    // AI modified: the detached media error can be dispatched on the reused element after a retry.
    element.error = detached
    element.dispatchEvent(new Event('error'))
    const current = { code: 2, message: 'New connection failed' } as MediaError
    element.error = current
    element.dispatchEvent(new Event('error'))
    const reported = await failure
    expect(reported).toMatchObject({ code: 'NETWORK_ERROR', cause: current })
    expect(errors).toHaveBeenCalledExactlyOnceWith(reported)
    engine.dispose()
  })

  it('forwards frame dimensions and buffered ranges only for the active session', async () => {
    const { engine, element } = nativePlayer()
    await loadMetadata(engine, element)
    const resize = vi.fn()
    const buffer = vi.fn()
    engine.on('resize', resize)
    engine.on('bufferupdate', buffer)
    element.buffered = new FakeTimeRanges([{ start: 3, end: 8 }, { start: 10, end: 20 }])
    element.dispatchEvent(new Event('resize'))
    element.dispatchEvent(new Event('progress'))
    expect(resize).toHaveBeenCalledWith({ width: 640, height: 360 })
    expect(buffer).toHaveBeenCalledWith({ ranges: [{ start: 3, end: 8 }, { start: 10, end: 20 }] })
    engine.unload()
    element.dispatchEvent(new Event('resize'))
    expect(resize).toHaveBeenCalledTimes(1)
    engine.dispose()
  })

  it('rejects invalid and unready seeks without waiting for a native event', async () => {
    const { engine } = nativePlayer()
    await expect(engine.seek(-1)).rejects.toBeInstanceOf(RangeError)
    await expect(engine.fastSeek(Infinity)).rejects.toBeInstanceOf(RangeError)
    await expect(engine.seek(3)).rejects.toMatchObject({ code: 'SOURCE_UNAVAILABLE' })
  })

  it('resolves only the latest seek and aborts a pending seek on unload', async () => {
    const { engine, element } = nativePlayer()
    await loadMetadata(engine, element)
    const first = expect(engine.seek(10)).rejects.toMatchObject({ code: 'SEEK_ABORTED' })
    const reached = vi.fn()
    const latest = engine.seek(30).then(reached)
    element.dispatchEvent(new Event('seeked'))
    await first
    expect(reached).not.toHaveBeenCalled()
    element.finishSeek()
    await latest
    expect(engine.getCurrentTime()).toBe(30)
    const interrupted = expect(engine.seek(20)).rejects.toMatchObject({ code: 'SEEK_ABORTED' })
    engine.unload()
    await interrupted
  })

  it('waits for the first drawable frame after seeked and cancels the superseded callback', async () => {
    const { engine, element } = nativePlayer()
    await loadMetadata(engine, element, '/old')
    const detached = { code: 2, message: 'Previous connection failed' } as MediaError
    element.error = detached
    await loadMetadata(engine, element)
    const video = element.asVideoElement()
    const callbacks: VideoFrameRequestCallback[] = []
    video.getVideoPlaybackQuality = () => ({ creationTime: 0, totalVideoFrames: 0, droppedVideoFrames: 0, corruptedVideoFrames: 0 })
    video.requestVideoFrameCallback = callback => callbacks.push(callback)
    video.cancelVideoFrameCallback = vi.fn()
    const first = expect(engine.seek(2)).rejects.toMatchObject({ code: 'SEEK_ABORTED' })
    element.finishSeek()
    await Promise.resolve()
    expect(callbacks).toHaveLength(1)
    const reached = vi.fn()
    const latest = engine.seek(3).then(reached)
    element.finishSeek()
    await first
    expect(video.cancelVideoFrameCallback).toHaveBeenCalledWith(1)
    expect(reached).not.toHaveBeenCalled()
    // AI modified: a late error must not abort the paused frame after seeked.
    element.error = detached
    element.dispatchEvent(new Event('error'))
    callbacks[1](0, { mediaTime: 3 } as VideoFrameCallbackMetadata)
    await latest
    expect(reached).toHaveBeenCalledOnce()
    engine.dispose()
  })

  it('waits for a replacement frame even when the previous frame has already been presented', async () => {
    const { engine, element } = nativePlayer()
    await loadMetadata(engine, element)
    const video = element.asVideoElement()
    const callbacks: VideoFrameRequestCallback[] = []
    video.getVideoPlaybackQuality = () => ({ creationTime: 0, totalVideoFrames: 1, droppedVideoFrames: 0, corruptedVideoFrames: 0 })
    video.requestVideoFrameCallback = callback => callbacks.push(callback)
    video.cancelVideoFrameCallback = vi.fn()
    const paints: FrameRequestCallback[] = []
    const owner = Object.assign(new EventTarget(), {
      defaultView: { requestAnimationFrame: (paint: FrameRequestCallback) => paints.push(paint), cancelAnimationFrame: vi.fn() },
    })
    Object.defineProperty(video, 'ownerDocument', { value: owner })
    const reached = vi.fn()
    const seek = engine.seek(3).then(reached)
    element.finishSeek()
    await Promise.resolve()
    expect(callbacks).toHaveLength(1)
    expect(reached).not.toHaveBeenCalled()
    callbacks[0](0, { mediaTime: 3 } as VideoFrameCallbackMetadata)
    await seek
    expect(owner.defaultView.cancelAnimationFrame).toHaveBeenCalledWith(1)
    await engine.seek(3)
    expect(callbacks).toHaveLength(1)

    // AI modified: an already presented paused frame must not require a second video callback.
    const earlier = engine.seek(1)
    element.finishSeek()
    await Promise.resolve()
    paints[1](16)
    paints[2](32)
    await earlier
    expect(video.cancelVideoFrameCallback).toHaveBeenCalledWith(2)
    engine.dispose()
  })

  it('finishes a paused seek when the page hides after seeked but before the first paint', async () => {
    const { engine, element } = nativePlayer()
    await loadMetadata(engine, element)
    const video = element.asVideoElement()
    const owner = Object.assign(new EventTarget(), {
      hidden: false,
      defaultView: { requestAnimationFrame: vi.fn(() => 8), cancelAnimationFrame: vi.fn() },
    })
    Object.defineProperty(video, 'ownerDocument', { value: owner })
    video.getVideoPlaybackQuality = () => ({ creationTime: 0, totalVideoFrames: 0, droppedVideoFrames: 0, corruptedVideoFrames: 0 })
    video.requestVideoFrameCallback = () => 7
    video.cancelVideoFrameCallback = vi.fn()
    vi.useFakeTimers()
    try {
      const seek = engine.seek(3).catch((error: unknown) => error)
      element.finishSeek()
      await Promise.resolve()
      expect(owner.defaultView.requestAnimationFrame).toHaveBeenCalledOnce()
      // AI modified: the background tab can suspend both presentation callbacks after a successful seek.
      owner.hidden = true
      owner.dispatchEvent(new Event('visibilitychange'))
      await vi.advanceTimersByTimeAsync(6000)
      expect(await seek).toBeUndefined()
      expect(video.cancelVideoFrameCallback).toHaveBeenCalledExactlyOnceWith(7)
      expect(owner.defaultView.cancelAnimationFrame).toHaveBeenCalledExactlyOnceWith(8)
      owner.hidden = false
      owner.dispatchEvent(new Event('visibilitychange'))
      expect(engine.isPaused()).toBe(true)
      expect(engine.getCurrentTime()).toBe(3)
    } finally {
      vi.useRealTimers()
      engine.dispose()
    }
  })

  it.each(['totalVideoFrames', 'mozDecodedFrames', 'VideoFrame'])('finishes a paused seek when %s confirms a frame without a video callback', async (counter) => {
    const { engine, element } = nativePlayer()
    await loadMetadata(engine, element)
    const video = element.asVideoElement()
    let totalVideoFrames = 0
    video.getVideoPlaybackQuality = () => ({ creationTime: 0, totalVideoFrames, droppedVideoFrames: 0, corruptedVideoFrames: 0 })
    video.requestVideoFrameCallback = () => 7
    video.cancelVideoFrameCallback = vi.fn()
    const paints: FrameRequestCallback[] = []
    const close = vi.fn()
    const probe = vi.fn(class {
      constructor() {
        if (counter !== 'VideoFrame') throw new Error('Frame unavailable')
      }

      close = close
    })
    const owner = Object.assign(new EventTarget(), {
      defaultView: { VideoFrame: probe, requestAnimationFrame: (paint: FrameRequestCallback) => paints.push(paint), cancelAnimationFrame: vi.fn() },
    })
    Object.defineProperty(video, 'ownerDocument', { value: owner })
    const reached = vi.fn()
    const seek = engine.seek(2).then(reached)
    element.finishSeek()
    await Promise.resolve()
    paints[0](16)
    paints[1](32)
    if (counter !== 'VideoFrame') {
      await Promise.resolve()
      expect(video.cancelVideoFrameCallback).not.toHaveBeenCalled()
      if (counter === 'mozDecodedFrames') Object.defineProperty(video, 'mozDecodedFrames', { value: 2 })
      else totalVideoFrames = 2
      paints[2](48)
      paints[3](64)
    }
    await seek
    expect(probe).toHaveBeenCalledExactlyOnceWith(video)
    expect(close).toHaveBeenCalledTimes(counter === 'VideoFrame' ? 1 : 0)
    expect(reached).toHaveBeenCalledOnce()
    expect(video.cancelVideoFrameCallback).toHaveBeenCalledWith(7)
    engine.dispose()
  })

  it('rejects an exact seek if a non-seekable server returns a frame at the old position', async () => {
    const { engine, element } = nativePlayer()
    await loadMetadata(engine, element)
    const request = engine.seek(3)
    element.currentTime = 0
    element.finishSeek()
    await expect(request).rejects.toMatchObject({ code: 'SOURCE_UNAVAILABLE' })
    await expect(engine.seek(0)).resolves.toBeUndefined()
    engine.dispose()
  })

  it('accepts rounded exact times and approximate keyframes', async () => {
    const { engine, element } = nativePlayer()
    await loadMetadata(engine, element)
    const exact = engine.seek(5.15)
    element.currentTime = 5.1
    element.finishSeek()
    await exact
    element.fastSeek = (seconds) => { element.currentTime = Math.floor(seconds) }
    const keyframe = engine.fastSeek(7.8)
    element.finishSeek()
    await keyframe
    expect(engine.getCurrentTime()).toBe(7)
    engine.dispose()
  })

  it('bounds VOD seeks and uses the live seekable window for native fast seeking', async () => {
    const { engine, element } = nativePlayer()
    await loadMetadata(engine, element)
    const end = engine.fastSeek(1234)
    expect(engine.getCurrentTime()).toBe(120)
    element.finishSeek()
    await end
    element.fastSeek = vi.fn((seconds: number) => { element.currentTime = seconds })
    element.duration = Infinity
    element.seekable = new FakeTimeRanges([{ start: 40, end: 80 }])
    const live = engine.fastSeek(27)
    expect(element.fastSeek).toHaveBeenCalledWith(40)
    expect(engine.getDuration()).toBe(Infinity)
    element.finishSeek()
    await live
    engine.dispose()
  })

  it('silences the stop-induced pause but forwards the next ordinary pause', async () => {
    const { engine, element } = nativePlayer()
    await loadMetadata(engine, element)
    const pause = vi.fn()
    engine.on('pause', pause)
    await engine.play()
    engine.stop()
    expect(pause).not.toHaveBeenCalled()
    await engine.play()
    engine.pause()
    expect(pause).toHaveBeenCalledOnce()
    engine.dispose()
    await expect(engine.load(new HttpVideoSource('/later'))).rejects.toMatchObject({ code: 'ENGINE_ERROR' })
  })

  it('reports autoplay policy refusal separately from unsupported playback', async () => {
    const { engine, element } = nativePlayer()
    await expect(engine.play()).rejects.toMatchObject({ code: 'SOURCE_UNAVAILABLE' })
    await loadMetadata(engine, element)
    vi.spyOn(element, 'play').mockRejectedValueOnce(new DOMException('gesture required', 'NotAllowedError'))
      .mockRejectedValueOnce(new DOMException('unsupported', 'NotSupportedError'))
    await expect(engine.play()).rejects.toMatchObject({ code: 'PLAYBACK_BLOCKED' })
    await expect(engine.play()).rejects.toMatchObject({ code: 'UNSUPPORTED_FORMAT' })
  })
})
