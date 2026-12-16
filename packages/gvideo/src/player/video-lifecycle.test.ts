import { describe, expect, it, vi } from 'vitest'
import { GVideoError } from '../errors/errors'
import { FakeVideoEngine } from '../test-support/fake-video-engine'
import { VideoPlayer } from './video-player'

// AI modified: leave the vendor promise pending until the public command has already settled.
function holdEngine() {
  let complete!: () => void
  let fail!: (error: Error) => void
  const pending = new Promise<void>((resolve, reject) => {
    complete = resolve
    fail = reject
  })
  return { pending, complete, fail }
}

describe('video operation lifetimes', () => {
  it.each(['playing', 'waiting', 'pause', 'ended'] as const)('drops %s if a state listener stops playback', async (name) => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/movie' }, engine)
    await player.play()
    const events: string[] = []
    player.on(name, () => events.push(name))
    player.on('statechange', (state) => {
      events.push(state)
      if (state !== 'ready') player.stop()
    })
    engine.isPlaying = name !== 'pause' && name !== 'ended'
    engine.ended = name === 'ended'
    engine.emit(name, undefined)
    const state = name === 'waiting' ? 'buffering' : name === 'pause' ? 'paused' : name
    expect(events).toEqual([state, 'ready'])
    expect(player.getState()).toBe('ready')
    player.dispose()
  })

  it('ignores stale playback events after pause, failure and replacement, but follows native controls', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/movie' }, engine)
    await player.load()
    const events: string[] = []
    for (const name of ['playing', 'waiting', 'pause'] as const)
      player.on(name, () => events.push(name))
    engine.isPlaying = true
    engine.emit('playing', undefined)
    engine.emit('pause', undefined)
    expect(player.getState()).toBe('playing')
    player.pause()
    engine.emit('pause', undefined)
    engine.emit('playing', undefined)
    engine.emit('waiting', undefined)
    expect(player.getState()).toBe('paused')
    engine.emit('error', new GVideoError('NETWORK_ERROR', 'offline'))
    engine.emit('pause', undefined)
    expect(player.getState()).toBe('error')
    player.setSource('/replacement')
    engine.isPlaying = true
    engine.emit('playing', undefined)
    engine.emit('waiting', undefined)
    expect(player.getState()).toBe('idle')
    expect(events).toEqual(['playing', 'pause'])
    player.dispose()
  })

  it.each([true, false])('captures autoplay %s at the beginning of a load', async (autoplay) => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/movie', autoplay }, engine)
    const loading = player.load()
    player.setAutoplay(!autoplay)
    await loading
    expect(engine.playCalls).toBe(Number(autoplay))
    await player.load()
    expect(engine.playCalls).toBe(1)
    player.dispose()
  })

  it('shares autoplay with a play requested by the ready listener', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/movie', autoplay: true }, engine)
    let play: Promise<void> | undefined
    player.on('statechange', (state) => {
      if (state === 'ready') play = player.play()
    })
    await player.load()
    await play
    expect(engine.playCalls).toBe(1)
    player.dispose()
  })

  it('rejects autoplay with the original fatal error from a ready listener', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/movie', autoplay: true }, engine)
    const fatal = new GVideoError('DECODE_FAILED', 'Damaged video')
    const errors = vi.fn()
    player.on('error', errors)
    player.on('statechange', (state) => {
      if (state === 'ready') engine.emit('error', fatal)
    })
    await expect(player.load()).rejects.toBe(fatal)
    expect(errors).toHaveBeenCalledExactlyOnceWith(fatal)
    expect(engine.playCalls).toBe(0)
    expect(player.getState()).toBe('error')
    player.dispose()
  })

  it('keeps a queued fatal error between ready and autoplay', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/movie', autoplay: true }, engine)
    const fatal = new GVideoError('DECODE_FAILED', 'Bad video')
    player.on('statechange', (state) => {
      if (state === 'ready') queueMicrotask(() => engine.emit('error', fatal))
    })
    await expect(player.load()).rejects.toBe(fatal)
    expect(engine.playCalls).toBe(0)
    player.dispose()
  })

  it('samples first frame availability and stalls independently from startup and seeks', async () => {
    let now = 100
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now)
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/movie' }, engine)
    try {
      vi.spyOn(engine, 'load').mockImplementationOnce(async () => {
        now += 4
        engine.emit('loadeddata', undefined)
        now += 5
      })
      await player.play()
      engine.emit('waiting', undefined)
      now += 6
      engine.emit('playing', undefined)
      engine.emit('loadeddata', undefined)
      engine.emit('seeking', { currentTime: 2, duration: 20 })
      engine.emit('waiting', undefined)
      engine.emit('seeked', { currentTime: 2, duration: 20 })
      engine.emit('playing', undefined)
      engine.emit('waiting', undefined)
      now += 7
      player.pause()
      now += 100
      expect(player.getPlaybackDiagnostics()).toMatchObject({
        readyMs: 9, firstPlayMs: 15, firstFrameMs: 4, stallCount: 1, stallDurationMs: 7,
      })
      player.unload()
      engine.emit('loadeddata', undefined)
      expect(player.getPlaybackDiagnostics()).toBeUndefined()
    } finally {
      clock.mockRestore()
      player.dispose()
    }
  })

  it('continues to the backup after a fatal ready listener without losing autoplay', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/bad', fallbackSources: ['/good'], autoplay: true }, engine)
    const errors = vi.fn()
    player.on('error', errors)
    player.on('statechange', (state) => {
      if (state === 'ready' && player.getSource()?.url === '/bad')
        engine.emit('error', new GVideoError('DECODE_FAILED', 'Damaged video'))
    })
    await player.load()
    expect(player.getPlaybackDiagnostics()?.fallbacks).toMatchObject([{ fromIndex: 0, toIndex: 1, errorCode: 'DECODE_FAILED' }])
    expect(player.getSource()?.url).toBe('/good')
    expect(engine.playCalls).toBe(1)
    expect(errors).not.toHaveBeenCalled()
    player.dispose()
  })

  it.each(['load', 'next', 'previous'] as const)('rejects superseded %s during autoplay while explicit play settles silently', async (method) => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ autoplay: true }, engine)
    player.setPlaylist([{ source: '/one' }, { source: '/two' }], { startIndex: method === 'previous' ? 1 : 0 })
    const started = holdEngine()
    const held = holdEngine()
    vi.spyOn(engine, 'play').mockImplementationOnce(() => {
      started.complete()
      return held.pending
    })
    const request = method === 'load' ? player.load() : player[method]({ autoplay: true })
    await started.pending
    const play = player.play()
    player.setSource('/replacement')
    await expect(request).rejects.toMatchObject({ code: 'LOAD_ABORTED' })
    await expect(play).resolves.toBeUndefined()
    held.fail(new Error('late rejection'))
    expect(player.getState()).toBe('idle')
    player.dispose()
  })

  it('finishes cleanup after a failed detach and retries only the failure', () => {
    const engine = new FakeVideoEngine()
    const detach = vi.fn().mockImplementationOnce(() => { throw new Error('detach') })
    const next = vi.fn()
    vi.spyOn(engine, 'on').mockReturnValueOnce(detach).mockReturnValueOnce(next)
    const player = new VideoPlayer({ source: '/movie' }, engine)
    expect(() => player.dispose()).toThrow('detach')
    expect(player.getSource()).toBeUndefined()
    expect(engine.disposeCalls).toBe(1)
    expect(next).toHaveBeenCalledOnce()
    player.dispose()
    expect(detach).toHaveBeenCalledTimes(2)
    expect(next).toHaveBeenCalledOnce()
    expect(engine.disposeCalls).toBe(1)
  })

  it('does not commit ready after a fatal event between engine completion and load commit', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/movie' }, engine)
    const failure = new GVideoError('DECODE_FAILED', 'Invalid frame')
    const states = vi.fn()
    player.on('statechange', states)
    vi.spyOn(engine, 'load').mockImplementationOnce(async () => {
      queueMicrotask(() => queueMicrotask(() => queueMicrotask(() => engine.emit('error', failure))))
    })
    await expect(player.load()).rejects.toBe(failure)
    expect(states.mock.calls.flat()).toEqual(['loading', 'error'])
    player.dispose()
  })

  it.each(['pause', 'stop', 'setSource'] as const)('settles the original play on %s while the backup loads', async (command) => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/primary', fallbackSources: ['/backup'] }, engine)
    await player.load()
    const held = holdEngine()
    const play = vi.spyOn(engine, 'play').mockReturnValueOnce(holdEngine().pending)
    vi.spyOn(engine, 'load').mockReturnValueOnce(held.pending)
    const pending = player.play()
    await Promise.resolve()
    engine.emit('error', new GVideoError('NETWORK_ERROR', 'offline'))
    await Promise.resolve()
    expect(player.getSource()?.url).toBe('/backup')
    if (command === 'setSource') player.setSource('/next')
    else player[command]()
    await expect(pending).resolves.toBeUndefined()
    held.complete()
    if (command === 'pause') await vi.waitFor(() => expect(player.getState()).toBe('ready'))
    expect(play).toHaveBeenCalledOnce()
    player.dispose()
  })

  it('keeps a fatal error during position recovery and never plays the failed backup', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/primary', fallbackSources: ['/backup'] }, engine)
    await player.load()
    const errors = vi.fn()
    player.on('error', errors)
    engine.currentTime = 12
    engine.emit('timeupdate', { currentTime: 12, duration: 120 })
    const play = vi.spyOn(engine, 'play').mockReturnValueOnce(holdEngine().pending)
    const fatal = new GVideoError('DECODE_FAILED', 'Bad backup')
    vi.spyOn(engine, 'seek').mockImplementationOnce(async () => { engine.emit('error', fatal) })
    const pending = player.play()
    await Promise.resolve()
    engine.emit('error', new GVideoError('NETWORK_ERROR', 'offline'))
    await expect(pending).rejects.toBe(fatal)
    expect(errors).toHaveBeenCalledExactlyOnceWith(fatal)
    expect(play).toHaveBeenCalledOnce()
    expect(player.getState()).toBe('error')
    player.dispose()
  })

  it.each(['load', 'seek', 'fastSeek', 'setAdaptiveQuality'] as const)('settles %s on replacement before the engine returns', async (method) => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/old' }, engine)
    const errors = vi.fn()
    player.on('error', errors)
    await player.load()
    const held = holdEngine()
    const start = vi.spyOn(engine, method).mockReturnValueOnce(held.pending)
    const pending = method === 'setAdaptiveQuality' ? player.setAdaptiveQuality('720p') : method === 'load' ? player.load() : player[method](10)
    await Promise.resolve()
    expect(start).toHaveBeenCalledOnce()
    player.setSource('/replacement')
    await expect(pending).rejects.toMatchObject({ name: 'GVideoError', code: 'LOAD_ABORTED' })
    await player.load()
    if (method === 'seek' || method === 'setAdaptiveQuality') held.complete()
    else held.fail(new Error('stale vendor failure'))
    await Promise.resolve()
    expect(player.getState()).toBe('ready')
    expect(errors).not.toHaveBeenCalled()
    player.dispose()
  })

  it.each(['pause', 'stop', 'setSource'] as const)('silently settles coalesced playback on %s', async (command) => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/old' }, engine)
    const errors = vi.fn()
    player.on('error', errors)
    await player.load()
    const held = holdEngine()
    const play = vi.spyOn(engine, 'play').mockReturnValueOnce(held.pending)
    const pending = Promise.all([player.play(), player.play()])
    await Promise.resolve()
    expect(play).toHaveBeenCalledOnce()
    if (command === 'setSource') player.setSource('/next')
    else player[command]()
    await expect(pending).resolves.toEqual([undefined, undefined])
    await player.play()
    held.fail(new Error('stale play failure'))
    await Promise.resolve()
    expect(play).toHaveBeenCalledTimes(2)
    expect(errors).not.toHaveBeenCalled()
    player.dispose()
  })

  it('keeps position and quality independent and preserves the terminal engine error', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/movie' }, engine)
    await player.load()
    vi.spyOn(engine, 'seek').mockReturnValue(holdEngine().pending)
    vi.spyOn(engine, 'fastSeek').mockReturnValue(holdEngine().pending)
    vi.spyOn(engine, 'setAdaptiveQuality').mockReturnValue(holdEngine().pending)
    const seek = player.seek(5)
    const quality = player.setAdaptiveQuality('720p')
    const latestSeek = player.fastSeek(10)
    const latestQuality = player.setAdaptiveQuality('auto')
    await expect(seek).rejects.toMatchObject({ code: 'SEEK_ABORTED' })
    await expect(quality).rejects.toMatchObject({ code: 'LOAD_ABORTED' })
    const fatal = new GVideoError('NETWORK_ERROR', 'Offline')
    engine.emit('error', fatal)
    await expect(latestSeek).rejects.toBe(fatal)
    await expect(latestQuality).rejects.toBe(fatal)
    player.dispose()
  })

  it('rejects a pending load on disposal and never starts a new quality operation', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/movie' }, engine)
    const select = vi.spyOn(engine, 'setAdaptiveQuality').mockReturnValue(holdEngine().pending)
    vi.spyOn(engine, 'load').mockReturnValue(holdEngine().pending)
    const load = player.load()
    await Promise.resolve()
    const quality = player.setAdaptiveQuality('720p')
    player.dispose()
    await expect(load).rejects.toMatchObject({ code: 'LOAD_ABORTED' })
    await expect(quality).rejects.toMatchObject({ code: 'ENGINE_ERROR' })
    await expect(player.setAdaptiveQuality('auto')).rejects.toMatchObject({ code: 'ENGINE_ERROR' })
    expect(select).toHaveBeenCalledOnce()
  })

  it.each(['load', 'play'] as const)('permits an immediate retry inside a failed %s listener', async (method) => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/movie' }, engine)
    const failure = new GVideoError('NETWORK_ERROR', 'Offline')
    const start = vi.spyOn(engine, method).mockRejectedValueOnce(failure)
    let retry: Promise<void> | undefined
    player.once('error', () => { retry = player.play() })
    await expect(player.play()).rejects.toBe(failure)
    expect(retry).toBeDefined()
    await retry
    expect(start).toHaveBeenCalledTimes(2)
    expect(engine.isPlaying).toBe(true)
    player.dispose()
  })

  it('keeps the original error when a fatal playback event is the only engine response', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/movie' }, engine)
    await player.load()
    const errors = vi.fn()
    player.on('error', errors)
    vi.spyOn(engine, 'play').mockReturnValue(holdEngine().pending)
    const playback = player.play()
    await Promise.resolve()
    const fatal = new GVideoError('DECODE_FAILED', 'Bad source')
    engine.emit('error', fatal)
    await expect(playback).rejects.toBe(fatal)
    expect(errors).toHaveBeenCalledExactlyOnceWith(fatal)
    player.dispose()
  })

  it('cancels a quality change started while a failed candidate was loading', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/primary', fallbackSources: ['/backup'] }, engine)
    const held = holdEngine()
    vi.spyOn(engine, 'load').mockReturnValueOnce(held.pending)
    vi.spyOn(engine, 'setAdaptiveQuality').mockReturnValueOnce(holdEngine().pending)
    const load = player.load()
    await Promise.resolve()
    const selection = player.setAdaptiveQuality('720p')
    held.fail(new GVideoError('NETWORK_ERROR', 'primary unreachable'))
    await expect(selection).rejects.toMatchObject({ code: 'LOAD_ABORTED' })
    await load
    await player.setAdaptiveQuality('auto')
    expect(player.getSource()?.url).toBe('/backup')
    player.dispose()
  })

  it('advances to the backup on a load error event without waiting for a rejected promise', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/primary', fallbackSources: ['/backup'] }, engine)
    const errors = vi.fn()
    player.on('error', errors)
    vi.spyOn(engine, 'load').mockImplementationOnce(() => {
      engine.emit('error', new GVideoError('NETWORK_ERROR', 'primary unreachable'))
      return holdEngine().pending
    })
    await player.load()
    expect(player.getSource()?.url).toBe('/backup')
    expect(errors).not.toHaveBeenCalled()
    player.dispose()
  })

  it('does not publish an old error after a state listener replaces the source', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/movie' }, engine)
    const failure = new GVideoError('DECODE_FAILED', 'Bad source')
    vi.spyOn(engine, 'load').mockRejectedValueOnce(failure)
    const errors = vi.fn()
    player.on('error', errors)
    player.on('statechange', state => {
      if (state === 'error') player.setSource('/new')
    })
    await expect(player.load()).rejects.toBe(failure)
    expect(errors).not.toHaveBeenCalled()
    expect(player.getSource()?.url).toBe('/new')
    player.dispose()
  })

  it('lets a fallback complete the original play even when the failed engine hangs', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/primary', fallbackSources: ['/backup'] }, engine)
    await player.load()
    const play = vi.spyOn(engine, 'play').mockReturnValueOnce(holdEngine().pending)
    const pending = player.play()
    await Promise.resolve()
    engine.emit('error', new GVideoError('DECODE_FAILED', 'Bad source'))
    await pending
    expect(play).toHaveBeenCalledTimes(2)
    expect(player.getSource()?.url).toBe('/backup')
    player.dispose()
  })
})
