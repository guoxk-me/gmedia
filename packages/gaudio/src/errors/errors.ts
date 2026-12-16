/** Identifies a failure reported by GAudio. */
export type GAudioErrorCode
  = | 'SOURCE_UNAVAILABLE'
    | 'ADAPTER_UNAVAILABLE'
    | 'PROTOCOL_UNSUPPORTED'
    | 'MANIFEST_ERROR'
    | 'SEGMENT_ERROR'
    | 'ADAPTIVE_STREAM_ERROR'
    | 'LOAD_ABORTED'
    | 'DECODE_FAILED'
    | 'PLAYBACK_BLOCKED'
    | 'UNSUPPORTED_FORMAT'
    | 'NETWORK_ERROR'
    | 'ENGINE_ERROR'

/** Error type used for loading, playback, and adaptive streaming failures. */
export class GAudioError extends Error {
  /** Stable machine-readable code for application error handling. */
  readonly code: GAudioErrorCode

  /** Error class name used by logging and diagnostics. */
  override readonly name = 'GAudioError'

  /**
   * Creates a GAudio error.
   *
   * @param code Stable machine-readable failure code.
   * @param message Human-readable description of the failure.
   * @param cause Original browser, source, or vendor error, when available.
   */
  constructor(code: GAudioErrorCode, message: string, cause?: unknown) {
    super(message)
    this.code = code

    if (cause !== undefined) {
      this.cause = cause
    }
  }
}

// AI modified: events and system controls report unhandled failures without interrupting sibling callbacks.
export function reportHostError(error: unknown, message = 'Event listener and error reporter failed'): void {
  const errorReporter = globalThis.reportError
  if (errorReporter) {
    try {
      errorReporter(error)
      return
    }
    catch (reportingError) {
      // AI modified: a broken host reporter cannot interrupt the remaining event listeners.
      queueMicrotask(() => {
        throw new AggregateError([error, reportingError], message)
      })
      return
    }
  }

  queueMicrotask(() => {
    throw error
  })
}
