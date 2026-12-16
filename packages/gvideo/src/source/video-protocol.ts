import type { VideoProtocol, VideoSource } from './video-source'

const hlsMimeTypes = new Set([
  'application/vnd.apple.mpegurl',
  'application/x-mpegurl',
])

export function videoProtocolForMimeType(mimeType: string | undefined): VideoProtocol | undefined {
  const mimeTypeKey = mimeType?.split(';', 1)[0].trim().toLowerCase()

  if (mimeTypeKey && hlsMimeTypes.has(mimeTypeKey)) {
    return 'hls'
  }
  if (mimeTypeKey === 'application/dash+xml') {
    return 'dash'
  }

  return undefined
}

export function resolveVideoProtocol(source: VideoSource): VideoProtocol {
  if (source.protocol) {
    return source.protocol
  }

  const protocol = videoProtocolForMimeType(source.mimeType)
  if (protocol) {
    return protocol
  }

  if (!source.url) {
    return 'media'
  }

  // AI modified: local URL inspection avoids an extra manifest request during engine selection.
  let pathname: string
  try {
    pathname = new URL(source.url, 'https://gvideo.invalid').pathname.toLowerCase()
  }
  catch {
    return 'media'
  }
  if (pathname.endsWith('.m3u8')) {
    return 'hls'
  }
  if (pathname.endsWith('.mpd')) {
    return 'dash'
  }
  return 'media'
}
