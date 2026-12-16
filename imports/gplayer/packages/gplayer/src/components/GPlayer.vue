<script setup lang="ts">
import type {
  GPlayerExposedState,
  Quality,
  Subtitle,
  SubtitleLoader,
  VideoInfo,
  VideoSubtitle,
} from '../types'
// AI modified: named imports keep each player control tied to a single Lucide glyph.
import {
  Captions,
  CaptionsOff,
  CircleAlert,
  CirclePlay,
  LoaderCircle,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture,
  Play,
  SkipBack,
  SkipForward,
  SquareArrowUpLeftExit,
  Volume1,
  Volume2,
  VolumeX,
} from '@lucide/vue'
import { useElementSize, useMouseInElement } from '@vueuse/core'
import {
  computed,
  onBeforeUnmount,
  readonly,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
} from 'vue'
import { useCurrentLyric } from '../composables/useCurrentLyric'
import { GuoPlayer } from '../composables/usePlayer'
import { formatTime } from '../utils/playback-time'

interface Props {
  videoList?: VideoInfo[]
  conterols?: boolean
  controls?: boolean
  muted?: boolean
  autoplay?: boolean
  loop?: boolean
  volume?: number
  subtitlesButton?: boolean
  preload?: string
  subtitleLoader?: SubtitleLoader
}

const props = withDefaults(defineProps<Props>(), {
  videoList: () => [],
  // AI modified: distinguish an omitted controls prop from an explicit false.
  controls: undefined,
  conterols: true,
  muted: true,
  autoplay: false,
  loop: false,
  volume: 1,
  subtitlesButton: true,
  preload: 'auto',
})

const videoRef = useTemplateRef<HTMLVideoElement>('video')
const playerRef = useTemplateRef<HTMLDivElement>('guoPlayer')
const progressRef = useTemplateRef<HTMLDivElement>('progressRef')
const { width: playerWidth } = useElementSize(playerRef)
const { isOutside } = useMouseInElement(playerRef)

const media = shallowRef<GuoPlayer | null>(null)
const index = ref(0)
const currentVideo = ref<VideoInfo | null>(null)
const isShowSubtitles = ref(false)
const doubleSubtitle = ref(false)
const primarySubtitle = ref<Subtitle | null>(null)
const secondarySubtitle = ref<Subtitle | null>(null)
const mouseInVideo = ref(false)
const hasKeyboardFocus = ref(false)
const draggedProgress = ref<number | null>(null)

let subtitlesByLanguage = new Map<string, Promise<Subtitle>>()
const selectedLanguages = { primary: '', secondary: '' }
let clickTimer: ReturnType<typeof setTimeout> | null = null

const controlsEnabled = computed(() => props.controls ?? props.conterols)
const controlsVisible = computed(() =>
  !!currentVideo.value && controlsEnabled.value && (mouseInVideo.value || hasKeyboardFocus.value),
)
const paused = computed(() => media.value?.state.paused ?? true)
const canplay = computed(() => media.value?.state.canplay ?? false)
const loaded = computed(() => media.value?.state.loaded ?? false)
const videoMuted = computed(() => media.value?.state.options.muted ?? props.muted)
const playPercentage = computed(() => media.value?.state.playPercentage ?? 0)
const bufferPercentage = computed(
  () => media.value?.state.bufferPercentage ?? 0,
)
const isFullscreen = computed(
  () => media.value?.state.isFullscreen ?? false,
)
const isPictureInPicture = computed(
  () => media.value?.state.isPictureInPicture ?? false,
)
const error = computed(() => media.value?.state.error ?? false)
const qualityList = computed(() => media.value?.state.qualityList ?? [])
const currentQuality = computed(() => media.value?.state.currentQuality ?? null)
const volume = computed(() => media.value?.state.volume ?? props.volume)
const subtitleFontSize = computed(() => Math.min(30, 10 + playerWidth.value * 0.01))
const thumbPercentage = computed(() => Math.min(1, Math.max(0, draggedProgress.value ?? playPercentage.value)))
const currentTime = computed(() => media.value?.state.currentTime ?? 0)
const duration = computed(() => media.value?.state.duration ?? 0)
const currentSubtitleText = computed(() =>
  useCurrentLyric(
    primarySubtitle.value?.body ?? [],
    currentTime.value,
  ),
)
const secondarySubtitleText = computed(() =>
  useCurrentLyric(
    secondarySubtitle.value?.body ?? [],
    currentTime.value,
  ),
)

function onControlsFocus(event: FocusEvent) {
  hasKeyboardFocus.value = event.target instanceof HTMLElement && event.target.matches(':focus-visible')
}

function resetSubtitleState() {
  subtitlesByLanguage = new Map()
  selectedLanguages.primary = ''
  selectedLanguages.secondary = ''
  primarySubtitle.value = null
  secondarySubtitle.value = null
  isShowSubtitles.value = false
  doubleSubtitle.value = false
}

function changeVideo(nextIndex: number) {
  const nextVideo = props.videoList[nextIndex]
  if (!nextVideo)
    return

  index.value = nextIndex
  currentVideo.value = nextVideo
}

function back() {
  if (props.videoList.length <= 1)
    return

  changeVideo(index.value <= 0 ? props.videoList.length - 1 : index.value - 1)
}

function forward() {
  if (props.videoList.length <= 1)
    return

  changeVideo(index.value >= props.videoList.length - 1 ? 0 : index.value + 1)
}

function cancelVideoClick() {
  if (clickTimer !== null) {
    clearTimeout(clickTimer)
    clickTimer = null
  }
}

function togglePlay() {
  cancelVideoClick()
  if (paused.value)
    media.value?.play()
  else
    media.value?.pause()
}

// AI modified: only the video surface waits for a possible double-click.
function onVideoClick(event: MouseEvent) {
  cancelVideoClick()
  if (event.detail < 2)
    clickTimer = setTimeout(togglePlay, 200)
}

function volumeChange(event: Event) {
  const target = event.target as HTMLInputElement
  const nextVolume = Number.parseFloat(target.value)

  if (!media.value)
    return

  media.value.volumeChange(nextVolume)
}

function pointerProgress(event: PointerEvent) {
  const bounds = progressRef.value?.getBoundingClientRect()
  if (!bounds?.width)
    return 0
  return Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width))
}

function onBarPointStart(event: PointerEvent) {
  if (!event.isPrimary)
    return

  event.preventDefault()
  const thumb = event.currentTarget as HTMLElement
  thumb.setPointerCapture(event.pointerId)
  draggedProgress.value = pointerProgress(event)
}

function onBarPointMove(event: PointerEvent) {
  if (event.isPrimary && draggedProgress.value !== null)
    draggedProgress.value = pointerProgress(event)
}

function onBarPointEnd(event: PointerEvent) {
  if (event.isPrimary && draggedProgress.value !== null) {
    changeTime(event)
    draggedProgress.value = null
  }
}

function changeTime(event: PointerEvent) {
  const player = media.value
  if (player && Number.isFinite(player.state.duration) && player.state.duration > 0)
    player.timeChange(pointerProgress(event) * player.state.duration)
}

function toggleFullscreen() {
  cancelVideoClick()
  if (!media.value || !playerRef.value)
    return

  if (!isFullscreen.value)
    media.value.fullScreen(playerRef.value)
  else
    media.value.exitFullScreen()
}

function togglePictureInPicture() {
  if (!media.value)
    return

  if (!isPictureInPicture.value)
    media.value.pictureInPicture()
  else
    media.value.exitPictureInPicture()
}

function toggleQuality(item: Quality) {
  media.value?.toggleQuality(item)
}

function toggleSubtitlesVisible(isShown: boolean) {
  const subtitles = currentVideo.value?.subtitles
  if (!subtitles?.length)
    return

  isShowSubtitles.value = isShown
  if (!isShown)
    return

  const primary = subtitles.find(track => track.lang === selectedLanguages.primary) ?? subtitles[0]
  if (primary)
    void toggleSubtitles(primary, 'primary')
  const secondary = subtitles.find(track => track.lang === selectedLanguages.secondary) ?? subtitles[1]
  if (doubleSubtitle.value && secondary)
    void toggleSubtitles(secondary, 'secondary')
}

function toggleDoubleSubtitle(event: Event) {
  doubleSubtitle.value = (event.target as HTMLInputElement).checked
  const secondary = currentVideo.value?.subtitles[1]
  if (doubleSubtitle.value && isShowSubtitles.value && secondary) {
    void toggleSubtitles(secondary, 'secondary')
  }
  else {
    selectedLanguages.secondary = ''
    secondarySubtitle.value = null
  }
}

async function toggleSubtitles(track: VideoSubtitle, column: 'primary' | 'secondary') {
  if (!currentVideo.value)
    return
  if (!props.subtitleLoader) {
    console.warn('[GVideo] subtitleLoader prop is required to load subtitles.')
    return
  }

  // AI modified: late subtitle loads belong to the video and selection that requested them.
  selectedLanguages[column] = track.lang
  const cache = subtitlesByLanguage
  try {
    const request = cache.get(track.lang) ?? props.subtitleLoader(track.lang, currentVideo.value.name)
    cache.set(track.lang, request)
    const subtitle = await request
    if (cache !== subtitlesByLanguage || selectedLanguages[column] !== track.lang)
      return
    if (column === 'primary')
      primarySubtitle.value = subtitle
    else
      secondarySubtitle.value = subtitle
  }
  catch (error) {
    cache.delete(track.lang)
    console.warn('[GVideo] Could not load subtitles:', error)
  }
}

function toggleMute() {
  media.value?.toggleMuted()
}

watch(
  () => props.videoList,
  (list) => {
    if (!list.length) {
      index.value = 0
      currentVideo.value = null
      return
    }

    const currentIndex = currentVideo.value
      ? list.findIndex(item => item.url === currentVideo.value?.url)
      : -1

    if (currentIndex >= 0) {
      changeVideo(currentIndex)
      return
    }

    changeVideo(Math.min(index.value, list.length - 1))
  },
  { immediate: true, deep: 1 },
)

// AI modified: wait for the conditional video element when a playlist arrives asynchronously.
watch(
  [videoRef, () => currentVideo.value?.url, () => currentVideo.value?.type],
  ([element, url, type]) => {
    resetSubtitleState()
    draggedProgress.value = null
    cancelVideoClick()
    if (!element || !url || !type) {
      media.value?.destroy()
      media.value = null
      return
    }
    if (media.value) {
      media.value.src(url, type)
      return
    }
    media.value = new GuoPlayer(element, url, type, {
      autoplay: props.autoplay,
      loop: props.loop,
      muted: props.muted,
      preload: props.preload,
      volume: props.volume,
    })
  },
  { flush: 'post' },
)

watch(isOutside, (outside, _, onCleanup) => {
  if (!outside) {
    mouseInVideo.value = true
    return
  }
  const hideTimer = setTimeout(() => {
    mouseInVideo.value = false
  }, 1500)
  onCleanup(() => clearTimeout(hideTimer))
})

onBeforeUnmount(() => {
  cancelVideoClick()
  media.value?.destroy()
})

// AI modified: keep one live view so consumers can retain a reference to state.
const state: GPlayerExposedState = readonly({
  mouseInElement: computed(() => !isOutside.value),
  mouseInVideo,
  controlsVisible,
  canplay,
  paused,
  currentTime,
  duration,
  bufferPercentage,
  playPercentage,
  currentQuality,
  isFullscreen,
  isPictureInPicture,
  volume,
  isShowSubtitles,
  doubleSubtitle,
  muted: videoMuted,
  get preload() { return props.preload },
  get autoplay() { return props.autoplay },
  currentVideo,
  index,
})

defineExpose({ state, togglePlay, back, forward })
</script>

<template>
  <div ref="guoPlayer" class="guo-player">
    <div v-if="!currentVideo" class="guo-empty">
      暂无视频源
    </div>

    <template v-else>
      <video
        ref="video"
        class="guo-video"
        crossorigin="anonymous"
        :preload="props.preload"
        :loop="props.loop"
        :muted="props.muted"
        @click="onVideoClick"
        @dblclick="toggleFullscreen"
      />

      <button
        v-show="canplay && loaded && !error"
        type="button"
        class="guo-poster"
        aria-label="播放视频"
        @click.stop="togglePlay"
      >
        <CirclePlay class="guo-poster-icon" aria-hidden="true" />
      </button>

      <div v-show="!canplay && !error" class="guo-loading" aria-live="polite">
        <LoaderCircle class="guo-loading-icon" role="img" aria-label="正在加载" />
      </div>

      <div v-show="error" class="guo-error" aria-live="assertive">
        <CircleAlert class="guo-error-icon" role="img" aria-label="视频加载失败" />
      </div>

      <div class="guo-bottom">
        <div v-if="isShowSubtitles" class="guo-subtitles" :style="{ fontSize: `${subtitleFontSize}px` }">
          <div class="guo-subtitles-text-content">
            <div class="guo-subtitles-line">
              <span
                v-if="currentSubtitleText"
                class="guo-subtitles-text-content-text"
              >
                {{ currentSubtitleText }}
              </span>
            </div>
            <div v-if="doubleSubtitle" class="guo-subtitles-line">
              <span
                v-if="secondarySubtitleText"
                class="guo-subtitles-text-content-text"
              >
                {{ secondarySubtitleText }}
              </span>
            </div>
          </div>
        </div>

        <div
          v-show="controlsEnabled"
          class="guo-controls"
          :class="{ 'is-visible': controlsVisible }"
          @focusin="onControlsFocus"
          @focusout="hasKeyboardFocus = false"
          @pointerdown.capture="hasKeyboardFocus = false"
        >
          <button
            v-show="props.videoList.length > 1"
            type="button"
            class="guo-control-button"
            aria-label="上一个视频"
            @click.stop="back"
          >
            <SkipBack aria-hidden="true" />
          </button>

          <button
            type="button"
            class="guo-control-button"
            :aria-label="paused ? '播放视频' : '暂停视频'"
            @click.stop="togglePlay"
          >
            <Play v-if="paused" aria-hidden="true" />
            <Pause v-else aria-hidden="true" />
          </button>

          <button
            v-show="props.videoList.length > 1"
            type="button"
            class="guo-control-button"
            aria-label="下一个视频"
            @click.stop="forward"
          >
            <SkipForward aria-hidden="true" />
          </button>

          <div class="guo-current-time">
            {{ formatTime(currentTime) }}
          </div>

          <div class="guo-progress">
            <div ref="progressRef" class="guo-progress-bar">
              <div
                class="guo-progress-thumb"
                :style="{ left: `${thumbPercentage * 100}%` }"
                @pointerdown.stop="onBarPointStart"
                @pointermove.stop="onBarPointMove"
                @pointerup.stop="onBarPointEnd"
                @lostpointercapture="draggedProgress = null"
              />
              <div
                class="guo-progress-bar-seek"
                @pointerdown.stop="changeTime"
              />
              <div
                class="guo-progress-bar-buffer"
                :style="{ width: `${bufferPercentage * 100}%` }"
              />
              <div
                class="guo-progress-bar-current"
                :style="{ width: `${playPercentage * 100}%` }"
              />
            </div>
          </div>

          <div class="guo-time">
            {{ formatTime(duration) }}
          </div>

          <div class="guo-volume">
            <button
              type="button"
              class="guo-control-button guo-volume-icon"
              :aria-label="videoMuted ? '取消静音' : '静音'"
              :aria-pressed="videoMuted"
              @click.stop="toggleMute"
            >
              <VolumeX v-if="videoMuted || volume === 0" aria-hidden="true" />
              <Volume1 v-else-if="volume <= 0.5" aria-hidden="true" />
              <Volume2 v-else aria-hidden="true" />
            </button>
            <div class="guo-volume-slider-wrap">
              <input
                type="range"
                class="guo-volume-bar"
                min="0"
                max="1"
                step="0.01"
                :value="volume"
                aria-label="音量"
                @input="volumeChange"
              >
            </div>
          </div>

          <div v-if="currentQuality" class="guo-quality">
            <button
              type="button"
              class="guo-quality-current"
              aria-label="当前画质"
            >
              {{ currentQuality.label }}
            </button>
            <div class="guo-quality-menu">
              <button
                v-for="item in qualityList"
                :key="item.label"
                type="button"
                class="guo-quality-item"
                :class="{ 'is-active': currentQuality.label === item.label }"
                @click.stop="toggleQuality(item)"
              >
                {{ item.label }}
              </button>
            </div>
          </div>

          <div
            v-if="props.subtitlesButton && currentVideo.subtitles.length > 0"
            class="guo-subtitles-btn"
          >
            <button
              type="button"
              class="guo-control-button"
              aria-label="字幕"
              :aria-pressed="isShowSubtitles"
              @click.stop="toggleSubtitlesVisible(!isShowSubtitles)"
            >
              <Captions v-if="isShowSubtitles" aria-hidden="true" />
              <CaptionsOff v-else aria-hidden="true" />
            </button>

            <div class="guo-subtitles-menu">
              <div
                v-if="currentVideo.subtitles.length >= 2"
                class="guo-double-subtitle-row"
              >
                <span>双语字幕</span>
                <label class="guo-toggle">
                  <input
                    type="checkbox"
                    aria-label="双语字幕"
                    :checked="doubleSubtitle"
                    @change="toggleDoubleSubtitle"
                  >
                  <span class="guo-toggle-track" />
                  <span class="guo-toggle-thumb" />
                </label>
              </div>

              <div
                class="guo-subtitles-menu-inner"
                :class="{
                  'is-double': doubleSubtitle,
                  'is-single':
                    !doubleSubtitle && currentVideo.subtitles.length >= 2,
                  'is-minimal': currentVideo.subtitles.length < 2,
                }"
              >
                <div class="guo-subtitles-col">
                  <div
                    class="guo-subtitles-col-label"
                    :class="{
                      'is-hidden': !doubleSubtitle,
                      'is-removed': currentVideo.subtitles.length < 2,
                    }"
                  >
                    主字幕
                  </div>
                  <button
                    v-for="item in currentVideo.subtitles"
                    :key="item.lang"
                    type="button"
                    class="guo-subtitles-item"
                    :class="{ 'is-active': item.lang === primarySubtitle?.lang }"
                    @click.stop="toggleSubtitles(item, 'primary')"
                  >
                    {{ item.label }}
                  </button>
                </div>

                <Transition
                  appear
                  enter-active-class="guo-slide-enter-active"
                  leave-active-class="guo-slide-leave-active"
                  enter-from-class="guo-slide-enter-from"
                  leave-to-class="guo-slide-leave-to"
                >
                  <div v-show="doubleSubtitle" class="guo-subtitles-col">
                    <div class="guo-subtitles-col-label">
                      副字幕
                    </div>
                    <button
                      v-for="item in currentVideo.subtitles"
                      :key="item.lang"
                      type="button"
                      class="guo-subtitles-item"
                      :class="{
                        'is-active': item.lang === secondarySubtitle?.lang,
                      }"
                      @click.stop="toggleSubtitles(item, 'secondary')"
                    >
                      {{ item.label }}
                    </button>
                  </div>
                </Transition>
              </div>
            </div>
          </div>

          <button
            type="button"
            class="guo-control-button"
            :aria-label="isPictureInPicture ? '退出画中画' : '画中画'"
            :aria-pressed="isPictureInPicture"
            @click.stop="togglePictureInPicture"
          >
            <SquareArrowUpLeftExit v-if="isPictureInPicture" aria-hidden="true" />
            <PictureInPicture v-else aria-hidden="true" />
          </button>

          <button
            type="button"
            class="guo-control-button"
            :aria-label="isFullscreen ? '退出全屏' : '全屏'"
            :aria-pressed="isFullscreen"
            @click.stop="toggleFullscreen"
          >
            <Minimize v-if="isFullscreen" aria-hidden="true" />
            <Maximize v-else aria-hidden="true" />
          </button>
        </div>
      </div>
    </template>
  </div>
</template>
