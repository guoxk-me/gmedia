import type { TimeRange } from '../engine/video-engine-types'

export class FakeTimeRanges implements TimeRanges {
  constructor(private readonly ranges: readonly TimeRange[] = []) {}

  get length(): number {
    return this.ranges.length
  }

  start(index: number): number {
    const range = this.ranges[index]
    if (!range) {
      throw new DOMException('Index out of bounds', 'IndexSizeError')
    }
    return range.start
  }

  end(index: number): number {
    const range = this.ranges[index]
    if (!range) {
      throw new DOMException('Index out of bounds', 'IndexSizeError')
    }
    return range.end
  }
}

interface FakeVideoElementOptions {
  nativeHlsSupport?: CanPlayTypeResult
  playableMimeTypes?: Readonly<Record<string, CanPlayTypeResult>>
}

// AI modified: shared test media fakes keep browser behavior consistent across engine and adapter tests.
export class FakeVideoElement extends EventTarget {
  asVideoElement(): HTMLVideoElement {
    return this as unknown as HTMLVideoElement
  }

  src = ''
  controls = false
  playsInline = false
  crossOrigin: string | null = null
  videoWidth = 640
  videoHeight = 360
  readyState = 0
  preload = 'metadata'
  volume = 1
  muted = false
  loop = false
  autoplay = false
  preservesPitch = true
  defaultPlaybackRate = 1
  playbackRate = 1
  private position = 0

  get currentTime(): number {
    return this.position
  }

  set currentTime(seconds: number) {
    this.position = seconds
    this.seeking = this.readyState > 0
  }

  finishSeek(): void {
    // AI modified: a completed native seek makes the destination frame available.
    this.readyState = Math.max(this.readyState, 2)
    this.seeking = false
    this.dispatchEvent(new Event('seeked'))
  }

  receiveMetadata(): void {
    this.readyState = 1
    this.dispatchEvent(new Event('loadedmetadata'))
  }
  duration = 120
  paused = true
  ended = false
  seeking = false
  buffered: TimeRanges = new FakeTimeRanges()
  seekable: TimeRanges = new FakeTimeRanges()
  played: TimeRanges = new FakeTimeRanges()
  error: MediaError | null = null
  loadCalls = 0
  playCalls = 0
  fastSeek?: (seconds: number) => void

  private readonly nativeHlsSupport: CanPlayTypeResult
  private readonly playableMimeTypes: Readonly<Record<string, CanPlayTypeResult>>

  constructor(options: FakeVideoElementOptions = {}) {
    super()
    this.nativeHlsSupport = options.nativeHlsSupport ?? ''
    this.playableMimeTypes = options.playableMimeTypes ?? { 'video/mp4': 'probably' }
  }

  load(): void {
    this.playbackRate = this.defaultPlaybackRate
    this.seeking = false
    this.loadCalls += 1
    this.readyState = 0
    this.currentTime = 0
    this.paused = true
    this.error = null
  }

  async play(): Promise<void> {
    this.playCalls += 1
    this.paused = false
    this.dispatchEvent(new Event('play'))
    this.dispatchEvent(new Event('playing'))
  }

  pause(): void {
    if (this.paused) return
    this.paused = true
    this.dispatchEvent(new Event('pause'))
  }

  canPlayType(mimeType: string): CanPlayTypeResult {
    return mimeType.includes('mpegurl')
      ? this.nativeHlsSupport
      : this.playableMimeTypes[mimeType] ?? ''
  }

  removeAttribute(name: string): void {
    if (name === 'src') {
      this.src = ''
    }
  }
}
