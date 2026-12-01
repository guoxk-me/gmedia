# 架构分层

```txt
apps/docs
  VitePress 文档站，负责指南、API 和 example 模块。

apps/example
  Vite + Vue 3 独立 demo，用真实浏览器环境验证交互。

packages/gvideo-examples
  Vue 示例组件，被 docs 和 example 共同复用。

packages/gvideo
  视频处理核心库，不包含 Vue 和 UI 逻辑。

packages/typescript-config
  workspace 共享 TypeScript 配置。
```

## 和 gaudio 的关系

`gvideo` 不应该直接依赖 `gaudio`。完整播放器可以把音频时钟作为主时钟，然后用该时间驱动视频帧渲染：

```ts
await video.seek(audio.currentTime)
video.drawToCanvas(canvas)
```
