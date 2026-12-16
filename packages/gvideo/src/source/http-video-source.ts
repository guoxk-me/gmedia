import type { VideoCrossOrigin, VideoProtocol, VideoSource, VideoSourceDescription, VideoStreamHandle } from './video-source'

/** URL-backed video source used for strings and {@link VideoSourceDescription} values. */
export class HttpVideoSource implements VideoSource {
  /** CORS mode used when attaching this source to a video element. */
  readonly crossOrigin?: VideoCrossOrigin
  /** Resource shape returned by {@link open}. */
  readonly kind = 'url'
  /** URL loaded by the selected playback engine. */
  readonly url: string
  /** Explicit playback protocol hint, when provided. */
  readonly protocol?: VideoProtocol
  /** MIME type hint, when provided. */
  readonly mimeType?: string

  /**
   * Creates a URL-backed source.
   *
   * @param source URL string or source description with protocol metadata.
   */
  constructor(source: string | VideoSourceDescription) {
    if (typeof source === 'string') {
      this.url = source
      return
    }

    this.crossOrigin = source.crossOrigin
    this.url = source.url
    this.protocol = source.protocol
    this.mimeType = source.mimeType
  }

  /**
   * Opens the source without performing a network request.
   *
   * @returns A handle containing the configured URL.
   */
  async open(): Promise<VideoStreamHandle> {
    return {
      url: this.url,
      crossOrigin: this.crossOrigin,
    }
  }

  /** Releases source resources. URL-backed sources require no explicit cleanup. */
  async close(): Promise<void> {}
}
