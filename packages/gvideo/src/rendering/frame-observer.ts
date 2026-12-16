import { createSubscription } from '@guoxk/media-core'
import { GVideoError } from '../errors/errors'

export interface FrameObserverOptions {
  /** Set to 'none' to require presentation timestamps from the browser. */
  fallback?: 'animation-frame' | 'none'
}

export type VideoFrameObservation =
  | { source: 'video-frame', now: number, mediaTime: number, metadata: VideoFrameCallbackMetadata }
  | { source: 'animation-frame', now: number, mediaTime: number, metadata?: undefined }

/** Bind one subscription to the video element of the current source. */
export function observeVideoFrames(
  element: HTMLVideoElement,
  listener: (frame: VideoFrameObservation) => void,
  options: FrameObserverOptions,
  session: AbortSignal,
): () => void {
  const hasNativeFrames = typeof element.requestVideoFrameCallback === 'function'
    && typeof element.cancelVideoFrameCallback === 'function'
  if (!hasNativeFrames && (options.fallback === 'none' || typeof requestAnimationFrame !== 'function')) {
    throw new GVideoError('RENDER_ERROR', 'Video frame observation is unavailable')
  }

  let isActive = true
  let requestId: number | undefined
  let lastTime: number | undefined
  function onFrame(now: number, metadata?: VideoFrameCallbackMetadata): void {
    if (!isActive) return
    // AI modified: schedule first so unsubscribe inside the callback cancels the next frame.
    requestId = undefined
    schedule()
    if (!isActive) return
    if (metadata) {
      listener({ source: 'video-frame', now, mediaTime: metadata.mediaTime, metadata })
    } else if (element.readyState >= 2 && !element.seeking && element.currentTime !== lastTime) {
      lastTime = element.currentTime
      listener({ source: 'animation-frame', now, mediaTime: lastTime })
    }
  }

  function cancelPendingFrame(): void {
    if (requestId === undefined) return
    if (hasNativeFrames) element.cancelVideoFrameCallback(requestId)
    else cancelAnimationFrame(requestId)
  }

  // AI modified: after a source change even a retained stop function must release the video element.
  const { unsubscribe } = createSubscription(() => {
    isActive = false
    session.removeEventListener('abort', unsubscribe)
    cancelPendingFrame()
  })

  function schedule(): void {
    try {
      requestId = hasNativeFrames ? element.requestVideoFrameCallback(onFrame) : requestAnimationFrame(onFrame)
    } catch (error) {
      unsubscribe()
      throw error
    }
    // AI modified: a custom element may switch sources before returning the new request ID.
    if (!isActive) cancelPendingFrame()
  }

  if (session.aborted) unsubscribe()
  else {
    session.addEventListener('abort', unsubscribe, { once: true })
    schedule()
  }
  return unsubscribe
}
