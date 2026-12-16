# gvideo 核心架构重构与工程测试基建实施计划

> 第一阶段原始实施计划，已完成。实际打包配置采用 tsdown.config.mjs；后续阶段与验收状态见[开发路线](../../DEVELOPMENT_PLAN.md)。

## Goal Description

将 `@guoxk/gvideo` 从当前的单文件原型（`packages/gvideo/src/index.ts`，136 行 `GVideoController`）重构为与同级库 `gaudio` 架构完全对齐的浏览器端 TypeScript 视频流媒体与处理内核，并补齐完整的双格式打包发布、单元测试、代码检查与 CI 工程基建。

核心设计原则：
- **架构与 `gaudio` 高度对称**：`VideoPlayer` → `VideoEngineRouter` → `VideoEngine`（默认 `MediaElementVideoEngine`，并预留 `VideoEngineAdapter` 接口供后续 `./hls`、`./dash` 适配器和自定义 WebCodecs 引擎无缝接入）。
- **视频优先、与 `gaudio` 零强依赖**：默认 `muted: true`、`playsInline: true`，方便上层播放器以 `gaudio` 作为音频主时钟驱动视频；同时完整保留音量/静音控制 API，支持独立视频播放场景显式取消静音。
- **视频专属渲染解耦**：提供类似 `gaudio` 中 `AudioAnalyzer` 定位的 `VideoFrameRenderer` 模块，将 Canvas 绘制能力从播放器主类解耦，并修复原型中并发 `seek` 竞态、每帧重置画布尺寸、非 `Error` 拒绝、直播流 `duration === Infinity` 等缺陷。
- **可发布的工程基建**：采用 `tsdown` 构建 ESM/CJS/DTS 产物并修正 `package.json` 导出契约，引入 Vitest + `fake-media` / `fake-video-engine` 单元测试、ESLint 规范检查与 GitHub Actions CI。

```mermaid
flowchart TD
    App["上层应用 / 播放器 / 示例组件"] --> Player["VideoPlayer (状态机 / 事件 / 校验 / 渲染入口)"]
    Player --> Renderer["VideoFrameRenderer (Canvas 2D 绘制 / 尺寸与裁剪控制)"]
    Player --> Router["VideoEngineRouter (协议路由 / 配置透传 / 代际隔离)"]
    Router --> MediaEngine["MediaElementVideoEngine (原生 HTMLVideoElement)"]
    Router -. "后续阶段无缝接入" .-> HlsAdapter["gvideo/hls Adapter (hls.js / native)"]
    Router -. "后续阶段无缝接入" .-> DashAdapter["gvideo/dash Adapter (dashjs)"]
    Player --> Sources["VideoSource (HttpVideoSource / BlobVideoSource / 自定义)"]
    MediaEngine --> Events["EventEmitter & GVideoError"]
```

---

## User Review Required

> [!IMPORTANT]
> **对外 API 升级（Pre-release 破坏性变更）**
> 当前版本为 `0.0.0`，本计划将主入口类从 `GVideoController` 升级为对标 `gaudio` 的 `VideoPlayer`（同时提供 `VideoFrameRenderer`、`HttpVideoSource`、`BlobVideoSource`、`MediaElementVideoEngine`、`EventEmitter`、`GVideoError` 等分层导出），并同步迁移 `packages/gvideo-examples` 与 `apps/docs`。
> 如你希望过渡期保留 `GVideoController` 兼容层，请在回复中告知；否则默认在 `0.0.0` 阶段直接清理旧原型命名，保持 API 简洁干净。

> [!IMPORTANT]
> **默认静音与挂载策略**
> - `VideoPlayer` 默认配置为 `muted: true`、`playsInline: true`、`preload: 'metadata'`、`autoplay: false`、`loop: false`、`volume: 1`、`playbackRate: 1`。
> - 支持通过 `VideoPlayerOptions.element` 传入页面中已有的 `HTMLVideoElement`，或在未传入时由 `MediaElementVideoEngine` 创建离屏 `<video>`（可通过 `getVideoElement()` 获取后自行挂载到 DOM 或配合 `drawToCanvas()` 渲染）。

> [!WARNING]
> **包导出方式变更**
> [packages/gvideo/package.json](../../../packages/gvideo/package.json) 目前将 `exports['.']` 直接指向 `./src/index.ts`。改为 `tsdown` 构建指向 `./dist/index.js`、`./dist/index.cjs`、`./dist/index.d.ts` 后，monorepo 内的 `apps/docs` 与 `apps/example` 在运行 `dev` 前需先构建过一次 `@guoxk/gvideo`（或在 `turbo.json` 中配置 `^build` 依赖，并允许开发时 `pnpm build` / `tsdown --watch`）。

---

## Proposed Changes

以下按依赖自底向上的顺序组织变更。

### 1. 基础原语：事件系统与错误体系

建立与 `gaudio` 一致的强类型事件总线和稳定错误码体系。

#### [NEW] [event-emitter.ts](../../../packages/gvideo/src/events/event-emitter.ts)
- 实现泛型 `EventEmitter<Events extends object>`，提供 `on`、`once`（调用前先解除监听防止重入触发两次）、`off`、`emit`、`clear(eventName?)`。

#### [NEW] [errors.ts](../../../packages/gvideo/src/errors/errors.ts)
- 定义稳定错误码联合类型 `GVideoErrorCode`：
  - `'SOURCE_UNAVAILABLE'` | `'ADAPTER_UNAVAILABLE'` | `'PROTOCOL_UNSUPPORTED'`
  - `'MANIFEST_ERROR'` | `'SEGMENT_ERROR'` | `'ADAPTIVE_STREAM_ERROR'`
  - `'LOAD_ABORTED'` | `'SEEK_ABORTED'` | `'DECODE_FAILED'` | `'PLAYBACK_BLOCKED'`
  - `'UNSUPPORTED_FORMAT'` | `'NETWORK_ERROR'` | `'RENDER_ERROR'` | `'ENGINE_ERROR'`
- 实现 `GVideoError extends Error`，携带只读 `code`、`name = 'GVideoError'` 及可选 `cause`。

---

### 2. 视频源抽象与协议识别

解耦视频资源输入与引擎加载，消除业务层手写 `URL.createObjectURL` / `URL.revokeObjectURL` 的泄漏风险。

#### [NEW] [video-source.ts](../../../packages/gvideo/src/source/video-source.ts)
- 定义 `VideoProtocol = 'media' | 'hls' | 'dash'`、`VideoSourceKind = 'url' | 'blob'`、`VideoCrossOrigin = '' | 'anonymous' | 'use-credentials'`。
- 定义 `VideoSourceDescription`（`url`、`protocol?`、`mimeType?`、`crossOrigin?`）、`VideoStreamHandle`（`url`、`crossOrigin?`）、`VideoSource` 接口（`open()` / `close()`）和 `VideoSourceInput = string | VideoSourceDescription | VideoSource`。

#### [NEW] [http-video-source.ts](../../../packages/gvideo/src/source/http-video-source.ts)
- 实现 `HttpVideoSource`，支持传入 URL 字符串或 `VideoSourceDescription`，透传 `protocol`、`mimeType`、`crossOrigin`。

#### [NEW] [blob-video-source.ts](../../../packages/gvideo/src/source/blob-video-source.ts)
- 实现 `BlobVideoSource(blob, options?)`，在 `open()` 中懒创建 `ObjectURL`，在 `close()` 中自动 `URL.revokeObjectURL`，由引擎会话生命周期托管释放。

#### [NEW] [video-protocol.ts](../../../packages/gvideo/src/source/video-protocol.ts)
- 实现 `videoProtocolForMimeType(mimeType)` 与 `resolveVideoProtocol(source)`：优先显式 `protocol`，其次 MIME type（`application/vnd.apple.mpegurl` / `application/x-mpegurl` / `application/dash+xml`），最后解析 URL 路径后缀（`.m3u8` / `.mpd`），兜底 `'media'`。

---

### 3. 引擎契约、自适应类型预留与原生视频引擎

对标 `gaudio/src/engine/*` 与 `gaudio/src/adapters/adaptive-audio-types.ts`，补齐视频特有元数据（`videoWidth` / `videoHeight` / `readyState` / `resize` 事件 / `getVideoElement`）。

#### [NEW] [adaptive-video-types.ts](../../../packages/gvideo/src/adapters/adaptive-video-types.ts)
- 预定义协议中立的自适应类型，与 `gaudio` 保持命名与语义一致，并补充视频维度字段：
  - `AdaptiveVideoProtocol`、`AdaptivePlaybackImplementation`、`AdaptiveContentType`、`AdaptivePlaybackPreset`（`FastStart` / `Balanced` / `Stable`）
  - `AdaptiveVariant`（包含 `id`、`bitrate`、`width?`、`height?`、`frameRate?`、`codecs?`）
  - `AdaptivePlaybackInfo`、`AdaptiveManifestUpdate`、`AdaptiveVariantUpdate`、`AdaptiveQualitySelection`、`AdaptiveSegmentUpdate`、`AdaptiveStreamError`

#### [NEW] [video-engine-types.ts](../../../packages/gvideo/src/engine/video-engine-types.ts)
- 定义 `PreloadMode`、`VideoFormatSupport`、`TimeRange`、`TimeUpdate`、`BufferUpdate`、`DurationUpdate`、`VolumeUpdate`、`PlaybackRateUpdate`、`VideoDimensions`（`width` / `height`）、`VideoMetadata`（`duration` / `width` / `height` / `readyState`）。

#### [NEW] [video-engine.ts](../../../packages/gvideo/src/engine/video-engine.ts)
- 定义 `VideoEngineEvents`（覆盖 `loadstart`、`loadedmetadata`、`loadeddata`、`canplay`、`play`、`playing`、`pause`、`waiting`、`seeking`、`seeked`、`timeupdate`、`durationchange`、`resize`、`bufferupdate`、`volumechange`、`ratechange`、`adaptivechange`、`manifestloaded`、`variantchange`、`segmentloadstart`、`segmentloaded`、`streamerror`、`ended`、`error`）以及共享常量 `videoEngineEventNames`。
- 定义 `VideoEngine` 接口：
  - 生命周期：`load`、`unload`、`dispose`
  - 播放控制：`play`、`pause`、`stop`、`seek`、`fastSeek`
  - 配置读写：`preload`、`autoplay`、`volume`、`muted`、`loop`、`playbackRate`、`preservesPitch`、`playsInline`
  - 状态与媒体查询：`getCurrentTime`、`getDuration`、`getVideoWidth`、`getVideoHeight`、`getReadyState`、`getMetadata`、`isPaused`、`isEnded`、`isSeeking`、`getBufferedRanges`、`getSeekableRanges`、`getPlayedRanges`、`canPlayType`
  - 可选扩展钩子：`getVideoElement?`、`getActiveAdaptivePlayback?`、`getAdaptiveVariants?`、`getAdaptiveQualitySelection?`、`setAdaptiveQuality?`、`on`

#### [NEW] [video-engine-adapter.ts](../../../packages/gvideo/src/engine/video-engine-adapter.ts)
- 定义 `VideoEngineAdapter`（`protocol`、`createEngine()`、`isSupported()`），供后续 `gvideo/hls`、`gvideo/dash` 或自定义协议适配器注册。

#### [NEW] [media-element-errors.ts](../../../packages/gvideo/src/engine/media-element-errors.ts)
- 将 `HTMLVideoElement.error`（`MediaError.code` 1~4）映射为标准 `GVideoError` 实例，修复原型中直接 reject `MediaError` 导致 `instanceof Error === false` 的问题。

#### [NEW] [media-element-ranges.ts](../../../packages/gvideo/src/engine/media-element-ranges.ts)
- 将浏览器 `TimeRanges` 转为只读 `readonly TimeRange[]`。

#### [NEW] [media-element-video-engine.ts](../../../packages/gvideo/src/engine/media-element-video-engine.ts)
- 实现基于 `HTMLVideoElement` 的 `MediaElementVideoEngine`：
  - 构造器支持注入已有 `HTMLVideoElement`，未传入时创建离屏 `<video>`（安全检查 `document` 可用性，不可用时抛出 `GVideoError('ENGINE_ERROR', ...)`），默认 `muted = true`、`playsInline = true`、`controls = false`。
  - **并发安全的 `load()`**：维护 `ActiveSourceSession` 与 `AbortController`，新 `load()` / `unload()` / `dispose()` 会取消旧会话并触发 `LOAD_ABORTED`、释放旧 `VideoSource.close()`，避免竞态与资源泄漏；正确应用 `streamHandle.crossOrigin`。
  - **并发安全且边界健壮的 `seek()` / `fastSeek()`**：
    - 支持 `seek` 等待 `seeked` 完成（带 `AbortController` 与 `seekRequestId`：连续拖动滑块触发新 `seek` 时，自动取消上一次等待，避免监听泄漏与乱序）；
    - 未就绪（`readyState === 0`）或目标为负值/非有限数时做合理校验，直播流（`duration === Infinity`）不错误截断为 `0`。
  - 监听并规范化转发全部原生 `<video>` 事件（含 `resize` 尺寸变化、`loadeddata`、`progress` -> `bufferupdate`、`stop()` 静默暂停避免误触发 `pause` 状态）。

#### [NEW] [video-engine-router.ts](../../../packages/gvideo/src/engine/video-engine-router.ts)
- 对标 `AudioEngineRouter`：
  - 校验重复协议注册与适配器跨实例复用（`WeakMap<VideoEngineAdapter, VideoEngineRouter>`）。
  - 根据 `resolveVideoProtocol(source)` 路由至 `MediaElementVideoEngine` 或已注册的 `VideoEngineAdapter`。
  - 缓存并在引擎切换时自动同步全部 `VideoSettings`（含 `muted: true`、`playsInline: true` 等）。
  - 通过 `engineGeneration` 代际号过滤已销毁旧引擎的迟到事件。
  - `canPlayType()` 同时支持原生 MIME 检测与已注册自适应协议检测。

---

### 4. 视频专属渲染模块（Canvas 帧绘制）

对标 `gaudio` 的 `AudioAnalyzer` 模块位置，为视频提供独立、可复用且无破坏性副作用的 Canvas 渲染能力。

#### [NEW] [video-frame-renderer.ts](../../../packages/gvideo/src/rendering/video-frame-renderer.ts)
- 定义 `VideoFrameDrawOptions`：
  - 目标绘制位置与尺寸：`x?`、`y?`、`width?`、`height?`
  - 源画面裁剪区域：`sourceX?`、`sourceY?`、`sourceWidth?`、`sourceHeight?`
  - 画布行为控制：`resizeCanvas?: boolean`（默认仅在未传 `x/y` 且 `canvas.width/height` 与目标不一致时调整，避免原型中每帧无条件重设 `canvas.width` 清空画布、破坏偏移绘制的问题）、`clear?: boolean`
- 定义 `VideoFrameDrawResult`（`width`、`height`、`currentTime`）。
- 实现 `VideoFrameRenderer`：
  - 可接收 `HTMLVideoElement` 独立使用，也可由 `VideoPlayer.drawToCanvas(canvas, options?)` 内部委托调用。
  - 当视频尚无有效帧尺寸（`videoWidth === 0 || videoHeight === 0`）或无法取得 2D 上下文时，抛出带 `'RENDER_ERROR'` 错误码的 `GVideoError`。

---

### 5. 高层 `VideoPlayer` 与公共入口

#### [NEW] [video-player-options.ts](../../../packages/gvideo/src/player/video-player-options.ts)
- 定义 `PlaybackState = 'idle' | 'loading' | 'ready' | 'playing' | 'paused' | 'buffering' | 'ended' | 'error'`。
- 定义 `VideoPlayerOptions`：`source?`、`element?`（不可与自定义 `engine` 或 `adapters` 冲突，说明清楚边界）、`adapters?`、`preload?`（默认 `'metadata'`）、`autoplay?`（默认 `false`，由 Player 托管保证策略拒绝可观测）、`muted?`（**默认 `true`**）、`loop?`（默认 `false`）、`volume?`（默认 `1`）、`playbackRate?`（默认 `1`）、`preservesPitch?`（默认 `true`）、`playsInline?`（默认 `true`）。

#### [NEW] [video-player-events.ts](../../../packages/gvideo/src/player/video-player-events.ts)
- 定义 `VideoPlayerEvents extends VideoEngineEvents`，新增 `statechange: PlaybackState`。

#### [NEW] [video-player.ts](../../../packages/gvideo/src/player/video-player.ts)
- 对标 `AudioPlayer`，提供完整、严谨的对外控制 API 与 TSDoc 注释：
  - 状态与元信息：`getState()`、`getSource()`、`getMetadata()`、`getCurrentTime()`、`getDuration()`、`getVideoWidth()`、`getVideoHeight()`、`getReadyState()`、`getVideoElement()`
  - 播放生命周期：`setSource(input)`、`load()`、`unload()`、`play()`、`pause()`、`stop()`、`seek(seconds)`、`fastSeek(seconds)`、`dispose()`
  - 并发保护：通过 `loadRequestId` 防止异步 `load()` 竞态覆盖最新源状态；`setVolume` / `setPlaybackRate` / `seek` / `fastSeek` 参数严格范围校验（抛出 `RangeError`）。
  - 播放配置：`setPreload/getPreload`、`setAutoplay/getAutoplay`、`setVolume/getVolume`、`setMuted/isMuted`、`setLoop/isLooping`、`setPlaybackRate/getPlaybackRate`、`setPreservesPitch/getPreservesPitch`、`setPlaysInline/isPlaysInline`
  - 缓冲与能力查询：`isPaused`、`isEnded`、`isSeeking`、`getBufferedRanges`、`getSeekableRanges`、`getPlayedRanges`、`canPlayType`
  - 自适应能力透传：`getActiveAdaptivePlayback`、`getAdaptiveVariants`、`getAdaptiveQualitySelection`、`setAdaptiveQuality`
  - 视频帧绘制：`drawToCanvas(canvas, options?)`（内部复用 `VideoFrameRenderer`）
  - 事件订阅：`on`、`once`、`off`、`removeAllListeners`

#### [MODIFY] [index.ts](../../../packages/gvideo/src/index.ts)
- 替换为清晰的分层出口，统一导出 `VideoPlayer`、`VideoFrameRenderer`、`MediaElementVideoEngine`、`HttpVideoSource`、`BlobVideoSource`、`EventEmitter`、`GVideoError`、`AdaptivePlaybackPreset` 及全部公共类型（确保根入口零三方自适应库依赖）。

---

### 6. 构建打包、代码规范、测试框架与 CI 工程基建

对标 `gaudio` 的工程配置，使 `gvideo` 具备完整可发布质量保障。

#### [NEW] [tsdown.config.ts](../../../packages/gvideo/tsdown.config.mjs)
- 配置 `tsdown` 输出 `esm`（`.js`）+ `cjs`（`.cjs`）+ `.d.ts` + `sourcemap`，`fixedExtension: false`，与 `gaudio` 保持一致，便于后续直接扩展 `hls` / `dash` 入口。

#### [NEW] [vitest.config.ts](../../../packages/gvideo/vitest.config.ts)
- 配置 Vitest `environment: 'node'`，基于轻量 `fake-media` / `fake-video-engine` 快速、稳定运行全部单测。

#### [MODIFY] [package.json](../../../packages/gvideo/package.json)
- 修复包导出契约：
  - `main: "./dist/index.cjs"`、`module: "./dist/index.js"`、`types: "./dist/index.d.ts"`
  - `exports['.']` 指向 `{ types: "./dist/index.d.ts", import: "./dist/index.js", require: "./dist/index.cjs" }`
  - `files: ["README.md", "dist"]`
  - `scripts`: `build: "tsdown"`、`dev: "tsdown --watch"`、`test: "vitest run"`、`typecheck: "tsc --noEmit -p tsconfig.json"`、`lint: "eslint ."`
  - 添加 `devDependencies`: `tsdown`、`vitest`、`@types/node`

#### [NEW] [README.md](../../../packages/gvideo/README.md)
- 编写包级 README（安装、快速开始、核心控制、Source 输入、Canvas 帧绘制、事件与错误码、与 `gaudio` 组合说明）。

#### [NEW] [LICENSE](../../LICENSE)
- 添加 MIT 许可证文件（与 `apps/docs` 页脚声明一致）。

#### [NEW] [eslint.config.mjs](../../eslint.config.mjs)
- 在根目录配置统一 ESLint（支持 TypeScript 与 Vue 3，过滤 `dist` / `.turbo` / `.vitepress/cache`），根 `package.json` 新增 `lint` 与 `test` 脚本。

#### [MODIFY] [package.json](../../package.json) & [turbo.json](../../turbo.json)
- 在根目录 `package.json` 增加 `test`、`lint` 脚本及 ESLint 依赖。
- 在 `turbo.json` 增加 `test` 和 `lint` 任务，`dev` 与 `build` 保证依赖关系清晰。

#### [NEW] [ci.yml](../../.github/workflows/ci.yml)
- 添加 PR / main 分支 CI 工作流，依次执行：`pnpm install --frozen-lockfile` → `pnpm run typecheck` → `pnpm run lint` → `pnpm run test` → `pnpm run build`。

---

### 7. 单元测试与测试替身体系

在 `packages/gvideo/src/` 下建立完整测试覆盖：

#### [NEW] 测试替身（`packages/gvideo/src/test-support/`）
- `fake-media.ts`：`FakeTimeRanges`、`FakeVideoElement`（模拟 `videoWidth/videoHeight/readyState/playsInline/muted/crossOrigin/load/play/pause/fastSeek/canPlayType` 与事件派发）、`FakeCanvasElement`（模拟 2D context `drawImage` / `clearRect` 调用记录）。
- `fake-video-engine.ts`：`FakeVideoEngine`（实现完整 `VideoEngine` 接口供 Router 与 Player 契约测试使用）。

#### [NEW] 单元测试文件
- `src/events/event-emitter.test.ts`：`on / once / off / clear` 及 `once` 重入保护。
- `src/errors/errors.test.ts`：`GVideoError` 属性、`instanceof Error`、`cause` 透传。
- `src/source/http-video-source.test.ts`、`src/source/blob-video-source.test.ts`、`src/source/video-protocol.test.ts`：源打开/关闭、ObjectURL 自动回收、协议识别优先级（显式 > MIME > 后缀 > 默认）。
- `src/engine/media-element-video-engine.test.ts`：默认静音与 `playsInline`、并发 `load()` 中断与源释放、并发 `seek()` 取消与直播流边界、`MediaError` 映射、`stop()` 静默暂停、`resize` 与 `bufferupdate` 事件转发。
- `src/engine/video-engine-router.test.ts`：协议路由、适配器重复/跨实例校验、`engineGeneration` 迟到事件隔离、设置跨引擎同步、`canPlayType` 适配器感知。
- `src/rendering/video-frame-renderer.test.ts`：基础绘制、源裁剪与目标偏移不破坏画布、无有效尺寸/无 2D context 抛出 `RENDER_ERROR`。
- `src/player/video-player.test.ts`：状态机流转（`idle → loading → ready → playing → buffering → paused → ended → error`）、默认 `muted: true` 与显式取消静音、并发 `load()` 竞态、参数范围校验、`autoplay` 托管与 `PLAYBACK_BLOCKED` 捕获、`drawToCanvas` 集成、`dispose()` 彻底清理。
- `src/package-exports.test.ts`：验证 `package.json` 导出字段、`tsdown.config.ts` 入口配置及根入口不引入 `hls.js` / `dashjs`。

---

### 8. 示例组件与文档同步适配

保持 monorepo 内所有消费方与新 API 完全一致，零回归。

#### [MODIFY] [VideoCanvasDemo.vue](../../../packages/gvideo-examples/src/VideoCanvasDemo.vue)
- 迁移至 `VideoPlayer` + `BlobVideoSource`：
  - 移除手工 `URL.createObjectURL` / `URL.revokeObjectURL`，由 `BlobVideoSource` 托管；
  - 展示播放状态（`statechange`）、视频元信息、基础播放/暂停/静音切换与拖动抽帧（受益于引擎并发安全 `seek` 与稳定 `GVideoError` 错误提示）。

#### [MODIFY] 文档更新
- [apps/docs/src/api/index.md](../../../apps/gvideo-docs/src/api/index.md)：更新为 `VideoPlayer`、`VideoFrameRenderer`、`HttpVideoSource`、`BlobVideoSource`、`GVideoError` 核心 API 文档。
- [apps/docs/src/guide/getting-started.md](../../../apps/gvideo-docs/src/guide/getting-started.md)：更新快速开始代码示例。
- [apps/docs/src/guide/architecture.md](../../../apps/gvideo-docs/src/guide/architecture.md)：更新架构分层说明及与 `gaudio` 组合方式。
- [DEVELOPMENT_PLAN.md](../../DEVELOPMENT_PLAN.md)：同步标记阶段演进路线。

---

## 后续迭代规划（不在本轮实现范围内）

完成本轮架构与基建后，后续能力可直接挂接到本次建好的契约上，无需再次破坏性重构：
1. **迭代二 · 视频专属增强**：`VideoThumbnailExtractor` 批量缩略图/雪碧图、`captureFrame()` 导出 `ImageBitmap/Blob/DataURL`、`requestVideoFrameCallback` 帧同步钩子、丢帧质量指标（`getVideoPlaybackQuality`）、Canvas 滤镜/旋转与 WebGL 渲染管线。
2. **迭代三 · 自适应流适配器**：参照 `gaudio/hls` 与 `gaudio/dash` 实现 `gvideo/hls`、`gvideo/dash` 可选子入口及 `Preset` / `ContentType` / 清晰度切换。
3. **迭代四 · 文档站与 E2E 升级**：Playwright 真实浏览器 E2E、双语文档、与 `gaudio` 联合音视频时钟同步交互示例。

---

## Verification Plan

### Automated Tests
完成代码变更后，在仓库根目录依次运行完整验证链路：
```bash
pnpm install
pnpm run build
pnpm run typecheck
pnpm run lint
pnpm run test
```
验收目标：
- `packages/gvideo/dist` 正确生成 `index.js`、`index.cjs`、`index.d.ts` 及 sourcemap；
- `pnpm run typecheck` 覆盖 `gvideo`、`gvideo-examples`、`apps/docs`、`apps/example` 全部通过，0 报错；
- `pnpm run lint` 全仓库 0 error；
- `pnpm run test` 全部单测与 `package-exports.test.ts` 通过；
- `pnpm run build`（含核心库、VitePress 文档站与 Vite 示例应用）全部构建成功。

### Manual Verification
1. 运行 `pnpm example:dev`，在浏览器中选择本地视频文件：
   - 验证元信息（分辨率、时长）、状态流转、播放/暂停、默认静音与取消静音切换正常；
   - 快速连续拖动时间滑块，验证无报错且 Canvas 实时渲染最新目标帧；
   - 切换不同视频文件，验证无残留状态与内存泄漏。
2. 运行 `pnpm docs:dev`，打开指南、API 与 Example 页面，确认复用组件在 VitePress 中正常运行且文档内容与新 API 一致。
