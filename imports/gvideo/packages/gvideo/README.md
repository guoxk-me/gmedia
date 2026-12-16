# @guoxk/gvideo

浏览器端 TypeScript 视频库。使用原生视频元素播放 URL 或本地文件，在 Canvas 上绘制解码帧。可传入页面已有的 `<video>`，也可以直接使用默认创建的离屏元素。

## 安装

在本仓库中安装依赖并构建核心包。其他工作区包可以用 `workspace:*` 引用 `@guoxk/gvideo`。

```bash
pnpm install --frozen-lockfile
pnpm --filter @guoxk/gvideo build
cd packages/gvideo
pnpm pack
```

在另一个应用中运行 `pnpm add <生成的.tgz文件路径>` 即可使用本地构建。包支持 ESM `import`、CommonJS `require` 和 TypeScript。

## 加载并绘制

```ts
import { BlobVideoSource, VideoPlayer } from '@guoxk/gvideo'

async function preview(file: File, canvas: HTMLCanvasElement) {
  const player = new VideoPlayer({ source: new BlobVideoSource(file), preload: 'auto' })
  player.on('loadeddata', () => player.drawToCanvas(canvas))
  try {
    await player.load()
    return player
  }
  catch (error) {
    player.dispose()
    throw error
  }
}

const player = await preview(file, canvas)
console.log(player.getMetadata())

// 跳转完成后绘制当前帧。
await player.seek(1)
player.drawToCanvas(canvas)

// 预览结束，释放对象 URL 和监听器。
player.dispose()
```

`load()` 在元信息可读时完成。首帧绘制请监听 `loadeddata`。可将 `source` 换成 URL 字符串、带 `url / mimeType / crossOrigin` 的描述对象或自定义 `VideoSource`。

## 播放与事件

### 可选流媒体适配器

```ts
import { VideoPlayer } from '@guoxk/gvideo'
import { createHlsAdapter } from '@guoxk/gvideo/hls'

const stream = new VideoPlayer({
  source: '/film.m3u8',
  fallbackSources: ['/backup/film.mp4'],
  adapters: [createHlsAdapter({ playbackStrategy: 'hls-first' })],
})
await stream.load()
await stream.play()
```

HLS 子入口需要应用安装 `hls.js@^1.6.16`。DASH 使用 `@guoxk/gvideo/dash` 的 `createDashAdapter()`，需要安装 `dashjs@^5.2.0`。原生 HLS 默认由浏览器选轨；hls.js 与 dash.js 路径提供手动清晰度、分片事件和自动选轨。普通文件播放仅需核心包。

### 播放控制

`play()`、`pause()`、`stop()`、`setPlaybackRate()` 和 `setMuted()` 控制播放。`stop()` 回到起点；`unload()` 释放当前加载的资源；`dispose()` 结束实例生命周期。默认启用静音和行内播放，关闭自动播放和循环。

```ts
const unsubscribe = player.on('statechange', state => console.log(state))
player.on('error', error => console.error(error.code, error.message))
await player.play()
player.pause()
unsubscribe()
```

异步操作失败时处理返回的 Promise。`GVideoError.code` 区分加载取消（`LOAD_ABORTED`）、定位取消（`SEEK_ABORTED`）、解码失败（`DECODE_FAILED`）、播放被浏览器拦截（`PLAYBACK_BLOCKED`）或无法绘制（`RENDER_ERROR`）等情况。

## Canvas 与音视频组合

`drawToCanvas(canvas, { sourceX, sourceY, sourceWidth, sourceHeight, x, y, width, height })` 支持裁剪和缩放。给出目标偏移时默认保留画布尺寸，也可显式传入 `resizeCanvas: false` 组合多张帧。`new VideoFrameRenderer(element)` 可独立绘制其他播放器的原生视频元素。

上层可以读取 `gaudio` 的 `getCurrentTime()`，将其传给 `video.seek(seconds)`，等待完成后再绘制，以对齐暂停预览或用户拖动的位置。持续播放时的主时钟、漂移纠正和共同启停由上层负责。

## 帧观测、导出与批量缩略图

```ts
import { generateThumbnails } from '@guoxk/gvideo/thumbnails'

// 当前播放器已加载。换源时订阅自动结束。
const stop = player.observeFrames(({ mediaTime }) => console.log(mediaTime))
const quality = player.getPlaybackQuality()
stop()

const current = await player.captureFrame() // PNG Blob
const preview = await player.captureFrame({ time: 2, output: 'dataURL', rotation: 90 })
const bitmap = await player.captureFrame({ output: 'imageBitmap' })
bitmap.close()

// 传入原始 File，使用独立离屏会话，不移动当前播放器。
const images = await generateThumbnails(file, [0, 1, 2], {
  width: 160, height: 90, fit: 'cover', mimeType: 'image/jpeg', quality: 0.8,
})
```

`captureFrame({ time })` 会改变当前进度。绘制和导出均支持 `fit`（默认 `fill`，可选 `contain` 或 `cover`）、顺时针直角旋转、`flipX` 和 `flipY`。跨域导出需要正确的 CORS 配置。批量任务按输入顺序返回 `Blob[]`，可传 `signal` 取消。自定义源和适配器须使用独立实例。

`observeFrames` 优先使用原生帧回调，缺少支持时用动画帧采样当前时间。传入第二个参数 `{ fallback: 'none' }` 可禁止降级。缺少原生质量统计时 `getPlaybackQuality()` 返回 `undefined`。
