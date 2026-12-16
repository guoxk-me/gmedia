import type { ErrorEvent as DashErrorEvent, FragmentRequest, MediaPlayerClass, MediaPlayerErrors, MediaPlayerSettingClass } from 'dashjs'
import type { AdaptiveContentType, AdaptiveStreamError, AdaptiveVariant } from '../adaptive-video-types'
import { MediaElementVideoEngine } from '../../engine/media-element-video-engine'
import { GVideoError } from '../../errors/errors'
import { AdaptivePlaybackPreset } from '../adaptive-video-types'

export interface DashAdapterOptions {
  /** Defaults to the balanced buffering profile. */
  preset?: AdaptivePlaybackPreset
  /** VOD, long-form VOD or live streaming. Defaults to VOD. */
  contentType?: AdaptiveContentType
  /** Native dash.js settings applied after the selected profile. */
  settings?: MediaPlayerSettingClass
}

const playback = { protocol: 'dash', implementation: 'dash.js' } as const
const bufferProfiles = {
  [AdaptivePlaybackPreset.FastStart]: { bufferTimeDefault: 8, bufferTimeAtTopQuality: 12, bufferToKeep: 15 },
  [AdaptivePlaybackPreset.Balanced]: { bufferTimeDefault: 18, bufferTimeAtTopQuality: 30, bufferToKeep: 30 },
  [AdaptivePlaybackPreset.Stable]: { bufferTimeDefault: 30, bufferTimeAtTopQuality: 60, bufferToKeep: 60 },
}
const contentSettings: Record<AdaptiveContentType, MediaPlayerSettingClass> = {
  vod: {},
  'long-form': { streaming: { buffer: { bufferTimeAtTopQualityLongForm: 120, longFormContentDurationThreshold: 600 } } },
  live: { streaming: {
    delay: { useSuggestedPresentationDelay: true, liveDelayFragmentCount: 4 },
    liveCatchup: { enabled: true },
    buffer: { bufferTimeDefault: 6, bufferTimeAtTopQuality: 12 },
  } },
}

// dash.js 5 emits the representation object on each fragment, while its public typings expose representationId.
type DashFragment = Pick<FragmentRequest, 'mediaType' | 'duration' | 'url' | 'representationId'> & {
  representation?: { id: string }
}

function dashErrorCategory(event: DashErrorEvent, errors: MediaPlayerErrors): AdaptiveStreamError['category'] {
  if (typeof event.error === 'object') {
    const code: number = event.error.code
    if ([errors.MANIFEST_LOADER_PARSING_FAILURE_ERROR_CODE, errors.MANIFEST_LOADER_LOADING_FAILURE_ERROR_CODE,
      errors.DOWNLOAD_ERROR_ID_MANIFEST_CODE, errors.MANIFEST_ERROR_ID_PARSE_CODE,
      errors.MANIFEST_ERROR_ID_NOSTREAMS_CODE, errors.MANIFEST_ERROR_ID_MULTIPLEXED_CODE].some(id => id === code)) return 'manifest'
    if ([errors.FRAGMENT_LOADER_LOADING_FAILURE_ERROR_CODE, errors.SEGMENT_BASE_LOADER_ERROR_CODE,
      errors.DOWNLOAD_ERROR_ID_CONTENT_CODE, errors.DOWNLOAD_ERROR_ID_INITIALIZATION_CODE,
      errors.DOWNLOAD_ERROR_ID_SIDX_CODE].some(id => id === code)) return 'segment'
    return code === errors.TIME_SYNC_FAILED_ERROR_CODE ? 'network' : 'media'
  }
  if (event.error === 'manifestError') return 'manifest'
  if (event.error === 'download') {
    if (event.event.id === 'manifest') return 'manifest'
    return ['content', 'initialization', 'SIDX'].includes(event.event.id) ? 'segment' : 'network'
  }
  return 'media'
}

export class DashVideoEngine extends MediaElementVideoEngine {
  private player?: MediaPlayerClass
  private variants: readonly AdaptiveVariant[] = []
  private qualitySelection = 'auto'

  constructor(private readonly options: DashAdapterOptions, element?: HTMLVideoElement) {
    super(element)
  }

  getActiveAdaptivePlayback() { return this.player ? playback : undefined }
  getAdaptiveVariants(): readonly AdaptiveVariant[] { return this.variants }
  getAdaptiveQualitySelection(): string { return this.qualitySelection }

  async setAdaptiveQuality(variantId: string): Promise<void> {
    const player = this.player
    if (!player) throw new GVideoError('PROTOCOL_UNSUPPORTED', 'Load a DASH stream before selecting its quality')
    const useAuto = variantId === 'auto'
    if (!useAuto && !this.variants.some(variant => variant.id === variantId)) {
      throw new GVideoError('ADAPTIVE_STREAM_ERROR', `Unknown DASH video representation: ${variantId}`)
    }
    const previous = this.qualitySelection
    this.qualitySelection = variantId
    try {
      // AI modified: lock only the video adaptation set so audio remains independently adaptive.
      player.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: useAuto } } } })
      if (!useAuto) player.setRepresentationForTypeById('video', variantId, true)
    } catch (cause) {
      this.qualitySelection = previous
      player.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: previous === 'auto' } } } })
      throw new GVideoError('ADAPTIVE_STREAM_ERROR', 'DASH quality selection failed', cause)
    }
  }

  protected override async attachSourceUrl(url: string, signal: AbortSignal): Promise<void> {
    // AI modified: delay evaluating the browser-only peer until a live DASH session needs it.
    const { MediaPlayer } = await import('dashjs').catch((cause: unknown) => {
      throw new GVideoError('ADAPTER_UNAVAILABLE', 'DASH playback requires the dashjs peer dependency', cause)
    })
    if (signal.aborted) return
    const element = this.getVideoElement()
    const manifestUrl = new URL(url, element.ownerDocument.baseURI).href
    const player = MediaPlayer().create()
    this.player = player
    const names = MediaPlayer.events

    player.on(names.STREAM_INITIALIZED, event => {
      if (signal.aborted || event.error) return
      const activeStream = player.getActiveStream()
      if (activeStream && activeStream.getId() !== event.streamInfo.id) return
      this.refreshManifest(player, manifestUrl, event.streamInfo.id)
    })
    player.on(names.PERIOD_SWITCH_COMPLETED, event => {
      if (!signal.aborted && event.fromStreamInfo && event.toStreamInfo) {
        this.refreshManifest(player, manifestUrl, event.toStreamInfo.id)
      }
    })
    player.on(names.QUALITY_CHANGE_RENDERED, event => {
      if (signal.aborted || event.mediaType !== 'video') return
      const id = event.newRepresentation.id
      this.events.emit('variantchange', {
        ...playback, variantId: id, previousVariantId: event.oldRepresentation?.id,
        bitrate: event.newRepresentation.bandwidth,
        reason: id === this.qualitySelection ? 'manual' : event.oldRepresentation ? 'automatic' : 'initial',
      })
    })
    const reportSegment = (name: 'segmentloadstart' | 'segmentloaded', request: DashFragment) => {
      if (signal.aborted || request.mediaType !== 'video') return
      this.events.emit(name, {
        ...playback,
        url: request.url ?? undefined,
        variantId: request.representation?.id ?? request.representationId,
        duration: Number.isFinite(request.duration) ? request.duration : undefined,
      })
    }
    player.on(names.FRAGMENT_LOADING_STARTED, (event: { request: DashFragment }) => reportSegment('segmentloadstart', event.request))
    player.on(names.FRAGMENT_LOADING_COMPLETED, event => {
      if (!('error' in event && event.error)) reportSegment('segmentloaded', event.request)
    })
    player.on(names.ERROR, event => {
      if (signal.aborted) return
      const category = dashErrorCategory(event, MediaPlayer.errors)
      const code = typeof event.error === 'object' ? String(event.error.code) : event.error
      // Timed-text and clock synchronization failures can leave the video stream playable.
      const isFatal = event.error !== 'cc' && !(typeof event.error === 'object'
        && [MediaPlayer.errors.TIME_SYNC_FAILED_ERROR_CODE, MediaPlayer.errors.TIMED_TEXT_ERROR_ID_PARSE_CODE].some(id => id === event.error.code))
      this.events.emit('streamerror', { ...playback, category, isFatal, code, cause: event })
      if (isFatal && !signal.aborted) {
        const failure = category === 'manifest' ? 'MANIFEST_ERROR' : category === 'segment' ? 'SEGMENT_ERROR' : 'ADAPTIVE_STREAM_ERROR'
        this.failSession(new GVideoError(failure, `DASH playback failed (${code})`, event))
      }
    })
    const buffer = bufferProfiles[this.options.preset ?? AdaptivePlaybackPreset.Balanced]
    player.updateSettings({ streaming: { buffer, scheduling: { scheduleWhilePaused: true } } })
    player.updateSettings(contentSettings[this.options.contentType ?? 'vod'])
    if (this.options.settings) player.updateSettings(this.options.settings)
    if (element.crossOrigin === 'use-credentials') player.setXHRWithCredentialsForType('default', true)
    this.events.emit('adaptivechange', playback)
    if (!signal.aborted) player.initialize(element, manifestUrl, false)
  }

  private refreshManifest(player: MediaPlayerClass, url: string, periodId: string): void {
    this.variants = player.getRepresentationsByType('video', periodId).map(representation => ({
      id: representation.id, bitrate: representation.bandwidth, codecs: representation.codecs ?? undefined,
      width: representation.width || undefined, height: representation.height || undefined, frameRate: representation.frameRate || undefined,
    }))
    if (this.qualitySelection !== 'auto' && !this.variants.some(variant => variant.id === this.qualitySelection)) {
      this.qualitySelection = 'auto'
      player.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: true } } } })
    }
    this.events.emit('manifestloaded', { ...playback, url, variants: this.variants })
  }

  protected override detachSourceUrl(): void {
    const player = this.player
    this.player = undefined
    this.variants = []
    this.qualitySelection = 'auto'
    try {
      player?.destroy()
    } finally {
      super.detachSourceUrl()
    }
  }
}
