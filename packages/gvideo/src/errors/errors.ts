/** Identifies a failure reported by gvideo. */
export type GVideoErrorCode
  = | 'SOURCE_UNAVAILABLE'
    | 'ADAPTER_UNAVAILABLE'
    | 'PROTOCOL_UNSUPPORTED'
    | 'MANIFEST_ERROR'
    | 'SEGMENT_ERROR'
    | 'ADAPTIVE_STREAM_ERROR'
    | 'LOAD_ABORTED'
    | 'SEEK_ABORTED'
    | 'RENDER_ERROR'
    | 'DECODE_FAILED'
    | 'PLAYBACK_BLOCKED'
    | 'UNSUPPORTED_FORMAT'
    | 'NETWORK_ERROR'
    | 'ENGINE_ERROR'

/** Error type used for loading, playback, and adaptive streaming failures. */
export class GVideoError extends Error {
  /** Stable machine-readable code for application error handling. */
  readonly code: GVideoErrorCode

  /** Error class name used by logging and diagnostics. */
  override readonly name = 'GVideoError'

  /**
   * Creates a gvideo error.
   *
   * @param code Stable machine-readable failure code.
   * @param message Human-readable description of the failure.
   * @param cause Original browser, source, or vendor error, when available.
   */
  constructor(code: GVideoErrorCode, message: string, cause?: unknown) {
    super(message)
    this.code = code

    if (cause !== undefined) {
      this.cause = cause
    }
  }
}
