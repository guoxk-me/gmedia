import { afterEach, describe, expect, it, vi } from 'vitest'
import { FakeVideoElement } from '../test-support/fake-media'
import { FakeVideoEngine } from '../test-support/fake-video-engine'
import { VideoPlayer } from './video-player'

afterEach(() => vi.unstubAllGlobals())

describe('native video controls', () => {
  it('selects only current subtitle/caption tracks and reattaches the poster when the video changes', () => {
    const video = Object.assign(new FakeVideoElement(), {
      poster: '',
      textTracks: [
        { kind: 'subtitles', mode: 'hidden' },
        { kind: 'metadata', mode: 'hidden' },
        { kind: 'captions', mode: 'disabled' },
      ],
    })
    const engine = new FakeVideoEngine()
    engine.element = video.asVideoElement()
    const player = new VideoPlayer({ poster: '/cover.jpg' }, engine)
    const tracks = player.getTextTracks()
    expect(video.poster).toBe('/cover.jpg')
    expect(tracks).toEqual([video.textTracks[0], video.textTracks[2]])
    player.selectTextTrack(tracks[1])
    expect(video.textTracks.map(track => track.mode)).toEqual(['disabled', 'hidden', 'showing'])
    player.selectTextTrack(null)
    expect(video.textTracks.map(track => track.mode)).toEqual(['disabled', 'hidden', 'disabled'])
    const replacement = Object.assign(new FakeVideoElement(), { poster: '', textTracks: [] })
    engine.element = replacement.asVideoElement()
    engine.emit('loadstart', undefined)
    expect(replacement.poster).toBe('/cover.jpg')
    expect(() => player.selectTextTrack(tracks[0])).toThrow(RangeError)
    const remove = vi.spyOn(replacement, 'removeAttribute')
    player.setPoster('')
    expect(remove).toHaveBeenCalledWith('poster')
    expect(player.getPoster()).toBe('')
    player.dispose()
  })

  it('checks PiP support and only exits a PiP window owned by this player', async () => {
    const owner = {
      pictureInPictureEnabled: true,
      pictureInPictureElement: null as HTMLVideoElement | null,
      exitPictureInPicture: vi.fn(async () => {}),
    }
    const window = { width: 160, height: 90 }
    const video = Object.assign(new FakeVideoElement(), {
      ownerDocument: owner, disablePictureInPicture: false, requestPictureInPicture: vi.fn(async () => window),
    })
    const engine = new FakeVideoEngine()
    engine.element = video.asVideoElement()
    const player = new VideoPlayer({}, engine)
    expect(player.canPictureInPicture()).toBe(true)
    await expect(player.requestPictureInPicture()).resolves.toBe(window)
    owner.pictureInPictureElement = new FakeVideoElement().asVideoElement()
    await player.exitPictureInPicture()
    expect(owner.exitPictureInPicture).not.toHaveBeenCalled()
    owner.pictureInPictureElement = video.asVideoElement()
    await player.exitPictureInPicture()
    expect(owner.exitPictureInPicture).toHaveBeenCalledOnce()
    video.disablePictureInPicture = true
    expect(player.canPictureInPicture()).toBe(false)
    await expect(player.requestPictureInPicture()).rejects.toMatchObject({ code: 'ENGINE_ERROR' })
    player.dispose()
  })
})

describe('system media controls', () => {
  it('isolates rejected system updates while loading and switching sources', async () => {
    const session = { playbackState: 'none', setActionHandler: vi.fn() }
    vi.stubGlobal('navigator', { mediaSession: session })
    const engine = new FakeVideoEngine()
    const player = new VideoPlayer({ mediaSession: true, source: '/first' }, engine)
    const states = vi.fn()
    player.on('statechange', states)
    for (const key of ['metadata', 'playbackState']) {
      Object.defineProperty(session, key, { configurable: true, set() { throw new Error('System busy') } })
    }
    await player.load()
    expect(states).toHaveBeenLastCalledWith('ready')
    vi.spyOn(engine, 'play').mockReturnValue(new Promise(() => {}))
    const play = player.play()
    await Promise.resolve()
    player.setSource('/next')
    await play
    expect(states).toHaveBeenLastCalledWith('idle')
    for (const key of ['metadata', 'playbackState']) Object.defineProperty(session, key, { writable: true, value: null })
    player.dispose()
  })

  it('keeps the current owner when a paused play request starts late', async () => {
    const session = { playbackState: 'none', setActionHandler: vi.fn() }
    vi.stubGlobal('navigator', { mediaSession: session })
    const owner = new FakeVideoEngine()
    const first = new VideoPlayer({ mediaSession: true, source: '/first' }, owner)
    await first.play()
    owner.emit('playing', undefined)
    session.setActionHandler.mockClear()
    const engine = new FakeVideoEngine()
    const second = new VideoPlayer({ mediaSession: true, source: '/second' }, engine)
    await second.load()
    let resume!: () => void
    const held = new Promise<void>((resolve) => { resume = resolve })
    vi.spyOn(engine, 'play').mockImplementationOnce(async () => {
      await held
      engine.isPlaying = true
      engine.emit('playing', undefined)
    })
    const play = second.play()
    await Promise.resolve()
    second.pause()
    await play
    resume()
    await held
    await Promise.resolve()
    expect(second.isPaused()).toBe(true)
    expect(second.getState()).not.toBe('playing')
    expect(session.setActionHandler).not.toHaveBeenCalled()
    second.dispose()
    first.dispose()
  })

  it('waits for confirmed playback and restores the previous video position after a retried handoff', async () => {
    const failure = new Error('Cannot restore playback state')
    const session = {
      playbackState: 'none',
      setPositionState: vi.fn(),
      setActionHandler: vi.fn(),
    }
    vi.stubGlobal('navigator', { mediaSession: session })
    const firstEngine = new FakeVideoEngine()
    const first = new VideoPlayer({ mediaSession: true, source: '/first' }, firstEngine)
    await first.play()
    firstEngine.emit('playing', undefined)
    session.setActionHandler.mockClear()
    const secondEngine = new FakeVideoEngine()
    const second = new VideoPlayer({ mediaSession: true, source: '/second' }, secondEngine)
    await second.load()
    secondEngine.emit('playing', undefined)
    expect(session.playbackState).toBe('playing')
    expect(session.setActionHandler).not.toHaveBeenCalled()
    await second.play()
    secondEngine.emit('playing', undefined)
    firstEngine.currentTime = 42
    firstEngine.emit('timeupdate', { currentTime: 42, duration: 120 })
    expect(session.setPositionState).toHaveBeenLastCalledWith({ duration: 120, position: 0, playbackRate: 1 })
    Object.defineProperty(session, 'playbackState', {
      configurable: true,
      set() { throw failure },
    })
    expect(() => second.dispose()).toThrow(failure)
    Object.defineProperty(session, 'playbackState', { writable: true, value: 'none' })
    second.dispose()
    expect(secondEngine.disposeCalls).toBe(1)
    expect(session.playbackState).toBe('playing')
    expect(session.setPositionState).toHaveBeenLastCalledWith({ duration: 120, position: 42, playbackRate: 1 })
    first.dispose()
  })

  it('registers only opted-in players, handles media keys and preserves a newer owner on disposal', async () => {
    const handlers = new Map<MediaSessionAction, MediaSessionActionHandler | null>()
    const session = {
      playbackState: 'none',
      metadata: null as MediaMetadataInit | null,
      setPositionState: vi.fn(),
      setActionHandler: (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => handlers.set(action, handler),
    }
    vi.stubGlobal('navigator', { mediaSession: session })
    vi.stubGlobal('MediaMetadata', class {
      constructor(metadata: MediaMetadataInit) { Object.assign(this, metadata) }
    })
    const inactive = new VideoPlayer({}, new FakeVideoEngine())
    expect(handlers.size).toBe(0)
    const first = new VideoPlayer({ mediaSession: true }, new FakeVideoEngine())
    const engine = new FakeVideoEngine()
    const second = new VideoPlayer({ mediaSession: { metadata: { title: 'Default' }, seekOffset: 5 } }, engine)
    second.setPlaylist([{ source: '/first', metadata: { title: 'Episode one' } }, { source: '/second' }])
    expect(session.metadata).toMatchObject({ title: 'Episode one' })
    first.dispose()
    inactive.dispose()
    handlers.get('play')?.({ action: 'play' })
    await vi.waitFor(() => expect(engine.playCalls).toBe(1))
    engine.emit('playing', undefined)
    expect(session.playbackState).toBe('playing')
    handlers.get('seekforward')?.({ action: 'seekforward' })
    expect(engine.currentTime).toBe(5)
    handlers.get('seekto')?.({ action: 'seekto', seekTime: 25, fastSeek: true })
    expect(engine.fastSeekCalls).toEqual([25])
    engine.emit('timeupdate', { currentTime: 25, duration: 120 })
    expect(session.setPositionState).toHaveBeenCalledWith({ duration: 120, position: 25, playbackRate: 1 })
    handlers.get('nexttrack')?.({ action: 'nexttrack' })
    await vi.waitFor(() => expect(engine.playCalls).toBe(2))
    expect(session.metadata).toMatchObject({ title: 'Default' })
    second.dispose()
    expect(session.playbackState).toBe('none')
    expect(session.metadata).toBeNull()
    expect([...handlers.values()].every(handler => handler === null)).toBe(true)
  })
})
