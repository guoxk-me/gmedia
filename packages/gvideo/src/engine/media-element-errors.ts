import { mediaElementErrorCode } from '@guoxk/media-core'
import { GVideoError } from '../errors/errors'

// AI modified: a reused element can dispatch a queued error from an earlier source during a retry.
// Compare identities per element so a new failure with the same code still reaches its listeners.
const detachedErrors = new WeakMap<HTMLVideoElement, WeakSet<MediaError>>()

export function rememberDetachedError(element: HTMLVideoElement): void {
  const error = element.error
  if (!error) return
  let errors = detachedErrors.get(element)
  if (!errors) {
    errors = new WeakSet()
    detachedErrors.set(element, errors)
  }
  errors.add(error)
}

export function isDetachedError(element: HTMLVideoElement): boolean {
  const error = element.error
  return !!error && detachedErrors.get(element)?.has(error) === true
}

export function mediaElementError(videoElement: HTMLVideoElement): GVideoError {
  const mediaError = videoElement.error
  const errorCode = mediaElementErrorCode(mediaError?.code)
  return new GVideoError(errorCode, mediaError?.message || 'Video element reported a playback error', mediaError ?? undefined)
}
