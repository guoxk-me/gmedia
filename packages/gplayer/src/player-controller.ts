import type { PlaybackTarget, PlayerSnapshot } from './playback-target.js'
import { playbackEvents } from './playback-target.js'

type Subscriber = (snapshot: PlayerSnapshot) => void

/** Framework-independent controls for a caller-owned audio or video player. */
export class PlayerController<Source, Track> {
  private readonly detachListeners: Array<() => void> = []
  private readonly subscribers = new Set<Subscriber>()
  private snapshot: PlayerSnapshot
  private isDisposed = false
  private pendingPlay?: symbol

  constructor(private readonly player: PlaybackTarget<Source, Track>) {
    this.snapshot = Object.freeze(this.readSnapshot())
    const update = () => this.refresh()
    try {
      for (const event of playbackEvents)
        this.detachListeners.push(player.on(event, update))
      this.detachListeners.push(player.on('error', error => this.publish(error)))
    }
    catch (error) {
      this.dispose()
      throw error
    }
  }

  /** Stable until a field changes. Remains readable after detachment. */
  getSnapshot(): PlayerSnapshot {
    return this.snapshot
  }

  /** Immediately deliver the current snapshot, then only distinct updates. */
  subscribe(listener: Subscriber): () => void {
    this.requireActive()
    const notify: Subscriber = snapshot => listener(snapshot)
    this.subscribers.add(notify)
    try {
      notify(this.snapshot)
    }
    catch (error) {
      this.subscribers.delete(notify)
      throw error
    }
    return () => {
      this.subscribers.delete(notify)
    }
  }

  /** Re-read a silent change made directly on the underlying player. */
  refresh(): void {
    if (!this.isDisposed)
      this.publish(this.snapshot.error)
  }

  setSource(source: Source): void {
    this.requireActive()
    this.pendingPlay = undefined
    this.player.setSource(source)
    this.refresh()
  }

  setPlaylist(tracks: readonly Track[], options?: { startIndex?: number }): void {
    this.requireActive()
    this.pendingPlay = undefined
    this.player.setPlaylist(tracks, options)
    this.refresh()
  }

  next(options?: { autoplay?: boolean }): Promise<boolean> {
    return this.run(() => this.player.next(options))
  }

  previous(options?: { autoplay?: boolean }): Promise<boolean> {
    return this.run(() => this.player.previous(options))
  }

  load(): Promise<void> {
    return this.run(() => {
      this.pendingPlay = undefined
      return this.player.load()
    })
  }

  async play(): Promise<void> {
    this.requireActive()
    // AI modified: a second toggle during startup pauses the outstanding play intent.
    const intent = Symbol('play')
    this.pendingPlay = intent
    try {
      await this.player.play()
    }
    finally {
      if (this.pendingPlay === intent)
        this.pendingPlay = undefined
      this.refresh()
    }
  }

  async togglePlay(): Promise<void> {
    this.requireActive()
    if (this.pendingPlay || !this.player.isPaused())
      this.pause()
    else
      await this.play()
  }

  pause(): void {
    this.requireActive()
    this.pendingPlay = undefined
    this.player.pause()
    this.refresh()
  }

  stop(): void {
    this.requireActive()
    this.pendingPlay = undefined
    this.player.stop()
    this.refresh()
  }

  seek(seconds: number): Promise<void> {
    return this.run(() => this.player.seek(seconds))
  }

  /** Seek by a fraction of a known, finite timeline. */
  async seekToProgress(progress: number): Promise<void> {
    this.requireActive()
    if (!Number.isFinite(progress) || progress < 0 || progress > 1)
      throw new RangeError('Progress must be between 0 and 1')
    const duration = this.player.getDuration()
    if (!Number.isFinite(duration) || duration <= 0)
      throw new RangeError('Seeking by progress requires a known duration')
    await this.seek(duration * progress)
  }

  setVolume(volume: number): void {
    this.requireActive()
    this.player.setVolume(volume)
    this.refresh()
  }

  setMuted(isMuted: boolean): void {
    this.requireActive()
    this.player.setMuted(isMuted)
    this.refresh()
  }

  setLoop(isLooping: boolean): void {
    this.requireActive()
    this.player.setLoop(isLooping)
    this.refresh()
  }

  setPlaybackRate(rate: number): void {
    this.requireActive()
    this.player.setPlaybackRate(rate)
    this.refresh()
  }

  setAdaptiveQuality(variantId: string): Promise<void> {
    return this.run(() => this.player.setAdaptiveQuality(variantId))
  }

  /** Detach only this controller. The caller still owns playback and disposal. */
  dispose(): void {
    if (this.isDisposed)
      return
    this.isDisposed = true
    this.subscribers.clear()
    for (const detach of this.detachListeners)
      detach()
    this.detachListeners.length = 0
  }

  private requireActive(): void {
    if (this.isDisposed)
      throw new Error('PlayerController has been disposed')
  }

  private async run<Outcome>(command: () => Promise<Outcome>): Promise<Outcome> {
    this.requireActive()
    try {
      return await command()
    }
    finally {
      this.refresh()
    }
  }

  private readSnapshot(error?: PlayerSnapshot['error']): PlayerSnapshot {
    const player = this.player
    const state = player.getState()
    const source = player.getSource()
    const currentTime = player.getCurrentTime()
    const duration = player.getDuration()
    const hasDuration = Number.isFinite(duration) && duration > 0
    // AI modified: a later buffered island must not paint over a gap ahead of the playhead.
    const buffered = player.getBufferedRanges().find(range => range.start <= currentTime && currentTime <= range.end)
    return {
      state,
      hasSource: source !== undefined,
      sourceUrl: source?.url,
      playlistIndex: player.getPlaylistIndex(),
      currentTime,
      duration,
      progress: hasDuration ? Math.min(1, Math.max(0, currentTime / duration)) : 0,
      bufferedProgress: hasDuration && buffered ? Math.min(1, buffered.end / duration) : 0,
      isPaused: player.isPaused(),
      isSeeking: player.isSeeking(),
      volume: player.getVolume(),
      isMuted: player.isMuted(),
      isLooping: player.isLooping(),
      playbackRate: player.getPlaybackRate(),
      adaptiveQuality: player.getAdaptiveQualitySelection(),
      error: state === 'error' ? error : undefined,
    }
  }

  private publish(error?: PlayerSnapshot['error']): void {
    if (this.isDisposed)
      return
    const next = this.readSnapshot(error)
    const keys = Object.keys(next) as Array<keyof PlayerSnapshot>
    if (keys.every(key => Object.is(this.snapshot[key], next[key])))
      return
    // AI modified: automatic playlist navigation can supersede a still pending play command.
    if (next.playlistIndex !== this.snapshot.playlistIndex)
      this.pendingPlay = undefined
    this.snapshot = Object.freeze(next)
    for (const notify of [...this.subscribers]) {
      // AI modified: a nested command may have already delivered a newer snapshot to siblings.
      if (this.snapshot !== next)
        break
      if (!this.subscribers.has(notify))
        continue
      try {
        notify(next)
      }
      catch (error) {
        // AI modified: UI listener failures must not abort video playback or sibling updates.
        try {
          if (typeof globalThis.reportError === 'function') {
            globalThis.reportError(error)
            continue
          }
        }
        catch {
          // A faulty host reporter must not block the remaining subscribers.
        }
        console.error(error)
      }
    }
  }
}
