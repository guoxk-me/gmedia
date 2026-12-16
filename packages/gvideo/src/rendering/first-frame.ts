import { GVideoError } from '../errors/errors'

// AI modified: Chromium can report HAVE_ENOUGH_DATA before the compositor has a first frame.
export function needsFirstFrame(element: HTMLVideoElement): boolean {
  return element.readyState >= 2 && element.videoWidth > 0 && element.getVideoPlaybackQuality?.().totalVideoFrames === 0
    && typeof element.requestVideoFrameCallback === 'function' && typeof element.cancelVideoFrameCallback === 'function'
}

export async function waitForFirstFrame(element: HTMLVideoElement, signal?: AbortSignal): Promise<void> {
  const listeners = new AbortController()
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
