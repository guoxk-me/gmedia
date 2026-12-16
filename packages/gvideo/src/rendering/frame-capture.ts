import { GVideoError } from '../errors/errors'
import { needsFramePresentation, waitForFramePresentation } from './frame-presentation'
import { VideoFrameRenderer, type VideoFrameDrawOptions } from './video-frame-renderer'

export interface FrameCaptureOptions extends Omit<VideoFrameDrawOptions, 'x' | 'y' | 'clear' | 'resizeCanvas'> {
  /** Seek the player before drawing. Omit to capture the current decoded frame. */
  time?: number
  output?: 'blob' | 'dataURL' | 'imageBitmap'
  /** Encoder preference for Blob and Data URL output. Defaults to PNG. */
  mimeType?: string
  quality?: number
}

export function captureVideoFrame(element: HTMLVideoElement, options: FrameCaptureOptions & { output: 'blob' }, signal?: AbortSignal): Promise<Blob>
export function captureVideoFrame(element: HTMLVideoElement, options: FrameCaptureOptions, signal?: AbortSignal): Promise<Blob | string | ImageBitmap>
export async function captureVideoFrame(
  element: HTMLVideoElement,
  options: FrameCaptureOptions,
  signal?: AbortSignal,
): Promise<Blob | string | ImageBitmap> {
  const { output = 'blob', mimeType, quality } = options
  try {
    if (needsFramePresentation(element)) await waitForFramePresentation(element, 'capture', signal)
    if (signal?.aborted) throw new GVideoError('LOAD_ABORTED', 'The frame source was released')
    if (element.seeking) throw new GVideoError('SEEK_ABORTED', 'A video seek is still in progress')
    // AI modified: snapshot before asynchronous encoding so playback can advance independently.
    const canvas = element.ownerDocument.createElement('canvas')
    new VideoFrameRenderer(element).drawToCanvas(canvas, options)
    if (output === 'imageBitmap') return await createImageBitmap(canvas)
    if (output === 'dataURL') {
      const url = canvas.toDataURL(mimeType, quality)
      if (url === 'data:,') throw new GVideoError('RENDER_ERROR', 'The frame exceeds the canvas size limit')
      return url
    }
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(blob => {
        if (blob) resolve(blob)
        else reject(new GVideoError('RENDER_ERROR', 'The browser could not encode the video frame'))
      }, mimeType, quality)
    })
  } catch (cause) {
    if (cause instanceof GVideoError) throw cause
    throw new GVideoError('RENDER_ERROR', 'Could not export the video frame', cause)
  }
}
