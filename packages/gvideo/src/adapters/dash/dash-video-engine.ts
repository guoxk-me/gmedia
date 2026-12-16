import type { ErrorEvent as DashErrorEvent, FragmentRequest, MediaPlayerClass, MediaPlayerErrors, MediaPlayerSettingClass } from 'dashjs'
import type { AdaptiveContentType, AdaptiveStreamError, AdaptiveVariant } from '../adaptive-video-types'
import { adaptiveErrorCode, canRecoverDashError, dashErrorCategory, DashVariantIds } from '@guoxk/media-core'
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

function streamErrorCategory(event: DashErrorEvent, errors: MediaPlayerErrors): AdaptiveStreamError['category'] {
  if (typeof event.error === 'object') return dashErrorCategory(event.error.code, errors)
  if (event.error === 'manifestError') return 'manifest'
  if (event.error === 'download') {
    if (event.event.id === 'manifest') return 'manifest'
    return ['content', 'initialization', 'SIDX'].includes(event.event.id) ? 'segment' : 'network'
  }
  return 'media'
}

export class DashVideoEngine extends MediaElementVideoEngine {
  private player?: MediaPlayerClass
  private pendingDestroy?: MediaPlayerClass
  private variants: readonly AdaptiveVariant[] = []
  private variantIds = new DashVariantIds()
  private qualitySelection = 'auto'
  private pendingManualId?: string

  constructor(private readonly options: DashAdapterOptions, element?: HTMLVideoElement) {
    super(element)
  }

  getActiveAdaptivePlayback() { return this.player ? { ...playback } : undefined }
  getAdaptiveVariants(): readonly AdaptiveVariant[] { return this.variants.map(variant => ({ ...variant })) }
  getAdaptiveQualitySelection(): string { return this.qualitySelection }

  async setAdaptiveQuality(variantId: string): Promise<void> {
    const player = this.player
    if (!player) throw new GVideoError('PROTOCOL_UNSUPPORTED', 'Load a DASH stream before selecting its quality')
    const useAuto = variantId === 'auto'
    const representationId = this.variantIds.representationId(variantId)
    if (!useAuto && representationId === undefined) {
      throw new GVideoError('ADAPTIVE_STREAM_ERROR', `Unknown DASH video representation: ${variantId}`)
    }
    const previous = this.qualitySelection
    const previousManualId = this.pendingManualId
    this.qualitySelection = variantId
    this.pendingManualId = useAuto ? undefined : variantId
    try {
      // AI modified: lock only the video adaptation set so audio remains independently adaptive.
      player.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: useAuto } } } })
      if (representationId !== undefined && this.player === player) player.setRepresentationForTypeById('video', representationId, true)
    } catch (cause) {
      if (this.player === player) {
        this.qualitySelection = previous
        this.pendingManualId = previousManualId
        try {
          player.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: previous === 'auto' } } } })
        } catch {
          // Preserve the original vendor failure if restoring automatic switching also fails.
        }
      }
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

    let activePeriod: string | undefined
    // AI modified: ignore preloading and accept dash.js switches that supply only toStreamInfo.
    const activatePeriod = (periodId: string) => {
      if (signal.aborted || activePeriod === periodId) return
      const stream = player.getActiveStream()
      if (stream && stream.getId() !== periodId) return
      activePeriod = periodId
      this.refreshManifest(player, manifestUrl, periodId)
    }
    player.on(names.STREAM_INITIALIZED, event => {
      if (!event.error) activatePeriod(event.streamInfo.id)
    })
    player.on(names.STREAM_UPDATED, event => {
      // AI modified: a live manifest may update the current period without switching periods.
      if (signal.aborted || activePeriod === undefined || !('streamInfo' in event)) return
      const info = event.streamInfo
      if (info && typeof info === 'object' && 'id' in info && info.id === activePeriod && player.getActiveStream()?.getId() === activePeriod) {
        this.refreshManifest(player, manifestUrl, activePeriod)
      }
    })
    player.on(names.PERIOD_SWITCH_COMPLETED, event => {
      if (activePeriod !== undefined && event.toStreamInfo) activatePeriod(event.toStreamInfo.id)
    })
    player.on(names.QUALITY_CHANGE_RENDERED, event => {
      if (signal.aborted || event.mediaType !== 'video' || (event.streamId && event.streamId !== activePeriod)) return
      const id = this.variantIds.publicId(event.newRepresentation.id)
      const isManual = id !== undefined && id === this.pendingManualId
      if (isManual) this.pendingManualId = undefined
      this.events.emit('variantchange', {
        ...playback, variantId: id, previousVariantId: this.variantIds.publicId(event.oldRepresentation?.id),
        bitrate: event.newRepresentation.bandwidth,
        reason: isManual ? 'manual' : event.oldRepresentation ? 'automatic' : 'initial',
      })
    })
    const reportSegment = (name: 'segmentloadstart' | 'segmentloaded', request: DashFragment) => {
      if (signal.aborted || request.mediaType !== 'video') return
      this.events.emit(name, {
        ...playback,
        url: request.url ?? undefined,
        variantId: this.variantIds.segmentId(request),
        duration: Number.isFinite(request.duration) ? request.duration : undefined,
      })
    }
    player.on(names.FRAGMENT_LOADING_STARTED, (event: { request: DashFragment }) => reportSegment('segmentloadstart', event.request))
    player.on(names.FRAGMENT_LOADING_COMPLETED, event => {
      if (!('error' in event && event.error)) reportSegment('segmentloaded', event.request)
    })
    player.on(names.ERROR, event => {
      if (signal.aborted) return
      const category = streamErrorCategory(event, MediaPlayer.errors)
      const code = typeof event.error === 'object' ? String(event.error.code) : event.error
      // AI modified: keep the current source while dash.js can use the inline period after a failed XLink request.
      const isFatal = typeof event.error === 'object'
        ? !canRecoverDashError(event.error.code, MediaPlayer.errors)
        : event.error !== 'cc'
      this.events.emit('streamerror', { ...playback, category, isFatal, code, cause: event })
      if (isFatal && !signal.aborted) {
        this.failSession(new GVideoError(adaptiveErrorCode(category), `DASH playback failed (${code})`, event))
      }
    })
    const buffer = bufferProfiles[this.options.preset ?? AdaptivePlaybackPreset.Balanced]
    player.updateSettings({ streaming: { buffer, scheduling: { scheduleWhilePaused: true } } })
    player.updateSettings(contentSettings[this.options.contentType ?? 'vod'])
    if (this.options.settings) player.updateSettings(this.options.settings)
    if (element.crossOrigin === 'use-credentials') player.setXHRWithCredentialsForType('default', true)
    this.events.emit('adaptivechange', { ...playback })
    if (!signal.aborted) player.initialize(element, manifestUrl, false)
  }

  private refreshManifest(player: MediaPlayerClass, url: string, periodId: string): void {
    const representations = player.getRepresentationsByType('video', periodId)
    const ids = this.variantIds.refresh(representations)
    this.variants = representations.map((representation, index) => ({
      id: ids[index], bitrate: representation.bandwidth, codecs: representation.codecs ?? undefined,
      width: representation.width || undefined, height: representation.height || undefined, frameRate: representation.frameRate || undefined,
    }))
    if (this.qualitySelection !== 'auto' && this.variantIds.representationId(this.qualitySelection) === undefined) {
      this.qualitySelection = 'auto'
      this.pendingManualId = undefined
      player.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: true } } } })
    }
    this.events.emit('manifestloaded', { ...playback, url, variants: this.getAdaptiveVariants() })
  }

  protected override detachSourceUrl(): void {
    // AI modified: a failed destroy remains retryable without exposing an inactive DASH session.
    this.pendingDestroy ??= this.player
    this.player = undefined
    this.variants = []
    this.variantIds = new DashVariantIds()
    this.pendingManualId = undefined
    this.qualitySelection = 'auto'
    try {
      this.pendingDestroy?.destroy()
      this.pendingDestroy = undefined
    } finally {
      super.detachSourceUrl()
    }
  }
}
