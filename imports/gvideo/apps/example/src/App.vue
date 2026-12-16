<script setup lang="ts">
import VideoCanvasDemo from '@guoxk/gvideo-examples/VideoCanvasDemo.vue'
import AdaptiveVideoDemo from '@guoxk/gvideo-examples/AdaptiveVideoDemo.vue'
</script>

<template>
  <main class="example-page">
    <section class="example-page__header">
      <p class="example-page__eyebrow">
        gvideo example
      </p>
      <h1 class="example-page__title">
        视频帧抽取
      </h1>
      <p class="example-page__summary">
        选择一个本地视频文件，读取视频元信息，并把指定时间点绘制到 Canvas。
      </p>
    </section>

    <VideoCanvasDemo />
    <AdaptiveVideoDemo />
  </main>
</template>
