import type { VideoProtocol, VideoSource } from './video-source'
import { createProtocolResolver } from '@guoxk/media-core'

const hlsMimeTypes = [
  'application/vnd.apple.mpegurl',
  'application/x-mpegurl',
] as const

// AI modified: keep each player's playlist aliases and invalid URL behavior independent.
const protocols = createProtocolResolver({
  hlsMimeTypes,
  acceptsM3u: false,
  invalidUrl: 'media',
})

export function videoProtocolForMimeType(mimeType: string | undefined): VideoProtocol | undefined {
  return protocols.forMimeType(mimeType)
}

export function resolveVideoProtocol(source: VideoSource): VideoProtocol {
  return protocols.resolve(source)
}
