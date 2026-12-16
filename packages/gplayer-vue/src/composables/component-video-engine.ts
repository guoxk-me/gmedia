import type { Quality } from '../types'
import { GVideoError, MediaElementVideoEngine } from '@guoxk/gvideo'
import { markRaw } from 'vue'

export interface StreamState {
  type: string | null
  player: unknown
  representation?: unknown[]
  currentRepresentation?: unknown
  qualityList: Quality[]
  currentQuality: Quality | null
}

const qualityLabels: Record<number, string> = {
  480: '流畅',
  720: '高清',
  1080: '超清',
  2160: '4K',
}

// AI modified: keep the mounted video and GuoPlayer's raw SDK handles while gvideo owns the load lifecycle.
export class ComponentVideoEngine extends MediaElementVideoEngine {
  private selectQuality?: (variantId: string) => void
  private selectedQuality = 'auto'

  constructor(video: HTMLVideoElement, private readonly stream: StreamState) {
    super(video)
  }

  protected override attachSourceUrl(url: string, signal: AbortSignal) {
    switch (this.stream.type) {
      case 'm3u8':
        return this.attachHls(url, signal)
      case 'mpd':
        return this.attachDash(url, signal)
      case 'flv':
        return this.attachFlv(url, signal)
      default:
        return super.attachSourceUrl(url, signal)
    }
  }

  protected override detachSourceUrl() {
    this.stream.player = null
    this.stream.representation = undefined
    this.stream.currentRepresentation = undefined
    this.stream.qualityList = []
    this.stream.currentQuality = null
    this.selectQuality = undefined
    this.selectedQuality = 'auto'
    super.detachSourceUrl()
  }

  getAdaptiveQualitySelection() {
    return this.selectedQuality
  }

  async setAdaptiveQuality(variantId: string) {
    if (!this.selectQuality)
      throw new GVideoError('PROTOCOL_UNSUPPORTED', 'Quality selection is unavailable')
    this.selectQuality(variantId)
    this.selectedQuality = variantId
  }

  private async attachHls(url: string, signal: AbortSignal) {
    const video = this.getVideoElement()
    const Hls = await import('hls.js').then(module => module.default, () => undefined)
    if (signal.aborted)
      return
    if (!Hls?.isSupported()) {
      if (video.canPlayType('application/vnd.apple.mpegurl'))
        return super.attachSourceUrl(url, signal)
      throw new GVideoError('ADAPTER_UNAVAILABLE', 'HLS requires hls.js or native HLS support')
    }

    const hls = new Hls({ startLevel: -1 })
    signal.addEventListener('abort', () => hls.destroy(), { once: true })
    this.stream.player = markRaw(hls)
    this.selectQuality = (id) => {
      hls.currentLevel = id === 'auto' ? -1 : Number(id)
    }
    hls.on(Hls.Events.ERROR, (_, failure) => {
      if (failure.fatal && !signal.aborted)
        this.failSession(new GVideoError('ADAPTIVE_STREAM_ERROR', failure.details, failure))
    })
    hls.on(Hls.Events.MANIFEST_PARSED, (_, manifest) => {
      if (signal.aborted)
        return
      this.stream.representation = manifest.levels
      this.stream.qualityList = manifest.levels.flatMap((level) => {
        const label = qualityLabels[level.height]
        return label ? [{ label, representation: level }] : []
      }).sort((a, b) => b.representation.height - a.representation.height)
    })
    hls.on(Hls.Events.LEVEL_SWITCHED, (_, { level }) => {
      if (signal.aborted)
        return
      const representation = hls.levels[level]
      this.stream.currentRepresentation = representation
      this.stream.currentQuality = this.stream.qualityList.find(
        quality => quality.label === qualityLabels[representation?.height],
      ) ?? null
    })
    hls.attachMedia(video)
    if (!signal.aborted)
      hls.loadSource(url)
  }

  private async attachDash(url: string, signal: AbortSignal) {
    const { MediaPlayer } = await import('dashjs')
    if (signal.aborted)
      return

    const dash = MediaPlayer().create()
    signal.addEventListener('abort', () => dash.destroy(), { once: true })
    this.stream.player = markRaw(dash)
    this.selectQuality = id => dash.setRepresentationForTypeById('video', id, true)
    dash.updateSettings({
      streaming: {
        abr: { autoSwitchBitrate: { video: false, audio: false } },
        buffer: { flushBufferAtTrackSwitch: true, fastSwitchEnabled: true },
      },
    })
    dash.on(MediaPlayer.events.ERROR, (event) => {
      if (signal.aborted || event.error === 'cc')
        return
      if (typeof event.error === 'object' && (event.error.code === MediaPlayer.errors.TIME_SYNC_FAILED_ERROR_CODE
        || event.error.code === MediaPlayer.errors.TIMED_TEXT_ERROR_ID_PARSE_CODE)) {
        return
      }
      this.failSession(new GVideoError('ADAPTIVE_STREAM_ERROR', 'DASH playback failed', event))
    })
    dash.on(MediaPlayer.events.STREAM_INITIALIZED, () => {
      if (signal.aborted)
        return
      const representations = dash.getRepresentationsByType('video')
      const current = dash.getCurrentRepresentationForType('video')
      this.stream.representation = representations
      this.stream.currentRepresentation = current
      const qualities = representations.flatMap((representation) => {
        const label = qualityLabels[Number(representation.height)]
        return label ? [{ label, representation }] : []
      })
      this.stream.qualityList = qualities.sort((a, b) => Number(b.representation.height) - Number(a.representation.height))
      this.stream.currentQuality = qualities.find(quality => quality.representation.id === current?.id) ?? null
    })
    // AI modified: the controller owns autoplay, including cancellation during metadata loading.
    dash.initialize(this.getVideoElement(), url, false)
  }

  private async attachFlv(url: string, signal: AbortSignal) {
    const { default: flvjs } = await import('flv.js')
    if (signal.aborted)
      return
    if (!flvjs.isSupported())
      throw new GVideoError('PROTOCOL_UNSUPPORTED', 'FLV is unavailable')

    const flv = flvjs.createPlayer({ type: 'flv', url })
    signal.addEventListener('abort', () => flv.destroy(), { once: true })
    this.stream.player = markRaw(flv)
    flv.attachMediaElement(this.getVideoElement())
    flv.on(flvjs.Events.ERROR, () => {
      if (!signal.aborted)
        this.failSession(new GVideoError('ADAPTIVE_STREAM_ERROR', 'FLV playback failed'))
    })
    flv.load()
  }
}
