import { describe, expect, it, vi } from 'vitest'
import { GVideoError } from '../errors/errors'
import { BlobVideoSource } from '../source/blob-video-source'
import { FakeVideoEngine } from '../test-support/fake-video-engine'
import { VideoPlayer } from './video-player'

const networkError = new GVideoError('NETWORK_ERROR', 'Video request failed')

describe('source failover', () => {
  it.each([true, false])('uses the latest play intent before delayed media events, pause=%s', async (pause) => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/primary', fallbackSources: ['/backup'] }, engine)
    await player.play()
    if (pause) {
      engine.emit('playing', undefined)
      player.pause()
    }
    engine.emit('error', networkError)
    await vi.waitFor(() => expect(player.getState()).toBe('ready'))
    expect(player.getSource()?.url).toBe('/backup')
    expect(engine.playCalls).toBe(pause ? 1 : 2)
    player.dispose()
  })

  it('tries candidates in order, only reports the terminal failure and retries from the primary', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/a', fallbackSources: ['/b', '/c'] }, engine)
    const errors = vi.fn()
    player.on('error', errors)
    const failLoad = async () => {
      engine.emit('error', networkError)
      throw networkError
    }
    const load = vi.spyOn(engine, 'load').mockImplementationOnce(failLoad).mockImplementationOnce(failLoad)
    await player.play()
    expect(load.mock.calls.map(([source]) => source.url)).toEqual(['/a', '/b', '/c'])
    expect(errors).not.toHaveBeenCalled()
    expect(player.getSource()?.url).toBe('/c')
    expect(engine.playCalls).toBe(1)
    load.mockImplementation(failLoad)
    await expect(player.load()).rejects.toBe(networkError)
    expect(load.mock.calls.slice(3).map(([source]) => source.url)).toEqual(['/a', '/b', '/c'])
    expect(errors).toHaveBeenCalledExactlyOnceWith(networkError)
    expect(player.getState()).toBe('error')
    player.dispose()
  })

  it('does not seek a backup that fails while reporting its seekable ranges', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/primary', fallbackSources: ['/backup'] }, engine)
    const errors = vi.fn()
    player.on('error', errors)
    await player.play()
    engine.emit('timeupdate', { currentTime: 12, duration: 60 })
    const failure = new GVideoError('DECODE_FAILED', 'Bad backup')
    const seek = vi.spyOn(engine, 'seek').mockReturnValueOnce(new Promise<void>(() => {}))
    vi.spyOn(engine, 'getSeekableRanges').mockImplementationOnce(() => {
      engine.emit('error', failure)
      return [{ start: 0, end: 60 }]
    })
    engine.emit('error', new GVideoError('NETWORK_ERROR', 'Offline'))
    await vi.waitFor(() => expect(errors).toHaveBeenCalledExactlyOnceWith(failure))
    expect(player.getState()).toBe('error')
    expect(seek).not.toHaveBeenCalled()
    expect(engine.playCalls).toBe(1)
    player.dispose()
  })

  it.each(['PLAYBACK_BLOCKED', 'LOAD_ABORTED'] as const)('does not consume a backup on %s', async (code) => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/primary', fallbackSources: ['/backup'] }, engine)
    const failure = new GVideoError(code, 'Interrupted')
    const load = vi.spyOn(engine, 'load').mockRejectedValueOnce(failure)
    await expect(player.load()).rejects.toBe(failure)
    expect(load).toHaveBeenCalledOnce()
    expect(player.getSource()?.url).toBe('/primary')
    player.dispose()
  })

  it('resumes playing VOD at the last known seekable position after a fatal error', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/a', fallbackSources: ['/b'] }, engine)
    const errors = vi.fn()
    player.on('error', errors)
    await player.play()
    engine.emit('playing', undefined)
    engine.currentTime = 17
    engine.emit('timeupdate', { currentTime: 17, duration: 120 })
    engine.currentTime = 0
    engine.emit('error', networkError)
    await vi.waitFor(() => expect(engine.playCalls).toBe(2))
    expect(engine.currentTime).toBe(17)
    expect(player.getSource()?.url).toBe('/b')
    expect(errors).not.toHaveBeenCalled()
    engine.emit('error', networkError)
    expect(errors).toHaveBeenCalledExactlyOnceWith(networkError)
    player.dispose()
  })

  it.each(['seek', 'fastSeek'] as const)('honors a newer %s from a backup source ready listener', async (method) => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/a', fallbackSources: ['/b'] }, engine)
    await player.play()
    engine.emit('playing', undefined)
    engine.currentTime = 17
    engine.emit('timeupdate', { currentTime: 17, duration: 120 })
    let requested: Promise<void> | undefined
    player.on('statechange', (state) => {
      if (state === 'ready') requested = player[method](35)
    })
    engine.emit('error', networkError)
    await vi.waitFor(() => expect(engine.playCalls).toBe(2))
    expect(requested).toBeDefined()
    await requested
    expect(engine.currentTime).toBe(35)
    player.dispose()
  })

  it('completes the original play request when a fatal error precedes the first playing event', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/a', fallbackSources: ['/b'] }, engine)
    const errors = vi.fn()
    player.on('error', errors)
    const play = vi.spyOn(engine, 'play').mockImplementationOnce(async () => {
      engine.emit('error', networkError)
      throw networkError
    })
    await player.play()
    expect(play).toHaveBeenCalledTimes(2)
    expect(player.getSource()?.url).toBe('/b')
    expect(engine.isPlaying).toBe(true)
    expect(errors).not.toHaveBeenCalled()
    player.dispose()
  })

  it('keeps the saved position through a failed recovery seek and a user pause', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/a', fallbackSources: ['/b', '/c'] }, engine)
    const errors = vi.fn()
    player.on('error', errors)
    await player.play()
    engine.currentTime = 12
    engine.emit('timeupdate', { currentTime: 12, duration: 120 })
    engine.currentTime = 0
    vi.spyOn(engine, 'seek').mockImplementationOnce(() => {
      engine.emit('error', networkError)
      return new Promise<void>(() => {})
    })
    engine.emit('error', networkError)
    player.pause()
    await vi.waitFor(() => expect(engine.currentTime).toBe(12))
    expect(player.getSource()?.url).toBe('/c')
    expect(engine.playCalls).toBe(1)
    expect(errors).not.toHaveBeenCalled()
    player.dispose()
  })

  it('does not autoplay a recovered source if the user pauses during recovery', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/a', fallbackSources: ['/b'] }, engine)
    await player.play()
    engine.emit('playing', undefined)
    engine.emit('error', networkError)
    player.pause()
    await vi.waitFor(() => expect(player.getState()).toBe('ready'))
    expect(engine.playCalls).toBe(1)
    expect(player.getSource()?.url).toBe('/b')
    player.dispose()
  })

  it('recovers a stopped video from zero before the browser emits its seeked event', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/a', fallbackSources: ['/b'] }, engine)
    await player.play()
    engine.currentTime = 17
    engine.emit('timeupdate', { currentTime: 17, duration: 120 })
    player.stop()
    engine.emit('error', networkError)
    await vi.waitFor(() => expect(player.getState()).toBe('ready'))
    expect(engine.currentTime).toBe(0)
    expect(engine.playCalls).toBe(1)
    player.dispose()
  })

  it('cancels a pending fallback when the caller selects another source', async () => {
    let rejectPrimary!: (reason: Error) => void
    const engine = new FakeVideoEngine()
    const load = vi.spyOn(engine, 'load').mockImplementationOnce(() => new Promise((_, reject) => { rejectPrimary = reject }))
    const player = new VideoPlayer({ source: '/old', fallbackSources: ['/unused'] }, engine)
    const first = player.load()
    const cancelled = expect(first).rejects.toMatchObject({ code: 'LOAD_ABORTED' })
    await vi.waitFor(() => expect(load).toHaveBeenCalledOnce())
    player.setSource('/new')
    rejectPrimary(networkError)
    await player.load()
    await cancelled
    expect(load.mock.calls.map(([source]) => source.url)).toEqual(['/old', '/new'])
    expect(player.getState()).toBe('ready')
    player.dispose()
  })
})

describe('video playlist', () => {
  it('reports an automatic continuation cleanup failure once and permits retry', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({}, engine)
    player.setPlaylist([{ source: '/one' }, { source: '/two' }])
    await player.play()
    const cleanup = new Error('unload failed')
    vi.spyOn(engine, 'unload').mockImplementationOnce(() => { throw cleanup })
    const errors = vi.fn()
    player.on('error', errors)
    engine.ended = true
    engine.emit('ended', undefined)
    await Promise.resolve()
    expect(errors).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 'ENGINE_ERROR', cause: cleanup }))
    expect(player.getState()).toBe('error')
    expect(player.getPlaylistIndex()).toBe(1)
    engine.ended = false
    await player.play()
    expect(engine.loadedSources.map(source => source.url)).toEqual(['/one', '/two'])
    player.dispose()
  })

  it('never reports continuation failures twice or after another selection', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({}, engine)
    player.setPlaylist([{ source: '/one' }, { source: '/two' }, { source: '/three' }])
    await player.load()
    const errors = vi.fn()
    player.on('error', errors)
    vi.spyOn(engine, 'load').mockRejectedValueOnce(networkError)
    engine.ended = true
    engine.emit('ended', undefined)
    await vi.waitFor(() => expect(player.getState()).toBe('error'))
    expect(errors).toHaveBeenCalledExactlyOnceWith(networkError)
    await player.load()
    engine.emit('ended', undefined)
    player.setSource('/replacement')
    await player.load()
    expect(errors).toHaveBeenCalledOnce()
    expect(player.getState()).toBe('ready')
    player.dispose()
  })

  it('isolates playlist input and snapshots while preserving custom source ownership', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({}, engine)
    const local = new BlobVideoSource(new Blob(['video']))
    const source = { url: '/main', crossOrigin: 'anonymous' as const }
    const backup = { url: '/backup' }
    const metadata = { title: 'Original', artwork: [{ src: '/cover' }] }
    player.setPlaylist([{ source: local }, { source, fallbackSources: [backup, local], metadata }])
    source.url = '/changed'
    backup.url = '/changed'
    metadata.artwork[0].src = '/changed'
    const snapshot = player.getPlaylist()
    expect(snapshot[0].source).toBe(local)
    expect(snapshot[1].fallbackSources?.[1]).toBe(local)
    Object.assign(snapshot[1].source, { url: '/other' })
    Object.assign(snapshot[1].fallbackSources![0], { url: '/other' })
    snapshot[1].metadata!.title = 'Other'
    snapshot[1].metadata!.artwork![0].src = '/other'
    expect(player.getPlaylist()[1].metadata).toEqual({ title: 'Original', artwork: [{ src: '/cover' }] })
    const load = vi.spyOn(engine, 'load').mockRejectedValueOnce(networkError)
    await player.next()
    expect(load.mock.calls.map(([candidate]) => candidate.url)).toEqual(['/main', '/backup'])
    expect(load.mock.calls[0][0]).toMatchObject({ crossOrigin: 'anonymous' })
    player.dispose()
  })

  it('does not load a replacement selected by an idle listener during navigation', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({}, engine)
    player.setPlaylist([{ source: '/one' }, { source: '/two' }])
    await player.load()
    player.once('statechange', () => player.setSource('/replacement'))
    await expect(player.next({ autoplay: true })).rejects.toMatchObject({ code: 'LOAD_ABORTED' })
    expect(player.getSource()?.url).toBe('/replacement')
    expect(engine.loadedSources).toHaveLength(1)
    expect(engine.playCalls).toBe(0)
    player.dispose()
  })

  it('respects a pause requested during the idle transition to the next track', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({}, engine)
    player.setPlaylist([{ source: '/one' }, { source: '/two' }])
    await player.load()
    player.once('statechange', () => player.pause())
    await expect(player.next({ autoplay: true })).resolves.toBe(true)
    expect(player.getSource()?.url).toBe('/two')
    expect(engine.playCalls).toBe(0)
    player.dispose()
  })

  it('validates selection, uses track fallback, advances on ended and stops at the list bounds', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({}, engine)
    const tracks = [{ source: '/first' }, { source: '/second', fallbackSources: ['/second-backup'] }]
    player.setPlaylist(tracks, { startIndex: 1 })
    expect(() => player.setPlaylist(tracks, { startIndex: 2 })).toThrow(RangeError)
    expect(player.getPlaylistIndex()).toBe(1)
    expect(await player.next()).toBe(false)
    expect(await player.previous()).toBe(true)
    expect(await player.previous()).toBe(false)
    expect(engine.playCalls).toBe(0)
    vi.spyOn(engine, 'load').mockRejectedValueOnce(networkError)
    engine.ended = true
    engine.emit('ended', undefined)
    await vi.waitFor(() => expect(engine.playCalls).toBe(1))
    expect(player.getPlaylistIndex()).toBe(1)
    expect(player.getSource()?.url).toBe('/second-backup')
    engine.emit('ended', undefined)
    expect(player.getState()).toBe('ended')
    player.setPlaylist([])
    expect(player.getSource()).toBeUndefined()
    expect(player.getPlaylistIndex()).toBe(-1)
    player.dispose()
  })

  it('ignores an ended event queued before stop or delivered while the next source is loading', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({}, engine)
    player.setPlaylist([{ source: '/first' }, { source: '/second' }, { source: '/third' }])
    await player.play()
    player.stop()
    const ended = vi.fn()
    player.on('ended', ended)
    engine.emit('ended', undefined)
    expect(player.getPlaylistIndex()).toBe(0)
    expect(player.getState()).toBe('ready')
    const navigation = player.next()
    engine.ended = true
    engine.emit('ended', undefined)
    await navigation
    expect(player.getPlaylistIndex()).toBe(1)
    expect(ended).not.toHaveBeenCalled()
    player.dispose()
  })

  it('keeps a new selection made synchronously by a stop listener', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ source: '/first' }, engine)
    await player.play()
    player.once('pause', () => player.setSource('/replacement'))
    vi.spyOn(engine, 'stop').mockImplementationOnce(() => {
      engine.isPlaying = false
      engine.emit('pause', undefined)
    })
    player.stop()
    expect(player.getSource()?.url).toBe('/replacement')
    expect(player.getState()).toBe('idle')
    player.dispose()
  })

  it('honors looping and a replacement selection inside an ended listener', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ loop: true }, engine)
    player.setPlaylist([{ source: '/first' }, { source: '/second' }])
    await player.load()
    engine.ended = true
    engine.emit('ended', undefined)
    expect(player.getPlaylistIndex()).toBe(0)
    player.setLoop(false)
    player.once('ended', () => player.pause())
    engine.emit('ended', undefined)
    expect(player.getPlaylistIndex()).toBe(0)
    player.on('ended', () => player.setSource('/replacement'))
    engine.emit('ended', undefined)
    expect(player.getSource()?.url).toBe('/replacement')
    expect(player.getPlaylistIndex()).toBe(-1)
    expect(engine.loadedSources).toHaveLength(1)
    player.dispose()
  })
})
