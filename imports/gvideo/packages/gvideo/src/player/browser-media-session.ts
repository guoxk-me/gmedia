import type { VideoPlayer } from './video-player'
import type { PlaybackState, VideoMediaSessionOptions } from './video-player-options'

const sessionOwners = new WeakMap<MediaSession, BrowserMediaSession>()

/** Connects a single opted-in player to the document's shared system controls. */
export class BrowserMediaSession {
  private readonly session = globalThis.navigator?.mediaSession
  private readonly actions: MediaSessionAction[] = []

  constructor(private readonly player: VideoPlayer, private readonly options: VideoMediaSessionOptions) {
    if (!this.session) return
    // AI modified: an older player's teardown must never clear a newer player's controls.
    sessionOwners.get(this.session)?.dispose()
    sessionOwners.set(this.session, this)

    const step = options.seekOffset ?? 10
    const seekBy = (offset: number) => player.seek(Math.max(0, player.getCurrentTime() + offset))
    const handlers = {
      play: () => player.play(),
      pause: () => player.pause(),
      stop: () => player.stop(),
      nexttrack: () => player.next({ autoplay: true }),
      previoustrack: () => player.previous({ autoplay: true }),
      seekforward: (details: MediaSessionActionDetails) => seekBy(details.seekOffset ?? step),
      seekbackward: (details: MediaSessionActionDetails) => seekBy(-(details.seekOffset ?? step)),
      seekto: (details: MediaSessionActionDetails) => {
        if (details.seekTime !== undefined) return details.fastSeek ? player.fastSeek(details.seekTime) : player.seek(details.seekTime)
      },
    } satisfies Partial<Record<MediaSessionAction, MediaSessionActionHandler>>
    for (const action of Object.keys(handlers) as (keyof typeof handlers)[]) {
      try {
        this.session.setActionHandler(action, details => {
          // OS controls have no promise consumer. Player playback errors remain observable via events.
          void Promise.resolve(handlers[action](details)).catch(() => {})
        })
        this.actions.push(action)
      } catch {
        // Browsers may implement only a subset of media key actions.
      }
    }
    this.setMetadata()
  }

  setMetadata(metadata = this.options.metadata): void {
    const session = this.session
    if (!session || sessionOwners.get(session) !== this) return
    try {
      session.metadata = metadata && typeof MediaMetadata !== 'undefined' ? new MediaMetadata(metadata) : null
    } catch {
      session.metadata = null
    }
  }

  setState(state: PlaybackState): void {
    const session = this.session
    if (!session || sessionOwners.get(session) !== this) return
    session.playbackState = state === 'playing' ? 'playing' : state === 'paused' || state === 'ended' ? 'paused' : 'none'
    this.updatePosition(state)
  }

  updatePosition(state = this.player.getState()): void {
    const session = this.session
    if (!session || sessionOwners.get(session) !== this || !session.setPositionState) return
    const duration = this.player.getDuration()
    try {
      if (state === 'idle' || state === 'loading' || state === 'error' || !Number.isFinite(duration) || duration <= 0) {
        session.setPositionState()
        return
      }
      const position = Math.min(duration, Math.max(0, this.player.getCurrentTime()))
      session.setPositionState({ duration, position, playbackRate: this.player.getPlaybackRate() })
    } catch {
      // A browser may reject a transient position during a native source switch.
    }
  }

  dispose(): void {
    const session = this.session
    if (!session || sessionOwners.get(session) !== this) return
    for (const action of this.actions) session.setActionHandler(action, null)
    this.setState('idle')
    session.metadata = null
    sessionOwners.delete(session)
  }
}
