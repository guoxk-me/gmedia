<script setup lang="ts">
// AI modified: both localized Studio URLs mount the same client-only audio workspace.
definePageMeta({ alias: ['/zh/player-studio'] })

const { isChinese } = useDocumentationLocale()

useDocumentationHead({
  title: () => isChinese.value ? '交互示例 · GAudio' : 'Interactive Example · GAudio',
  description: () => isChinese.value
    ? '使用真实媒体体验 GAudio 播放、播放列表、分析器和 HLS/DASH。'
    : 'Exercise GAudio playback, playlists, analysis, and HLS/DASH with real media.',
})
</script>

<template>
  <section class="studio-page">
    <header class="studio-page__header">
      <p class="eyebrow">
        {{ isChinese ? '交互式展示 / PLAYER STUDIO' : 'INTERACTIVE SHOWCASE / PLAYER STUDIO' }}
      </p>
      <h1>GAudio Player Studio</h1>
      <p>{{ isChinese ? '通过真实音频验证 Source、Playlist、自适应流、Analyzer、Media Session 与类型化事件。' : 'Exercise sources, playlists, adaptive streaming, the analyzer, Media Session, and typed events with real audio.' }}</p>
    </header>
    <ClientOnly>
      <AudioPlayerDemo />
      <template #fallback>
        <div class="studio-loading" role="status">
          {{ isChinese ? '正在准备播放器…' : 'Preparing player…' }}
        </div>
      </template>
    </ClientOnly>
  </section>
</template>
