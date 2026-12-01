import { GVideoError } from '../errors/errors'

/** Source crop and destination rectangle, in video and canvas pixels respectively. */
export interface VideoFrameDrawOptions {
  x?: number
  y?: number
  width?: number
  height?: number
  sourceX?: number
  sourceY?: number
  sourceWidth?: number
  sourceHeight?: number
  /** Defaults to true when neither destination offset is specified. */
  resizeCanvas?: boolean
  /** Clear the entire canvas before drawing. Defaults to false. */
  clear?: boolean
}

/** Destination size and playback position of the rendered frame. */
export interface VideoFrameDrawResult {
  width: number
  height: number
  currentTime: number
}

/** Draws the currently decoded frame from a browser video element. */
export class VideoFrameRenderer {
  constructor(private readonly element: HTMLVideoElement) {}

  /** Draw after loadeddata or a completed seek, when the browser has a frame. */
  drawToCanvas(canvas: HTMLCanvasElement, options: VideoFrameDrawOptions = {}): VideoFrameDrawResult {
    const { videoWidth, videoHeight, readyState } = this.element
    if (readyState < 2 || !videoWidth || !videoHeight) {
      throw new GVideoError('RENDER_ERROR', 'No decoded video frame is available')
    }

    const sourceX = options.sourceX ?? 0
    const sourceY = options.sourceY ?? 0
    const sourceWidth = options.sourceWidth ?? videoWidth - sourceX
    const sourceHeight = options.sourceHeight ?? videoHeight - sourceY
    const width = options.width ?? sourceWidth
    const height = options.height ?? sourceHeight
    const x = options.x ?? 0
    const y = options.y ?? 0
    if (![sourceX, sourceY, x, y].every(Number.isFinite)
      || ![sourceWidth, sourceHeight, width, height].every(size => Number.isFinite(size) && size > 0)) {
      throw new GVideoError('RENDER_ERROR', 'Frame coordinates must be finite and dimensions must be positive')
    }

    const context = canvas.getContext('2d')
    if (!context) throw new GVideoError('RENDER_ERROR', 'Canvas 2D context is unavailable')
    try {
      // AI modified: a size assignment clears the bitmap, including previously composited frames.
      if (options.resizeCanvas ?? (options.x === undefined && options.y === undefined)) {
        if (canvas.width !== Math.ceil(width)) canvas.width = Math.ceil(width)
        if (canvas.height !== Math.ceil(height)) canvas.height = Math.ceil(height)
      }
      if (options.clear) context.clearRect(0, 0, canvas.width, canvas.height)
      context.drawImage(this.element, sourceX, sourceY, sourceWidth, sourceHeight, x, y, width, height)
    } catch (cause) {
      throw new GVideoError('RENDER_ERROR', 'Could not draw the video frame', cause)
    }

    return { width, height, currentTime: this.element.currentTime }
  }
}
