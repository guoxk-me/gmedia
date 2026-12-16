import type { VideoPlaylistTrack, VideoSourceInput } from '@guoxk/gvideo'
import type { Quality, VideoOptions } from '../types'
import type { StreamState } from './component-video-engine'
import { PlayerController } from '@guoxk/gplayer'
import { VideoPlayer } from '@guoxk/gvideo'
import { markRaw, reactive, toRaw } from 'vue'
import { ComponentVideoEngine } from './component-video-engine'

interface PlayerState extends StreamState {
  paused: boolean
  canplay: boolean
  currentTime: number
  duration: number
  volume: number
  bufferPercentage: number
  playPercentage: number
  isFullscreen: boolean
  isPictureInPicture: boolean
  error: boolean
  src: string
  options: VideoOptions
  loaded: boolean
}

// AI modified: GuoPlayer keeps the existing Vue API and millisecond clock over the headless controller.
export class GuoPlayer {
  private readonly player: VideoPlayer
  private readonly controls: PlayerController<VideoSourceInput, VideoPlaylistTrack>
  private readonly listeners = new AbortController()
  private hasEverPlayed = false
  private pendingPlay?: Promise<void>
  private sourceVersion = 0
  state = reactive<PlayerState>({
    paused: true,
    canplay: false,
    currentTime: 0,
    duration: 0,
    volume: 1,
    bufferPercentage: 0,
    playPercentage: 0,
    isFullscreen: false,
    isPictureInPicture: false,
    error: false,
    qualityList: [],
    currentQuality: null,
    player: null,
    type: null,
    src: '',
    loaded: false,
    options: {
      autoplay: false,
      muted: false,
      loop: false,
      preload: 'auto',
    },
  })

  constructor(
    private readonly video: HTMLVideoElement,
    src: string,
    type: string,
    options: VideoOptions,
  ) {
    this.state.options = { ...options }
    const volume = options.volume !== undefined && Number.isFinite(options.volume)
      ? Math.min(1, Math.max(0, options.volume))
      : video.volume
    const engine = new ComponentVideoEngine(video, this.state)
    this.player = markRaw(new VideoPlayer({
      autoplay: options.autoplay,
      muted: options.muted,
      volume,
      loop: options.loop,
      preload: options.preload === 'none' || options.preload === 'metadata' ? options.preload : 'auto',
    }, engine))
    this.controls = markRaw(new PlayerController(this.player))
    this.controls.subscribe((snapshot) => {
      this.state.paused = !this.pendingPlay && snapshot.isPaused
      this.state.currentTime = snapshot.currentTime * 1000
      this.state.duration = Number.isFinite(snapshot.duration) ? snapshot.duration * 1000 : 0
      this.state.playPercentage = snapshot.progress
      this.state.bufferPercentage = snapshot.bufferedProgress
      this.state.volume = snapshot.volume
      this.state.options.muted = snapshot.isMuted
      // A rejected autoplay request can still be retried with a user gesture.
      this.state.error = snapshot.state === 'error' && snapshot.error?.code !== 'PLAYBACK_BLOCKED'
    })
    this.initVideoEvents()
    this.src(src, type)
  }

  private initVideoEvents() {
    this.player.on('canplay', () => {
      this.state.loaded = !this.hasEverPlayed
      this.state.canplay = true
    })
    this.player.on('waiting', () => {
      this.state.canplay = false
    })
    this.player.on('play', () => {
      this.hasEverPlayed = true
      this.state.loaded = false
    })
    this.player.on('playing', () => {
      this.state.canplay = true
    })

    const options = { signal: this.listeners.signal }
    this.video.addEventListener('enterpictureinpicture', () => {
      this.state.isPictureInPicture = true
    }, options)
    this.video.addEventListener('leavepictureinpicture', () => {
      this.state.isPictureInPicture = false
    }, options)
    const owner = this.video.ownerDocument
    owner.addEventListener('fullscreenchange', () => {
      this.state.isFullscreen = owner.fullscreenElement?.contains(this.video) ?? false
    }, options)
  }

  src(newSrc: string, type: string) {
    const version = ++this.sourceVersion
    this.pendingPlay = undefined
    this.hasEverPlayed = false
    this.state.paused = true
    this.state.loaded = false
    this.state.canplay = false
    this.state.src = newSrc
    this.state.type = type
    const crossOrigin = this.video.crossOrigin
    this.controls.setSource({
      url: newSrc,
      crossOrigin: crossOrigin === 'use-credentials' || crossOrigin === 'anonymous' || crossOrigin === '' ? crossOrigin : undefined,
    })
    // AI modified: keep passive native sources idle until play when preloading is disabled.
    if (type === 'mp4' && !this.state.options.autoplay && this.state.options.preload === 'none')
      return
    void this.controls.load().catch((error: unknown) => {
      if (version === this.sourceVersion && this.state.error)
        console.error('[GPlayer] load failed', error)
    })
  }

  play() {
    // AI modified: keep the pause button available while metadata is loading.
    const request = this.controls.play()
    this.pendingPlay = request
    this.state.paused = false
    void request.catch((error: unknown) => {
      if (this.pendingPlay === request && this.state.error)
        console.error('[GPlayer] play failed', error)
    }).finally(() => {
      if (this.pendingPlay !== request)
        return
      this.pendingPlay = undefined
      this.state.paused = this.controls.getSnapshot().isPaused
    })
  }

  pause() {
    this.pendingPlay = undefined
    this.controls.pause()
    this.state.paused = true
  }

  volumeChange(volume: number) {
    this.controls.setMuted(false)
    this.controls.setVolume(volume)
  }

  toggleMuted() {
    this.controls.setMuted(!this.controls.getSnapshot().isMuted)
  }

  timeChange(time: number) {
    const version = this.sourceVersion
    const seek = this.controls.seek(time / 1000)
    // Preserve synchronous feedback on the component's millisecond timeline.
    this.controls.refresh()
    void seek.catch((error: unknown) => {
      if (version === this.sourceVersion && this.state.error)
        console.error('[GPlayer] seek failed', error)
    })
  }

  rateChange(rate: number) {
    this.controls.setPlaybackRate(rate)
  }

  async toggleQuality(item: Quality) {
    const representations = this.state.representation
    if (!representations)
      return
    const selection = item.representation as { id?: string, height?: number } | undefined
    let id = selection?.id
    if (this.state.type === 'm3u8') {
      // AI modified: the displayed list is sorted, while HLS requires the original level index.
      const index = representations.findIndex(level => toRaw(level) === toRaw(selection))
      const levelIndex = index >= 0
        ? index
        : representations.findIndex(level =>
            selection?.height !== undefined && (level as { height?: number }).height === selection.height,
          )
      id = item.label === '自动' ? 'auto' : levelIndex >= 0 ? String(levelIndex) : undefined
    }
    if (id === undefined)
      return
    const version = this.sourceVersion
    await this.controls.setAdaptiveQuality(id)
    if (version === this.sourceVersion)
      this.state.currentQuality = item
  }

  fullScreen(playerEl: HTMLDivElement) {
    playerEl.requestFullscreen?.().catch(error => console.error('[GPlayer] fullscreen error', error))
  }

  exitFullScreen() {
    const owner = this.video.ownerDocument
    if (owner.fullscreenElement)
      owner.exitFullscreen().catch(error => console.error('[GPlayer] exitFullscreen error', error))
  }

  pictureInPicture() {
    void this.player.requestPictureInPicture().catch(error => console.error('[GPlayer] PiP error', error))
  }

  exitPictureInPicture() {
    void this.player.exitPictureInPicture().catch(error => console.error('[GPlayer] exitPiP error', error))
  }

  screenshot() {
    const fileName = `${this.player.getCurrentTime()}.png`
    const version = this.sourceVersion
    void this.player.captureFrame().then((blob) => {
      if (version !== this.sourceVersion)
        return
      const url = URL.createObjectURL(blob)
      try {
        const link = this.video.ownerDocument.createElement('a')
        link.href = url
        link.download = fileName
        link.click()
      }
      finally {
        URL.revokeObjectURL(url)
      }
    }).catch(error => console.error('[GPlayer] screenshot failed', error))
  }

  destroy() {
    this.sourceVersion++
    this.pendingPlay = undefined
    this.listeners.abort()
    this.controls.dispose()
    this.player.dispose()
  }
}
