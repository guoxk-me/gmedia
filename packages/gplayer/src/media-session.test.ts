import { AudioPlayer } from '@guoxk/gaudio'
import { VideoPlayer } from '@guoxk/gvideo'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PlayerController } from './index'

function installMediaSession() {
  const handlers = new Map<MediaSessionAction, MediaSessionActionHandler>()
  const session = {
    metadata: null as MediaMetadataInit | null,
    playbackState: 'none',
    setPositionState: vi.fn(),
    setActionHandler(action: MediaSessionAction, handler: MediaSessionActionHandler | null) {
      if (handler)
        handlers.set(action, handler)
      else
        handlers.delete(action)
    },
  }
  vi.stubGlobal('navigator', { mediaSession: session })
  vi.stubGlobal('MediaMetadata', class {
    constructor(metadata: MediaMetadataInit) {
      Object.assign(this, metadata)
    }
  })
  return { session, handlers }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

// AI modified: exercise the independently bundled SDKs, which cannot rely on a shared module instance.
describe('system controls across audio and video', () => {
  it.each([
    { kind: 'audio', First: AudioPlayer, Second: VideoPlayer },
    { kind: 'video', First: VideoPlayer, Second: AudioPlayer },
  ])('keeps all keys when the older $kind player is disposed', async ({ First, Second }) => {
    const { handlers, session } = installMediaSession()
    const first = new First({ mediaSession: true })
    const previousPause = handlers.get('pause')
    const pause = vi.spyOn(first, 'pause')
    const second = new Second({ mediaSession: { metadata: { title: 'Current' } } })
    const currentKeys = new Map(handlers)
    expect(currentKeys.size).toBe(8)
    previousPause?.({ action: 'pause' })
    expect(pause).not.toHaveBeenCalled()
    await first.dispose()
    expect(handlers).toEqual(currentKeys)
    expect(session.metadata?.title).toBe('Current')
    await second.dispose()
    expect(handlers.size).toBe(0)
    expect(session.metadata).toBeNull()
  })

  it('keeps an activated audio owner and restores the latest video track when audio is released', async () => {
    const { handlers, session } = installMediaSession()
    const audio = new AudioPlayer({ mediaSession: { metadata: { title: 'Song' } } })
    audio.activateMediaSession()
    const video = new VideoPlayer({ mediaSession: true })
    const controls = new PlayerController(video)
    controls.setPlaylist([{ source: '/episode', metadata: { title: 'Episode' } }])
    expect(session.metadata?.title).toBe('Song')
    controls.dispose()
    await audio.dispose()
    expect(session.metadata?.title).toBe('Episode')
    const pause = vi.spyOn(video, 'pause')
    handlers.get('pause')?.({ action: 'pause' })
    expect(pause).toHaveBeenCalledOnce()
    video.dispose()
    expect(handlers.size).toBe(0)
  })

  it('restores inactive audio updates after a video owner is released', async () => {
    const { handlers, session } = installMediaSession()
    const audio = new AudioPlayer({ mediaSession: true })
    const video = new VideoPlayer({ mediaSession: { metadata: { title: 'Video' } } })
    audio.setMediaSessionMetadata({ title: 'Next song' })
    expect(session.metadata?.title).toBe('Video')
    video.dispose()
    expect(session.metadata?.title).toBe('Next song')
    const pause = vi.spyOn(audio, 'pause')
    handlers.get('pause')?.({ action: 'pause' })
    expect(pause).toHaveBeenCalledOnce()
    await audio.dispose()
    expect(handlers.size).toBe(0)
  })
})
