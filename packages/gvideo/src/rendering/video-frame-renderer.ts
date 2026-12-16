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
  /** Fit the rotated crop into the destination rectangle. Defaults to fill. */
  fit?: 'fill' | 'contain' | 'cover'
  /** Clockwise degrees, before mirroring on the destination axes. */
  rotation?: 0 | 90 | 180 | 270
  flipX?: boolean
  flipY?: boolean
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
    const { rotation = 0, fit = 'fill', flipX, flipY } = options
    if (![0, 90, 180, 270].includes(rotation) || !['fill', 'contain', 'cover'].includes(fit)) {
      throw new GVideoError('RENDER_ERROR', 'Unsupported frame rotation or fit')
    }
    const swapsAxes = rotation === 90 || rotation === 270
    const width = options.width ?? (swapsAxes ? sourceHeight : sourceWidth)
    const height = options.height ?? (swapsAxes ? sourceWidth : sourceHeight)
    const x = options.x ?? 0
    const y = options.y ?? 0
    if (![sourceX, sourceY, x, y].every(Number.isFinite)
      || ![sourceWidth, sourceHeight, width, height].every(size => Number.isFinite(size) && size > 0)) {
      throw new GVideoError('RENDER_ERROR', 'Frame coordinates must be finite and dimensions must be positive')
    }

    const context = canvas.getContext('2d')
    if (!context) throw new GVideoError('RENDER_ERROR', 'Canvas 2D context is unavailable')
    let frame: VideoFrame | undefined
    try {
      // AI modified: Linux WebKit can decode an offscreen video but paint it as transparent without a compositor frame.
      const Frame = this.element.ownerDocument?.defaultView?.VideoFrame
      if (Frame && !this.element.isConnected && this.element.getVideoPlaybackQuality?.().totalVideoFrames === 0) {
        try {
          frame = new Frame(this.element)
        } catch {
          // Cross-origin video may still be drawn to a tainted canvas.
        }
      }
      // AI modified: a size assignment clears the bitmap, including previously composited frames.
      if (options.resizeCanvas ?? (options.x === undefined && options.y === undefined)) {
        if (canvas.width !== Math.ceil(width)) canvas.width = Math.ceil(width)
        if (canvas.height !== Math.ceil(height)) canvas.height = Math.ceil(height)
      }
      if (options.clear) context.clearRect(0, 0, canvas.width, canvas.height)
      if (fit === 'fill' && !rotation && !flipX && !flipY) {
        context.drawImage(frame ?? this.element, sourceX, sourceY, sourceWidth, sourceHeight, x, y, width, height)
      } else {
        // AI modified: fit in the unrotated coordinate space and clip cover to this tile only.
        const boxWidth = swapsAxes ? height : width
        const boxHeight = swapsAxes ? width : height
        const scale = (fit === 'cover' ? Math.max : Math.min)(boxWidth / sourceWidth, boxHeight / sourceHeight)
        const drawWidth = fit === 'fill' ? boxWidth : sourceWidth * scale
        const drawHeight = fit === 'fill' ? boxHeight : sourceHeight * scale
        context.save()
        try {
          context.translate(x + width / 2, y + height / 2)
          context.scale(flipX ? -1 : 1, flipY ? -1 : 1)
          context.rotate(rotation * Math.PI / 180)
          if (fit === 'cover') {
            const bounds = new Path2D()
            bounds.rect(-boxWidth / 2, -boxHeight / 2, boxWidth, boxHeight)
            context.clip(bounds)
          }
          context.drawImage(frame ?? this.element, sourceX, sourceY, sourceWidth, sourceHeight,
            -drawWidth / 2, -drawHeight / 2, drawWidth, drawHeight)
        } finally {
          context.restore()
        }
      }
    } catch (cause) {
      throw new GVideoError('RENDER_ERROR', 'Could not draw the video frame', cause)
    } finally {
      frame?.close()
    }

    return { width, height, currentTime: this.element.currentTime }
  }
}
