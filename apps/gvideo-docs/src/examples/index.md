<script setup lang="ts">
import VideoCanvasDemo from '@guoxk/gvideo-examples/VideoCanvasDemo.vue'
import AdaptiveVideoDemo from '@guoxk/gvideo-examples/AdaptiveVideoDemo.vue'
</script>

# 视频帧抽取

选择本地视频即可读取尺寸与时长。点击播放查看连续画面，或拖动时间轴检查指定时刻的帧。文件在浏览器内处理。

<ClientOnly>
  <VideoCanvasDemo />
  <AdaptiveVideoDemo />
</ClientOnly>
