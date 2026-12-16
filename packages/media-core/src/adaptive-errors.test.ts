import { describe, expect, it } from 'vitest'
import { adaptiveErrorCode, canRecoverDashError, dashErrorCategory, hlsErrorCategory } from './index'

describe('adaptive stream diagnostics', () => {
  const types = { NETWORK_ERROR: 'networkError', MEDIA_ERROR: 'mediaError' }

  it.each([
    ['manifestLoadError', 'manifest', 'MANIFEST_ERROR'],
    ['levelEmptyError', 'manifest', 'MANIFEST_ERROR'],
    ['levelLoadTimeOut', 'manifest', 'MANIFEST_ERROR'],
    ['levelParsingError', 'manifest', 'MANIFEST_ERROR'],
    ['audioTrackLoadError', 'manifest', 'MANIFEST_ERROR'],
    ['subtitleTrackLoadTimeOut', 'manifest', 'MANIFEST_ERROR'],
    ['fragLoadError', 'segment', 'SEGMENT_ERROR'],
    ['keyLoadTimeOut', 'segment', 'SEGMENT_ERROR'],
    ['unidentified', 'network', 'ADAPTIVE_STREAM_ERROR'],
  ])('classifies HLS %s by the failed resource before the transport', (details, category, code) => {
    const classified = hlsErrorCategory(details, types.NETWORK_ERROR, types)
    expect(classified).toBe(category)
    expect(adaptiveErrorCode(classified)).toBe(code)
  })

  it('preserves HLS media and unclassified failures', () => {
    expect(hlsErrorCategory('bufferStalledError', types.MEDIA_ERROR, types)).toBe('media')
    expect(hlsErrorCategory('internalException', 'otherError', types)).toBe('other')
  })

  it('uses the active DASH runtime codes for manifest, segment and clock failures', () => {
    // AI modified: the two optional peers can be different versions, so avoid hard-coded vendor IDs.
    const codes = {
      DOWNLOAD_ERROR_ID_CONTENT_CODE: 100,
      DOWNLOAD_ERROR_ID_INITIALIZATION_CODE: 101,
      DOWNLOAD_ERROR_ID_MANIFEST_CODE: 102,
      DOWNLOAD_ERROR_ID_SIDX_CODE: 103,
      DOWNLOAD_ERROR_ID_XLINK_CODE: 104,
      FRAGMENT_LOADER_LOADING_FAILURE_ERROR_CODE: 105,
      FRAGMENT_LOADER_NULL_REQUEST_ERROR_CODE: 106,
      MANIFEST_ERROR_ID_MULTIPLEXED_CODE: 107,
      MANIFEST_ERROR_ID_NOSTREAMS_CODE: 108,
      MANIFEST_ERROR_ID_PARSE_CODE: 109,
      MANIFEST_LOADER_LOADING_FAILURE_ERROR_CODE: 110,
      MANIFEST_LOADER_PARSING_FAILURE_ERROR_CODE: 111,
      SEGMENT_BASE_LOADER_ERROR_CODE: 112,
      TIME_SYNC_FAILED_ERROR_CODE: 113,
      TIMED_TEXT_ERROR_ID_PARSE_CODE: 115,
      XLINK_LOADER_LOADING_FAILURE_ERROR_CODE: 114,
    }
    for (const code of [102, 104, 107, 108, 109, 110, 111, 114])
      expect(dashErrorCategory(code, codes)).toBe('manifest')
    for (const code of [100, 101, 103, 105, 106, 112])
      expect(dashErrorCategory(code, codes)).toBe('segment')
    expect(dashErrorCategory(113, codes)).toBe('network')
    expect(dashErrorCategory(999, codes)).toBe('media')
    for (const code of [104, 113, 115])
      expect(canRecoverDashError(code, codes)).toBe(true)
    for (const code of [102, 105, 114, 999])
      expect(canRecoverDashError(code, codes)).toBe(false)
  })
})
