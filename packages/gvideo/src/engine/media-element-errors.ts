import type { GVideoErrorCode } from '../errors/errors'
import { GVideoError } from '../errors/errors'

export function mediaElementError(videoElement: HTMLVideoElement): GVideoError {
  const mediaError = videoElement.error
  const errorCode: GVideoErrorCode = mediaError ? mediaElementErrorCode(mediaError.code) : 'ENGINE_ERROR'
  return new GVideoError(errorCode, mediaError?.message || 'Video element reported a playback error', mediaError ?? undefined)
}

function mediaElementErrorCode(mediaErrorCode: number): GVideoErrorCode {
  switch (mediaErrorCode) {
    case 1:
      return 'LOAD_ABORTED'
    case 2:
      return 'NETWORK_ERROR'
    case 3:
      return 'DECODE_FAILED'
    case 4:
      return 'UNSUPPORTED_FORMAT'
    default:
      return 'ENGINE_ERROR'
  }
}
