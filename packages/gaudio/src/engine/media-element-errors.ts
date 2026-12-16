import { mediaElementErrorCode } from '@guoxk/media-core'
import { GAudioError } from '../errors/errors'

export function mediaElementError(audioElement: HTMLAudioElement): GAudioError {
  const mediaError = audioElement.error
  const errorCode = mediaElementErrorCode(mediaError?.code)
  return new GAudioError(errorCode, mediaError?.message || 'Audio element reported a playback error', mediaError ?? undefined)
}
