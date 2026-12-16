import type { AdaptiveVideoProtocol } from '../adapters/adaptive-video-types'
import type { VideoEngine } from './video-engine'

/** Creates an engine for one adaptive streaming protocol. */
export interface VideoEngineAdapter {
  /** Adaptive protocol handled by this adapter. */
  readonly protocol: AdaptiveVideoProtocol
  /**
   * Creates a new engine for the adapter protocol.
   *
   * @returns An engine owned by the caller.
   * @throws `GVideoError` when the required playback implementation is unavailable.
   */
  createEngine: () => VideoEngine
  /**
   * Checks whether the current browser supports this adapter.
   *
   * @returns `true` when {@link createEngine} can create a usable engine.
   */
  isSupported: () => boolean
}
