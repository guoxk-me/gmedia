import { mediaElementErrorCode } from '@guoxk/media-core'
import { GVideoError } from '../errors/errors'

export function mediaElementError(videoElement: HTMLVideoElement): GVideoError {
  const mediaError = videoElement.error
  const errorCode = mediaElementErrorCode(mediaError?.code)
  return new GVideoError(errorCode, mediaError?.message || 'Video element reported a playback error', mediaError ?? undefined)
}
