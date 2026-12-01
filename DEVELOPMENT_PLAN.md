# gvideo 开发计划

## 目标

打造一个独立、全面、可组合的视频处理库。`gvideo` 只负责视频处理能力，`gaudio` 只负责音频处理能力，完整播放器或编辑器在上层组合两个库。

## 架构分层

1. `packages/gvideo`
   - 核心视频处理能力。
   - 不依赖 Vue、VitePress 或具体 UI。
   - 面向浏览器平台，优先使用原生 `HTMLVideoElement`、Canvas、后续再扩展 WebCodecs。

2. `packages/gvideo-examples`
   - 可复用示例组件。
   - 被 VitePress 文档和独立 demo 应用同时消费。
   - 只承载演示交互，不进入核心库。

3. `apps/docs`
   - VitePress 文档站。
   - 承载指南、API、架构说明和 example 模块。

4. `apps/example`
   - Vite + Vue 3 独立 demo。
   - 用于快速验证真实浏览器行为。

## 阶段 1：基础能力

- 完成 monorepo、Turborepo、pnpm workspace 基础结构。
- 建立 VitePress 文档站。
- 建立 Vite + Vue 3 demo。
- 提供视频加载、metadata、seek、Canvas 绘制能力。
- 提供第一版 API 文档和示例页面。

## 阶段 2：视频帧能力

- 支持指定时间帧提取。
- 支持缩略图生成。
- 支持帧尺寸控制和绘制区域控制。
- 增加错误类型和加载状态事件。
- 增加浏览器兼容性说明。

## 阶段 3：渲染与处理能力

- Canvas 2D 渲染增强。
- WebGL 渲染管线预留。
- 滤镜、裁剪、旋转、缩放、水印能力。
- 支持批量帧处理任务。

## 阶段 4：高级视频能力

- WebCodecs 适配层。
- MSE/HLS/DASH 接入策略。
- 关键帧索引与更精确 seek。
- 视频轨道元信息、编码信息、色彩空间信息。

## 阶段 5：和 gaudio 的组合方案

- 设计上层同步示例，不让 `gvideo` 直接依赖 `gaudio`。
- 使用音频时钟驱动视频帧渲染。
- 提供音视频组合播放器参考实现。
- 提供 seek、暂停、倍速、丢帧追赶策略说明。

## 验收标准

- 每个阶段都必须能通过相关 typecheck 和 build。
- 文档示例必须能在 VitePress 中运行。
- 独立 demo 必须能复用同一份示例组件。
- 核心库 API 命名保持清晰、稳定、业务含义明确。
