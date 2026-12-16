import { describe, expect, it, vi } from 'vitest'
import { HttpVideoSource } from '../source/http-video-source'
import { FakeVideoEngine } from '../test-support/fake-video-engine'
import type { VideoEngineEvents } from './video-engine'
import type { VideoEngineAdapter } from './video-engine-adapter'
import { VideoEngineRouter } from './video-engine-router'

function hlsAdapter(engine = new FakeVideoEngine()): VideoEngineAdapter {
  return { protocol: 'hls', createEngine: () => engine, isSupported: () => true }
}

describe('VideoEngineRouter', () => {
  it('retries engine cleanup before making the adapter available again', async () => {
    const engine = new FakeVideoEngine()
    const adapter = hlsAdapter(engine)
    const router = new VideoEngineRouter({ adapters: [adapter] })
    await router.load(new HttpVideoSource('video.m3u8'))
    const dispose = vi.spyOn(engine, 'dispose').mockImplementationOnce(() => { throw new Error('busy') })
    expect(() => router.dispose()).toThrow('busy')
    expect(() => new VideoEngineRouter({ adapters: [adapter] })).toThrow(TypeError)
    router.dispose()
    expect(dispose).toHaveBeenCalledTimes(2)
    new VideoEngineRouter({ adapters: [adapter] }).dispose()
  })

  it('releases both engines on a failed switch and retries outstanding work', async () => {
    const native = new FakeVideoEngine()
    const hls = new FakeVideoEngine()
    const detach = vi.fn().mockImplementationOnce(() => { throw new Error('detach') })
    vi.spyOn(native, 'on').mockReturnValueOnce(detach)
    const dispose = vi.spyOn(hls, 'dispose').mockImplementationOnce(() => { throw new Error('dispose') })
    const router = new VideoEngineRouter({ adapters: [hlsAdapter(hls)], mediaEngineFactory: () => native })
    await router.load(new HttpVideoSource('clip.mp4'))
    await expect(router.load(new HttpVideoSource('video.m3u8'))).rejects.toThrow('detach')
    expect(native.disposeCalls).toBe(1)
    expect(dispose).toHaveBeenCalledOnce()
    router.dispose()
    expect(native.disposeCalls).toBe(1)
    expect(dispose).toHaveBeenCalledTimes(2)
    expect(detach).toHaveBeenCalledTimes(2)
  })

  it('routes by protocol and carries every preference through an engine switch', async () => {
    const native = new FakeVideoEngine()
    const hls = new FakeVideoEngine()
    const router = new VideoEngineRouter({ adapters: [hlsAdapter(hls)], mediaEngineFactory: () => native })
    const movie = new HttpVideoSource('clip.mp4')
    const stream = new HttpVideoSource('stream.m3u8')
    await router.load(movie)
    router.setMuted(false)
    router.setVolume(0.5)
    router.setPlaybackRate(2)
    router.setPreload('auto')
    router.setAutoplay(true)
    router.setLoop(true)
    router.setPlaysInline(false)
    router.setPreservesPitch(false)
    await router.load(stream)
    expect(native.loadedSources).toEqual([movie])
    expect(native.disposeCalls).toBe(1)
    expect(hls.loadedSources).toEqual([stream])
    expect(hls).toMatchObject({
      muted: false, volume: 0.5, playbackRate: 2, preload: 'auto', autoplay: true,
      looping: true, playsInline: false, preservesPitch: false,
    })
    await router.setAdaptiveQuality('720p')
    expect(router.getAdaptiveQualitySelection()).toBe('720p')
    await router.load(stream)
    expect(hls.disposeCalls).toBe(0)
    router.dispose()
    expect(hls.disposeCalls).toBe(1)
  })

  it('checks native and adapter capabilities without loading and reports missing protocols', async () => {
    const native = new FakeVideoEngine()
    const adapter = hlsAdapter()
    const router = new VideoEngineRouter({ adapters: [adapter], mediaEngineFactory: () => native })
    expect(router.canPlayType('application/vnd.apple.mpegurl')).toBe('probably')
    expect(router.canPlayType('video/mp4')).toBe('probably')
    expect(router.canPlayType('application/dash+xml')).toBe('')
    expect(native.loadedSources).toEqual([])
    await expect(router.load(new HttpVideoSource('video.mpd'))).rejects.toMatchObject({ code: 'ADAPTER_UNAVAILABLE' })
    adapter.isSupported = () => false
    await expect(router.load(new HttpVideoSource('video.m3u8'))).rejects.toMatchObject({ code: 'PROTOCOL_UNSUPPORTED' })
    router.dispose()
  })

  it('enforces one owner per adapter and releases ownership exactly once', () => {
    const adapter = hlsAdapter()
    expect(() => new VideoEngineRouter({ adapters: [adapter, hlsAdapter()] })).toThrow(TypeError)
    const first = new VideoEngineRouter({ adapters: [adapter] })
    expect(() => new VideoEngineRouter({ adapters: [adapter] })).toThrow(TypeError)
    first.dispose()
    const second = new VideoEngineRouter({ adapters: [adapter] })
    first.dispose()
    expect(() => new VideoEngineRouter({ adapters: [adapter] })).toThrow(TypeError)
    second.dispose()
  })

  it('releases a partially initialized engine and keeps rejected settings out of the next engine', async () => {
    const native = new FakeVideoEngine()
    const failed = new FakeVideoEngine()
    const replacement = new FakeVideoEngine()
    const adapter = hlsAdapter()
    adapter.createEngine = vi.fn().mockReturnValueOnce(failed).mockReturnValue(replacement)
    const router = new VideoEngineRouter({ mediaEngineFactory: () => native, adapters: [adapter] })
    await router.load(new HttpVideoSource('clip.mp4'))
    vi.spyOn(native, 'setPlaybackRate').mockImplementationOnce(() => { throw new RangeError('Unsupported rate') })
    expect(() => router.setPlaybackRate(1000)).toThrow(RangeError)
    const stream = new HttpVideoSource('stream.m3u8')
    vi.spyOn(failed, 'setPreload').mockImplementationOnce(() => { throw new Error('Engine unavailable') })
    await expect(router.load(stream)).rejects.toThrow('Engine unavailable')
    expect(failed.disposeCalls).toBe(1)
    await router.load(stream)
    expect(replacement.getPlaybackRate()).toBe(1)
    expect(replacement.loadedSources).toEqual([stream])
    router.dispose()
  })

  it('drops already queued callbacks from the old engine after switching protocols', async () => {
    class LateEngine extends FakeVideoEngine {
      queuedPause?: () => void
      override on<Name extends keyof VideoEngineEvents>(name: Name, handler: (payload: VideoEngineEvents[Name]) => void) {
        if (name === 'pause') this.queuedPause = () => handler(undefined as VideoEngineEvents[Name])
        return super.on(name, handler)
      }
    }
    const old = new LateEngine()
    const hls = new FakeVideoEngine()
    const router = new VideoEngineRouter({ adapters: [hlsAdapter(hls)], mediaEngineFactory: () => old })
    const observePause = vi.fn()
    router.on('pause', observePause)
    await router.load(new HttpVideoSource('clip.mp4'))
    await router.load(new HttpVideoSource('stream.m3u8'))
    old.queuedPause?.()
    expect(observePause).not.toHaveBeenCalled()
    hls.emit('pause', undefined)
    expect(observePause).toHaveBeenCalledOnce()
    router.dispose()
  })
})
