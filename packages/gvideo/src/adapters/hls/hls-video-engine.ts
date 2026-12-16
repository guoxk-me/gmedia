import { adaptiveErrorCode, hlsErrorCategory, HlsVariantIds } from '@guoxk/media-core'
import Hls, { type Fragment, type HlsConfig } from 'hls.js'
import { MediaElementVideoEngine } from '../../engine/media-element-video-engine'
import { GVideoError } from '../../errors/errors'
import type { AdaptivePlaybackInfo, AdaptiveQualitySelection, AdaptiveVariant } from '../adaptive-video-types'

/** A native video session with either browser-managed HLS or a session-owned hls.js instance. */
export class HlsVideoEngine extends MediaElementVideoEngine {
  private playback?: AdaptivePlaybackInfo
  private hls?: Hls
  private pendingDestroy?: Hls
  private variantIds = new HlsVariantIds('index')
  private variants: readonly AdaptiveVariant[] = []
  private qualitySelection = 'auto'
  private pendingManualId?: string

  constructor(element: HTMLVideoElement, private readonly implementation: 'native' | 'hls.js', private readonly config: Partial<HlsConfig>) {
    super(element)
  }

  getActiveAdaptivePlayback(): AdaptivePlaybackInfo | undefined {
    return this.playback && { ...this.playback }
  }

  getAdaptiveVariants(): readonly AdaptiveVariant[] {
    return this.variants.map(variant => ({ ...variant }))
  }

  getAdaptiveQualitySelection(): AdaptiveQualitySelection {
    return this.qualitySelection
  }

  async setAdaptiveQuality(variantId: AdaptiveQualitySelection): Promise<void> {
    const hls = this.hls
    if (!hls) {
      if (this.playback?.implementation === 'native' && variantId === 'auto') return
      throw new GVideoError('PROTOCOL_UNSUPPORTED', 'Manual HLS quality selection requires an active hls.js session')
    }
    if (variantId === 'auto') {
      hls.loadLevel = -1
      this.qualitySelection = 'auto'
      this.pendingManualId = undefined
      return
    }
    const index = this.variantIds.indexOf(variantId)
    if (index === undefined) {
      throw new GVideoError('ADAPTIVE_STREAM_ERROR', `Unknown HLS variant ${variantId}`)
    }
    hls.nextLevel = index
    this.qualitySelection = variantId
    this.pendingManualId = variantId
  }

  protected override detachSourceUrl(): void {
    // AI modified: abort listeners cannot propagate destroy failures to the caller of dispose().
    this.pendingDestroy ??= this.hls
    this.hls = undefined
    this.playback = undefined
    this.variantIds = new HlsVariantIds('index')
    this.variants = []
    this.qualitySelection = 'auto'
    this.pendingManualId = undefined
    try {
      this.pendingDestroy?.destroy()
      this.pendingDestroy = undefined
    } finally {
      super.detachSourceUrl()
    }
  }

  protected override attachSourceUrl(url: string, signal: AbortSignal): void {
    const playback = { protocol: 'hls', implementation: this.implementation } as const
    this.playback = playback
    this.events.emit('adaptivechange', { ...playback })
    if (signal.aborted) return
    if (this.implementation === 'native') {
      super.attachSourceUrl(url, signal)
      return
    }

    const element = this.getVideoElement()
    const config = { ...this.config }
    if (element.crossOrigin === 'use-credentials') {
      config.xhrSetup ??= xhr => { xhr.withCredentials = true }
      config.fetchSetup ??= (context, init) => new Request(context.url, { ...init, credentials: 'include' })
    }
    const hls = new Hls(config)
    this.hls = hls
    let previousVariantId: string | undefined
    let hasManifest = false
    const refreshManifest = (levels: Hls['levels']) => {
      // AI modified: use the SDK's filtered order and reapply a manual selection by identity after reordering.
      const ids = this.variantIds.refresh(levels)
      this.variants = levels.map((level, index) => ({
        id: ids[index], bitrate: level.bitrate, width: level.width || undefined,
        height: level.height || undefined, frameRate: level.frameRate || undefined, codecs: level.codecs || undefined,
      }))
      if (this.qualitySelection !== 'auto') {
        const index = this.variantIds.indexOf(this.qualitySelection)
        if (index === undefined) {
          this.qualitySelection = 'auto'
          this.pendingManualId = undefined
          hls.loadLevel = -1
        } else if (hls.manualLevel !== index) {
          hls.nextLevel = index
        }
      }
      if (!signal.aborted) this.events.emit('manifestloaded', { ...playback, url: hls.url ?? url, variants: this.getAdaptiveVariants() })
    }
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      if (signal.aborted) return
      hasManifest = true
      refreshManifest(hls.levels)
    })
    hls.on(Hls.Events.LEVELS_UPDATED, (_, { levels }) => {
      if (hasManifest && !signal.aborted) refreshManifest(levels)
    })
    hls.on(Hls.Events.LEVEL_SWITCHED, (_, { level }) => {
      if (signal.aborted) return
      const variantId = this.variantIds.idAt(level)
      if (variantId === undefined) return
      const isManual = this.pendingManualId === variantId
      if (isManual) this.pendingManualId = undefined
      const previous = previousVariantId
      previousVariantId = variantId
      this.events.emit('variantchange', {
        ...playback, variantId, previousVariantId: previous, bitrate: this.variants[level]?.bitrate,
        reason: isManual ? 'manual' : previous === undefined ? 'initial' : 'automatic',
      })
    })
    const segment = (name: 'segmentloadstart' | 'segmentloaded', frag: Fragment): void => {
      if (signal.aborted || frag.type !== 'main') return
      this.events.emit(name, { ...playback, url: frag.url, variantId: this.variantIds.idAt(frag.level), duration: frag.duration })
    }
    hls.on(Hls.Events.FRAG_LOADING, (_, { frag }) => segment('segmentloadstart', frag))
    hls.on(Hls.Events.FRAG_LOADED, (_, { frag }) => segment('segmentloaded', frag))
    hls.on(Hls.Events.ERROR, (_, error) => {
      if (signal.aborted) return
      // AI modified: listeners can edit the vendor cause or release the stream while inspecting it.
      const { details, fatal } = error
      const category = hlsErrorCategory(details, error.type, Hls.ErrorTypes)
      this.events.emit('streamerror', { ...playback, category, isFatal: fatal, code: details, cause: error })
      if (fatal && !signal.aborted) {
        this.failSession(new GVideoError(adaptiveErrorCode(category), `HLS playback failed: ${details}`, error))
      }
    })
    hls.attachMedia(element)
    if (!signal.aborted) hls.loadSource(url)
  }
}
