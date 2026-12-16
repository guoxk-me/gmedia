import type { AudioPlayerEvents, AudioPlaylistTrack, AudioSourceInput } from '@guoxk/gaudio'
import type { VideoPlayerEvents, VideoPlaylistTrack, VideoSourceInput } from '@guoxk/gvideo'
import type { PlaybackTarget, PlayerSnapshot } from './index'
import type { playbackEvents } from './playback-target'
import { AudioPlayer, GAudioError } from '@guoxk/gaudio'
import { GVideoError, VideoPlayer } from '@guoxk/gvideo'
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
  it('supports targets that predate diagnostics', async () => {
    const player = new AudioPlayer()
    Object.defineProperty(player, 'getPlaybackDiagnostics', { value: undefined })
    const controls = new PlayerController(player)
    expect(controls.getPlaybackDiagnostics()).toBeUndefined()
    controls.dispose()
    expect(() => controls.getPlaybackDiagnostics()).toThrow('disposed')
    await player.dispose()
  })

  // AI modified: replay each race against both bundled players so their shared behavior cannot drift.
  describe.each([
    { kind: 'audio', Player: AudioPlayer },
    { kind: 'video', Player: VideoPlayer },
  ])('$kind snapshot contract', ({ Player }) => {
    it('reads diagnostics on demand without invalidating the subscribed snapshot', async () => {
      const player = new Player()
      const read = vi.spyOn(player, 'getPlaybackDiagnostics')
      const controls = new PlayerController<string, { source: string }>(player)
      const notify = vi.fn()
      controls.subscribe(notify)
      await expect(controls.load()).rejects.toMatchObject({ code: 'SOURCE_UNAVAILABLE' })
      const snapshot = controls.getSnapshot()
      expect(read).not.toHaveBeenCalled()
      expect(controls.getPlaybackDiagnostics()?.lastErrorCode).toBe('SOURCE_UNAVAILABLE')
      expect(read).toHaveBeenCalledOnce()
      expect(controls.getSnapshot()).toBe(snapshot)
      expect(notify).toHaveBeenCalledTimes(2)
      controls.setSource('/new')
      expect(controls.getPlaybackDiagnostics()).toBeUndefined()
      controls.dispose()
      await player.dispose()
    })

    it('lets an error subscriber retry synchronously while the original play is rejecting', async () => {
      const player = new Player()
      const controls = new PlayerController<string, { source: string }>(player)
      const pause = vi.spyOn(player, 'pause')
      const play = vi.spyOn(player, 'play')
      const held = holdCommand()
      let retry: Promise<void> | undefined
      let failure: Error | undefined
      controls.subscribe((snapshot) => {
        if (!snapshot.error || failure)
          return
        failure = snapshot.error
        play.mockReturnValueOnce(held.promise)
        retry = controls.togglePlay()
      })
      await expect(controls.play()).rejects.toMatchObject({ code: 'SOURCE_UNAVAILABLE' })
      expect(failure).toBe(controls.getSnapshot().error)
      expect(play).toHaveBeenCalledTimes(2)
      expect(pause).not.toHaveBeenCalled()
      // The old rejection and a settings update cannot cancel the new play intent.
      controls.setVolume(0.4)
      await controls.togglePlay()
      expect(pause).toHaveBeenCalledOnce()
      held.complete()
      await retry
      controls.dispose()
      await player.dispose()
    })

    it('coalesces refreshes during error dispatch into the original failure snapshot', async () => {
      const player = new Player()
      const target: PlaybackTarget<string, { source: string }> = player
      const controls = new PlayerController(target)
      const snapshots: PlayerSnapshot[] = []
      controls.subscribe(snapshot => snapshots.push(snapshot))
      target.on('statechange', () => controls.refresh())
      const failure: unknown = await controls.load().catch((error: unknown) => error)
      expect(snapshots.map(snapshot => snapshot.state)).toEqual(['idle', 'error'])
      expect(snapshots[1].error).toBe(failure)
      controls.dispose()
      await player.dispose()
    })

    it.each(['source', 'playlist'])('lets a subscriber play the new %s at the same index while the old load is pending', async (selection) => {
      const player = new Player()
      const controls = new PlayerController<string, { source: string }>(player)
      const select = (url: string) => {
        if (selection === 'playlist')
          controls.setPlaylist([{ source: url }])
        else
          controls.setSource(url)
      }
      select('/old')
      let replacement: Promise<void> | undefined
      controls.subscribe((snapshot) => {
        if (snapshot.state === 'idle' && snapshot.sourceUrl === '/new')
          replacement = controls.togglePlay()
      })
      const loading = controls.play()
      const play = vi.spyOn(player, 'play').mockResolvedValue(undefined)
      const pause = vi.spyOn(player, 'pause')
      select('/new')
      await expect(loading).rejects.toMatchObject({ code: 'LOAD_ABORTED' })
      await replacement
      expect(play).toHaveBeenCalledOnce()
      expect(pause).not.toHaveBeenCalled()
      controls.dispose()
      await player.dispose()
    })

    it('keeps the newest source when a getter changes selection during refresh', async () => {
      const player = new Player({ source: '/old' })
      const controls = new PlayerController<string, { source: string }>(player)
      const urls: Array<string | undefined> = []
      controls.subscribe(snapshot => urls.push(snapshot.sourceUrl))
      vi.spyOn(player, 'getDuration').mockImplementationOnce(() => {
        controls.setSource('/new')
        return 90
      })
      controls.refresh()
      expect(urls).toEqual(['/old', '/new'])
      expect(controls.getSnapshot()).toMatchObject({ sourceUrl: '/new', duration: player.getDuration() })
      controls.dispose()
      await player.dispose()
    })

    it('retains the last snapshot if a query detaches the controller', async () => {
      const player = new Player()
      const controls = new PlayerController<string, { source: string }>(player)
      const previous = controls.getSnapshot()
      vi.spyOn(player, 'getDuration').mockImplementationOnce(() => {
        controls.dispose()
        return 90
      })
      controls.refresh()
      expect(controls.getSnapshot()).toBe(previous)
      await player.dispose()
    })

    it.each(['source', 'playlist'])('reflects a committed %s even if teardown throws', async (selection) => {
      const player = new Player({ source: '/old' })
      const controls = new PlayerController<string, { source: string }>(player)
      const changed = vi.fn()
      controls.subscribe(changed)
      const failure = new Error('Failed to release previous source')
      if (selection === 'source') {
        const select = player.setSource.bind(player)
        vi.spyOn(player, 'setSource').mockImplementationOnce(() => {
          select('/new')
          throw failure
        })
        expect(() => controls.setSource('/new')).toThrow(failure)
      }
      else {
        const select = player.setPlaylist.bind(player)
        vi.spyOn(player, 'setPlaylist').mockImplementationOnce(() => {
          select([{ source: '/new' }])
          throw failure
        })
        expect(() => controls.setPlaylist([{ source: '/new' }])).toThrow(failure)
      }
      expect(changed).toHaveBeenCalledTimes(2)
      expect(controls.getSnapshot()).toMatchObject({ sourceUrl: '/new', playlistIndex: player.getPlaylistIndex() })
      controls.dispose()
      await player.dispose()
    })

    it('refreshes the actual position and buffered range after a far seek falls short', async () => {
      const player = new Player()
      const position = vi.spyOn(player, 'getCurrentTime').mockReturnValue(5)
      vi.spyOn(player, 'getDuration').mockReturnValue(300)
      vi.spyOn(player, 'getBufferedRanges').mockReturnValue([{ start: 0, end: 12 }, { start: 270, end: 300 }])
      const failure = Object.assign(new Error('Seek fell short'), { code: 'SOURCE_UNAVAILABLE' })
      const seek = vi.spyOn(player, 'seek').mockImplementationOnce(async () => {
        // AI modified: sequential media may snap to the buffered edge without another timeupdate.
        position.mockReturnValue(12)
        throw failure
      })
      const controls = new PlayerController<string, { source: string }>(player)
      await expect(controls.seekToProgress(0.8)).rejects.toBe(failure)
      expect(seek).toHaveBeenCalledExactlyOnceWith(240)
      expect(controls.getSnapshot()).toMatchObject({ currentTime: 12, progress: 0.04, bufferedProgress: 0.04, isSeeking: false })
      controls.dispose()
      await player.dispose()
    })

    it('retains the command failure if reading the failed engine also throws', async () => {
      const player = new Player()
      const controls = new PlayerController<string, { source: string }>(player)
      const failure = new Error('Seek rejected')
      vi.spyOn(player, 'seek').mockRejectedValueOnce(failure)
      vi.spyOn(player, 'getDuration').mockImplementationOnce(() => {
        throw new Error('Timeline released')
      })
      await expect(controls.seek(2)).rejects.toBe(failure)
      controls.dispose()
      await player.dispose()
    })

    it('skips buffer queries for unknown timelines and keeps derived progress finite', async () => {
      const player = new Player()
      const ranges = vi.spyOn(player, 'getBufferedRanges')
      const duration = vi.spyOn(player, 'getDuration').mockReturnValue(Infinity)
      const controls = new PlayerController<string, { source: string }>(player)
      expect(ranges).not.toHaveBeenCalled()
      duration.mockReturnValue(100)
      vi.spyOn(player, 'getCurrentTime').mockReturnValue(Number.NaN)
      controls.refresh()
      expect(controls.getSnapshot()).toMatchObject({ progress: 0, bufferedProgress: 0 })
      expect(ranges).not.toHaveBeenCalled()
      controls.dispose()
      await player.dispose()
    })

    it('delivers a new subscription once during dispatch and invalidates the order on removal', async () => {
      const player = new Player()
      const controls = new PlayerController<string, { source: string }>(player)
      const late = vi.fn()
      let unsubscribe: (() => void) | undefined
      controls.subscribe((snapshot) => {
        if (snapshot.isLooping && !unsubscribe)
          unsubscribe = controls.subscribe(late)
      })
      controls.setLoop(true)
      expect(late).toHaveBeenCalledExactlyOnceWith(controls.getSnapshot())
      controls.setLoop(false)
      expect(late).toHaveBeenCalledTimes(2)
      unsubscribe?.()
      controls.setLoop(true)
      expect(late).toHaveBeenCalledTimes(2)
      controls.dispose()
      await player.dispose()
    })

    it('preserves pause, seek and duration changes at the same playback position', async () => {
      const player = new Player({ source: '/track' })
      const handlers = vi.spyOn(player, 'on')
      const paused = vi.spyOn(player, 'isPaused').mockReturnValue(true)
      const seeking = vi.spyOn(player, 'isSeeking').mockReturnValue(false)
      const duration = vi.spyOn(player, 'getDuration').mockReturnValue(Number.NaN)
      const controls = new PlayerController<string, { source: string }>(player)
      const tick = handlers.mock.calls.find(([event]) => event === 'timeupdate')?.[1]
      if (!tick)
        throw new Error('Missing timeupdate listener')
      const changed = vi.fn()
      controls.subscribe(changed)
      const clock = { currentTime: 0, duration: Number.NaN }
      tick(clock)
      expect(changed).toHaveBeenCalledOnce()
      paused.mockReturnValue(false)
      tick(clock)
      expect(controls.getSnapshot().isPaused).toBe(false)
      seeking.mockReturnValue(true)
      tick(clock)
      expect(controls.getSnapshot().isSeeking).toBe(true)
      duration.mockReturnValue(120)
      tick(clock)
      expect(controls.getSnapshot().duration).toBe(120)
      tick(clock)
      expect(changed).toHaveBeenCalledTimes(4)
      controls.dispose()
      await player.dispose()
    })

    it('uses fresh timing and buffer ranges without polling unrelated settings on every tick', async () => {
      const player = new Player({ source: '/track' })
      const handlers = vi.spyOn(player, 'on')
      const position = vi.spyOn(player, 'getCurrentTime').mockReturnValue(0)
      vi.spyOn(player, 'getDuration').mockReturnValue(100)
      const ranges = vi.spyOn(player, 'getBufferedRanges').mockReturnValue([{ start: 0, end: 10 }, { start: 25, end: 40 }])
      const controls = new PlayerController<string, { source: string }>(player)
      const tick = handlers.mock.calls.find(([event]) => event === 'timeupdate')?.[1]
      if (!tick)
        throw new Error('Missing timeupdate listener')
      const volume = vi.spyOn(player, 'getVolume')
      const quality = vi.spyOn(player, 'getAdaptiveQualitySelection')
      const muted = vi.spyOn(player, 'isMuted')
      const loop = vi.spyOn(player, 'isLooping')
      const rate = vi.spyOn(player, 'getPlaybackRate')
      const changed = vi.fn()
      controls.subscribe(changed)
      const stale = { currentTime: 99, duration: 200 }
      for (let second = 1; second <= 30; second++) {
        position.mockReturnValue(second)
        tick(stale)
        const current = controls.getSnapshot()
        tick(stale)
        expect(controls.getSnapshot()).toBe(current)
        expect(current.progress).toBe(second / 100)
        expect(current.bufferedProgress).toBe(second <= 10 ? 0.1 : second < 25 ? 0 : 0.4)
      }
      expect(changed).toHaveBeenCalledTimes(31)
      // AI modified: stale progress events still require fresh ranges but no audio or quality polling.
      const progress = handlers.mock.calls.find(([event]) => event === 'bufferupdate')?.[1]
      if (!progress)
        throw new Error('Missing bufferupdate listener')
      ranges.mockReturnValue([{ start: 25, end: 50 }])
      progress({ ranges: [] })
      expect(controls.getSnapshot().bufferedProgress).toBe(0.5)
      progress({ ranges: [] })
      expect(changed).toHaveBeenCalledTimes(32)
      for (const readSetting of [volume, quality, muted, loop, rate])
        expect(readSetting).not.toHaveBeenCalled()
      ranges.mockReturnValue([{ start: 0, end: 55 }])
      tick(stale)
      expect(controls.getSnapshot().bufferedProgress).toBe(0.55)
      player.setSource('/next')
      volume.mockReturnValue(0.4)
      tick(stale)
      expect(controls.getSnapshot()).toMatchObject({ sourceUrl: '/next', volume: 0.4 })
      const rateChange = handlers.mock.calls.find(([event]) => event === 'ratechange')?.[1]
      rate.mockReturnValue(1.5)
      rateChange?.({ playbackRate: 1.5 })
      tick(stale)
      expect(controls.getSnapshot().playbackRate).toBe(1.5)
      volume.mockReturnValue(0.2)
      controls.refresh()
      expect(controls.getSnapshot().volume).toBe(0.2)
      controls.dispose()
      await player.dispose()
    })
  })

  it('retries only unsuccessful unsubscriptions without disposing the target', () => {
    const player = new VideoPlayer()
    const failure = new Error('Listener still attached')
    const detach = vi.fn().mockImplementationOnce(() => {
      throw failure
    })
    const next = vi.fn()
    vi.spyOn(player, 'on').mockReturnValueOnce(detach).mockReturnValueOnce(next)
    const controller = new PlayerController(player)
    expect(() => controller.dispose()).toThrow(failure)
    expect(next).toHaveBeenCalledOnce()
    controller.dispose()
    controller.dispose()
    expect(detach).toHaveBeenCalledTimes(2)
    expect(next).toHaveBeenCalledOnce()
    player.setSource('/still-owned')
    player.dispose()
  })

  it('keeps the subscription failure when rolling back also fails', () => {
    const player = new VideoPlayer()
    vi.spyOn(player, 'on').mockReturnValueOnce(() => {
      throw new Error('detach')
    }).mockImplementationOnce(() => {
      throw new Error('attach')
    })
    expect(() => new PlayerController(player)).toThrow('attach')
    player.dispose()
  })

  it('checks every subscribed event and shared control against both public SDK declarations', () => {
    // AI modified: metadata and manifests include media-specific fields. Other snapshot events must match.
    type SharedEvents = Exclude<typeof playbackEvents[number], 'loadedmetadata' | 'manifestloaded'>
    expectTypeOf<Pick<AudioPlayerEvents, SharedEvents>>().toEqualTypeOf<Pick<VideoPlayerEvents, SharedEvents>>()
    expectTypeOf<VideoPlayerEvents['loadedmetadata']>().toMatchTypeOf<AudioPlayerEvents['loadedmetadata']>()
    type SharedControls = 'getPlaybackDiagnostics' | 'load' | 'play' | 'pause' | 'stop' | 'seek' | 'setVolume' | 'setMuted' | 'setLoop' | 'setPlaybackRate'
    expectTypeOf<Pick<AudioPlayer, SharedControls>>().toEqualTypeOf<Pick<VideoPlayer, SharedControls>>()
    expectTypeOf<Pick<AudioPlayer, SharedControls>>().toEqualTypeOf<Pick<PlayerController<string, { source: string }>, SharedControls>>()
    expectTypeOf<AudioPlayer['dispose']>().returns.toEqualTypeOf<Promise<void>>()
    expectTypeOf<VideoPlayer['dispose']>().returns.toEqualTypeOf<void>()
  })

  it('keeps quality commands and adaptive event fields compatible across both SDKs', () => {
    type CommonEvents = 'adaptivechange' | 'variantchange' | 'segmentloadstart' | 'segmentloaded' | 'streamerror'
    expectTypeOf<Pick<AudioPlayerEvents, CommonEvents>>().toEqualTypeOf<Pick<VideoPlayerEvents, CommonEvents>>()
    expectTypeOf<VideoPlayerEvents['manifestloaded']>().toMatchTypeOf<AudioPlayerEvents['manifestloaded']>()
    expectTypeOf<AudioPlayer['setAdaptiveQuality']>().toEqualTypeOf<VideoPlayer['setAdaptiveQuality']>()
    expectTypeOf<PlayerSnapshot['adaptiveQuality']>().toEqualTypeOf<ReturnType<AudioPlayer['getAdaptiveQualitySelection']>>()
  })

  it('retains source and playlist types for both players without a DOM', async () => {
    const audio = new AudioPlayer()
    const video = new VideoPlayer()
    const music = new PlayerController(audio)
    const movie = new PlayerController(video)
    expectTypeOf(music).toEqualTypeOf<PlayerController<AudioSourceInput, AudioPlaylistTrack>>()
    expectTypeOf(movie).toEqualTypeOf<PlayerController<VideoSourceInput, VideoPlaylistTrack>>()
    expectTypeOf(audio.getState()).toEqualTypeOf<PlayerSnapshot['state']>()
    expectTypeOf(video.getState()).toEqualTypeOf<PlayerSnapshot['state']>()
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

  it.each([
    { kind: 'audio', Player: AudioPlayer, Failure: GAudioError },
    { kind: 'video', Player: VideoPlayer, Failure: GVideoError },
  ])('publishes one complete snapshot per $kind failure and clears it on replacement', async ({ Player, Failure }) => {
    const player = new Player()
    const controls = new PlayerController<string, { source: string }>(player)
    const snapshots: PlayerSnapshot[] = []
    controls.subscribe(snapshot => snapshots.push(snapshot))
    for (let attempt = 1; attempt <= 2; attempt++) {
      const failure: unknown = await controls.load().catch((error: unknown) => error)
      expect(failure).toBeInstanceOf(Failure)
      expect(failure).toMatchObject({ code: 'SOURCE_UNAVAILABLE' })
      expect(snapshots).toHaveLength(attempt + 1)
      expect(snapshots[attempt]?.state).toBe('error')
      expect(snapshots[attempt]?.error).toBe(failure)
    }
    controls.setSource('/replacement')
    expect(snapshots).toHaveLength(4)
    expect(snapshots.at(-1)).toMatchObject({ state: 'idle', sourceUrl: '/replacement', error: undefined })
    controls.dispose()
    await player.dispose()
  })

  it('still observes a failed state when an earlier video listener interrupts error delivery', async () => {
    const player = new VideoPlayer()
    const interruption = new Error('interrupted')
    player.on('error', () => {
      throw interruption
    })
    const controls = new PlayerController(player)
    const changed = vi.fn()
    controls.subscribe(changed)
    await expect(player.load()).rejects.toBe(interruption)
    expect(controls.getSnapshot()).toMatchObject({ state: 'error', error: undefined })
    expect(changed).toHaveBeenCalledTimes(2)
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

  it.each([
    { kind: 'audio', Player: AudioPlayer },
    { kind: 'video', Player: VideoPlayer },
  ])('cancels autoplay during a pending $kind controller load', async ({ Player }) => {
    const player = new Player({ source: '/movie', autoplay: true })
    const controls = new PlayerController<string, { source: string }>(player)
    const held = holdCommand()
    vi.spyOn(player, 'load').mockReturnValueOnce(held.promise)
    const play = vi.spyOn(player, 'play').mockResolvedValue(undefined)
    const pause = vi.spyOn(player, 'pause')
    const loading = controls.load()
    player.setAutoplay(false)
    await controls.togglePlay()
    expect(pause).toHaveBeenCalledOnce()
    expect(play).not.toHaveBeenCalled()
    held.complete()
    await loading
    await controls.togglePlay()
    expect(play).toHaveBeenCalledOnce()
    controls.dispose()
    await player.dispose()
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

  it('retains the active play intent after a rejected playlist replacement', async () => {
    const player = new VideoPlayer({ source: '/current' })
    const controls = new PlayerController(player)
    const held = holdCommand()
    const play = vi.spyOn(player, 'play').mockReturnValueOnce(held.promise).mockResolvedValue(undefined)
    const pause = vi.spyOn(player, 'pause')
    const starting = controls.play()
    expect(() => controls.setPlaylist([{ source: '/invalid' }], { startIndex: 2 })).toThrow(RangeError)
    await controls.togglePlay()
    expect(play).toHaveBeenCalledOnce()
    expect(pause).toHaveBeenCalledOnce()
    held.complete()
    await starting
    controls.dispose()
    player.dispose()
  })

  it('preserves pending playback when navigation reaches the playlist boundary', async () => {
    const player = new VideoPlayer()
    const controls = new PlayerController(player)
    controls.setPlaylist([{ source: '/only' }])
    const held = holdCommand()
    const play = vi.spyOn(player, 'play').mockReturnValueOnce(held.promise)
    const pause = vi.spyOn(player, 'pause')
    const starting = controls.play()
    expect(await controls.next({ autoplay: true })).toBe(false)
    await controls.togglePlay()
    expect(play).toHaveBeenCalledOnce()
    expect(pause).toHaveBeenCalledOnce()
    held.complete()
    await starting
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

  it('releases duplicate subscriptions independently and tolerates cleanup after disposal', () => {
    const player = new VideoPlayer()
    const controls = new PlayerController(player)
    const record = vi.fn()
    const first = controls.subscribe(record)
    const second = controls.subscribe(record)
    expect(record).toHaveBeenCalledTimes(2)
    first()
    first()
    controls.setLoop(true)
    expect(record).toHaveBeenCalledTimes(3)
    controls.dispose()
    second()
    player.setLoop(false)
    expect(record).toHaveBeenCalledTimes(3)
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
