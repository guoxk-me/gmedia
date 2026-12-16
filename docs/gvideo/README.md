# gvideo

面向浏览器的视频播放与帧绘制库。通过 `VideoPlayer` 加载 URL 或本地文件，控制播放、读取元信息，并将指定时刻的解码画面绘制到 Canvas。`gvideo` 可以独立使用，也可以由上层播放器和 `gaudio` 组合。默认静音，音频时钟由应用选择。

## 开始使用

核心包提供 ESM、CommonJS 和 TypeScript 类型声明。安装本地构建产物和调用示例见[核心包 README](../../packages/gvideo/README.md)。

```bash
pnpm install --frozen-lockfile
pnpm dev:video
```

选择本地视频即可查看分辨率与时长、播放或暂停、切换静音，以及拖动时间轴预览帧。使用 `pnpm dev:video-docs` 可运行带交互示例的文档站。

示例页还提供本地 HLS 和 DASH 测试流，两者复用同一段 8 秒视频的两档分辨率。可以观察分片加载、切换清晰度，并恢复自动选轨。各子入口的依赖和浏览器限制见[流媒体播放指南](../../apps/gvideo-docs/src/guide/adaptive-playback.md)。

核心包支持帧呈现时间观测、播放质量统计和单帧导出。独立入口 `@guoxk/gvideo/thumbnails` 可批量提取缩略图，不改变播放进度。用法见[帧工具 API](../../apps/gvideo-docs/src/api/index.md)。

## 仓库结构

| 目录 | 用途 |
| --- | --- |
| `packages/gvideo` | 浏览器视频内核、协议适配器接口和 Canvas 2D 渲染 |
| `packages/gvideo-examples` | 文档站与独立应用共享的 Vue 示例 |
| `apps/gvideo-docs` | VitePress 指南与 API 参考 |
| `apps/gvideo-example` | Vite 独立应用 |
| `tooling/typescript-config` | 工作区的 TypeScript 配置 |

## 本地验证

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm exec playwright install chromium
pnpm test:e2e
```

浏览器测试在本机启动构建后的示例和文档，用仓库内的短视频验证解码、播放、连续 seek、画布像素与资源回收。后续功能见[开发计划](./DEVELOPMENT_PLAN.md)。
