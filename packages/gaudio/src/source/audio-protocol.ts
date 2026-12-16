import type { AudioProtocol, AudioSource } from './audio-source'
import { createProtocolResolver } from '@guoxk/media-core'

export const hlsMimeTypes = [
  'application/vnd.apple.mpegurl',
  'application/x-mpegurl',
  'application/mpegurl',
  'audio/mpegurl',
  'audio/x-mpegurl',
] as const

// AI modified: keep each player's playlist aliases and invalid URL behavior independent.
const protocols = createProtocolResolver({
  hlsMimeTypes,
  acceptsM3u: true,
  invalidUrl: 'throw',
})

export function audioProtocolForMimeType(mimeType: string | undefined): AudioProtocol | undefined {
  return protocols.forMimeType(mimeType)
}

export function resolveAudioProtocol(source: AudioSource): AudioProtocol {
  return protocols.resolve(source)
}
