type StreamErrorCategory = 'manifest' | 'segment' | 'network' | 'media' | 'other'

interface HlsErrorTypes {
  NETWORK_ERROR: string
  MEDIA_ERROR: string
}

export function hlsErrorCategory(details: string, type: string, errorTypes?: HlsErrorTypes): StreamErrorCategory {
  // AI modified: master, level and alternate track playlists all belong to the manifest.
  if (details.startsWith('manifest') || details.startsWith('levelLoad')
    || details === 'levelEmptyError' || details === 'levelParsingError'
    || details.startsWith('audioTrackLoad') || details.startsWith('subtitleTrackLoad')) {
    return 'manifest'
  }
  if (details.startsWith('frag') || details.startsWith('keyLoad'))
    return 'segment'
  if (type === errorTypes?.NETWORK_ERROR)
    return 'network'
  if (type === errorTypes?.MEDIA_ERROR)
    return 'media'
  return 'other'
}

// AI modified: match the installed dash.js codes without importing the optional SDK into either player.
const manifestErrors = [
  'MANIFEST_LOADER_PARSING_FAILURE_ERROR_CODE',
  'MANIFEST_LOADER_LOADING_FAILURE_ERROR_CODE',
  'XLINK_LOADER_LOADING_FAILURE_ERROR_CODE',
  'DOWNLOAD_ERROR_ID_MANIFEST_CODE',
  'DOWNLOAD_ERROR_ID_XLINK_CODE',
  'MANIFEST_ERROR_ID_PARSE_CODE',
  'MANIFEST_ERROR_ID_NOSTREAMS_CODE',
  'MANIFEST_ERROR_ID_MULTIPLEXED_CODE',
] as const
const segmentErrors = [
  'SEGMENT_BASE_LOADER_ERROR_CODE',
  'FRAGMENT_LOADER_LOADING_FAILURE_ERROR_CODE',
  'FRAGMENT_LOADER_NULL_REQUEST_ERROR_CODE',
  'DOWNLOAD_ERROR_ID_SIDX_CODE',
  'DOWNLOAD_ERROR_ID_CONTENT_CODE',
  'DOWNLOAD_ERROR_ID_INITIALIZATION_CODE',
] as const

type DashErrorNames = typeof manifestErrors[number] | typeof segmentErrors[number] | 'TIME_SYNC_FAILED_ERROR_CODE'

export function dashErrorCategory(code: number, errors: Record<DashErrorNames, number>): StreamErrorCategory {
  if (code === errors.TIME_SYNC_FAILED_ERROR_CODE)
    return 'network'
  if (manifestErrors.some(name => code === errors[name]))
    return 'manifest'
  if (segmentErrors.some(name => code === errors[name]))
    return 'segment'
  return 'media'
}

// AI modified: dash.js can use the local clock, inline MPD content or playback without timed text.
// A failed XLink download is distinct from a terminal XLink loader failure.
export function canRecoverDashError(code: number, errors: Record<
  'TIME_SYNC_FAILED_ERROR_CODE' | 'DOWNLOAD_ERROR_ID_XLINK_CODE' | 'TIMED_TEXT_ERROR_ID_PARSE_CODE',
  number
>): boolean {
  return code === errors.TIME_SYNC_FAILED_ERROR_CODE
    || code === errors.DOWNLOAD_ERROR_ID_XLINK_CODE
    || code === errors.TIMED_TEXT_ERROR_ID_PARSE_CODE
}

// AI modified: keep the terminal error code consistent with the diagnostic sent before it.
export function adaptiveErrorCode(category: StreamErrorCategory) {
  if (category === 'manifest')
    return 'MANIFEST_ERROR'
  if (category === 'segment')
    return 'SEGMENT_ERROR'
  return 'ADAPTIVE_STREAM_ERROR'
}
