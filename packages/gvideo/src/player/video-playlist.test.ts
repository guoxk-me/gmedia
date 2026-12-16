import { describe, expect, it, vi } from 'vitest'
import { GVideoError } from '../errors/errors'
import { FakeVideoEngine } from '../test-support/fake-video-engine'
import { VideoPlayer } from './video-player'

const networkError = new GVideoError('NETWORK_ERROR', 'Video request failed')

describe('source failover', () => {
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

  it('honors looping and a replacement selection inside an ended listener', async () => {
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ loop: true }, engine)
    player.setPlaylist([{ source: '/first' }, { source: '/second' }])
    await player.load()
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
