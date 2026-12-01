import type { VideoEngineEvents } from '../engine/video-engine'
import type { PlaybackState } from './video-player-options'

/** Player events include all engine notifications and deduplicated state transitions. */
export interface VideoPlayerEvents extends VideoEngineEvents {
  statechange: PlaybackState
}
