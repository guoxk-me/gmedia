# 核心 API

## VideoPlayer

`new VideoPlayer(options?, engine?)` 创建播放器。默认视频元素在 DOM 之外。传入 `options.element` 可复用页面的原生元素。自定义引擎、已有元素和协议适配器三种配置互斥。

| 构造选项 | 默认值 | 用途 |
| --- | --- | --- |
| `source` | 无 | 初始 URL、描述对象或 `VideoSource` |
| `preload` | `'metadata'` | 浏览器预加载提示，预览首帧时可设为 `'auto'` |
| `muted`、`playsInline`、`preservesPitch` | `true` | 静音、行内播放、变速时保留音高 |
| `autoplay`、`loop` | `false` | 加载后请求播放、循环播放 |
| `volume`、`playbackRate` | `1` | 线性音量、倍速 |

### 源与生命周期

| 调用 | 结果 |
| --- | --- |
| `setSource(input)`、`getSource()` | 选择或读取视频源 |
| `await load()` | 等待元信息。若启用自动播放，还会等待播放请求。通过 `getMetadata()` 读取 `width`、`height`、`duration` 和 `readyState` |
| `await play()`、`pause()`、`stop()` | 开始播放、暂停或停止并回到起点 |
| `await seek(seconds)`、`await fastSeek(seconds)` | 等待定位结束。快速定位可由浏览器选择邻近的可解码位置 |
| `unload()`、`dispose()` | 卸载媒体并保留选源以供重新加载，或完全释放播放器 |
| `getVideoElement()` | 获取当前引擎的视频元素，自定义引擎可返回 `undefined` |

暂停时，若浏览器已确认到达目标时间，页面切到后台后，定位操作可以在画面绘制前完成。截图仍需等待可导出的画面。

精确定位会核对浏览器实际到达的时间，允许 100 毫秒的时钟舍入误差。如果服务器仅支持顺序读取，浏览器可能等到下载至目标位置才完成定位，也可能回到起点。未到达目标时，`seek()` 会以 `SOURCE_UNAVAILABLE` 拒绝。大文件拖动和按时间抽帧建议使用支持 HTTP 字节范围请求的服务器，返回 `206 Partial Content` 和匹配的 `Content-Range`。

用 `getState()` 获取当前状态。`getCurrentTime()`、`getDuration()` 以秒为单位，直播的时长可能是 `Infinity`。可定位、已缓冲和已播放的范围分别通过 `getSeekableRanges()`、`getBufferedRanges()` 和 `getPlayedRanges()` 读取。`canPlayType(mimeType)` 返回 `''`、`'maybe'` 或 `'probably'`。

`setVolume()` 接受 0 到 1，`setPlaybackRate()` 接受有限正数；`seek()`、`fastSeek()` 接受有限非负秒数。超出参数范围将得到 `RangeError`。其他开关有 `setMuted()`、`setLoop()`、`setPreload()`、`setAutoplay()`、`setPreservesPitch()` 和 `setPlaysInline()`。

## 视频源

播放列表、顺序回退、字幕切换、封面、画中画与系统媒体控制的调用示例见[自适应流与播放列表](/guide/adaptive-playback)。

- **HttpVideoSource** 接受 URL 字符串或 `{ url, protocol?, mimeType?, crossOrigin? }`。直接传 URL 给播放器有相同效果。跨域视频需要读出 Canvas 像素时，设置 `crossOrigin: 'anonymous'` 并由服务器返回相应的 CORS 头。
- **BlobVideoSource** 接受 `File` 或 `Blob`。首次打开时创建对象 URL，卸载时自动回收。
- **VideoSource** 自定义源实现 `kind`、`open()` 和 `close()`。引擎使用 `open()` 返回的 `{ url, crossOrigin? }`。

同一源实例由一个活跃的原生播放会话持有。要在两个播放器中同时预览同一个文件，可分别用该 `File` 创建 `BlobVideoSource`。

协议路由优先使用显式 `protocol`，然后检查 HLS/DASH 的 MIME 提示和路径后缀（`.m3u8` 或 `.mpd`）；其余源使用普通媒体引擎。自适应能力由注册的 `VideoEngineAdapter` 提供。可通过 `getActiveAdaptivePlayback()`、`getAdaptiveVariants()`、`getAdaptiveQualitySelection()` 和 `setAdaptiveQuality()` 查询或选择清晰度。

## VideoFrameRenderer

播放器的 `drawToCanvas()` 与独立渲染器使用同一绘制逻辑：

```ts
import { VideoFrameRenderer } from '@guoxk/gvideo'

const renderer = new VideoFrameRenderer(element)
const frame = renderer.drawToCanvas(canvas, {
  sourceX: 20, sourceY: 20, sourceWidth: 100, sourceHeight: 100,
  x: 8, y: 8, width: 50, height: 50,
})
console.log(frame.width, frame.height, frame.currentTime)
```

源矩形单位为视频像素，目标矩形单位为画布像素。默认在没有给出 `x / y` 时将画布尺寸调整为目标大小。可显式传 `resizeCanvas: false` 保留原尺寸，或传 `clear: true` 在绘制前清空画布。绘制要求至少有一帧已解码（`getReadyState() >= 2`）。

### 画面适配与方向

`fit` 默认为 `'fill'`，画面拉伸到目标矩形。选 `'contain'` 时等比居中，保留完整画面，空白区保留已有像素。选 `'cover'` 时等比居中裁剪，只覆盖目标矩形。复用画布且希望清除旧像素时传 `clear: true`，它会清空整张画布。

`rotation` 支持顺时针 0、90、180、270 度。源裁剪在旋转前执行，`flipX` 和 `flipY` 沿旋转后的水平、垂直方向镜像。目标宽高以旋转后的画面为准，90 度和 270 度默认交换宽高。

### 帧观测与播放质量

```ts
await player.load()
const stop = player.observeFrames(frame => {
  console.log(frame.mediaTime, frame.metadata?.expectedDisplayTime)
  player.drawToCanvas(canvas, { width: 320, height: 180, fit: 'cover' })
})
await player.play()
// 结束观测时调用
stop()
const quality = player.getPlaybackQuality()
console.log(quality?.totalVideoFrames, quality?.droppedVideoFrames)
```

在加载完成后订阅。原生回调的 `source` 为 `'video-frame'`，`metadata` 是浏览器提供的呈现信息。`mediaTime` 为媒体时间（秒），`now` 和 `expectedDisplayTime` 为浏览器高精度时间（毫秒）。

缺少原生帧回调时，默认使用 `requestAnimationFrame` 采样变化的播放位置。此时 `source` 为 `'animation-frame'`，没有 `metadata`，不能保证逐帧精度。需要精确时间时传第二个参数 `{ fallback: 'none' }`，不支持时抛出 `RENDER_ERROR`。重新加载、换源、媒体失败、卸载或销毁都会结束当前订阅，新源加载后需要重新订阅。浏览器不提供播放质量统计时，`getPlaybackQuality()` 返回 `undefined`。

### 单帧导出

```ts
const png = await player.captureFrame()
const jpeg = await player.captureFrame({
  time: 3, output: 'dataURL', mimeType: 'image/jpeg', quality: 0.85,
  width: 320, height: 180, fit: 'cover',
})
const bitmap = await player.captureFrame({ output: 'imageBitmap', rotation: 90 })
try {
  context.drawImage(bitmap, 0, 0)
} finally {
  bitmap.close()
}
```

默认返回当前帧的 PNG `Blob`。传入 `time` 会在当前播放器上执行精确定位，改变播放位置，不自动暂停或恢复原进度。定位遵循 `seek()` 的范围和取消规则。导出支持绘制时的源裁剪、尺寸、适配和方向选项。`mimeType` 与 `quality`（0 到 1）仅供 Blob 和 Data URL 编码器使用，实际格式取决于浏览器支持。

`load()` 只等待元信息。在可检测到浏览器尚未提交首帧时，导出最多额外等待 5 秒。首帧等待超时、编码失败、跨域像素受限或缺少所需的导出能力时，检查 `RENDER_ERROR` 和 `cause`。跨域源需在加载前配置 `crossOrigin`，服务端也要允许相应的跨域访问。

### 批量缩略图

```ts
import { generateThumbnails } from '@guoxk/gvideo/thumbnails'

const images = await generateThumbnails(file, [0, 3, 1], {
  width: 160, height: 90, fit: 'contain', mimeType: 'image/webp',
})
```

传入 URL、源描述、原始 `File` / `Blob` 或独立的 `VideoSource` 实例。工具在同一个离屏引擎中串行定位和编码，返回与输入时间顺序一致的 `Blob[]`，保留重复时间。空数组不加载媒体。时间必须是有限非负秒数。为保持原始宽高比并限制图片体积，建议同时指定宽、高和 `fit`。

主播放器可继续使用同一原始文件。请勿传入主播放器正在使用的源对象或适配器实例。HLS、DASH 需要通过 `adapters` 传入新建的对应适配器。可用 `signal` 取消任务。任一帧失败或取消会拒绝整批请求并释放离屏会话。

## 事件与错误

`on(name, handler)` 和 `once(name, handler)` 返回退订函数；也可使用 `off()` 或 `removeAllListeners()`。

| 事件 | 用途 |
| --- | --- |
| `statechange` | 观察 `idle / loading / ready / playing / paused / buffering / ended / error` |
| `loadedmetadata`、`resize`、`durationchange` | 读取初始元信息或媒体尺寸、时长变化 |
| `loadeddata`、`seeked` | 首帧或定位后的画面可用 |
| `timeupdate`、`bufferupdate` | 进度和已缓冲范围 |
| `error` | 获取 `GVideoError`，用 `code` 判断原因，用 `cause` 查看底层错误 |

| 错误码 | 含义 |
| --- | --- |
| `LOAD_ABORTED`、`SEEK_ABORTED` | 加载或定位被新的操作取消 |
| `SOURCE_UNAVAILABLE`、`NETWORK_ERROR` | 视频源不可用或资源传输失败 |
| `UNSUPPORTED_FORMAT`、`DECODE_FAILED` | 格式不支持或解码失败 |
| `PLAYBACK_BLOCKED` | 浏览器策略阻止播放，可在用户手势后重试 |
| `RENDER_ERROR`、`ENGINE_ERROR` | 无法绘制当前帧或引擎出错 |
| `ADAPTER_UNAVAILABLE`、`PROTOCOL_UNSUPPORTED` | 缺少可用适配器或协议不受支持 |
| `MANIFEST_ERROR`、`SEGMENT_ERROR`、`ADAPTIVE_STREAM_ERROR` | 适配器报告的清单、媒体分片或流错误 |

在 `await load()`、`await play()` 和 `await seek()` 处处理 Promise 拒绝。`statechange` 可用于驱动 UI，`error` 可用于记录故障。
