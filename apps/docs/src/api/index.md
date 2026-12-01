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

精确定位会核对浏览器实际到达的时间。例如，HTTP 服务器仅支持顺序读取时，浏览器可能回到起点，此时 `seek()` 会以 `SOURCE_UNAVAILABLE` 拒绝。需要按时间抽帧的服务端应支持 HTTP 字节范围请求。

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
