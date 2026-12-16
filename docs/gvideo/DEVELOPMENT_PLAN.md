# gvideo 开发计划

## 目标与定位

打造一个可独立使用的浏览器端 TypeScript 视频流媒体与画面处理库，在核心架构与工程质量上与同级库 `gaudio` 保持对称：

- `gvideo` 专注视频流加载、播放控制、自适应清晰度、帧观测与画面绘制，默认静音（`muted: true`）且支持行内播放（`playsInline: true`）。
- `packages/gvideo` 始终**不直接依赖 `gaudio`**，根入口始终保持零第三方流媒体 SDK 依赖。
- 上层音视频播放器或编辑器可自由组合 `gvideo` 与 `gaudio`，以音频作为主时钟驱动视频画面。

---

## 第一阶段 · 视频内核与验证基线（已完成）

详细设计、迁移范围和原始验收用例见[第一阶段实施计划](./plans/video-core-implementation.md)。

- **分层内核**：`VideoPlayer`、`VideoEngineRouter`、`MediaElementVideoEngine` 分别负责播放状态机与校验、协议路由与代际隔离、原生 `<video>` 媒体控制（支持传入已有 `<video>` 或创建离屏元素）。
- **源抽象与并发安全**：`HttpVideoSource` 与 `BlobVideoSource` 统一托管资源与对象 URL 生命周期；连续 `load()` / `seek()` 自动取消旧会话并抛出带稳定错误码的 `GVideoError`（含 `LOAD_ABORTED`、`SEEK_ABORTED`、`RENDER_ERROR` 等）。
- **基础帧绘制**：`VideoFrameRenderer` 与 `VideoPlayer.drawToCanvas()` 支持源区域裁剪、目标位置偏移、尺寸缩放与可选画布尺寸保留。
- **构建与测试基线**：核心包通过 `tsdown` 发布 ESM、CommonJS 与 TypeScript 类型声明；Vitest 单元测试覆盖内核与包导出契约，Playwright 在 Chromium 中验证独立示例、文档站与打包产物的真实播放与抽帧行为；配置 ESLint 与 GitHub Actions CI。

---

## 第二阶段 · 自适应流与播放完备性（已完成）

对标 `gaudio` 补齐浏览器视频流媒体库的核心生产能力，基于第一阶段已建好的 `VideoEngineAdapter` 与 `AdaptiveVariant` 契约扩展：

- **HLS 与 DASH 可选子入口**
  - 新增 `@guoxk/gvideo/hls` 与 `@guoxk/gvideo/dash` 子路径导出，分别声明 `hls.js` 与 `dashjs` 为可选 `peerDependencies`，根入口保持零三方依赖。
  - 实现 `createHlsAdapter`（支持 `native-first` 等策略）与 `createDashAdapter`，对齐 `AdaptiveContentType`（`vod` / `long-form` / `live`）与 `AdaptivePlaybackPreset`（`FastStart` / `Balanced` / `Stable`）。
  - 打通 `manifestloaded`、`variantchange`、`segmentloadstart`、`segmentloaded`、`streamerror` 事件，完善 `getAdaptiveVariants()`、`getAdaptiveQualitySelection()` 与 `setAdaptiveQuality('auto' | variantId)`（含分辨率与帧率信息）。
- **播放列表与容灾**
  - 支持 `fallbackSources` 失败顺序回退与基础播放列表（`setPlaylist` / `next` / `previous`），避免单源故障直接中断播放。
- **视频播放高频基础能力**
  - **字幕 / 文本轨道**：提供 `TextTrack`（WebVTT 等）查询、切换与关闭能力。
  - **浏览器原生视频能力**：支持 `poster` 封面、画中画（Picture-in-Picture）以及可选的 Browser Media Session 集成（默认关闭，避免与 `gaudio` 组合使用时抢占系统媒体控制）。
- **测试与示例**
  - 补齐适配器单测、`package-exports.test.ts` 子路径隔离校验，并在示例与文档中增加自适应清晰度与状态观测演示。

---

本阶段的浏览器回归使用仓库内同一段 8 秒视频生成的双清晰度 HLS 和 DASH 点播流，通过实际解码宽度验证切换。Safari 原生 HLS、真实直播服务及操作系统画中画窗口的设备验证列入第四阶段兼容性矩阵。

## 第三阶段 · 帧观测与实用帧工具（已完成）

补齐视频专属的帧级可观测性与高频画面提取能力，同时为第四阶段的精准音视频同步提供底层原语：

- **帧级观测原语（内核层）**
  - `observeFrames()` 封装 `requestVideoFrameCallback`（默认降级到动画帧采样，可禁用降级），向外部暴露帧级呈现时间戳，作为后续音视频漂移纠正的基础。
  - `getPlaybackQuality()` 封装 `getVideoPlaybackQuality()`，提供丢帧数、总渲染帧数等播放质量观测接口。
- **帧导出与 Canvas 渲染增强**
  - 提供 `captureFrame()`，支持将当前帧或指定时间帧导出为 `ImageBitmap`、`Blob` 或 `DataURL`。
  - 增强 `VideoFrameRenderer`：支持 `fit: 'contain' | 'cover' | 'fill'` 比例适配及常用几何变换（旋转、镜像翻转）。
- **批量缩略图提取（独立离屏实例）**
  - 独立子路径 `@guoxk/gvideo/thumbnails` 导出 `generateThumbnails()`，使用独立离屏会话按输入顺序串行生成图片，支持取消并释放资源。

详细用法及兼容性限制见[帧工具 API](../../apps/gvideo-docs/src/api/index.md)。

---

## 第四阶段 · 音视频组合参考与发布就绪（下一步）

- **与 `gaudio` 联合同步参考实现（仅限文档与示例层）**
  - 在示例与文档中提供基于 `gaudio` 主时钟 + `gvideo` rVFC 回调的参考同步器，验证共同启停、暂停预览、拖动对齐、倍速同步与播放漂移纠正（微调倍速 / 阈值硬 seek）。
  - 保持架构红线：`packages/gvideo` 核心包不引入 `gaudio` 依赖。
- **兼容矩阵与文档体系**
  - 扩展真实浏览器与编码格式测试矩阵，在文档中明确标注已支持能力、可选适配器依赖及浏览器限制（如 Safari 原生 HLS、CORS 与 Canvas 像素读取、rVFC / PiP 兼容性）。
  - 补齐中英双语文档与完整 API 示例。
- **发布工程化（面向 `0.1.0`）**
  - 冻结首版公开 API，补充包体积基线检查、变更日志与 GitHub Actions 发布工作流（`release.yml`）。

---

## 进阶探索（远期按需评估）

以下高复杂度或重度像素处理能力不阻塞上述主线阶段，按真实业务需求评估后以独立可选子路径形态引入，避免膨胀核心包：

- WebGL 渲染管线与实时滤镜（如 `@guoxk/gvideo/webgl`）。
- 缩略图雪碧图（Sprite Sheet）拼图导出。
- WebCodecs 解码适配、关键帧索引、精确定位以及轨道编码与色彩空间元信息读取。

---

## 验收标准与架构约束

- 每个阶段必须通过全链路验证：`pnpm run typecheck`、`pnpm run lint`、`pnpm run test`、`pnpm run build` 与 `pnpm run test:e2e`。
- 核心包根入口禁止引入任何第三方流媒体 SDK（`hls.js` / `dashjs` 等仅允许出现在对应子入口与可选 `peerDependencies` 中），并通过 `package-exports.test.ts` 强制守卫。
- 文档站与独立示例应用持续复用 `packages/gvideo-examples` 组件，并消费 `@guoxk/gvideo` 的公开构建产物。
- 面向用户的文档必须明确标注已支持能力、可选依赖及浏览器平台限制。
