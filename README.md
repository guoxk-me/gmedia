# gvideo

`gvideo` 是一个面向浏览器的视频处理库，目标是专注处理视频画面、帧、渲染、元信息与后续视频处理能力。它和 `gaudio` 是同级库：`gaudio` 专注音频，`gvideo` 专注视频，上层播放器再组合两者完成音视频同步。

## 定位

- 独立的视频处理库，不强依赖音频模块。
- 先提供稳定的视频加载、元信息读取、seek、帧绘制和 Canvas 渲染能力。
- 后续扩展到帧提取、缩略图、滤镜、裁剪、转码适配、WebCodecs/MSE/HLS 等能力。
- 文档、示例和核心库统一放在 Turborepo monorepo 中演进。

## Monorepo 结构

```txt
apps/
  docs/       # VitePress 文档站，内嵌 example 模块
  example/    # Vite + Vue 3 独立 demo 应用
packages/
  gvideo/             # 核心视频处理库
  gvideo-examples/    # docs 和 example 复用的 Vue 示例组件
  typescript-config/  # workspace 共享 TypeScript 配置
```

## 常用命令

```bash
pnpm install
pnpm dev
pnpm docs:dev
pnpm example:dev
pnpm typecheck
pnpm build
```

## 当前能力

- `GVideoController.createDetached()` 创建视频处理实例。
- `load(source)` 加载视频源并读取元信息。
- `seek(seconds)` 跳转到指定时间。
- `drawToCanvas(canvas)` 将当前帧绘制到 Canvas。
- `destroy()` 释放视频元素和资源引用。

## 开发计划

开发路线见 [DEVELOPMENT_PLAN.md](./DEVELOPMENT_PLAN.md)。
