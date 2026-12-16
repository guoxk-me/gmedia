/** Identifies the transport or manifest protocol used by a video source. */
export type VideoProtocol = 'media' | 'hls' | 'dash'

/** CORS mode assigned before the element starts loading. */
export type VideoCrossOrigin = '' | 'anonymous' | 'use-credentials'

/** Describes a URL-backed video source and optional protocol hints. */
export interface VideoSourceDescription {
  /** CORS mode to apply before assigning the video URL. */
  crossOrigin?: VideoCrossOrigin
  /** URL passed to the selected playback engine. */
  url: string
  /** Explicit protocol override for URLs that cannot be identified by MIME type or extension. */
  protocol?: VideoProtocol
  /** MIME type used for protocol selection and browser capability checks. */
  mimeType?: string
}

/** Identifies the resource shape exposed by a {@link VideoSource}. */
export type VideoSourceKind = 'url' | 'blob'

/** Contains the playable resource produced when a {@link VideoSource} is opened. */
export interface VideoStreamHandle {
  readonly crossOrigin?: VideoCrossOrigin
  /** URL that a playback engine should attach to its media element or vendor player. */
  readonly url: string
}

/** Provides a lazily opened video resource to a {@link VideoEngine}. Use a separate source instance for each concurrent engine session. */
export interface VideoSource {
  /** Resource shape returned by {@link open}. */
  readonly kind: VideoSourceKind
  /** Original URL, when the source can expose it before opening. */
  readonly url?: string
  /** Explicit playback protocol hint. */
  readonly protocol?: VideoProtocol
  /** MIME type hint used for protocol routing and capability checks. */
  readonly mimeType?: string
  /**
   * Opens the source for playback.
   *
   * @returns A handle containing the URL to load.
   */
  open: () => Promise<VideoStreamHandle>
  /**
   * Releases resources associated with the current open operation.
   *
   * @returns A promise that settles after cleanup completes.
   */
  close: () => Promise<void>
}

/** Source forms accepted by {@link VideoPlayer.setSource} and {@link VideoPlayerOptions.source}. */
export type VideoSourceInput = string | VideoSourceDescription | VideoSource
