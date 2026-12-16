<script setup lang="ts">
import { useTemplateRef } from 'vue'
import { useAdaptivePreview } from './use-adaptive-preview'

const host = useTemplateRef<HTMLDivElement>('host')
const preview = useAdaptivePreview(host)
const { state, implementation, variants, quality, currentVariant, loadedSegments, failure } = preview
</script>

<template>
  <section class="adaptive-demo" aria-label="自适应流播放">
    <h2>自适应流播放</h2>
    <div class="stream-controls">
      <button type="button" @click="preview.loadStream('hls')">加载 HLS</button>
      <button type="button" @click="preview.loadStream('dash')">加载 DASH</button>
      <label>清晰度
        <select :disabled="!variants.length" :value="quality" @change="preview.selectQuality">
          <option value="auto">自动</option>
          <option v-for="variant in variants" :key="variant.id" :value="variant.id">
            <template v-if="variant.width && variant.height">{{ variant.width }} × {{ variant.height }} · </template>{{ Math.round(variant.bitrate / 1000) }} kb/s
          </option>
        </select>
      </label>
    </div>
    <div ref="host" class="stream-video" />
    <p role="status">播放状态 · {{ state }}<template v-if="implementation"> · {{ implementation }}</template></p>
    <p v-if="implementation">已加载分片 {{ loadedSegments }} · 当前轨道 {{ currentVariant || '待选择' }}</p>
    <p v-if="failure" role="alert">{{ failure }}</p>
  </section>
</template>

<style scoped>
.adaptive-demo { display: grid; gap: 12px; align-content: start; max-width: 880px; }
.adaptive-demo p { margin: 0; }
.stream-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
.stream-controls button, .stream-controls select {
  border: 1px solid #778691; border-radius: 5px; padding: 6px 10px; color: inherit; cursor: pointer;
}
.stream-video:empty { display: none; }
.stream-video :deep(video) { display: block; width: min(100%, 640px); background: #111; }
</style>
