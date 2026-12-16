import type { PlaybackDiagnostics, PlaybackTarget, PlayerSnapshot } from './playback-target.js'
import { playbackEvents } from './playback-target.js'

type Subscriber = (snapshot: PlayerSnapshot) => void

// AI modified: a host may keep the cleanup function long after its UI and controller detach.
function createUnsubscribe(remove: (() => void) | undefined): () => void {
  return () => {
    const detach = remove
    remove = undefined
    detach?.()
  }
}

/** Framework-independent controls for a caller-owned audio or video player. */
export class PlayerController<Source, Track> {
  private readonly detachListeners: Array<() => void> = []
  private readonly subscribers = new Map<Subscriber, () => void>()
  private dispatchOrder?: readonly Subscriber[]
  private readonly snapshotKeys: readonly (keyof PlayerSnapshot)[]
  private snapshot: PlayerSnapshot
  private target?: PlaybackTarget<Source, Track>
  private pendingPlay?: { playlistIndex: number }

  constructor(player: PlaybackTarget<Source, Track>) {
    this.target = player
    this.snapshot = Object.freeze(this.readSnapshot())
    this.snapshotKeys = Object.keys(this.snapshot) as (keyof PlayerSnapshot)[]
    const update = () => this.refresh()
    const updateTimeline = () => this.publish(this.snapshot.error, this.snapshot)
    try {
      for (const event of playbackEvents) {
        const listener = event === 'timeupdate' || event === 'bufferupdate' ? updateTimeline : update
        this.detachListeners.push(player.on(event, listener))
      }
      this.detachListeners.push(player.on('error', error => this.publish(error)))
    }
    catch (error) {
      try {
        this.dispose()
      }
      catch {
        // Preserve the subscription failure that prevented construction.
      }
      throw error
    }
  }

  /** Stable until a field changes. Remains readable after detachment. */
  getSnapshot(): PlayerSnapshot {
    return this.snapshot
  }

  /** Read current load timings when supported, without changing the subscribed snapshot. */
  getPlaybackDiagnostics(): PlaybackDiagnostics | undefined {
    // AI modified: timing samples are pull-only so an open stall never causes subscriber updates.
    return this.requireActive().getPlaybackDiagnostics?.()
  }

  /** Immediately deliver the current snapshot, then only distinct updates. */
  subscribe(listener: Subscriber): () => void {
    this.requireActive()
    const notify: Subscriber = snapshot => listener(snapshot)
    const unsubscribe = createUnsubscribe(() => {
      this.subscribers.delete(notify)
      this.dispatchOrder = undefined
    })
    this.subscribers.set(notify, unsubscribe)
    this.dispatchOrder = undefined
    try {
      notify(this.snapshot)
    }
    catch (error) {
      unsubscribe()
      throw error
    }
    return unsubscribe
  }

  /** Re-read a silent change made directly on the underlying player. */
  refresh(): void {
    if (this.target)
      this.publish(this.snapshot.error)
  }

  /** Select a source without opening it. Use load() or play() to start loading. */
  setSource(source: Source): void {
    this.changeSelection(player => player.setSource(source))
  }

  /** Select a playlist and optional zero-based starting index without loading. */
  setPlaylist(tracks: readonly Track[], options?: { startIndex?: number }): void {
    this.changeSelection(player => player.setPlaylist(tracks, options))
  }

  /** Load the next entry, resolving false at the boundary. Omitted autoplay follows the player. */
  next(options?: { autoplay?: boolean }): Promise<boolean> {
    return this.run(player => player.next(options), options?.autoplay ? this.snapshot.playlistIndex + 1 : undefined)
  }

  /** Load the previous entry, resolving false at the boundary. Omitted autoplay follows the player. */
  previous(options?: { autoplay?: boolean }): Promise<boolean> {
    return this.run(player => player.previous(options), options?.autoplay ? this.snapshot.playlistIndex - 1 : undefined)
  }

  async load(): Promise<void> {
    const player = this.requireActive()
    // AI modified: both SDKs capture autoplay on load. Custom targets may omit this optional capability.
    const shouldPlay = 'getAutoplay' in player && typeof player.getAutoplay === 'function' && player.getAutoplay() === true
    this.pendingPlay = undefined
    await this.run(target => target.load(), shouldPlay ? player.getPlaylistIndex() : undefined)
  }

  play(): Promise<void> {
    return this.run(player => player.play(), this.snapshot.playlistIndex)
  }

  /** Pause an active or pending play request, otherwise start playback. */
  async togglePlay(): Promise<void> {
    const player = this.requireActive()
    if (this.pendingPlay || !player.isPaused())
      this.pause()
    else
      await this.play()
  }

  pause(): void {
    const player = this.requireActive()
    this.pendingPlay = undefined
    player.pause()
    this.refresh()
  }

  stop(): void {
    const player = this.requireActive()
    this.pendingPlay = undefined
    player.stop()
    this.refresh()
  }

  /** Seek to an absolute time in seconds. */
  seek(seconds: number): Promise<void> {
    return this.run(player => player.seek(seconds))
  }

  /** Seek by a fraction of a known, finite timeline. */
  async seekToProgress(progress: number): Promise<void> {
    const player = this.requireActive()
    if (!Number.isFinite(progress) || progress < 0 || progress > 1)
      throw new RangeError('Progress must be between 0 and 1')
    const duration = player.getDuration()
    if (!Number.isFinite(duration) || duration <= 0)
      throw new RangeError('Seeking by progress requires a known duration')
    await this.seek(duration * progress)
  }

  setVolume(volume: number): void {
    this.requireActive().setVolume(volume)
    this.refresh()
  }

  setMuted(isMuted: boolean): void {
    this.requireActive().setMuted(isMuted)
    this.refresh()
  }

  setLoop(isLooping: boolean): void {
    this.requireActive().setLoop(isLooping)
    this.refresh()
  }

  setPlaybackRate(rate: number): void {
    this.requireActive().setPlaybackRate(rate)
    this.refresh()
  }

  /** Select a variant ID from the current manifest or use "auto" for automatic selection. */
  setAdaptiveQuality(variantId: string): Promise<void> {
    return this.run(player => player.setAdaptiveQuality(variantId))
  }

  /** Detach only this controller. The caller still owns playback and disposal. */
  dispose(): void {
    // AI modified: retaining the last controller snapshot must not keep the entire player alive.
    this.target = undefined
    this.pendingPlay = undefined
    for (const unsubscribe of this.subscribers.values())
      unsubscribe()
    // AI modified: a target can fail to detach one event. Leave just those failures for a retry.
    const failures: unknown[] = []
    for (const detach of this.detachListeners.splice(0)) {
      try {
        detach()
      }
      catch (error) {
        this.detachListeners.push(detach)
        failures.push(error)
      }
    }
    if (failures.length)
      throw failures[0]
  }

  private requireActive(): PlaybackTarget<Source, Track> {
    if (!this.target)
      throw new Error('PlayerController has been disposed')
    return this.target
  }

  private changeSelection(select: (player: PlaybackTarget<Source, Track>) => void): void {
    const player = this.requireActive()
    // AI modified: the new selection may keep the same index and synchronously request play from idle.
    const previous = this.pendingPlay
    const before = this.snapshot
    this.pendingPlay = undefined
    let succeeded = false
    try {
      select(player)
      succeeded = true
    }
    finally {
      this.refreshAfterCommand(succeeded)
      // Validation can reject the selection without replacing the active playback request.
      if (!succeeded && this.target && !this.pendingPlay && this.snapshot === before)
        this.pendingPlay = previous
    }
  }

  private refreshAfterCommand(succeeded: boolean): void {
    // AI modified: teardown can fail after selection commits. A failed query must not hide the command error.
    try {
      this.refresh()
    }
    catch (error) {
      if (succeeded)
        throw error
    }
  }

  private async run<Outcome>(command: (player: PlaybackTarget<Source, Track>) => Promise<Outcome>, autoplayIndex?: number): Promise<Outcome> {
    const player = this.requireActive()
    // AI modified: togglePlay must cancel explicit playlist autoplay during the new track's load.
    const previous = this.pendingPlay
    const intent = autoplayIndex === undefined ? undefined : { playlistIndex: autoplayIndex }
    if (intent)
      this.pendingPlay = intent
    let succeeded = false
    try {
      const completion = command(player)
      // An out-of-bounds navigation leaves the original playback request in charge.
      if (intent && this.pendingPlay === intent && player.getPlaylistIndex() !== intent.playlistIndex)
        this.pendingPlay = previous
      const outcome = await completion
      succeeded = true
      return outcome
    }
    finally {
      if (intent && this.pendingPlay === intent)
        this.pendingPlay = undefined
      this.refreshAfterCommand(succeeded)
    }
  }

  private readSnapshot(error?: PlayerSnapshot['error'], previousTick?: PlayerSnapshot): PlayerSnapshot {
    const player = this.requireActive()
    const state = player.getState()
    const source = player.getSource()
    const playlistIndex = player.getPlaylistIndex()
    const sourceUrl = source?.url
    const hasSource = source !== undefined
    // AI modified: clock and buffer events can reuse settings until the source, track or state changes.
    const settings = previousTick?.state === state
      && Object.is(previousTick.playlistIndex, playlistIndex)
      && previousTick.sourceUrl === sourceUrl
      && previousTick.hasSource === hasSource
      ? previousTick
      : undefined
    const currentTime = player.getCurrentTime()
    const duration = player.getDuration()
    const hasTimeline = Number.isFinite(duration) && duration > 0 && Number.isFinite(currentTime)
    // AI modified: a later buffered island must not paint over a gap ahead of the playhead.
    const buffered = hasTimeline && player.getBufferedRanges().find(range => range.start <= currentTime && currentTime <= range.end)
    const bufferedProgress = buffered ? Math.max(0, Math.min(1, buffered.end / duration)) : 0
    const isPaused = player.isPaused()
    const isSeeking = player.isSeeking()
    // AI modified: identical ticks can reuse the frozen snapshot. The clock alone misses buffering and seek changes.
    if (settings && Object.is(settings.currentTime, currentTime) && Object.is(settings.duration, duration)
      && Object.is(settings.bufferedProgress, bufferedProgress) && settings.isPaused === isPaused && settings.isSeeking === isSeeking) {
      return settings
    }
    return {
      state,
      hasSource,
      sourceUrl,
      playlistIndex,
      currentTime,
      duration,
      progress: hasTimeline ? Math.min(1, Math.max(0, currentTime / duration)) : 0,
      bufferedProgress,
      isPaused,
      isSeeking,
      volume: settings?.volume ?? player.getVolume(),
      isMuted: settings?.isMuted ?? player.isMuted(),
      isLooping: settings?.isLooping ?? player.isLooping(),
      playbackRate: settings?.playbackRate ?? player.getPlaybackRate(),
      adaptiveQuality: settings?.adaptiveQuality ?? player.getAdaptiveQualitySelection(),
      error: state === 'error' ? error : undefined,
    }
  }

  private publish(error?: PlayerSnapshot['error'], previousTick?: PlayerSnapshot, allowMissingError = false): void {
    if (!this.target)
      return
    const previous = this.snapshot
    const next = this.readSnapshot(error, previousTick)
    // AI modified: a custom getter may detach us or publish a newer snapshot before this read returns.
    if (!this.target || this.snapshot !== previous || previous === next)
      return
    // AI modified: the tick path already checked every field it can change.
    if (!previousTick && this.snapshotKeys.every(key => Object.is(previous[key], next[key])))
      return
    // AI modified: a refresh inside statechange must also wait for the matching error object.
    if (next.state === 'error' && previous.state !== 'error' && !error && !allowMissingError) {
      queueMicrotask(() => {
        if (this.snapshot === previous)
          this.publish(undefined, undefined, true)
      })
      return
    }
    // AI modified: an error subscriber may retry before the failed command reaches its finally block.
    const hasNewFailure = next.state === 'error' && (previous.state !== 'error' || previous.error !== next.error)
    if (this.pendingPlay && (hasNewFailure || next.playlistIndex !== this.pendingPlay.playlistIndex))
      this.pendingPlay = undefined
    this.snapshot = Object.freeze(next)
    // AI modified: keep the same dispatch order until a subscription changes, including during delivery.
    const subscribers = this.dispatchOrder ??= [...this.subscribers.keys()]
    for (const notify of subscribers) {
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
