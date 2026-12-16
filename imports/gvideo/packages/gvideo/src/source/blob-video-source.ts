import type { VideoCrossOrigin, VideoProtocol, VideoSource, VideoStreamHandle } from './video-source'

/** Configures a {@link BlobVideoSource}. */
export interface BlobVideoSourceOptions {
  /** CORS mode to apply before assigning the video URL. */
  crossOrigin?: VideoCrossOrigin
  /** Explicit playback protocol hint. */
  protocol?: VideoProtocol
  /** MIME type override. Defaults to the blob's `type` value. */
  mimeType?: string
}

/** Blob-backed source that owns the object URL created for local browser playback. */
export class BlobVideoSource implements VideoSource {
  /** CORS mode used when attaching this source to a video element. */
  readonly crossOrigin?: VideoCrossOrigin
  /** Resource shape returned by {@link open}. */
  readonly kind = 'blob'
  /** Explicit playback protocol hint, when provided. */
  readonly protocol?: VideoProtocol
  /** MIME type hint used for routing and support checks. */
  readonly mimeType?: string
  /** Active object URL after {@link open}, when one has been created. */
  url?: string

  private readonly blob: Blob

  /**
   * Creates a blob-backed source.
   *
   * @param blob Local video data, usually from a `File` input or generated media.
   * @param options Protocol and MIME metadata used by the player.
   */
  constructor(blob: Blob, options: BlobVideoSourceOptions = {}) {
    this.crossOrigin = options.crossOrigin
    this.blob = blob
    this.protocol = options.protocol
    this.mimeType = options.mimeType ?? (blob.type || undefined)
  }

  /**
   * Opens the blob by creating one owned object URL.
   *
   * @returns A handle containing the object URL.
   */
  async open(): Promise<VideoStreamHandle> {
    if (!this.url) {
      // AI modified: the source owns object URL creation so close() can reliably revoke it.
      this.url = URL.createObjectURL(this.blob)
    }

    return {
      url: this.url,
      crossOrigin: this.crossOrigin,
    }
  }

  /** Revokes the active object URL when one exists. */
  async close(): Promise<void> {
    if (!this.url) {
      return
    }

    URL.revokeObjectURL(this.url)
    this.url = undefined
  }
}
