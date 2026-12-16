// @env browser

import type {
  AdaptivePlaybackInfo,
  AdaptiveQualitySelection,
  AdaptiveStreamError,
  AdaptiveVariant,
} from '../adaptive-audio-types'
import type {
  DashErrorEvent,
  DashSettingsChanges,
  FragmentLoadingCompletedEvent,
  MediaPlayerClass,
  MediaPlayerErrors,
  MediaPlayerEvents,
  MediaPlayerSettingClass,
  QualityChangeRenderedEvent,
} from './dashjs-types'
import { adaptiveErrorCode, canRecoverDashError, dashErrorCategory, DashVariantIds } from '@guoxk/media-core'
import { MediaElementAudioEngine } from '../../engine/media-element-audio-engine'
import { GAudioError } from '../../errors/errors'
import { settingsWithChanges } from '../settings-with-changes'

interface DashAudioEngineOptions {
  settings: MediaPlayerSettingClass
  audioElement: HTMLAudioElement
  createDashPlayer: () => MediaPlayerClass
  events: MediaPlayerEvents
  errorCodes: DashErrorCodes
  onDashInstanceChange: (instance: MediaPlayerClass | undefined) => void
  onDispose: () => void
}

interface FragmentLoadingStartedEvent {
  request: {
    url: string | null
    representationId: string
    duration: number
    mediaType: string
  }
}

export type DashErrorCodes = Pick<
  MediaPlayerErrors,
  | 'DOWNLOAD_ERROR_ID_CONTENT_CODE'
  | 'DOWNLOAD_ERROR_ID_INITIALIZATION_CODE'
  | 'DOWNLOAD_ERROR_ID_MANIFEST_CODE'
  | 'DOWNLOAD_ERROR_ID_SIDX_CODE'
  | 'DOWNLOAD_ERROR_ID_XLINK_CODE'
  | 'FRAGMENT_LOADER_LOADING_FAILURE_ERROR_CODE'
  | 'FRAGMENT_LOADER_NULL_REQUEST_ERROR_CODE'
  | 'MANIFEST_ERROR_ID_MULTIPLEXED_CODE'
  | 'MANIFEST_ERROR_ID_NOSTREAMS_CODE'
  | 'MANIFEST_ERROR_ID_PARSE_CODE'
  | 'MANIFEST_LOADER_LOADING_FAILURE_ERROR_CODE'
  | 'MANIFEST_LOADER_PARSING_FAILURE_ERROR_CODE'
  | 'SEGMENT_BASE_LOADER_ERROR_CODE'
  | 'TIMED_TEXT_ERROR_ID_PARSE_CODE'
  | 'TIME_SYNC_FAILED_ERROR_CODE'
  | 'XLINK_LOADER_LOADING_FAILURE_ERROR_CODE'
>

export class DashAudioEngine extends MediaElementAudioEngine {
  private readonly createDashPlayer: () => MediaPlayerClass
  private readonly dashEvents: MediaPlayerEvents
  private readonly dashErrorCodes: DashErrorCodes
  private readonly onDashInstanceChange: (instance: MediaPlayerClass | undefined) => void
  private readonly onDispose: () => void
  private settings: MediaPlayerSettingClass
  private dashPlayer?: MediaPlayerClass
  private pendingDashCleanup?: MediaPlayerClass
  private activeSource?: { url: string, playbackUrl: string }
  private adaptiveVariants: AdaptiveVariant[] = []
  private variantIds = new DashVariantIds()
  private adaptiveQualitySelection: AdaptiveQualitySelection = 'auto'
  private pendingManualVariantId?: string
  private hasStartedDisposal = false
  private hasFinishedDisposal = false
  private hasCompletedDisposeCallback = false
  private activeDisposal?: Promise<void>

  constructor(options: DashAudioEngineOptions) {
    super(options.audioElement)
    this.settings = options.settings
    this.createDashPlayer = options.createDashPlayer
    this.dashEvents = options.events
    this.dashErrorCodes = options.errorCodes
    this.onDashInstanceChange = options.onDashInstanceChange
    this.onDispose = options.onDispose
  }

  updateSettings(settings: MediaPlayerSettingClass, settingChanges: DashSettingsChanges): void {
    // AI modified: a reused engine must apply the latest adapter settings to every future dash.js instance.
    this.settings = settings
    if (this.dashPlayer) {
      // AI modified: runtime ABR choices survive unrelated adapter settings while future loads retain their defaults.
      this.dashPlayer.updateSettings(settingsWithChanges(this.dashPlayer.getSettings(), settingChanges))
      this.followDashQualityMode()
    }
  }

  getActiveAdaptivePlayback(): AdaptivePlaybackInfo | undefined {
    return this.activeSource
      ? { protocol: 'dash', implementation: 'dash.js' }
      : undefined
  }

  getAdaptiveVariants(): readonly AdaptiveVariant[] {
    // AI modified: public snapshots cannot mutate the representation metadata used for vendor selection.
    return this.adaptiveVariants.map(variant => ({
      id: variant.id,
      bitrate: variant.bitrate,
      codecs: variant.codecs,
    }))
  }

  getAdaptiveQualitySelection(): AdaptiveQualitySelection {
    return this.adaptiveQualitySelection
  }

  async setAdaptiveQuality(variantId: AdaptiveQualitySelection): Promise<void> {
    if (!this.dashPlayer) {
      throw new GAudioError('PROTOCOL_UNSUPPORTED', 'Manual DASH quality selection requires active dash.js playback')
    }

    if (variantId === 'auto') {
      this.dashPlayer.updateSettings({
        streaming: {
          abr: {
            autoSwitchBitrate: {
              audio: true,
            },
          },
        },
      })
      this.adaptiveQualitySelection = 'auto'
      this.pendingManualVariantId = undefined
      return
    }

    const vendorVariantId = this.variantIds.representationId(variantId)
    if (vendorVariantId === undefined) {
      throw new GAudioError('ADAPTIVE_STREAM_ERROR', `DASH variant ${variantId} is unavailable`)
    }

    // AI modified: wait for dash.js to render a manual request before publishing the completed quality change.
    this.dashPlayer.updateSettings({
      streaming: {
        abr: {
          autoSwitchBitrate: {
            audio: false,
          },
        },
      },
    })
    const previousQualitySelection = this.adaptiveQualitySelection
    const previousManualVariantId = this.pendingManualVariantId
    this.pendingManualVariantId = variantId
    this.adaptiveQualitySelection = variantId
    try {
      // AI modified: public collision-safe identifiers map back to the original dash.js representation identifier.
      this.dashPlayer.setRepresentationForTypeById('audio', vendorVariantId, true)
    }
    catch (error) {
      this.pendingManualVariantId = previousManualVariantId
      this.adaptiveQualitySelection = previousQualitySelection
      try {
        // AI modified: a rejected vendor selection restores ABR mode and the public selection atomically.
        this.dashPlayer.updateSettings({
          streaming: {
            abr: {
              autoSwitchBitrate: {
                audio: previousQualitySelection === 'auto',
              },
            },
          },
        })
      }
      catch {
        // Preserve the vendor selection error that caused the failed operation.
      }
      throw error
    }
  }

  override dispose(): Promise<void> {
    if (this.hasFinishedDisposal) {
      return Promise.resolve()
    }
    if (this.activeDisposal) {
      return this.activeDisposal
    }

    const isRepeatedDisposal = this.hasStartedDisposal
    this.hasStartedDisposal = true
    const cleanupErrors: unknown[] = []

    if (isRepeatedDisposal || this.pendingDashCleanup) {
      try {
        // AI modified: vendor and base retries are independent so one failure cannot starve the other.
        this.resetDashInstance()
      }
      catch (error) {
        cleanupErrors.push(error)
      }
    }

    let baseDisposal = Promise.resolve()
    try {
      baseDisposal = super.dispose()
    }
    catch (error) {
      cleanupErrors.push(error)
    }
    if (!this.hasCompletedDisposeCallback) {
      try {
        this.onDispose()
        this.hasCompletedDisposeCallback = true
      }
      catch (error) {
        cleanupErrors.push(error)
      }
    }

    const cleanup = baseDisposal.catch((error: unknown) => {
      cleanupErrors.push(error)
    }).then(() => {
      if (cleanupErrors.length > 0) {
        throw cleanupErrors[0]
      }
      this.hasFinishedDisposal = true
    })
    // AI modified: vendor, browser, and adapter cleanup share one observable disposal attempt.
    const activeDisposal = cleanup.finally(() => {
      if (this.activeDisposal === activeDisposal) {
        this.activeDisposal = undefined
      }
    })
    this.activeDisposal = activeDisposal
    return activeDisposal
  }

  protected override attachSourceUrl(url: string): void {
    // AI modified: a failed teardown must finish before another vendor instance can be created.
    this.resetDashInstance()
    // AI modified: dash.js CMCD code expects an absolute URL even when callers pass app-relative paths.
    const playbackUrl = globalThis.location === undefined
      ? url
      : new URL(url, globalThis.location.href).href
    // AI modified: match metadata against the session input even after the page URL changes.
    this.activeSource = { url, playbackUrl }
    this.adaptiveVariants = []
    this.variantIds = new DashVariantIds()
    this.adaptiveQualitySelection = 'auto'
    this.pendingManualVariantId = undefined
    const dashPlayer = this.createDashPlayer()
    this.dashPlayer = dashPlayer
    this.onDashInstanceChange(dashPlayer)
    let activePeriod: string | undefined
    // AI modified: dash.js initializes preloaded periods before playback switches to them.
    const activatePeriod = (periodId: string) => {
      if (this.dashPlayer !== dashPlayer || activePeriod === periodId)
        return
      const stream = dashPlayer.getActiveStream()
      if (stream && stream.getStreamId() !== periodId)
        return
      activePeriod = periodId
      this.refreshAdaptiveVariants(periodId)
    }
    dashPlayer.on(this.dashEvents.STREAM_INITIALIZED, (event) => {
      if (!event.error)
        activatePeriod(event.streamInfo.id)
    })
    dashPlayer.on(this.dashEvents.PERIOD_SWITCH_COMPLETED, (event) => {
      if (activePeriod !== undefined && event.toStreamInfo)
        activatePeriod(event.toStreamInfo.id)
    })
    dashPlayer.on(this.dashEvents.STREAM_UPDATED, (payload) => {
      // AI modified: live MPD refreshes update only the active Period's public representations.
      if (
        this.dashPlayer === dashPlayer
        && activePeriod !== undefined
        && 'streamInfo' in payload
        && typeof payload.streamInfo === 'object'
        && payload.streamInfo !== null
        && 'id' in payload.streamInfo
        && payload.streamInfo.id === activePeriod
        && activePeriod === dashPlayer.getActiveStream()?.getStreamId()
      ) {
        this.refreshAdaptiveVariants(activePeriod)
      }
    })
    dashPlayer.on(this.dashEvents.QUALITY_CHANGE_RENDERED, (payload: QualityChangeRenderedEvent) => {
      if (this.dashPlayer === dashPlayer && (!payload.streamId || payload.streamId === activePeriod)) {
        this.handleQualityChangeRendered(payload)
      }
    })
    dashPlayer.on(this.dashEvents.FRAGMENT_LOADING_STARTED, (payload: FragmentLoadingStartedEvent) => {
      if (this.dashPlayer === dashPlayer) {
        this.handleFragmentLoadingStarted(payload)
      }
    })
    dashPlayer.on(this.dashEvents.FRAGMENT_LOADING_COMPLETED, (payload: FragmentLoadingCompletedEvent) => {
      if (this.dashPlayer === dashPlayer) {
        this.handleFragmentLoadingCompleted(payload)
      }
    })
    dashPlayer.on(this.dashEvents.ERROR, (payload: DashErrorEvent) => {
      if (this.dashPlayer === dashPlayer) {
        this.handleDashError(payload)
      }
    })
    dashPlayer.updateSettings(this.settings)
    dashPlayer.initialize(this.audioElement, playbackUrl, false)
    // AI modified: a synchronous fatal vendor error can detach this player before initialize returns.
    if (this.dashPlayer === dashPlayer && this.activeSource?.playbackUrl === playbackUrl) {
      this.events.emit('adaptivechange', {
        protocol: 'dash',
        implementation: 'dash.js',
      })
    }
  }

  protected override detachSourceUrl(): void {
    this.activeSource = undefined
    this.adaptiveVariants = []
    this.variantIds = new DashVariantIds()
    this.adaptiveQualitySelection = 'auto'
    this.pendingManualVariantId = undefined
    let firstDetachError: unknown
    let hasDetachError = false
    try {
      // AI modified: detachment attempts only the active instance; pending cleanup is retried by the next load or dispose.
      this.resetDashInstance(false)
    }
    catch (error) {
      hasDetachError = true
      firstDetachError = error
    }
    try {
      super.detachSourceUrl()
    }
    catch (error) {
      if (!hasDetachError) {
        hasDetachError = true
        firstDetachError = error
      }
    }
    if (hasDetachError) {
      // AI modified: vendor failure remains first while native detachment is still attempted and retryable.
      throw firstDetachError
    }
  }

  protected override isSourceMetadataCurrent(
    event: Event,
    expectedUrl: string,
    eventStartTime: number | undefined,
  ): boolean {
    // AI modified: dash.js uses an internal URL, so ownership requires its current instance and ready replacement media.
    return this.isMediaEventCurrent(event, eventStartTime)
      && this.hasMediaMetadata()
      && this.dashPlayer !== undefined
      && this.activeSource?.url === expectedUrl
  }

  private resetDashInstance(shouldRetryPendingCleanup = true): void {
    const dashPlayer = this.dashPlayer ?? (shouldRetryPendingCleanup ? this.pendingDashCleanup : undefined)
    if (!dashPlayer) {
      return
    }
    if (this.dashPlayer === dashPlayer) {
      this.dashPlayer = undefined
      // AI modified: failed teardown remains internal cleanup state, never an adapter-visible active instance.
      this.onDashInstanceChange(undefined)
    }
    if (this.pendingDashCleanup === dashPlayer) {
      this.pendingDashCleanup = undefined
    }
    try {
      if (dashPlayer) {
        this.resetDashPlayer(dashPlayer)
      }
    }
    catch (error) {
      // AI modified: failed teardown remains owned so a later load or disposal retries it before replacement.
      this.pendingDashCleanup = dashPlayer
      throw error
    }
  }

  private resetDashPlayer(dashPlayer: MediaPlayerClass): void {
    const ownSetMediaKeysDescriptor = Object.getOwnPropertyDescriptor(this.audioElement, 'setMediaKeys')
    const originalSetMediaKeys = this.audioElement.setMediaKeys
    // AI modified: dash.js 5.2 ignores Firefox's rejected setMediaKeys(null) teardown promise.
    const hasMediaKeysGuard = typeof originalSetMediaKeys === 'function' && Reflect.defineProperty(
      this.audioElement,
      'setMediaKeys',
      {
        configurable: true,
        value: (mediaKeys: MediaKeys | null): Promise<void> => (
          originalSetMediaKeys.call(this.audioElement, mediaKeys).catch(() => undefined)
        ),
      },
    )

    try {
      dashPlayer.reset()
    }
    finally {
      if (hasMediaKeysGuard) {
        if (ownSetMediaKeysDescriptor) {
          Reflect.defineProperty(this.audioElement, 'setMediaKeys', ownSetMediaKeysDescriptor)
        }
        else {
          Reflect.deleteProperty(this.audioElement, 'setMediaKeys')
        }
      }
    }
  }

  private refreshAdaptiveVariants(periodId: string): void {
    const variants = this.dashPlayer?.getRepresentationsByType('audio', periodId) ?? []
    const ids = this.variantIds.refresh(variants)
    this.adaptiveVariants = variants.map((representation, index) => ({
      id: ids[index],
      bitrate: representation.bandwidth,
      codecs: representation.codecs ?? undefined,
    }))
    if (
      this.adaptiveQualitySelection !== 'auto'
      && this.variantIds.representationId(this.adaptiveQualitySelection) === undefined
    ) {
      // AI modified: a refreshed manifest cannot leave public state pinned to a representation that disappeared.
      this.dashPlayer?.updateSettings({
        streaming: {
          abr: {
            autoSwitchBitrate: {
              audio: true,
            },
          },
        },
      })
      this.adaptiveQualitySelection = 'auto'
      this.pendingManualVariantId = undefined
    }
    this.followDashQualityMode()
    this.events.emit('manifestloaded', {
      protocol: 'dash',
      implementation: 'dash.js',
      url: this.activeSource?.playbackUrl ?? '',
      // AI modified: event consumers receive a snapshot isolated from the engine's selection metadata.
      variants: this.getAdaptiveVariants(),
    })
  }

  private readonly handleQualityChangeRendered = (payload: QualityChangeRenderedEvent): void => {
    if (payload.mediaType !== 'audio') {
      return
    }

    this.followDashQualityMode()

    const variantId = this.variantIds.publicId(payload.newRepresentation?.id)
    const isManualSelection = variantId !== undefined && variantId === this.pendingManualVariantId
    if (isManualSelection) {
      this.pendingManualVariantId = undefined
    }

    this.events.emit('variantchange', {
      protocol: 'dash',
      implementation: 'dash.js',
      previousVariantId: this.variantIds.publicId(payload.oldRepresentation?.id),
      variantId,
      bitrate: payload.newRepresentation?.bandwidth,
      reason: isManualSelection
        ? 'manual'
        : payload.oldRepresentation
          ? 'automatic'
          : 'initial',
    })
  }

  private readonly handleFragmentLoadingStarted = (payload: FragmentLoadingStartedEvent): void => {
    if (payload.request.mediaType !== 'audio') {
      return
    }

    this.events.emit('segmentloadstart', {
      protocol: 'dash',
      implementation: 'dash.js',
      url: payload.request.url ?? undefined,
      variantId: this.variantIds.segmentId(payload.request),
      duration: payload.request.duration,
    })
  }

  private readonly handleFragmentLoadingCompleted = (payload: FragmentLoadingCompletedEvent): void => {
    // AI modified: dash.js also completes failed requests; its declarations omit the runtime error field.
    if (payload.request.mediaType !== 'audio' || ('error' in payload && payload.error)) {
      return
    }

    this.events.emit('segmentloaded', {
      protocol: 'dash',
      implementation: 'dash.js',
      url: payload.request.url ?? undefined,
      variantId: this.variantIds.segmentId(payload.request),
      duration: payload.request.duration,
    })
  }

  private readonly handleDashError = (payload: DashErrorEvent): void => {
    const dashPlayer = this.dashPlayer
    const category = this.errorCategory(payload)
    // AI modified: use the same recoverable runtime codes as video while preserving legacy download events.
    const isRecoverable = typeof payload.error === 'object' && payload.error !== null
      ? canRecoverDashError(payload.error.code, this.dashErrorCodes)
      : payload.error === 'cc' || category === 'segment' || category === 'network'
    const isFatal = !isRecoverable
    const vendorErrorCode = this.dashErrorCode(payload)
    const streamError: AdaptiveStreamError = {
      protocol: 'dash',
      implementation: 'dash.js',
      category,
      isFatal,
      code: vendorErrorCode,
      cause: payload,
    }
    this.events.emit('streamerror', streamError)

    if (isFatal && dashPlayer === this.dashPlayer) {
      // AI modified: a stream listener's source replacement owns the next DASH load.
      const errorCode = adaptiveErrorCode(category)
      const error = new GAudioError(errorCode, `DASH playback failed: ${vendorErrorCode ?? 'unknown error'}`, payload)
      this.events.emit('error', error)
      if (dashPlayer !== this.dashPlayer) {
        // AI modified: an error listener's source replacement cannot be rejected by the old DASH player.
        return
      }
      this.rejectActiveLoad(error)
    }
  }

  private followDashQualityMode(): void {
    const dashPlayer = this.dashPlayer
    if (!dashPlayer) {
      return
    }
    // AI modified: explicit ABR settings report the actual mode, including an initially fixed representation.
    if (dashPlayer.getSettings().streaming?.abr?.autoSwitchBitrate?.audio !== false) {
      this.adaptiveQualitySelection = 'auto'
      this.pendingManualVariantId = undefined
      return
    }
    if (this.adaptiveQualitySelection === 'auto' && this.adaptiveVariants.length > 0) {
      const currentRepresentation = dashPlayer.getCurrentRepresentationForType('audio')
      const variantId = this.variantIds.publicId(currentRepresentation?.id)
      if (variantId !== undefined && this.adaptiveVariants.some(variant => variant.id === variantId)) {
        this.adaptiveQualitySelection = variantId
      }
    }
  }

  private errorCategory(payload: DashErrorEvent): AdaptiveStreamError['category'] {
    // AI modified: legacy caption events describe the same media failure as timed text parsing.
    if (payload.error === 'cc') {
      return 'media'
    }
    if (payload.error === 'manifestError') {
      return 'manifest'
    }
    if (payload.error === 'download') {
      const downloadId = payload.event.id.toLowerCase()
      if (downloadId.includes('manifest')) {
        return 'manifest'
      }
      return downloadId.includes('content') || downloadId.includes('initialization')
        ? 'segment'
        : 'network'
    }
    if (typeof payload.error === 'object' && payload.error !== null) {
      return dashErrorCategory(payload.error.code, this.dashErrorCodes)
    }
    return 'other'
  }

  private dashErrorCode(payload: DashErrorEvent): string | undefined {
    if (typeof payload.error === 'object' && payload.error !== null) {
      return String(payload.error.code)
    }
    if ('event' in payload && typeof payload.event === 'object' && payload.event && 'id' in payload.event) {
      return String(payload.event.id)
    }
    return payload.error
  }
}
