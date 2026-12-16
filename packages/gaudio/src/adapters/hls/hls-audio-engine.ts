// @env browser

import type Hls from 'hls.js'
import type {
  ErrorData,
  FragLoadedData,
  FragLoadingData,
  HlsConfig,
  LevelSwitchedData,
  ManifestParsedData,
} from 'hls.js'
import type {
  AdaptivePlaybackInfo,
  AdaptiveQualitySelection,
  AdaptiveStreamError,
  AdaptiveVariant,
} from '../adaptive-audio-types'
import { adaptiveErrorCode, hlsErrorCategory, HlsVariantIds } from '@guoxk/media-core'
import { MediaElementAudioEngine } from '../../engine/media-element-audio-engine'
import { GAudioError } from '../../errors/errors'

type HlsEvents = typeof import('hls.js').Events
type HlsErrorTypes = typeof import('hls.js').ErrorTypes

export type HlsPlaybackImplementation = 'native' | 'hls.js'

export interface HlsEngineRuntime {
  createHls: (config: Partial<HlsConfig>) => Hls
  events: HlsEvents
  errorTypes: HlsErrorTypes
}

interface HlsAudioEngineOptions {
  implementation: HlsPlaybackImplementation
  config: Partial<HlsConfig>
  audioElement: HTMLAudioElement
  hlsRuntime?: HlsEngineRuntime
  onHlsInstanceChange: (instance: Hls | undefined) => void
  onDispose: () => void
}

export interface HlsReloadOptions {
  restorePosition: boolean
  resumePlayback?: boolean
}

export class HlsAudioEngine extends MediaElementAudioEngine {
  private readonly implementation: HlsPlaybackImplementation
  private readonly hlsRuntime?: HlsEngineRuntime
  private readonly onHlsInstanceChange: (instance: Hls | undefined) => void
  private readonly onDispose: () => void
  private config: Partial<HlsConfig>
  private hls?: Hls
  private pendingHlsCleanup?: Hls
  private activeUrl?: string
  private reloadUrl?: string
  private previousVariantId?: string
  private adaptiveVariants: AdaptiveVariant[] = []
  private variantIds = new HlsVariantIds('level')
  private adaptiveQualitySelection: AdaptiveQualitySelection = 'auto'
  private pendingManualLevelIndex?: number
  private manualSelectionIntentId = 0
  private rejectMetadataWait?: (error: GAudioError) => void
  private publishedReloadError?: GAudioError
  private publishedReloadErrorGeneration?: number
  private pendingReloadResumePlayback?: boolean
  private reloadGeneration = 0
  private playbackIntentId = 0
  private positionIntentId = 0
  private hasParsedCurrentManifest = false
  private hasStartedDisposal = false
  private hasFinishedDisposal = false
  private hasCompletedDisposeCallback = false
  private activeDisposal?: Promise<void>

  constructor(options: HlsAudioEngineOptions) {
    super(options.audioElement)
    this.implementation = options.implementation
    this.config = options.config
    this.hlsRuntime = options.hlsRuntime
    this.onHlsInstanceChange = options.onHlsInstanceChange
    this.onDispose = options.onDispose
  }

  override play(): Promise<void> {
    this.playbackIntentId += 1
    if (this.pendingReloadResumePlayback !== undefined) {
      this.pendingReloadResumePlayback = true
    }
    return super.play()
  }

  override pause(): void {
    const shouldPublishPause = this.pendingReloadResumePlayback === true && this.isPaused()
    const reloadGeneration = this.reloadGeneration
    const playbackIntentId = ++this.playbackIntentId
    if (this.pendingReloadResumePlayback !== undefined) {
      this.pendingReloadResumePlayback = false
    }
    super.pause()
    if (
      shouldPublishPause
      && reloadGeneration === this.reloadGeneration
      && playbackIntentId === this.playbackIntentId
      && this.isPaused()
    ) {
      // AI modified: an explicit pause during silent replacement still updates the player unless a newer control took over.
      this.events.emit('pause', undefined)
    }
  }

  override stop(): void {
    this.playbackIntentId += 1
    this.positionIntentId += 1
    if (this.pendingReloadResumePlayback !== undefined) {
      this.pendingReloadResumePlayback = false
    }
    super.stop()
  }

  override seek(seconds: number): Promise<void> {
    this.positionIntentId += 1
    return super.seek(seconds)
  }

  override fastSeek(seconds: number): Promise<void> {
    this.positionIntentId += 1
    return super.fastSeek(seconds)
  }

  async reload(config: Partial<HlsConfig>, options: HlsReloadOptions): Promise<void> {
    this.config = config
    if (this.implementation !== 'hls.js' || !this.activeUrl) {
      return
    }

    const currentTime = this.getCurrentTime()
    const shouldResume = options.resumePlayback ?? this.pendingReloadResumePlayback ?? !this.isPaused()
    const shouldPublishPause = !shouldResume && this.pendingReloadResumePlayback === true && this.isPaused()
    const playbackIntentId = this.playbackIntentId
    const positionIntentId = this.positionIntentId
    const reloadGeneration = ++this.reloadGeneration
    const metadataEventStartTime = new Event('gaudio-hls-reload').timeStamp
    this.pendingReloadResumePlayback = shouldResume
    this.rejectMetadataWait?.(this.reloadAbortedError())
    this.cancelActiveSeek()
    if (shouldResume) {
      // AI modified: resumable replacement stays a silent internal pause until playback is restored.
      this.pauseWithoutEvent()
    }
    else {
      // AI modified: a reload that intentionally remains paused must update the public player lifecycle.
      super.pause()
    }
    this.publishedReloadError = undefined
    this.publishedReloadErrorGeneration = undefined
    // AI modified: one observer owns the canonical public error throughout metadata and state restoration.
    const removeReloadErrorListener = this.events.on('error', (error) => {
      if (reloadGeneration !== this.reloadGeneration) {
        return
      }
      this.publishedReloadError = error
      this.publishedReloadErrorGeneration = reloadGeneration
      this.rejectMetadataWait?.(error)
    })

    let hasReplacementMetadata = false
    try {
      const metadataReady = this.waitForMetadata(reloadGeneration, metadataEventStartTime)
      // AI modified: vendor setup can fail synchronously before the metadata promise is awaited.
      void metadataReady.catch(() => {})
      // AI modified: a reloaded hls.js instance starts a fresh manifest and variant lifecycle.
      this.previousVariantId = undefined
      this.adaptiveVariants = []
      this.variantIds = new HlsVariantIds('level')
      this.adaptiveQualitySelection = 'auto'
      this.pendingManualLevelIndex = undefined
      this.destroyHlsInstance()
      this.createHlsInstance(this.reloadUrl ?? this.activeUrl)
      if (
        shouldPublishPause
        && reloadGeneration === this.reloadGeneration
        && playbackIntentId === this.playbackIntentId
        && this.isPaused()
      ) {
        // AI modified: disabling a prior reload's silent resume updates state after replacement setup, so listeners control the new source.
        this.events.emit('pause', undefined)
      }
      await metadataReady
      hasReplacementMetadata = true
      this.assertCurrentReload(reloadGeneration)

      // AI modified: newer user controls supersede only their restoration dimension; internal calls keep those intents intact.
      if (options.restorePosition && Number.isFinite(currentTime) && positionIntentId === this.positionIntentId) {
        await super.seek(currentTime)
        this.assertCurrentReload(reloadGeneration)
      }
      if (shouldResume && playbackIntentId === this.playbackIntentId) {
        await super.play()
        this.assertCurrentReload(reloadGeneration)
      }
    }
    catch (error) {
      if (!hasReplacementMetadata && reloadGeneration === this.reloadGeneration) {
        try {
          // AI modified: a replacement that fails during setup or metadata never remains adapter-visible.
          this.destroyHlsInstance(false)
        }
        catch {
          // Preserve the reload error while retaining failed vendor cleanup for a later retry.
        }
      }
      let playerError: GAudioError
      if (reloadGeneration !== this.reloadGeneration) {
        playerError = this.reloadAbortedError()
      }
      else if (
        this.publishedReloadError !== undefined
        && this.publishedReloadErrorGeneration === reloadGeneration
      ) {
        // AI modified: promise rejection reuses the error already delivered by the engine event channel.
        playerError = this.publishedReloadError
      }
      else if (error instanceof GAudioError) {
        playerError = error
      }
      else {
        playerError = new GAudioError('ADAPTIVE_STREAM_ERROR', 'HLS configuration reload failed', error)
      }
      if (reloadGeneration === this.reloadGeneration) {
        this.rejectMetadataWait?.(playerError)
      }
      if (
        playerError.code !== 'LOAD_ABORTED'
        && (
          playerError !== this.publishedReloadError
          || this.publishedReloadErrorGeneration !== reloadGeneration
        )
      ) {
        this.events.emit('error', playerError)
      }
      throw playerError
    }
    finally {
      removeReloadErrorListener()
      if (reloadGeneration === this.reloadGeneration) {
        this.rejectMetadataWait?.(this.reloadAbortedError())
        this.rejectMetadataWait = undefined
        this.publishedReloadError = undefined
        this.publishedReloadErrorGeneration = undefined
        this.pendingReloadResumePlayback = undefined
      }
    }
  }

  updateConfig(config: Partial<HlsConfig>): void {
    // AI modified: next-load updates must reach a reused engine without recreating active playback.
    this.config = config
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

    if (isRepeatedDisposal || this.pendingHlsCleanup) {
      try {
        // AI modified: vendor and base retries are independent so one failure cannot starve the other.
        this.destroyHlsInstance()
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

  getActiveAdaptivePlayback(): AdaptivePlaybackInfo | undefined {
    return this.activeUrl && (this.implementation === 'native' || this.hls)
      ? { protocol: 'hls', implementation: this.implementation }
      : undefined
  }

  getAdaptiveVariants(): readonly AdaptiveVariant[] {
    // AI modified: public snapshots cannot mutate the level metadata used for vendor selection.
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
    if (this.implementation === 'native' && variantId === 'auto' && this.activeUrl) {
      // AI modified: automatic quality is already the only valid mode for active native HLS playback.
      this.adaptiveQualitySelection = 'auto'
      this.pendingManualLevelIndex = undefined
      return
    }

    if (this.implementation !== 'hls.js' || !this.hls) {
      throw new GAudioError('PROTOCOL_UNSUPPORTED', 'Manual HLS quality selection requires hls.js playback')
    }

    if (variantId === 'auto') {
      this.hls.loadLevel = -1
      this.adaptiveQualitySelection = 'auto'
      this.pendingManualLevelIndex = undefined
      this.manualSelectionIntentId += 1
      return
    }

    const levelIndex = this.variantIds.indexOf(variantId)
    if (levelIndex === undefined) {
      throw new GAudioError('ADAPTIVE_STREAM_ERROR', `HLS variant ${variantId} is unavailable`)
    }

    // AI modified: use the next segment switch path so manual selection does not interrupt current audio.
    this.hls.nextLevel = levelIndex
    this.adaptiveQualitySelection = variantId
    // AI modified: report the manual change only when hls.js confirms the runtime level actually switched.
    this.pendingManualLevelIndex = levelIndex
    this.manualSelectionIntentId += 1
  }

  protected override isSourceMetadataCurrent(
    event: Event,
    expectedUrl: string,
    eventStartTime: number | undefined,
  ): boolean {
    if (this.implementation === 'native') {
      return super.isSourceMetadataCurrent(event, expectedUrl, eventStartTime)
    }
    // AI modified: hls.js ownership requires both its current manifest and replacement-media readiness.
    return this.isMediaEventCurrent(event, eventStartTime)
      && this.hasMediaMetadata()
      && this.activeUrl === expectedUrl
      && this.hls !== undefined
      && this.hasParsedCurrentManifest
  }

  protected override attachSourceUrl(url: string): void {
    if (this.implementation === 'hls.js') {
      // AI modified: a failed teardown must finish before another vendor instance can be created.
      this.destroyHlsInstance()
    }
    this.activeUrl = url
    this.previousVariantId = undefined
    this.adaptiveVariants = []
    this.variantIds = new HlsVariantIds('level')
    this.adaptiveQualitySelection = 'auto'
    this.pendingManualLevelIndex = undefined
    this.pendingReloadResumePlayback = undefined
    this.hasParsedCurrentManifest = false

    if (this.implementation === 'native') {
      super.attachSourceUrl(url)
    }
    else {
      this.createHlsInstance(url)
    }

    // AI modified: a synchronous fatal vendor error can detach this source before attachment returns.
    if (this.activeUrl === url && (this.implementation === 'native' || this.hls !== undefined)) {
      this.events.emit('adaptivechange', {
        protocol: 'hls',
        implementation: this.implementation,
      })
    }
  }

  protected override detachSourceUrl(): void {
    // AI modified: removing a source invalidates every in-flight reload restoration step.
    this.reloadGeneration += 1
    this.rejectMetadataWait?.(new GAudioError('LOAD_ABORTED', 'HLS reload was interrupted by source removal'))
    this.activeUrl = undefined
    this.reloadUrl = undefined
    this.previousVariantId = undefined
    this.adaptiveVariants = []
    this.variantIds = new HlsVariantIds('level')
    this.adaptiveQualitySelection = 'auto'
    this.pendingManualLevelIndex = undefined
    this.pendingReloadResumePlayback = undefined
    this.hasParsedCurrentManifest = false
    let firstDetachError: unknown
    let hasDetachError = false
    try {
      // AI modified: detachment attempts only the active instance; pending cleanup is retried by the next load or dispose.
      this.destroyHlsInstance(false)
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

  private createHlsInstance(url: string): void {
    if (!this.hlsRuntime) {
      throw new GAudioError('PROTOCOL_UNSUPPORTED', 'hls.js runtime is unavailable')
    }

    const hls = this.hlsRuntime.createHls(this.config)
    const events = this.hlsRuntime.events
    this.hls = hls
    this.hasParsedCurrentManifest = false
    this.onHlsInstanceChange(hls)
    // AI modified: instance-bound listeners ignore queued events from a destroyed source after replacement.
    hls.on(events.MANIFEST_PARSED, (event, payload) => {
      if (this.hls === hls) {
        this.handleManifestParsed(event, payload)
      }
    })
    hls.on(events.LEVELS_UPDATED, (_event, payload) => {
      // AI modified: codec recovery and content steering can remove or reorder playable levels.
      if (this.hls === hls && this.hasParsedCurrentManifest) {
        this.refreshAdaptiveVariants(payload.levels)
      }
    })
    hls.on(events.LEVEL_SWITCHED, (event, payload) => {
      if (this.hls === hls) {
        this.handleLevelSwitched(event, payload)
      }
    })
    hls.on(events.FRAG_LOADING, (event, payload) => {
      if (this.hls === hls) {
        this.handleFragmentLoading(event, payload)
      }
    })
    hls.on(events.FRAG_LOADED, (event, payload) => {
      if (this.hls === hls) {
        this.handleFragmentLoaded(event, payload)
      }
    })
    hls.on(events.ERROR, (event, payload) => {
      if (this.hls === hls) {
        this.handleHlsError(event, payload)
      }
    })
    hls.attachMedia(this.audioElement)
    hls.loadSource(url)
    // AI modified: keep the manifest resolved by hls.js across route changes and reload retries.
    if (this.hls === hls) {
      this.reloadUrl = hls.url ?? url
    }
  }

  private destroyHlsInstance(shouldRetryPendingCleanup = true): void {
    const hls = this.hls ?? (shouldRetryPendingCleanup ? this.pendingHlsCleanup : undefined)
    if (!hls) {
      return
    }
    if (this.hls === hls) {
      this.hls = undefined
      // AI modified: failed teardown remains internal cleanup state, never an adapter-visible active instance.
      this.onHlsInstanceChange(undefined)
    }
    if (this.pendingHlsCleanup === hls) {
      this.pendingHlsCleanup = undefined
    }
    try {
      hls?.destroy()
    }
    catch (error) {
      // AI modified: failed teardown remains owned so a later reload or disposal can retry before replacing it.
      this.pendingHlsCleanup = hls
      throw error
    }
  }

  private waitForMetadata(reloadGeneration: number, eventStartTime: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const abortController = new AbortController()
      const rejectMetadataWait = (error: GAudioError): void => {
        abortController.abort()
        if (this.rejectMetadataWait === rejectMetadataWait) {
          this.rejectMetadataWait = undefined
        }
        reject(error)
      }
      const finish = (event: Event): void => {
        // AI modified: a late old-media task cannot restore reload state while the replacement is HAVE_NOTHING.
        if (
          reloadGeneration !== this.reloadGeneration
          || !this.hasParsedCurrentManifest
          || !this.isMediaEventCurrent(event, eventStartTime)
          || !this.hasMediaMetadata()
        ) {
          return
        }
        abortController.abort()
        if (this.rejectMetadataWait === rejectMetadataWait) {
          this.rejectMetadataWait = undefined
        }
        resolve()
      }
      this.rejectMetadataWait = rejectMetadataWait
      this.audioElement.addEventListener('loadedmetadata', finish, {
        signal: abortController.signal,
      })
    })
  }

  private readonly handleManifestParsed = (_event: HlsEvents['MANIFEST_PARSED'], _payload: ManifestParsedData): void => {
    // AI modified: metadata is accepted only after the active hls.js instance parses its own manifest.
    this.hasParsedCurrentManifest = true
    // AI modified: hls.js runtime levels are the playable, filtered order used by every level index event.
    this.refreshAdaptiveVariants(this.hls?.levels ?? [])
  }

  private readonly handleLevelSwitched = (_event: HlsEvents['LEVEL_SWITCHED'], payload: LevelSwitchedData): void => {
    const hls = this.hls
    const reloadGeneration = this.reloadGeneration
    const variantId = this.variantIds.idAt(payload.level)
    if (variantId === undefined) {
      return
    }
    const variant = this.adaptiveVariants[payload.level]
    const isManualChange = this.pendingManualLevelIndex === payload.level
    const manualSelectionIntentId = this.manualSelectionIntentId
    this.events.emit('variantchange', {
      protocol: 'hls',
      implementation: 'hls.js',
      previousVariantId: this.previousVariantId,
      variantId,
      bitrate: variant?.bitrate,
      // AI modified: an explicitly requested first switch remains manual even without a previous variant.
      reason: isManualChange ? 'manual' : this.previousVariantId === undefined ? 'initial' : 'automatic',
    })
    if (hls !== this.hls || reloadGeneration !== this.reloadGeneration) {
      // AI modified: a listener-started reload owns the fresh variant history and manual selection state.
      return
    }
    this.previousVariantId = variantId
    if (isManualChange && manualSelectionIntentId === this.manualSelectionIntentId) {
      // AI modified: a listener's reentrant quality request owns its pending manual marker.
      this.pendingManualLevelIndex = undefined
    }
  }

  private readonly handleFragmentLoading = (_event: HlsEvents['FRAG_LOADING'], payload: FragLoadingData): void => {
    this.events.emit('segmentloadstart', {
      protocol: 'hls',
      implementation: 'hls.js',
      url: payload.frag.url,
      variantId: this.variantIds.idAt(payload.frag.level),
      duration: payload.frag.duration,
    })
  }

  private readonly handleFragmentLoaded = (_event: HlsEvents['FRAG_LOADED'], payload: FragLoadedData): void => {
    this.events.emit('segmentloaded', {
      protocol: 'hls',
      implementation: 'hls.js',
      url: payload.frag.url,
      variantId: this.variantIds.idAt(payload.frag.level),
      duration: payload.frag.duration,
    })
  }

  private readonly handleHlsError = (_event: HlsEvents['ERROR'], payload: ErrorData): void => {
    // AI modified: capture terminal fields before listeners can mutate the diagnostic vendor payload.
    const hls = this.hls
    const reloadGeneration = this.reloadGeneration
    const isFatal = payload.fatal
    const details = payload.details
    const category = hlsErrorCategory(details, payload.type, this.hlsRuntime?.errorTypes)
    const streamError: AdaptiveStreamError = {
      protocol: 'hls',
      implementation: 'hls.js',
      category,
      isFatal,
      code: details,
      cause: payload,
    }
    this.events.emit('streamerror', streamError)

    if (
      isFatal
      && hls === this.hls
      && reloadGeneration === this.reloadGeneration
    ) {
      // AI modified: an old fatal event cannot reject or label a reload started by its listener.
      const errorCode = adaptiveErrorCode(category)
      const error = new GAudioError(errorCode, `HLS playback failed: ${details}`, payload)
      this.events.emit('error', error)
      if (hls !== this.hls || reloadGeneration !== this.reloadGeneration) {
        // AI modified: an error listener's replacement owns its metadata wait and reload diagnostics.
        return
      }
      this.publishedReloadError = error
      this.publishedReloadErrorGeneration = this.reloadGeneration
      this.rejectMetadataWait?.(error)
      this.rejectActiveLoad(error)
    }
  }

  private refreshAdaptiveVariants(levels: ManifestParsedData['levels']): void {
    const pendingVariantId = this.pendingManualLevelIndex === undefined
      ? undefined
      : this.variantIds.idAt(this.pendingManualLevelIndex)
    const ids = this.variantIds.refresh(levels)
    this.adaptiveVariants = levels.map((level, levelIndex) => ({
      id: ids[levelIndex],
      bitrate: level.bitrate,
      codecs: level.audioCodec ?? level.codecSet,
    }))
    this.pendingManualLevelIndex = pendingVariantId === undefined
      ? undefined
      : this.variantIds.indexOf(pendingVariantId)
    if (this.adaptiveQualitySelection !== 'auto' && this.hls) {
      const selectedLevelIndex = this.variantIds.indexOf(this.adaptiveQualitySelection)
      if (selectedLevelIndex === undefined) {
        // AI modified: a removed manual level must release ABR instead of retaining an invalid selection.
        this.adaptiveQualitySelection = 'auto'
        this.pendingManualLevelIndex = undefined
        this.manualSelectionIntentId += 1
        this.hls.loadLevel = -1
      }
      else {
        this.hls.nextLevel = selectedLevelIndex
      }
    }
    this.events.emit('manifestloaded', {
      protocol: 'hls',
      implementation: 'hls.js',
      url: this.activeUrl ?? '',
      variants: this.getAdaptiveVariants(),
    })
  }

  private assertCurrentReload(reloadGeneration: number): void {
    if (reloadGeneration !== this.reloadGeneration) {
      throw this.reloadAbortedError()
    }
  }

  private reloadAbortedError(): GAudioError {
    return new GAudioError('LOAD_ABORTED', 'HLS configuration reload was superseded by a newer reload')
  }
}
