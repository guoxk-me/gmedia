export interface GVideoSource {
  url: string
  crossOrigin?: '' | 'anonymous' | 'use-credentials'
  preload?: 'none' | 'metadata' | 'auto'
}

export interface GVideoMetadata {
  duration: number
  width: number
  height: number
  readyState: number
}

export interface VideoFrameDrawOptions {
  x?: number
  y?: number
  width?: number
  height?: number
}

export interface VideoFrameDrawResult {
  width: number
  height: number
}

const metadataReadyState = 1

export class GVideoController {
  readonly element: HTMLVideoElement

  private constructor(videoElement: HTMLVideoElement) {
    this.element = videoElement
    this.element.muted = true
    this.element.playsInline = true
  }

  static createDetached(): GVideoController {
    const videoElement = document.createElement('video')

    // AI modified: keep the core controller video-only so gaudio can own audio timing.
    videoElement.controls = false

    return new GVideoController(videoElement)
  }

  get metadata(): GVideoMetadata {
    return {
      duration: Number.isFinite(this.element.duration) ? this.element.duration : 0,
      width: this.element.videoWidth,
      height: this.element.videoHeight,
      readyState: this.element.readyState
    }
  }

  async load(source: GVideoSource): Promise<GVideoMetadata> {
    this.element.pause()
    this.element.removeAttribute('src')
    this.element.load()

    this.element.preload = source.preload ?? 'metadata'
    this.element.crossOrigin = source.crossOrigin ?? null
    this.element.src = source.url
    this.element.load()

    if (this.element.readyState < metadataReadyState) {
      await waitForVideoEvent(this.element, 'loadedmetadata')
    }

    return this.metadata
  }

  async seek(seconds: number): Promise<void> {
    const boundedSeconds = Math.min(Math.max(seconds, 0), this.metadata.duration)

    if (Math.abs(this.element.currentTime - boundedSeconds) < 0.001) {
      return
    }

    this.element.currentTime = boundedSeconds
    await waitForVideoEvent(this.element, 'seeked')
  }

  drawToCanvas(canvas: HTMLCanvasElement, options: VideoFrameDrawOptions = {}): VideoFrameDrawResult {
    const canvasContext = canvas.getContext('2d')

    if (!canvasContext) {
      throw new Error('Canvas 2D context is not available.')
    }

    const frameWidth = options.width ?? this.metadata.width
    const frameHeight = options.height ?? this.metadata.height

    canvas.width = frameWidth
    canvas.height = frameHeight
    canvasContext.drawImage(
      this.element,
      options.x ?? 0,
      options.y ?? 0,
      frameWidth,
      frameHeight
    )

    return {
      width: frameWidth,
      height: frameHeight
    }
  }

  destroy(): void {
    this.element.pause()
    this.element.removeAttribute('src')
    this.element.load()
  }
}

function waitForVideoEvent(videoElement: HTMLVideoElement, eventName: keyof HTMLMediaElementEventMap): Promise<void> {
  return new Promise((resolve, reject) => {
    const handleReady = (): void => {
      releaseListeners()
      resolve()
    }

    const handleFailure = (): void => {
      releaseListeners()
      reject(videoElement.error ?? new Error(`Video event failed: ${eventName}`))
    }

    const releaseListeners = (): void => {
      videoElement.removeEventListener(eventName, handleReady)
      videoElement.removeEventListener('error', handleFailure)
    }

    videoElement.addEventListener(eventName, handleReady, { once: true })
    videoElement.addEventListener('error', handleFailure, { once: true })
  })
}
