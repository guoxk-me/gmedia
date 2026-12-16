import Hls, { type Fragment, type HlsConfig } from 'hls.js'
import { MediaElementVideoEngine } from '../../engine/media-element-video-engine'
import { GVideoError } from '../../errors/errors'
import type { AdaptivePlaybackInfo, AdaptiveQualitySelection, AdaptiveStreamError, AdaptiveVariant } from '../adaptive-video-types'

/** A native video session with either browser-managed HLS or a session-owned hls.js instance. */
export class HlsVideoEngine extends MediaElementVideoEngine {
  private playback?: AdaptivePlaybackInfo
  private hls?: Hls

  constructor(element: HTMLVideoElement, private readonly implementation: 'native' | 'hls.js', private readonly config: Partial<HlsConfig>) {
    super(element)
  }

  getActiveAdaptivePlayback(): AdaptivePlaybackInfo | undefined {
    return this.playback
  }

  getAdaptiveVariants(): readonly AdaptiveVariant[] {
    // AI modified: use the SDK's playable level order after codec filtering and bitrate sorting.
    return this.hls?.levels.map((level, index) => ({
      id: String(index),
      bitrate: level.bitrate,
      width: level.width || undefined,
      height: level.height || undefined,
      frameRate: level.frameRate || undefined,
      codecs: level.codecs || undefined,
    })) ?? []
  }

  getAdaptiveQualitySelection(): AdaptiveQualitySelection {
    const selected = this.hls?.manualLevel ?? -1
    return selected < 0 ? 'auto' : String(selected)
  }

  async setAdaptiveQuality(variantId: AdaptiveQualitySelection): Promise<void> {
    const hls = this.hls
    if (!hls) {
      if (this.playback?.implementation === 'native' && variantId === 'auto') return
      throw new GVideoError('PROTOCOL_UNSUPPORTED', 'Manual HLS quality selection requires an active hls.js session')
    }
    if (variantId === 'auto') {
      hls.loadLevel = -1
      return
    }
    const index = Number(variantId)
    if (!Number.isInteger(index) || String(index) !== variantId || !hls.levels[index]) {
      throw new GVideoError('ADAPTIVE_STREAM_ERROR', `Unknown HLS variant ${variantId}`)
    }
    hls.nextLevel = index
  }

  protected override attachSourceUrl(url: string, signal: AbortSignal): void {
    const playback = { protocol: 'hls', implementation: this.implementation } as const
    this.playback = playback
    signal.addEventListener('abort', () => {
      this.playback = undefined
      const client = this.hls
      this.hls = undefined
      client?.destroy()
    }, { once: true })
    this.events.emit('adaptivechange', playback)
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
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      if (!signal.aborted) this.events.emit('manifestloaded', { ...playback, url: hls.url ?? url, variants: this.getAdaptiveVariants() })
    })
    hls.on(Hls.Events.LEVEL_SWITCHED, (_, { level }) => {
      if (signal.aborted) return
      const variantId = String(level)
      const previous = previousVariantId
      previousVariantId = variantId
      this.events.emit('variantchange', {
        ...playback, variantId, previousVariantId: previous, bitrate: hls.levels[level]?.bitrate,
        reason: hls.manualLevel === level ? 'manual' : previous === undefined ? 'initial' : 'automatic',
      })
    })
    const segment = (name: 'segmentloadstart' | 'segmentloaded', frag: Fragment): void => {
      if (signal.aborted || frag.type !== 'main') return
      this.events.emit(name, { ...playback, url: frag.url, variantId: String(frag.level), duration: frag.duration })
    }
    hls.on(Hls.Events.FRAG_LOADING, (_, { frag }) => segment('segmentloadstart', frag))
    hls.on(Hls.Events.FRAG_LOADED, (_, { frag }) => segment('segmentloaded', frag))
    hls.on(Hls.Events.ERROR, (_, error) => {
      if (signal.aborted) return
      let category: AdaptiveStreamError['category'] = 'other'
      if (/manifest|levelLoad|levelParsing/i.test(error.details)) category = 'manifest'
      else if (/frag|keyLoad/i.test(error.details)) category = 'segment'
      else if (error.type === Hls.ErrorTypes.NETWORK_ERROR) category = 'network'
      else if (error.type === Hls.ErrorTypes.MEDIA_ERROR) category = 'media'
      this.events.emit('streamerror', { ...playback, category, isFatal: error.fatal, code: error.details, cause: error })
      // A streamerror listener can synchronously unload this session before fatal handling.
      if (error.fatal && !signal.aborted) {
        const code = category === 'manifest' ? 'MANIFEST_ERROR' : category === 'segment' ? 'SEGMENT_ERROR' : 'ADAPTIVE_STREAM_ERROR'
        this.failSession(new GVideoError(code, `HLS playback failed: ${error.details}`, error))
      }
    })
    hls.attachMedia(element)
    if (!signal.aborted) hls.loadSource(url)
  }
}
