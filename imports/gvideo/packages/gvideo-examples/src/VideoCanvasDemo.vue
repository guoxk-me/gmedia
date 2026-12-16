<script setup lang="ts">
import { useTemplateRef } from 'vue'
import { useVideoPreview } from './use-video-preview'

const canvas = useTemplateRef<HTMLCanvasElement>('canvas')
const {
  playbackState, metadata, filename, frameTime, isMuted, hasFrame, failureMessage,
  isPlaying, canSeek, openFile, drawFrame, togglePlayback, seekFrame, toggleMuted,
} = useVideoPreview(canvas)

function selectVideo(event: Event): void {
  if (event.currentTarget instanceof HTMLInputElement) {
    const file = event.currentTarget.files?.[0]
    if (file)
      void openFile(file)
  }
}
</script>

<template>
  <section class="video-demo" aria-label="视频帧预览">
    <label class="video-demo__picker">
      本地视频
      <input type="file" accept="video/*" @change="selectVideo">
    </label>

    <p v-if="metadata" class="video-demo__status">
      {{ filename }} · {{ metadata.width }} × {{ metadata.height }} · {{ metadata.duration.toFixed(2) }}s
    </p>
    <p class="video-demo__status" role="status">播放状态 · {{ playbackState }}</p>
    <p v-if="failureMessage" role="alert">{{ failureMessage }}</p>

    <canvas ref="canvas" class="video-demo__canvas" aria-label="视频当前帧预览" />

    <label class="video-demo__slider">
      帧时间 {{ frameTime.toFixed(2) }}s
      <input
        :value="frameTime"
        type="range"
        min="0"
        :max="canSeek ? metadata?.duration : 0"
        step="0.05"
        :disabled="!canSeek"
        @input="seekFrame"
      >
    </label>

    <div class="video-demo__controls">
      <button type="button" :disabled="!hasFrame" @click="togglePlayback">
        {{ isPlaying ? '暂停' : '播放' }}
      </button>
      <button type="button" :disabled="!hasFrame" @click="toggleMuted">
        {{ isMuted ? '取消静音' : '静音' }}
      </button>
      <button type="button" :disabled="!hasFrame" @click="drawFrame">抽取当前帧</button>
    </div>
  </section>
</template>

<style scoped>
.video-demo {
  display: grid;
  align-content: start;
  gap: 12px;
  max-width: 880px;
}

.video-demo__controls {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

.video-demo__picker,
.video-demo__slider {
  display: grid;
  gap: 6px;
  color: var(--vp-c-text-1, #334155);
  font-size: 14px;
  font-weight: 600;
}

.video-demo__controls button {
  min-height: 38px;
  border: 1px solid #0f766e;
  border-radius: 6px;
  background: #0f766e;
  color: white;
  cursor: pointer;
  font-weight: 600;
  padding: 0 14px;
}

.video-demo__controls button:disabled {
  border-color: #cbd5e1;
  background: #e2e8f0;
  color: #475569;
  cursor: not-allowed;
}

.video-demo__status {
  margin: 0;
  color: var(--vp-c-text-2, #475569);
  font-size: 14px;
  overflow-wrap: anywhere;
}

.video-demo__canvas {
  width: 100%;
  height: auto;
  max-height: 52vh;
  object-fit: contain;
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  background: #0f172a;
}
</style>
