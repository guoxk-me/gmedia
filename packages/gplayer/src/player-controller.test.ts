import type { AudioPlaylistTrack, AudioSourceInput } from '@guoxk/gaudio'
import type { VideoPlaylistTrack, VideoSourceInput } from '@guoxk/gvideo'
import { AudioPlayer } from '@guoxk/gaudio'
import { VideoPlayer } from '@guoxk/gvideo'
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import { PlayerController } from './index'

// AI modified: settle player commands in a controlled order without timers.
function holdCommand() {
  let complete!: () => void
  const promise = new Promise<void>((resolve) => {
    complete = resolve
  })
  return { promise, complete }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('player controller', () => {
  it('retains source and playlist types for both players without a DOM', async () => {
    const audio = new AudioPlayer()
    const video = new VideoPlayer()
    const music = new PlayerController(audio)
    const movie = new PlayerController(video)
    expectTypeOf(music).toEqualTypeOf<PlayerController<AudioSourceInput, AudioPlaylistTrack>>()
    expectTypeOf(movie).toEqualTypeOf<PlayerController<VideoSourceInput, VideoPlaylistTrack>>()
    music.setSource('/song.mp3')
    movie.setSource({ url: '/clip.mp4', crossOrigin: 'anonymous' })
    expect(music.getSnapshot()).toMatchObject({ sourceUrl: '/song.mp3', isMuted: false })
    expect(movie.getSnapshot()).toMatchObject({ sourceUrl: '/clip.mp4', isMuted: true })
    music.setPlaylist([{ source: '/first' }, { source: '/second' }], { startIndex: 1 })
    movie.setPlaylist([{ source: '/video', fallbackSources: ['/backup'] }])
    expect(music.getSnapshot()).toMatchObject({ playlistIndex: 1, sourceUrl: '/second' })
    expect(movie.getSnapshot()).toMatchObject({ playlistIndex: 0, sourceUrl: '/video' })
    expect(await music.next()).toBe(false)
    expect(await movie.previous()).toBe(false)
    music.setPlaylist([])
    expect(music.getSnapshot()).toMatchObject({ hasSource: false, playlistIndex: -1 })
    music.dispose()
    movie.dispose()
    await audio.dispose()
    video.dispose()
  })

  it('delivers stable immutable snapshots, including changes without engine events', async () => {
    const player = new AudioPlayer({ volume: 0.6 })
    const controls = new PlayerController(player)
    const initial = controls.getSnapshot()
    const onChange = vi.fn()
    const unsubscribe = controls.subscribe(onChange)
    controls.setVolume(0.6)
    expect(onChange).toHaveBeenCalledExactlyOnceWith(initial)
    expect(controls.getSnapshot()).toBe(initial)
    expect(Object.isFrozen(initial)).toBe(true)
    controls.setLoop(true)
    controls.setMuted(true)
    controls.setPlaybackRate(1.5)
    controls.setVolume(0.2)
    expect(onChange).toHaveBeenCalledTimes(5)
    expect(controls.getSnapshot()).toMatchObject({ isLooping: true, isMuted: true, playbackRate: 1.5, volume: 0.2 })
    expect(initial.volume).toBe(0.6)
    unsubscribe()
    player.setVolume(0.8)
    controls.refresh()
    expect(controls.getSnapshot().volume).toBe(0.8)
    expect(onChange).toHaveBeenCalledTimes(5)
    controls.dispose()
    await player.dispose()
  })

  it('keeps terminal errors on the failed source and clears them on replacement', async () => {
    const player = new VideoPlayer()
    const controls = new PlayerController(player)
    await expect(controls.load()).rejects.toMatchObject({ code: 'SOURCE_UNAVAILABLE' })
    expect(controls.getSnapshot()).toMatchObject({ state: 'error', error: { code: 'SOURCE_UNAVAILABLE' } })
    controls.setSource('/replacement')
    expect(controls.getSnapshot()).toMatchObject({ state: 'idle', error: undefined })
    controls.dispose()
    player.dispose()
  })

  it('does not count disjoint buffered ranges and rejects invalid relative seeks', async () => {
    const player = new VideoPlayer()
    const seek = vi.spyOn(player, 'seek').mockResolvedValue()
    const duration = vi.spyOn(player, 'getDuration').mockReturnValue(Infinity)
    const position = vi.spyOn(player, 'getCurrentTime').mockReturnValue(10)
    vi.spyOn(player, 'getBufferedRanges').mockReturnValue([{ start: 0, end: 12 }, { start: 18, end: 20 }])
    const controls = new PlayerController(player)
    expect(controls.getSnapshot()).toMatchObject({ progress: 0, bufferedProgress: 0 })
    await expect(controls.seekToProgress(0.2)).rejects.toThrow(RangeError)
    duration.mockReturnValue(20)
    controls.refresh()
    expect(controls.getSnapshot()).toMatchObject({ progress: 0.5, bufferedProgress: 0.6 })
    for (const fraction of [NaN, -1, 1.1])
      await expect(controls.seekToProgress(fraction)).rejects.toThrow(RangeError)
    expect(seek).not.toHaveBeenCalled()
    await controls.seekToProgress(0.75)
    expect(seek).toHaveBeenCalledExactlyOnceWith(15)
    position.mockReturnValue(25)
    controls.refresh()
    expect(controls.getSnapshot()).toMatchObject({ progress: 1, bufferedProgress: 0 })
    controls.dispose()
    player.dispose()
  })

  it('pauses pending playback and never restores a stale intent or source', async () => {
    const player = new VideoPlayer({ source: '/one' })
    const first = holdCommand()
    const second = holdCommand()
    const play = vi.spyOn(player, 'play').mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const pause = vi.spyOn(player, 'pause')
    const controls = new PlayerController(player)
    const starting = controls.togglePlay()
    await controls.togglePlay()
    expect(pause).toHaveBeenCalledOnce()
    controls.setSource('/two')
    const restarting = controls.togglePlay()
    first.complete()
    await starting
    await controls.togglePlay()
    expect(pause).toHaveBeenCalledTimes(2)
    expect(play).toHaveBeenCalledTimes(2)
    second.complete()
    await restarting
    expect(controls.getSnapshot().sourceUrl).toBe('/two')
    controls.stop()
    controls.dispose()
    player.dispose()
  })

  it('isolates subscriber failures and skips stale snapshots after a nested update', () => {
    const player = new VideoPlayer()
    const controls = new PlayerController(player)
    const reportError = vi.fn()
    vi.stubGlobal('reportError', reportError)
    const failure = new Error('render failed')
    expect(() => controls.subscribe(() => {
      throw failure
    })).toThrow(failure)
    const volumes: number[] = []
    controls.subscribe(({ volume }) => {
      if (volume === 0.5)
        controls.setVolume(0.2)
      if (volume === 0.2)
        throw failure
    })
    controls.subscribe(({ volume }) => volumes.push(volume))
    controls.setVolume(0.5)
    expect(volumes).toEqual([1, 0.2])
    expect(reportError).toHaveBeenCalledExactlyOnceWith(failure)
    controls.dispose()
    player.dispose()
  })

  it('releases earlier event subscriptions when attaching fails', () => {
    const player = new VideoPlayer()
    const detach = vi.fn()
    const failure = new Error('cannot subscribe')
    vi.spyOn(player, 'on').mockReturnValueOnce(detach).mockImplementationOnce(() => {
      throw failure
    })
    expect(() => new PlayerController(player)).toThrow(failure)
    expect(detach).toHaveBeenCalledOnce()
    player.dispose()
  })

  it('skips listeners removed by an earlier subscriber during a change', () => {
    const player = new VideoPlayer()
    const controls = new PlayerController(player)
    const record = vi.fn()
    let unsubscribe: () => void
    controls.subscribe(({ isLooping }) => {
      if (isLooping)
        unsubscribe()
    })
    unsubscribe = controls.subscribe(record)
    controls.setLoop(true)
    expect(record).toHaveBeenCalledOnce()
    controls.dispose()
    player.dispose()
  })

  it('keeps the player and other listeners alive after detaching during a command', async () => {
    const player = new AudioPlayer()
    const onError = vi.fn()
    player.on('error', onError)
    const pending = holdCommand()
    vi.spyOn(player, 'setAdaptiveQuality').mockReturnValue(pending.promise)
    const controls = new PlayerController(player)
    const changed = vi.fn()
    controls.subscribe(changed)
    const selection = controls.setAdaptiveQuality('auto')
    controls.dispose()
    controls.dispose()
    pending.complete()
    await selection
    await expect(player.load()).rejects.toMatchObject({ code: 'SOURCE_UNAVAILABLE' })
    expect(onError).toHaveBeenCalledOnce()
    expect(changed).toHaveBeenCalledOnce()
    expect(controls.getSnapshot().state).toBe('idle')
    expect(() => controls.pause()).toThrow(/disposed/)
    await expect(controls.play()).rejects.toThrow(/disposed/)
    await player.dispose()
  })
})
