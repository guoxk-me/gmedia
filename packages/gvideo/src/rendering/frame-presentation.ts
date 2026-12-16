import { isDetachedError } from '../engine/media-element-errors'
import { GVideoError } from '../errors/errors'

function hasDrawableFrame(element: HTMLVideoElement): boolean {
  if (element.getVideoPlaybackQuality?.().totalVideoFrames !== 0) return true
  // AI modified: paused Firefox can decode a drawable frame without counting a compositor presentation.
  return element.readyState >= 2 && !element.seeking && 'mozDecodedFrames' in element
    && typeof element.mozDecodedFrames === 'number' && element.mozDecodedFrames > 0
}

// AI modified: paused WebKit can expose a decoded MP4 frame without incrementing either presentation signal.
function canReadPausedFrame(element: HTMLVideoElement): boolean {
  const Frame = element.ownerDocument?.defaultView?.VideoFrame
  if (!Frame || !element.paused || element.seeking || element.readyState < 2) return false
  try {
    new Frame(element).close()
    return true
  } catch {
    // Cross-origin media or a pending decode still needs the normal presentation callbacks.
    return false
  }
}

// AI modified: Chromium can report HAVE_ENOUGH_DATA before the compositor has a first frame.
export function needsFramePresentation(element: HTMLVideoElement, didSeek = false): boolean {
  return element.readyState >= 2 && element.videoWidth > 0 && (didSeek || !hasDrawableFrame(element))
    && typeof element.requestVideoFrameCallback === 'function' && typeof element.cancelVideoFrameCallback === 'function'
}

export async function waitForFramePresentation(element: HTMLVideoElement, purpose: 'seek' | 'capture', signal?: AbortSignal): Promise<void> {
  const listeners = new AbortController()
  const view = element.ownerDocument?.defaultView
  let paint: number | undefined
  let callback: number | undefined
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    await new Promise<void>((resolve, reject) => {
      const options = { signal: listeners.signal }
      const cancel = () => reject(new GVideoError('LOAD_ABORTED', 'The frame source was released'))
      // AI modified: keep seek cancellation distinct from a capture losing its source.
      const abort = () => signal?.reason instanceof GVideoError ? reject(signal.reason) : cancel()
      if (signal?.aborted) return abort()
      signal?.addEventListener('abort', abort, options)
      element.addEventListener('emptied', cancel, options)
      // AI modified: the old source's queued error cannot cancel the replacement frame.
      element.addEventListener('error', () => {
        if (!isDetachedError(element)) cancel()
      }, options)
      element.addEventListener('seeking', () => {
        if (element.seeking) reject(new GVideoError('SEEK_ABORTED', 'The requested frame was superseded'))
      }, options)
      callback = element.requestVideoFrameCallback(() => resolve())
      if (view) {
        // AI modified: WebKit may count the paused frame after seeked without another video callback.
        let didProbe = false
        const checkPresentation = () => {
          if (!hasDrawableFrame(element) && (didProbe || !canReadPausedFrame(element))) {
            didProbe = true
            paint = view.requestAnimationFrame(checkPresentation)
            return
          }
          paint = view.requestAnimationFrame(() => resolve())
        }
        paint = view.requestAnimationFrame(checkPresentation)
        element.ownerDocument.addEventListener('visibilitychange', () => {
          // AI modified: after seeked, hiding the page can suspend both callbacks. Captures still need pixels.
          if (element.ownerDocument.hidden && (purpose === 'seek' || hasDrawableFrame(element))) resolve()
        }, options)
      }
      timeout = setTimeout(() => reject(new GVideoError('RENDER_ERROR', 'No frame was presented within 5 seconds')), 5000)
    })
  } finally {
    listeners.abort()
    clearTimeout(timeout)
    if (paint !== undefined) view?.cancelAnimationFrame(paint)
    if (callback !== undefined) element.cancelVideoFrameCallback(callback)
  }
}
