import { describe, expect, it, vi } from 'vitest'
import { GVideoError } from '../errors/errors'
import { FakeCanvasElement } from '../test-support/fake-canvas'
import { FakeVideoElement } from '../test-support/fake-media'
import { FakeVideoEngine } from '../test-support/fake-video-engine'
import { VideoPlayer } from './video-player'
import type { PlaybackState } from './video-player-options'

describe('VideoPlayer', () => {
  it('defaults to muted inline playback, forwards metadata and follows engine state changes', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: 'video.mp4' }, engine)
    const states: PlaybackState[] = [player.getState()]
    player.on('statechange', state => states.push(state))
    expect(player.isMuted()).toBe(true)
    expect(player.isPlaysInline()).toBe(true)
    expect(player.getAutoplay()).toBe(false)
    expect(player.getPreload()).toBe('metadata')
    await player.load()
    expect(player.getMetadata()).toEqual(engine.getMetadata())
    const onResize = vi.fn()
    player.once('resize', onResize)
    engine.emit('resize', { width: 320, height: 240 })
    engine.emit('resize', { width: 640, height: 480 })
    expect(onResize).toHaveBeenCalledExactlyOnceWith({ width: 320, height: 240 })
    // AI modified: native events follow the element's state changes.
    engine.isPlaying = true
    engine.emit('playing', undefined)
    engine.emit('waiting', undefined)
    engine.isPlaying = false
    engine.emit('pause', undefined)
    engine.ended = true
    engine.emit('ended', undefined)
    engine.emit('error', new GVideoError('DECODE_FAILED', 'Lost frame'))
    expect(states).toEqual(['idle', 'loading', 'ready', 'playing', 'buffering', 'paused', 'ended', 'error'])
    player.setMuted(false)
    expect(engine.isMuted()).toBe(false)
  })

  it('releases sources on replacement, preserves selection on unload and restarts playback', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/first.mp4', muted: false }, engine)
    await player.play()
    expect(player.isMuted()).toBe(false)
    expect(engine.playCalls).toBe(1)
    await player.seek(42)
    expect(player.getCurrentTime()).toBe(42)
    await player.fastSeek(12)
    expect(engine.fastSeekCalls).toEqual([12])
    player.stop()
    expect(player.getState()).toBe('ready')
    expect(player.getCurrentTime()).toBe(0)
    player.setSource({ url: '/new.webm', mimeType: 'video/webm' })
    await player.load()
    const source = player.getSource()
    expect(source?.url).toBe('/new.webm')
    player.unload()
    expect(player.getState()).toBe('idle')
    expect(player.getSource()).toBe(source)
    await player.play()
    expect(engine.loadedSources).toHaveLength(3)
  })

  it('rejects late loads without allowing old errors or state to reach the current source', async () => {
    const engine = new FakeVideoEngine()
    let rejectPrevious!: (cause: Error) => void
    vi.spyOn(engine, 'load').mockImplementationOnce(() => new Promise<void>((_, reject) => { rejectPrevious = reject }))
    const player = new VideoPlayer({ source: 'a.mp4' }, engine)
    const onError = vi.fn()
    player.on('error', onError)
    const previous = player.load()
    await Promise.resolve()
    player.setSource('b.mp4')
    await player.load()
    rejectPrevious(new Error('old source failed'))
    await expect(previous).rejects.toMatchObject({ code: 'LOAD_ABORTED' })
    expect(player.getState()).toBe('ready')
    expect(onError).not.toHaveBeenCalled()
  })

  it('handles play during a pending load and gives autoplay one observable attempt', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: 'a.mp4', autoplay: true }, engine)
    expect(engine.getAutoplay()).toBe(false)
    await Promise.all([player.load(), player.play()])
    expect(engine.playCalls).toBe(1)
    expect(engine.loadedSources).toHaveLength(1)
    const error = new GVideoError('PLAYBACK_BLOCKED', 'No activation')
    engine.playError = error
    const onError = vi.fn()
    player.on('error', onError)
    await expect(player.load()).rejects.toBe(error)
    expect(onError).toHaveBeenCalledExactlyOnceWith(error)
    expect(player.getState()).toBe('error')
    engine.playError = undefined
    await player.play()
    expect(engine.loadedSources).toHaveLength(2)
  })

  it('keeps explicit pause and stop during load from starting autoplay', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: 'a.mp4', autoplay: true }, engine)
    const load = player.load()
    player.pause()
    await load
    expect(engine.playCalls).toBe(0)
    const cancelledLoad = player.load()
    player.stop()
    await expect(cancelledLoad).rejects.toMatchObject({ code: 'LOAD_ABORTED' })
    expect(player.getState()).toBe('idle')
    expect(engine.playCalls).toBe(0)
  })

  it('reopens a source released by a fatal engine error after metadata was loaded', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: 'video.mp4' }, engine)
    await player.load()
    engine.emit('error', new GVideoError('NETWORK_ERROR', 'Connection lost'))
    await player.play()
    expect(engine.loadedSources).toHaveLength(2)
    expect(engine.playCalls).toBe(1)
  })

  it('validates control ranges, rejects missing sources and incompatible injection', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({}, engine)
    await expect(player.load()).rejects.toMatchObject({ code: 'SOURCE_UNAVAILABLE' })
    for (const seconds of [-1, NaN, Infinity]) {
      await expect(player.seek(seconds)).rejects.toThrow(RangeError)
      await expect(player.fastSeek(seconds)).rejects.toThrow(RangeError)
    }
    expect(() => player.setVolume(1.1)).toThrow(RangeError)
    expect(() => player.setPlaybackRate(0)).toThrow(RangeError)
    const element = new FakeVideoElement().asVideoElement()
    expect(() => new VideoPlayer({ element }, engine)).toThrow(TypeError)
    const adapter = { protocol: 'hls' as const, createEngine: () => engine, isSupported: () => true }
    expect(() => new VideoPlayer({ element, adapters: [adapter] })).toThrow(TypeError)
    expect(() => new VideoPlayer({ volume: -1, adapters: [adapter] })).toThrow(RangeError)
    new VideoPlayer({ adapters: [adapter] }).dispose()
  })

  it('delegates frame drawing to the currently exposed video element', () => {
    const video = new FakeVideoElement()
    video.readyState = 2
    const canvas = new FakeCanvasElement()
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({}, engine)
    expect(() => player.drawToCanvas(canvas.asCanvasElement())).toThrow(expect.objectContaining({ code: 'RENDER_ERROR' }))
    engine.element = video.asVideoElement()
    expect(player.drawToCanvas(canvas.asCanvasElement(), { width: 200, height: 150 })).toMatchObject({ width: 200, height: 150 })
    expect(canvas.context.drawImage).toHaveBeenCalledOnce()
  })

  it('applies the initial settings to an existing element before any load', () => {
    const video = new FakeVideoElement()
    const element = video.asVideoElement()
    const player = new VideoPlayer({ element, volume: 0.5 })
    expect(video).toMatchObject({ muted: true, playsInline: true, volume: 0.5 })
    expect(player.getVideoElement()).toBe(element)
    player.dispose()
  })

  it('removes scoped subscriptions and releases resources permanently on dispose', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: 'a.mp4' }, engine)
    const onPause = vi.fn()
    player.on('pause', onPause)
    player.off('pause', onPause)
    player.once('playing', onPause)
    player.removeAllListeners('playing')
    engine.emit('pause', undefined)
    engine.emit('playing', undefined)
    expect(onPause).not.toHaveBeenCalled()
    player.on('pause', onPause)
    const pending = player.load()
    player.dispose()
    player.dispose()
    await expect(pending).rejects.toMatchObject({ code: 'LOAD_ABORTED' })
    engine.emit('pause', undefined)
    expect(onPause).not.toHaveBeenCalled()
    expect(engine.disposeCalls).toBe(1)
    expect(player.getState()).toBe('idle')
    expect(player.getSource()).toBeUndefined()
    await expect(player.play()).rejects.toMatchObject({ code: 'ENGINE_ERROR' })
  })
})
