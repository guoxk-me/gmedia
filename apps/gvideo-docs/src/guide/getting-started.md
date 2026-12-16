# 快速开始

## 安装

```bash
pnpm add @guoxk/gvideo@next
```

## 运行本地示例

在仓库根目录运行：

```bash
pnpm install --frozen-lockfile
pnpm dev:video
```

选择本地文件，查看分辨率和时长。拖动时间轴会在 Canvas 上显示目标时间的画面。使用 `pnpm dev:video-docs` 可在文档中运行[同一个示例](/examples/)。

## 在浏览器中加载视频

页面提供 `<video>` 与 `<canvas>` 元素后，可将它们传给下列函数：

```ts
import { VideoPlayer } from '@guoxk/gvideo'

async function openPreview(element: HTMLVideoElement, canvas: HTMLCanvasElement) {
  const player = new VideoPlayer({ element, source: '/sample.mp4', preload: 'auto' })
  player.once('loadeddata', () => player.drawToCanvas(canvas))
  try {
    await player.load()
    console.log(player.getMetadata())
    return player
  }
  catch (error) {
    player.dispose()
    throw error
  }
}
```

`load()` 完成时可读取宽、高和时长。浏览器解码出首帧后才触发 `loadeddata`。组件卸载或关闭预览时调用 `player.dispose()`。

## 切换到本地文件

```ts
import { BlobVideoSource } from '@guoxk/gvideo'

player.setSource(new BlobVideoSource(file))
await player.load()
```

将文件交给 `BlobVideoSource` 后，对象 URL 随加载会话释放。默认静音；如需有声播放，可在用户点击播放按钮时执行 `player.setMuted(false)` 和 `await player.play()`。

## 定位与绘制

```ts
await player.seek(1.5)
const frame = player.drawToCanvas(canvas, { width: 320, height: 180 })
console.log(frame.currentTime)
```

新的定位请求会取消尚未完成的旧请求。拖动滑块时可以忽略旧请求的 `SEEK_ABORTED`，只绘制最新一次完成的结果。
