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
  let lastTime: number | undefined
  function onFrame(now: number, metadata?: VideoFrameCallbackMetadata): void {
    if (!isActive) return
    // AI modified: schedule first so unsubscribe inside the callback cancels the next frame.
    requestId = schedule()
    if (metadata) {
      listener({ source: 'video-frame', now, mediaTime: metadata.mediaTime, metadata })
    } else if (element.readyState >= 2 && !element.seeking && element.currentTime !== lastTime) {
      lastTime = element.currentTime
      listener({ source: 'animation-frame', now, mediaTime: lastTime })
    }
  }

  function schedule(): number {
    return hasNativeFrames ? element.requestVideoFrameCallback(onFrame) : requestAnimationFrame(onFrame)
  }

  let requestId = schedule()
  function unsubscribe(): void {
    if (!isActive) return
    isActive = false
    session.removeEventListener('abort', unsubscribe)
    if (hasNativeFrames) element.cancelVideoFrameCallback(requestId)
    else cancelAnimationFrame(requestId)
  }
  session.addEventListener('abort', unsubscribe, { once: true })
  return unsubscribe
}
