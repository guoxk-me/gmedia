<script setup lang="ts">
import { computed, onBeforeUnmount, shallowRef, useTemplateRef } from 'vue'
import { GVideoController } from '@guoxk/gvideo'

const canvasElement = useTemplateRef<HTMLCanvasElement>('canvasElement')
const selectedVideoName = shallowRef('')
const activeVideoUrl = shallowRef<string | null>(null)
const videoController = shallowRef<GVideoController | null>(null)
const frameTime = shallowRef(0)
const isVideoReady = shallowRef(false)
const isLoadingVideo = shallowRef(false)
const failureMessage = shallowRef('')

const statusMessage = computed(() => {
  if (failureMessage.value) {
    return failureMessage.value
  }

  if (isLoadingVideo.value) {
    return '正在读取视频元信息'
  }

  if (isVideoReady.value && videoController.value) {
    const { width, height, duration } = videoController.value.metadata
    return `${selectedVideoName.value} · ${width}x${height} · ${duration.toFixed(2)}s`
  }

  return '选择一个本地视频文件后，可以读取元信息并抽取当前帧'
})

const canRenderFrame = computed(() => isVideoReady.value && videoController.value !== null)

async function handleVideoSelection(event: Event): Promise<void> {
  const inputElement = event.target

  if (!(inputElement instanceof HTMLInputElement)) {
    return
  }

  const selectedFile = inputElement.files?.[0]

  if (!selectedFile) {
    return
  }

  releaseVideoUrl()
  failureMessage.value = ''
  isLoadingVideo.value = true
  isVideoReady.value = false
  selectedVideoName.value = selectedFile.name
  activeVideoUrl.value = URL.createObjectURL(selectedFile)

  const nextVideoController = GVideoController.createDetached()
  videoController.value?.destroy()
  videoController.value = nextVideoController

  try {
    await nextVideoController.load({ url: activeVideoUrl.value })
    frameTime.value = 0
    isVideoReady.value = true
    await renderCurrentFrame()
  }
  catch (videoError) {
    failureMessage.value = videoError instanceof Error
      ? videoError.message
      : '视频加载失败'
  }
  finally {
    isLoadingVideo.value = false
  }
}

async function renderCurrentFrame(): Promise<void> {
  const activeController = videoController.value
  const targetCanvas = canvasElement.value

  if (!activeController || !targetCanvas) {
    return
  }

  // AI modified: render by explicit frame time so an external audio clock can drive the same API later.
  await activeController.seek(frameTime.value)
  activeController.drawToCanvas(targetCanvas)
}

function releaseVideoUrl(): void {
  if (activeVideoUrl.value) {
    URL.revokeObjectURL(activeVideoUrl.value)
    activeVideoUrl.value = null
  }
}

onBeforeUnmount(() => {
  videoController.value?.destroy()
  releaseVideoUrl()
})
</script>

<template>
  <section class="video-demo">
    <div class="video-demo__controls">
      <label class="video-demo__picker">
        <span class="video-demo__label">本地视频</span>
        <input
          class="video-demo__input"
          type="file"
          accept="video/*"
          @change="handleVideoSelection"
        >
      </label>

      <label class="video-demo__slider">
        <span class="video-demo__label">帧时间 {{ frameTime.toFixed(2) }}s</span>
        <input
          v-model.number="frameTime"
          class="video-demo__range"
          type="range"
          min="0"
          :max="videoController?.metadata.duration ?? 0"
          step="0.05"
          :disabled="!canRenderFrame"
          @input="renderCurrentFrame"
        >
      </label>

      <button
        class="video-demo__button"
        type="button"
        :disabled="!canRenderFrame"
        @click="renderCurrentFrame"
      >
        抽取当前帧
      </button>
    </div>

    <p class="video-demo__status">
      {{ statusMessage }}
    </p>

    <canvas
      ref="canvasElement"
      class="video-demo__canvas"
      aria-label="视频当前帧预览"
    />
  </section>
</template>

<style scoped>
.video-demo {
  display: grid;
  gap: 16px;
  max-width: 880px;
}

.video-demo__controls {
  display: grid;
  grid-template-columns: minmax(180px, 1fr) minmax(220px, 2fr) auto;
  gap: 12px;
  align-items: end;
}

.video-demo__picker,
.video-demo__slider {
  display: grid;
  gap: 6px;
}

.video-demo__label {
  color: #334155;
  font-size: 13px;
  font-weight: 600;
}

.video-demo__input,
.video-demo__range,
.video-demo__button {
  min-height: 38px;
}

.video-demo__button {
  border: 1px solid #0f766e;
  border-radius: 6px;
  background: #0f766e;
  color: #ffffff;
  cursor: pointer;
  font-weight: 600;
  padding: 0 14px;
}

.video-demo__button:disabled {
  border-color: #cbd5e1;
  background: #e2e8f0;
  color: #64748b;
  cursor: not-allowed;
}

.video-demo__status {
  margin: 0;
  color: #475569;
  font-size: 14px;
}

.video-demo__canvas {
  width: 100%;
  min-height: 280px;
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  background: #f8fafc;
}

@media (max-width: 720px) {
  .video-demo__controls {
    grid-template-columns: 1fr;
  }
}
</style>
