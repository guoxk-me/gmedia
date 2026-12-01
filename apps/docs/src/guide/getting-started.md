# 快速开始

安装依赖：

```bash
pnpm install
```

启动文档：

```bash
pnpm docs:dev
```

启动独立 demo：

```bash
pnpm example:dev
```

基础用法：

```ts
import { GVideoController } from '@guoxk/gvideo'

const video = GVideoController.createDetached()
const metadata = await video.load({ url: '/sample.mp4' })

console.log(metadata.width, metadata.height, metadata.duration)

await video.seek(2)
video.drawToCanvas(canvasElement)
```
