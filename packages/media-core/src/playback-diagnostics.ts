type PlaybackState = 'idle' | 'loading' | 'ready' | 'playing' | 'paused' | 'buffering' | 'ended' | 'error'

interface SourceSwitch {
  readonly fromIndex: number
  readonly toIndex: number
  readonly atMs: number
  readonly errorCode: string
}

// AI modified: each explicit load owns a clock. Automatic retries keep its milestones and source indices.
export class PlaybackMetrics {
  // AI modified: keep clock internals private to each bundle and preserve stable keys only on snapshots.
  readonly #now: () => number
  readonly #startedAt: number
  #readyMs?: number
  #firstPlayMs?: number
  #firstFrameMs?: number
  #isPlaying = false
  #stallStart?: number
  #stallCount = 0
  #stallDurationMs = 0
  #fallbackCount = 0
  readonly #fallbacks: SourceSwitch[] = []
  #lastErrorCode?: string

  constructor(now: () => number = () => performance.now()) {
    this.#now = now
    this.#startedAt = now()
  }

  recordFrame(): void {
    this.#firstFrameMs ??= this.#now() - this.#startedAt
  }

  recordState(state: PlaybackState | 'seeking'): void {
    // AI modified: only a confirmed playing interval can start a stall. Startup and seek waits are excluded.
    if (state === 'buffering') {
      if (this.#isPlaying && this.#stallStart === undefined) {
        this.#stallStart = this.#now()
        this.#stallCount++
      }
      return
    }

    if (this.#stallStart !== undefined) {
      this.#stallDurationMs += this.#now() - this.#stallStart
      this.#stallStart = undefined
    }
    this.#isPlaying = state === 'playing'
    if (this.#isPlaying)
      this.#firstPlayMs ??= this.#now() - this.#startedAt
    if (state === 'ready')
      this.#readyMs ??= this.#now() - this.#startedAt
  }

  recordError(errorCode: string): void {
    this.#lastErrorCode = errorCode
    this.recordState('error')
  }

  recordFallback(errorCode: string): void {
    this.recordError(errorCode)
    // AI modified: keep only the latest 16 transitions, never candidate URLs or error objects.
    if (this.#fallbacks.length === 16)
      this.#fallbacks.shift()
    this.#fallbacks.push(Object.freeze({
      fromIndex: this.#fallbackCount,
      toIndex: ++this.#fallbackCount,
      atMs: this.#now() - this.#startedAt,
      errorCode,
    }))
  }

  snapshot() {
    // AI modified: sampling an open stall must not advance the accumulator or require a timer.
    const openStallMs = this.#stallStart === undefined ? 0 : this.#now() - this.#stallStart
    return Object.freeze({
      readyMs: this.#readyMs,
      firstPlayMs: this.#firstPlayMs,
      firstFrameMs: this.#firstFrameMs,
      stallCount: this.#stallCount,
      stallDurationMs: this.#stallDurationMs + openStallMs,
      fallbackCount: this.#fallbackCount,
      fallbacks: Object.freeze([...this.#fallbacks]),
      lastErrorCode: this.#lastErrorCode,
    })
  }
}
