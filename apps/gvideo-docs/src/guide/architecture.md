# 架构分层

| 层 | 职责 |
| --- | --- |
| `VideoSource` | 打开和关闭可播放资源。HTTP 源保留 URL 与协议提示，Blob 源管理对象 URL。 |
| `VideoEngineRouter` | 根据声明协议、MIME 或路径后缀选择引擎，切换时恢复播放设置并屏蔽旧引擎事件。 |
| `MediaElementVideoEngine` | 使用原生 `<video>` 加载、播放、定位，公开媒体时间区间、解码尺寸和浏览器事件。 |
| `VideoPlayer` | 管理选中的源、播放状态、异步取消及对外事件。 |
| `VideoFrameRenderer` | 将现有视频元素的当前帧绘制到 2D Canvas，支持裁剪与目标矩形。 |

`VideoPlayer` 默认创建离屏视频元素。已有 UI 可传 `element` 复用自己的标签。协议适配器通过 `VideoEngineAdapter` 提供实现。内置的 HLS 和 DASH 扩展包列入后续计划。

## 与 gaudio 组合

在音视频预览中，上层可选音频为主时钟。下面的函数适合暂停后或用户拖动时间轴时调用：

```ts
import type { VideoPlayer } from '@guoxk/gvideo'

async function drawAtAudioPosition(
  video: VideoPlayer,
  audio: { getCurrentTime(): number },
  canvas: HTMLCanvasElement,
) {
  await video.seek(audio.getCurrentTime())
  video.drawToCanvas(canvas)
}
```

持续播放时，由应用统一处理播放、暂停、缓冲和倍速，并根据实际时间偏差决定何时重新定位。`gvideo` 默认静音，两个库可独立安装。

## 工作区

核心包位于 `packages/gvideo`。示例组件位于 `packages/gvideo-examples`，由 `apps/gvideo-example` 和 `apps/gvideo-docs` 共用。生产构建与浏览器用例均经过核心包的公开导出入口。
