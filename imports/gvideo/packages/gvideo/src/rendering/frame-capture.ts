import { GVideoError } from '../errors/errors'
import { VideoFrameRenderer, type VideoFrameDrawOptions } from './video-frame-renderer'

export interface FrameCaptureOptions extends Omit<VideoFrameDrawOptions, 'x' | 'y' | 'clear' | 'resizeCanvas'> {
  /** Seek the player before drawing. Omit to capture the current decoded frame. */
  time?: number
  output?: 'blob' | 'dataURL' | 'imageBitmap'
  /** Encoder preference for Blob and Data URL output. Defaults to PNG. */
  mimeType?: string
  quality?: number
}

// AI modified: Chromium can report HAVE_ENOUGH_DATA before the compositor has a first frame.
async function waitForFirstFrame(element: HTMLVideoElement, signal?: AbortSignal): Promise<void> {
  const listeners = new AbortController()
  let callback: number | undefined
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    await new Promise<void>((resolve, reject) => {
      const options = { signal: listeners.signal }
      const cancel = () => reject(new GVideoError('LOAD_ABORTED', 'The frame source was released'))
      signal?.addEventListener('abort', cancel, options)
      element.addEventListener('emptied', cancel, options)
      element.addEventListener('error', cancel, options)
      element.addEventListener('seeking', () => {
        if (element.seeking) reject(new GVideoError('SEEK_ABORTED', 'The requested frame was superseded'))
      }, options)
      callback = element.requestVideoFrameCallback(() => resolve())
      timeout = setTimeout(() => reject(new GVideoError('RENDER_ERROR', 'No frame was presented within 5 seconds')), 5000)
    })
  } finally {
    listeners.abort()
    clearTimeout(timeout)
    if (callback !== undefined) element.cancelVideoFrameCallback(callback)
  }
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
    if (element.readyState >= 2 && element.getVideoPlaybackQuality?.().totalVideoFrames === 0
      && typeof element.requestVideoFrameCallback === 'function' && typeof element.cancelVideoFrameCallback === 'function') {
      await waitForFirstFrame(element, signal)
    }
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
