# @guoxk/gvideo

浏览器端 TypeScript 视频库。使用原生视频元素播放 URL 或本地文件，在 Canvas 上绘制解码帧。可传入页面已有的 `<video>`，也可以直接使用默认创建的离屏元素。

## 安装

```bash
pnpm add @guoxk/gvideo@next
```

## 本地构建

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

### 清晰度选择

从 `getAdaptiveVariants()` 或 `manifestloaded` 读取档位 ID，调用 `await player.setAdaptiveQuality(id)`。同一次加载中，HLS 按运行时档位对象或唯一的 `STABLE-VARIANT-ID` 识别重排后的档位，DASH 按原始表示 ID 识别。若清单里的 ID 与保留字 `auto` 重名，播放器会分配独立 ID。不要把数组下标当作 ID。

档位消失或无法可靠识别时，播放器恢复自动选择。`getAdaptiveQualitySelection()` 表示选择策略，`variantchange` 表示实际生效的档位。重新加载或换源后，请使用新清单中的 ID。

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

### 切换资源与取消操作

- `setSource()`、切换播放列表条目或重新加载会结束旧资源的请求。未完成的加载、定位和清晰度选择以 `LOAD_ABORTED` 拒绝。已进入引擎的播放请求在切源、暂停或停止时静默结束，仍在等待加载的 `play()` 会收到加载错误。
- `seek()` 和 `fastSeek()` 共享一次定位。再次定位会让上一次以 `SEEK_ABORTED` 结束。新的清晰度选择会让旧选择以 `LOAD_ABORTED` 结束，定位和清晰度选择可以同时进行。
- `setPlaylist()` 和 `getPlaylist()` 隔离 URL 描述、备用源和封面数据。自定义 `VideoSource` 保留原实例，供引擎打开和释放。

加载失败或播放中发生致命错误时，播放器会依次尝试剩余的备用源。备用点播源可定位到上次进度时会恢复进度。暂停会取消自动续播，停止或切源会取消恢复。所有候选源都失败后，播放器只报告最后一个 `GVideoError`。

`load()` 使用调用时的自动播放配置。自动播放期间切源会让旧的加载或切集请求以 `LOAD_ABORTED` 结束。自动切集时若旧资源释放失败，会通过 `error` 报告一次。若自定义引擎解绑或释放失败，`dispose()` 会继续清理其他资源并抛出首个错误，再次调用只重试失败项。

### Source changes and cancellation

- Changing the source or playlist entry, or reloading, rejects pending loads, seeks and quality changes with `LOAD_ABORTED`. A `play()` waiting for its initial load inherits that load error. Once playback has reached the engine, pause, stop or source replacement settles the play request silently, including during fallback recovery.
- A new `seek()` or `fastSeek()` cancels the preceding seek with `SEEK_ABORTED`. A new quality selection cancels the preceding selection with `LOAD_ABORTED`. Seeks and quality changes can run concurrently.
- Read variant IDs from the active manifest. HLS uses the level object or a unique stable ID. DASH uses the representation ID. A missing or ambiguous selection returns to `auto`.
- Playlist snapshots copy URL descriptors, fallbacks and artwork while retaining custom source instances. Loading and fatal playback failures advance to the next source. Recovery restores the last seekable VOD position, respects pause and reports only the final failure.
- `load()` captures autoplay when invoked. Changing the source during autoplay rejects the previous load or navigation with `LOAD_ABORTED`. Automatic navigation reports a failed unload once.
- If cleanup fails, `dispose()` attempts the remaining steps before throwing the first error. Calling it again retries failed steps.

## 播放诊断

`player.getPlaybackDiagnostics()` 返回本次加载的只读诊断，加载前或换源后返回 `undefined`。`readyMs`、`firstPlayMs` 和 `firstFrameMs` 分别计到首次就绪、首次 `playing` 和首次 `loadeddata`，均从加载开始按毫秒计算。首次播放耗时包含用户点击播放前的等待。首帧数据可用时，浏览器可能尚未显示该帧。

`stallCount`、`stallDurationMs` 统计播放后的卡顿次数和累计毫秒数，包含进行中的卡顿，排除启动和定位等待。自动切备用源时保留统计，重新加载时重置。`fallbackCount` 记录切换总数，`fallbacks` 保留最近 16 次的来源序号、切换时间和错误码。`lastErrorCode` 在恢复后仍可读取。诊断只在本地读取，不保存 URL 和原始错误。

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
