import type { Quality, VideoOptions } from '../types'
import { markRaw, reactive } from 'vue'

// ---------------------------------------------------------------------------
// Quality enum (internal, not exported – labels are user-facing strings)
// ---------------------------------------------------------------------------
enum QUALITY {
  '自动' = -1,
  '流畅' = 480,
  '高清' = 720,
  '超清' = 1080,
  '4K' = 2160,
}

// ---------------------------------------------------------------------------
// Internal state shape
// ---------------------------------------------------------------------------
interface PlayerState {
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
  /** Raw representation list from hls.js / dashjs (kept as unknown to avoid hard deps) */
  representation?: unknown[]
  currentRepresentation?: unknown
  qualityList: Quality[]
  currentQuality: Quality | null
  /** The underlying hls / dash / flv player instance */
  player: unknown
  type: string | null
  src: string
  options: VideoOptions
  loaded: boolean
}

// ---------------------------------------------------------------------------
// GuoPlayer
// ---------------------------------------------------------------------------
export class GuoPlayer {
  private video: HTMLVideoElement
  private _hasEverPlayed = false
  private readonly listeners = new AbortController()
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
    video: HTMLVideoElement,
    src: string,
    type: string,
    options: VideoOptions,
  ) {
    this.video = video
    this.state.options = { ...options }
    this.video.muted = options.muted
    // AI modified: setting the initial volume must preserve the requested mute state.
    if (options.volume !== undefined && Number.isFinite(options.volume))
      this.video.volume = Math.min(1, Math.max(0, options.volume))
    this.state.volume = this.video.volume
    this.initVideoEvents()
    this.src(src, type)
  }

  private initVideoEvents() {
    const v = this.video

    // AI modified: remove every listener when this instance releases its video.
    const options = { signal: this.listeners.signal }

    v.addEventListener('canplay', () => {
      if (!this._hasEverPlayed) {
        this.state.loaded = true
      }
      this.state.canplay = true
    }, options)

    v.addEventListener('waiting', () => {
      this.state.canplay = false
    }, options)

    v.addEventListener('timeupdate', () => {
      this.state.currentTime = v.currentTime * 1000
      this.state.playPercentage = this.state.duration
        ? Math.min(1, Math.max(0, this.state.currentTime / this.state.duration))
        : 0
    }, options)

    v.addEventListener('play', () => {
      this._hasEverPlayed = true
      this.state.loaded = false
      this.state.paused = false
    }, options)

    v.addEventListener('pause', () => {
      this.state.paused = true
    }, options)

    v.addEventListener('playing', () => {
      this.state.canplay = true
      this.state.paused = false
    }, options)

    v.addEventListener('ended', () => {
      this.state.paused = true
    }, options)

    v.addEventListener('progress', () => {
      this.state.bufferPercentage = v.buffered.length && Number.isFinite(v.duration) && v.duration > 0
        ? Math.min(1, v.buffered.end(v.buffered.length - 1) / v.duration)
        : 0
    }, options)

    const updateDuration = () => {
      this.state.duration = Number.isFinite(v.duration) ? v.duration * 1000 : 0
    }
    v.addEventListener('loadedmetadata', updateDuration, options)
    v.addEventListener('durationchange', updateDuration, options)
    v.addEventListener('volumechange', () => {
      this.state.options.muted = v.muted
      this.state.volume = v.volume
    }, options)
    v.addEventListener('enterpictureinpicture', () => {
      this.state.isPictureInPicture = true
    }, options)
    v.addEventListener('leavepictureinpicture', () => {
      this.state.isPictureInPicture = false
    }, options)
    v.ownerDocument.addEventListener('fullscreenchange', () => {
      this.state.isFullscreen = v.ownerDocument.fullscreenElement?.contains(v) ?? false
    }, options)

    v.addEventListener('error', () => {
      this.state.error = true
    }, options)
  }

  // -------------------------------------------------------------------------
  // HLS (hls.js) – dynamically imported to keep it optional
  // -------------------------------------------------------------------------
  private async hls(src: string, sourceVersion: number) {
    let HlsLib: typeof import('hls.js').default
    try {
      HlsLib = (await import('hls.js')).default
    }
    catch {
      if (this.sourceVersion !== sourceVersion)
        return
      if (this.video.canPlayType('application/vnd.apple.mpegurl')) {
        this.mp4(src)
        return
      }
      this.state.error = true
      console.error(
        '[GPlayer] hls.js is not installed. Run: npm install hls.js',
      )
      return
    }

    if (this.sourceVersion !== sourceVersion)
      return

    if (HlsLib.isSupported()) {
      const hls = new HlsLib({ startLevel: -1 })
      this.state.player = markRaw(hls)
      hls.on(HlsLib.Events.ERROR, (_, failure) => {
        if (failure.fatal && this.sourceVersion === sourceVersion)
          this.state.error = true
      })
      hls.on(HlsLib.Events.MANIFEST_PARSED, (_, manifest) => {
        if (this.sourceVersion !== sourceVersion)
          return
        this.state.representation = manifest.levels
        this.state.qualityList = manifest.levels.flatMap((level) => {
          const label = QUALITY[level.height]
          return label ? [{ label, representation: level }] : []
        }).sort((a, b) => b.representation.height - a.representation.height)
        if (this.state.options.autoplay)
          this.play()
      })
      hls.on(HlsLib.Events.LEVEL_SWITCHED, (_, { level }) => {
        if (this.sourceVersion !== sourceVersion)
          return
        const representation = hls.levels[level]
        this.state.currentRepresentation = representation
        this.state.currentQuality = this.state.qualityList.find(
          quality => quality.label === QUALITY[representation?.height],
        ) ?? null
      })
      hls.loadSource(src)
      hls.attachMedia(this.video)
    }
    else if (this.video.canPlayType('application/vnd.apple.mpegurl')) {
      this.mp4(src)
    }
    else {
      this.state.error = true
    }
  }

  // -------------------------------------------------------------------------
  // DASH (dashjs) – dynamically imported to keep it optional
  // -------------------------------------------------------------------------
  private async dash(src: string, sourceVersion: number) {
    let dashjs: typeof import('dashjs')
    try {
      dashjs = await import('dashjs')
    }
    catch {
      if (this.sourceVersion !== sourceVersion)
        return
      this.state.error = true
      console.error(
        '[GPlayer] dashjs is not installed. Run: npm install dashjs',
      )
      return
    }

    if (this.sourceVersion !== sourceVersion)
      return

    const player = dashjs.MediaPlayer().create()
    this.state.player = markRaw(player)
    player.updateSettings({
      streaming: {
        abr: {
          autoSwitchBitrate: { video: false, audio: false },
        },
        buffer: {
          flushBufferAtTrackSwitch: true,
          fastSwitchEnabled: true,
        },
      },
    })

    const updateAvailableQualities = () => {
      if (this.sourceVersion !== sourceVersion)
        return
      const reps = player.getRepresentationsByType('video')
      const current = player.getCurrentRepresentationForType('video')
      this.state.representation = reps
      this.state.currentRepresentation = current

      const list: Quality[] = []
      for (const item of reps) {
        const label = QUALITY[item.height as unknown as keyof typeof QUALITY]
        if (label) {
          const obj: Quality = { label: String(label), representation: item }
          list.push(obj)
          if (item.id === current?.id) {
            this.state.currentQuality = obj
          }
        }
      }
      this.state.qualityList = list.sort(
        (a, b) =>
          QUALITY[b.label as keyof typeof QUALITY]
          - QUALITY[a.label as keyof typeof QUALITY],
      )
    }

    player.on(dashjs.MediaPlayer.events.STREAM_INITIALIZED, updateAvailableQualities)
    player.initialize(this.video, src, this.state.options.autoplay)
  }

  // -------------------------------------------------------------------------
  // FLV (flv.js) – dynamically imported to keep it optional
  // -------------------------------------------------------------------------
  private async flv(src: string, sourceVersion: number) {
    let flvjs: typeof import('flv.js').default
    try {
      flvjs = (await import('flv.js')).default
    }
    catch {
      if (this.sourceVersion !== sourceVersion)
        return
      this.state.error = true
      console.error(
        '[GPlayer] flv.js is not installed. Run: npm install flv.js',
      )
      return
    }

    if (this.sourceVersion !== sourceVersion)
      return

    if (flvjs.isSupported()) {
      const flvPlayer = flvjs.createPlayer({ type: 'flv', url: src })
      this.state.player = markRaw(flvPlayer)
      flvPlayer.attachMediaElement(this.video)
      flvPlayer.on(flvjs.Events.ERROR, () => {
        if (this.sourceVersion === sourceVersion)
          this.state.error = true
      })
      flvPlayer.load()
      if (this.state.options.autoplay)
        this.play()
    }
    else {
      this.state.error = true
    }
  }

  // -------------------------------------------------------------------------
  // MP4 – native
  // -------------------------------------------------------------------------
  private mp4(src: string) {
    this.video.autoplay = this.state.options.autoplay
    this.video.src = src
  }

  // -------------------------------------------------------------------------
  // Source switching (e.g. playlist next/prev)
  // -------------------------------------------------------------------------
  src(newSrc: string, type: string) {
    // AI modified: invalidate pending imports before detaching the previous source.
    const sourceVersion = ++this.sourceVersion
    if (this.state.src) {
      this.destroyInternalPlayer()
      this.video.removeAttribute('src')
      this.video.load()
    }

    this.state.src = newSrc
    this.state.type = type
    this._hasEverPlayed = false
    this.state.loaded = false
    this.state.canplay = false
    this.state.error = false
    this.state.paused = true
    this.state.currentTime = 0
    this.state.duration = 0
    this.state.playPercentage = 0
    this.state.bufferPercentage = 0
    this.state.qualityList = []
    this.state.currentQuality = null
    this.state.representation = undefined
    this.state.currentRepresentation = undefined

    if (type === 'mpd')
      this.dash(newSrc, sourceVersion)
    else if (type === 'm3u8')
      this.hls(newSrc, sourceVersion)
    else if (type === 'flv')
      this.flv(newSrc, sourceVersion)
    else this.mp4(newSrc)
  }

  private destroyInternalPlayer() {
    const p = this.state.player as {
      destroy?: () => void
      reset?: () => void
    } | null
    if (!p)
      return
    if (p.destroy)
      p.destroy()
    else
      p.reset?.()
    this.state.player = null
  }

  // -------------------------------------------------------------------------
  // Playback controls
  // -------------------------------------------------------------------------
  play() {
    const sourceVersion = this.sourceVersion
    const promise = this.video.play()
    if (promise) {
      promise.catch((err: Error) => {
        if (this.sourceVersion !== sourceVersion || err.name === 'AbortError')
          return
        console.error(`[GPlayer] play error: ${err.message} (${err.name})`)
        this.pause()
      })
    }
    this.state.paused = false
  }

  pause() {
    this.video.pause()
    this.state.paused = true
  }

  volumeChange(volume: number) {
    // Unmute when user adjusts volume
    this.video.muted = false
    this.state.options.muted = false
    this.state.volume = this.video.volume = volume
  }

  toggleMuted() {
    const next = !this.video.muted
    this.state.options.muted = this.video.muted = next
  }

  timeChange(time: number) {
    this.video.currentTime = time / 1000
    this.state.currentTime = time
  }

  rateChange(rate: number) {
    this.video.playbackRate = rate
  }

  // -------------------------------------------------------------------------
  // Quality switching
  // -------------------------------------------------------------------------
  async toggleQuality(item: Quality) {
    if (!this.state.representation)
      return

    if (this.state.type === 'm3u8') {
      const player = this.state.player as {
        levels: Array<{ height: number }>
        currentLevel: number
      } | null
      if (!player)
        return

      const rep = item.representation as { height: number } | undefined
      const targetIndex
        = QUALITY[item.label as keyof typeof QUALITY] === -1
          ? -1
          : player.levels.findIndex(l => l.height === rep?.height)

      player.currentLevel = targetIndex
    }

    if (this.state.type === 'mpd') {
      const player = this.state.player as {
        setRepresentationForTypeById: (
          type: string,
          id: string,
          force: boolean,
        ) => void
      } | null
      if (!player)
        return

      const rep = item.representation as { id: string } | undefined
      if (rep !== undefined) {
        // AI modified: DASH representation IDs stay stable when the available qualities are sorted.
        player.setRepresentationForTypeById('video', rep.id, true)
      }
    }

    this.state.currentQuality = item
  }

  // -------------------------------------------------------------------------
  // Fullscreen
  // -------------------------------------------------------------------------
  fullScreen(playerEl: HTMLDivElement) {
    playerEl.requestFullscreen?.()
      .catch((err: Error) => {
        console.error(`[GPlayer] fullscreen error: ${err.message}`)
      })
  }

  exitFullScreen() {
    if (document.exitFullscreen && document.fullscreenElement) {
      document
        .exitFullscreen()
        .then(() => {
          this.state.isFullscreen = false
        })
        .catch((err: Error) => {
          console.error(`[GPlayer] exitFullscreen error: ${err.message}`)
        })
    }
  }

  // -------------------------------------------------------------------------
  // Picture-in-Picture
  // -------------------------------------------------------------------------
  pictureInPicture() {
    this.video.requestPictureInPicture?.()
      .catch((err: Error) => {
        console.error(`[GPlayer] PiP error: ${err.message}`)
      })
  }

  exitPictureInPicture() {
    if (document.exitPictureInPicture && document.pictureInPictureElement) {
      document
        .exitPictureInPicture()
        .then(() => {
          this.state.isPictureInPicture = false
        })
        .catch((err: Error) => {
          console.error(`[GPlayer] exitPiP error: ${err.message}`)
        })
    }
  }

  // -------------------------------------------------------------------------
  // Screenshot
  // -------------------------------------------------------------------------
  screenshot() {
    const canvas = document.createElement('canvas')
    canvas.width = this.video.videoWidth
    canvas.height = this.video.videoHeight
    canvas.getContext('2d')!.drawImage(this.video, 0, 0)
    const fileName = `${this.video.currentTime}.png`
    canvas.toBlob((blob) => {
      if (!blob)
        return
      const url = URL.createObjectURL(blob)
      const a = Object.assign(document.createElement('a'), {
        href: url,
        download: fileName,
        style: 'display:none',
      })
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
    }, 'image/png')
  }

  // -------------------------------------------------------------------------
  // Destroy
  // -------------------------------------------------------------------------
  destroy() {
    this.sourceVersion++
    this.listeners.abort()
    this.destroyInternalPlayer()
    this.video.removeAttribute('src')
    this.video.load()
  }
}
