import { afterEach, describe, expect, it, vi } from 'vitest'
import { VideoPlayer } from '../player/video-player'
import { FakeVideoElement } from '../test-support/fake-media'
import { FakeCanvasElement } from '../test-support/fake-canvas'
import { generateThumbnails } from '../thumbnails'

afterEach(() => vi.unstubAllGlobals())

describe('frame observation', () => {
  const metadata: VideoFrameCallbackMetadata = {
    mediaTime: 1.25, presentationTime: 31, expectedDisplayTime: 32,
    presentedFrames: 8, width: 160, height: 90,
  }

  it('stops observing when the element fails to schedule another frame', () => {
    const element = new FakeVideoElement().asVideoElement()
    const player = new VideoPlayer({ element })
    const callbacks: VideoFrameRequestCallback[] = []
    element.requestVideoFrameCallback = callback => callbacks.push(callback)
    element.cancelVideoFrameCallback = vi.fn()
    const listener = vi.fn()
    const stop = player.observeFrames(listener)
    element.requestVideoFrameCallback = () => { throw new Error('Unavailable') }
    const present = () => callbacks[0](31, metadata)
    expect(present).toThrow('Unavailable')
    present()
    stop()
    player.dispose()
    expect(listener).not.toHaveBeenCalled()
    expect(element.cancelVideoFrameCallback).not.toHaveBeenCalled()
  })

  it.each([1, 2])('cancels frame %i when scheduling it replaces the source', (replacement) => {
    const element = new FakeVideoElement().asVideoElement()
    const player = new VideoPlayer({ element })
    const callbacks: VideoFrameRequestCallback[] = []
    element.requestVideoFrameCallback = (callback) => {
      const id = callbacks.push(callback)
      if (id === replacement) player.setSource('/replacement.webm')
      return id
    }
    element.cancelVideoFrameCallback = vi.fn()
    const listener = vi.fn()
    const stop = player.observeFrames(listener)
    callbacks[0](31, metadata)
    expect(listener).not.toHaveBeenCalled()
    expect(element.cancelVideoFrameCallback).toHaveBeenCalledExactlyOnceWith(replacement)
    stop()
    player.dispose()
    expect(element.cancelVideoFrameCallback).toHaveBeenCalledOnce()
  })

  it('reports presentation times, cancels reentrantly and ignores late callbacks', () => {
    const element = new FakeVideoElement().asVideoElement()
    const callbacks: VideoFrameRequestCallback[] = []
    element.requestVideoFrameCallback = callback => callbacks.push(callback)
    element.cancelVideoFrameCallback = vi.fn()
    const player = new VideoPlayer({ element })
    const listener = vi.fn()
    const stop = player.observeFrames(frame => {
      listener(frame)
      stop()
    })
    callbacks[0](31, metadata)
    callbacks[1](32, metadata)
    stop()
    expect(listener).toHaveBeenCalledExactlyOnceWith({ source: 'video-frame', now: 31, mediaTime: 1.25, metadata })
    expect(element.cancelVideoFrameCallback).toHaveBeenCalledExactlyOnceWith(2)
    player.observeFrames(listener)
    player.setSource('/replacement.webm')
    expect(element.cancelVideoFrameCallback).toHaveBeenLastCalledWith(3)
    player.observeFrames(listener)
    player.dispose()
    expect(element.cancelVideoFrameCallback).toHaveBeenLastCalledWith(4)
  })

  it('allows strict observation, skips unavailable or repeated samples and releases animation frames', () => {
    const callbacks: FrameRequestCallback[] = []
    const cancel = vi.fn()
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => callbacks.push(callback))
    vi.stubGlobal('cancelAnimationFrame', cancel)
    const element = new FakeVideoElement()
    const player = new VideoPlayer({ element: element.asVideoElement() })
    const listener = vi.fn()
    expect(player.getPlaybackQuality()).toBeUndefined()
    expect(() => player.observeFrames(listener, { fallback: 'none' })).toThrow(expect.objectContaining({ code: 'RENDER_ERROR' }))
    player.observeFrames(listener)
    callbacks[0](10)
    element.readyState = 2
    callbacks[1](20)
    callbacks[2](30)
    expect(listener).toHaveBeenCalledExactlyOnceWith({ source: 'animation-frame', now: 20, mediaTime: 0 })
    element.currentTime = 1
    callbacks[3](40)
    element.finishSeek()
    callbacks[4](50)
    expect(listener).toHaveBeenCalledTimes(2)
    player.unload()
    expect(cancel).toHaveBeenCalledExactlyOnceWith(6)
    player.dispose()
  })
})

describe('frame capture', () => {
  it('keeps the first-frame deadline for a hidden capture and releases its callbacks', async () => {
    const element = new FakeVideoElement()
    element.readyState = 4
    const video = element.asVideoElement()
    const owner = Object.assign(new EventTarget(), {
      hidden: false,
      defaultView: { requestAnimationFrame: () => 8, cancelAnimationFrame: vi.fn() },
      createElement: vi.fn(),
    })
    Object.defineProperty(video, 'ownerDocument', { value: owner })
    video.getVideoPlaybackQuality = () => ({ creationTime: 0, totalVideoFrames: 0, droppedVideoFrames: 0, corruptedVideoFrames: 0 })
    video.requestVideoFrameCallback = () => 7
    video.cancelVideoFrameCallback = vi.fn()
    const player = new VideoPlayer({ element: video })
    vi.useFakeTimers()
    try {
      // AI modified: a confirmed seek can finish in the background, but exporting a blank frame cannot.
      const capture = expect(player.captureFrame()).rejects.toMatchObject({ code: 'RENDER_ERROR' })
      owner.hidden = true
      owner.dispatchEvent(new Event('visibilitychange'))
      await vi.advanceTimersByTimeAsync(4999)
      expect(video.cancelVideoFrameCallback).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      await capture
      expect(owner.createElement).not.toHaveBeenCalled()
      expect(video.cancelVideoFrameCallback).toHaveBeenCalledExactlyOnceWith(7)
      expect(owner.defaultView.cancelAnimationFrame).toHaveBeenCalledExactlyOnceWith(8)
    } finally {
      vi.useRealTimers()
      player.dispose()
    }
  })

  it('cancels a pending first presentation on seek and source replacement', async () => {
    const element = new FakeVideoElement()
    element.readyState = 4
    const video = element.asVideoElement()
    video.getVideoPlaybackQuality = () => ({ creationTime: 0, totalVideoFrames: 0, droppedVideoFrames: 0, corruptedVideoFrames: 0 })
    video.requestVideoFrameCallback = () => 7
    video.cancelVideoFrameCallback = vi.fn()
    const player = new VideoPlayer({ element: video })
    const moved = player.captureFrame()
    element.currentTime = 3
    element.dispatchEvent(new Event('seeking'))
    await expect(moved).rejects.toMatchObject({ code: 'SEEK_ABORTED' })
    element.finishSeek()
    const replaced = player.captureFrame()
    player.setSource('/other.webm')
    await expect(replaced).rejects.toMatchObject({ code: 'LOAD_ABORTED' })
    expect(video.cancelVideoFrameCallback).toHaveBeenCalledTimes(2)
    player.dispose()
  })

  it('waits for an actual frame at zero and cancels superseded captures', async () => {
    const element = new FakeVideoElement()
    const video = element.asVideoElement()
    const canvas = new FakeCanvasElement().asCanvasElement()
    const image = new Blob(['frame'])
    canvas.toBlob = callback => callback(image)
    Object.defineProperty(video, 'ownerDocument', { value: { createElement: () => canvas } })
    const player = new VideoPlayer({ element: video })
    element.receiveMetadata()
    const first = player.captureFrame({ time: 0 })
    expect(element.seeking).toBe(true)
    element.finishSeek()
    await expect(first).resolves.toBe(image)
    const earlier = player.captureFrame({ time: 1 })
    const later = player.captureFrame({ time: 2 })
    element.finishSeek()
    await expect(earlier).rejects.toMatchObject({ code: 'SEEK_ABORTED' })
    await expect(later).resolves.toBe(image)
    const last = player.captureFrame({ time: 3 })
    player.dispose()
    await expect(last).rejects.toMatchObject({ code: 'SEEK_ABORTED' })
  })

  it('wraps browser security errors and empty encodings without failing playback', async () => {
    const element = new FakeVideoElement()
    element.readyState = 2
    const canvas = new FakeCanvasElement().asCanvasElement()
    const blocked = new DOMException('Tainted canvas', 'SecurityError')
    canvas.toDataURL = () => { throw blocked }
    canvas.toBlob = callback => callback(null)
    Object.defineProperty(element, 'ownerDocument', { value: { createElement: () => canvas } })
    const player = new VideoPlayer({ element: element.asVideoElement() })
    await expect(player.captureFrame({ output: 'dataURL' })).rejects.toMatchObject({ code: 'RENDER_ERROR', cause: blocked })
    await expect(player.captureFrame()).rejects.toMatchObject({ code: 'RENDER_ERROR' })
    expect(player.getState()).toBe('idle')
    player.dispose()
  })

  it('rejects invalid or cancelled batches before opening any source', async () => {
    await expect(generateThumbnails('/video', [])).resolves.toEqual([])
    await expect(generateThumbnails('/video', [1, -1])).rejects.toThrow(RangeError)
    await expect(generateThumbnails('/video', [1], { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('releases the detached source if a thumbnail batch is cancelled during loading', async () => {
    const element = new FakeVideoElement()
    vi.stubGlobal('document', { createElement: () => element })
    const controller = new AbortController()
    const batch = generateThumbnails(new Blob(['video']), [0, 1], { signal: controller.signal })
    await vi.waitFor(() => expect(element.src).toMatch(/^blob:/), { interval: 1 })
    const url = element.src
    controller.abort()
    await expect(batch).rejects.toMatchObject({ name: 'AbortError' })
    expect(element.src).toBe('')
    await expect(fetch(url)).rejects.toThrow()
  })
})
