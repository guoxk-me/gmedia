import type { VideoPlayer } from './video-player'
import type { PlaybackState, VideoMediaSessionOptions } from './video-player-options'
import { MediaSessionRegistration } from '@guoxk/media-core'

/** Connects a single opted-in player to the document's shared system controls. */
export class BrowserMediaSession {
  private readonly session = globalThis.navigator?.mediaSession
  private readonly registration?: MediaSessionRegistration
  private metadata?: MediaMetadataInit

  constructor(private readonly player: VideoPlayer, private readonly options: VideoMediaSessionOptions) {
    if (!this.session) return
    this.metadata = options.metadata
    this.registration = new MediaSessionRegistration(this.session, () => this.restoreMediaSession())
    this.registration.register()
  }

  activate(): void {
    try {
      this.registration?.activate()
    } catch {
      // A rejected system presentation must not interrupt confirmed playback.
    }
  }

  private restoreMediaSession(): void {
    if (!this.session) return
    const player = this.player
    const step = this.options.seekOffset ?? 10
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
          // AI modified: the browser may retain a callback after another player takes ownership.
          if (!this.registration?.isOwner()) return
          // OS controls have no promise consumer. Player playback errors remain observable via events.
          void Promise.resolve(handlers[action](details)).catch(() => {})
        })
      } catch {
        // Browsers may implement only a subset of media key actions.
      }
    }
    // AI modified: handoff must surface a rejected presentation so the previous owner can be restored.
    this.writeMetadata(this.session)
    this.writeState(this.session, this.player.getState())
  }

  setMetadata(metadata = this.options.metadata): void {
    // AI modified: remember track changes while a different player owns the controls.
    this.metadata = metadata
    const session = this.session
    if (!session || !this.registration?.isOwner()) return
    try { this.writeMetadata(session) } catch { /* Optional system metadata must not prevent source changes. */ }
  }

  private writeMetadata(session: MediaSession): void {
    const metadata = this.metadata
    try {
      session.metadata = metadata && typeof MediaMetadata !== 'undefined' ? new MediaMetadata(metadata) : null
    } catch {
      session.metadata = null
    }
  }

  setState(state: PlaybackState): void {
    const session = this.session
    if (!session || !this.registration?.isOwner()) return
    try { this.writeState(session, state) } catch { /* Keep player events flowing if system controls fail. */ }
  }

  private writeState(session: MediaSession, state: PlaybackState): void {
    session.playbackState = state === 'playing' ? 'playing' : state === 'paused' || state === 'ended' ? 'paused' : 'none'
    this.updatePosition(state)
  }

  updatePosition(state = this.player.getState()): void {
    const session = this.session
    if (!session || !this.registration?.isOwner() || !session.setPositionState) return
    try {
      const duration = state === 'idle' || state === 'loading' || state === 'error' ? 0 : this.player.getDuration()
      if (!Number.isFinite(duration) || duration <= 0) {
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
    this.registration?.dispose()
  }
}
