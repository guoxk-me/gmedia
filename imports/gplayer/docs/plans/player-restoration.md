# GPlayer 样式失效与功能丢失修复方案

> 实施记录：此文保留最初确认的修复方案。后续按用户要求，播放器的 16 个图标统一采用 Lucide（`@lucide/vue`）。Demo 开发服务使用独立的生成目录，避免安装依赖时 `nuxt prepare` 清除正在使用的清单。

## Goal Description

彻底排查并修复当前 `dev` 分支在本地运行 `apps/demo` 与打包 `@guoxk/gplayer` 时出现的**样式大面积失效、图标全部丢失、中文文案被替换、Demo 调试面板退化为静态写死数据，以及播放器多处隐藏功能 Bug** 的问题，让 `@guoxk/gplayer` 在保持「纯 CSS + 自包含 SVG 图标、不依赖 Tailwind / Nuxt Icon」独立组件库定位的同时，完整还原原有视觉样式与交互体验。

### 根因诊断总结

```mermaid
flowchart TD
    A["运行 pnpm dev:demo"] --> B["加载 @guoxk/gplayer → 命中过期 packages/gplayer/dist/index.js (5月27日)"]
    A --> C["app.vue 引入 @guoxk/gplayer/style.css → 命中过期 dist/style.css (5月24日)"]
    A --> D["nuxt.config.ts 让 Tailwind 扫描 packages/gplayer/src/**"]
    D --> E["f02e13b 已移除 src/GPlayer.vue 的所有 Tailwind class"]
    B --> F["旧 dist/index.js 仍使用 Tailwind class + Nuxt Icon + 旧 .guo-desc"]
    E --> G["Tailwind 不再生成播放器所需的任何 utility class → 样式全丢"]
    C --> H["纯 CSS .guo-* 规则与旧 DOM 类名冲突（如 .guo-subtitles）"]
    B --> I["旧 dist 内置 .guo-desc 与 demo 新加的 demoStatus 重复渲染"]
    F --> G
    F --> H
    F --> I
```

除了上面导致界面瞬间崩坏的 **构建产物 `dist/` 过期 + 样式体系冲突** 外，即使立即运行 `pnpm build:lib`，当前 `f02e13b` 源码本身也存在以下丢失与缺陷：

1. **全部 16 个自包含 SVG 图标被删除**：`packages/gplayer/src/components/icons/` 被整目录删除，所有按钮退化为纯英文文字（`Play`、`Pause`、`Prev`、`Next`、`Mute`/`Vol`/`Vol+`、`CC`、`PiP`、`Full`/`Exit`、甚至旋转的 `Load` 文字），视觉严重退化。
2. **字幕菜单中文文案丢失**：`双语字幕 / 主字幕 / 副字幕` 被改为 `Dual / Main / Second`，空状态提示变为英文 `No video source`。
3. **Demo 实时状态调试面板退化为静态假数据**：调试面板从组件本体移到 `apps/demo/app/pages/index.vue` 后，由于 `GPlayer.vue` 未通过 `defineExpose` 暴露响应式状态，Demo 被写死了 8 条静态字符串，原本 17 项实时状态（鼠标状态、控制栏显隐、播放/暂停、进度/缓冲百分比、当前画质、音量、静音、全屏、画中画、字幕开关等）全部丢失。
4. **`GPlayer.vue` / `usePlayer.ts` 多处功能与状态 Bug**：
   - **异步 `videoList` 无法初始化播放器与控制栏**：`<video>` 被包裹在 `v-else` 中，当初始 `videoList` 为空、随后异步赋值时，`onMounted` 阶段 `videoRef` 为 `null` 导致鼠标追踪永远不挂载；`watch(currentVideo)` 默认 `flush: 'pre'` 在 DOM 生成前执行导致 `createPlayer` 直接 `return`。
   - **单击/双击与按钮延迟问题**：控制栏播放按钮也走了 200ms 延时，响应迟钝；`<video>` 上使用 `pointerdown` 判断 `event.detail >= 2` 不可靠（浏览器 `PointerEvent.detail` 通常为 `0`），双击全屏仍会误触播放/暂停，且连续点击未清理前一个 `clickTimer`。
   - **切集未重置状态**：`GuoPlayer.src()` 切换视频时未重置 `loaded`、`error`、`paused`、`currentTime`、`duration`、`playPercentage`、`bufferPercentage`。
   - **事件监听泄漏**：`GuoPlayer.initVideoEvents()` 添加的 10 个 DOM 监听器在 `destroy()` 时从未移除。
   - **遮罩重叠与进度条细节**：`error` 为 `true` 时 `!canplay` 也为 `true`，加载与报错遮罩重叠；进度条滑块靠近 100% 时缺少边界处理与初始 `left: 0`。
5. **仓库杂项**：`f02e13b` 误提交了 `.opencode/package-lock.json`（380 行无关锁文件）。

---

## User Review Required

> [!IMPORTANT]
> **技术路线确认**：本方案坚持 **纯 CSS (`@guoxk/gplayer/style.css`) + 内置 SVG 图标组件** 路线（不依赖 Tailwind CSS 或 Nuxt Icon），同时在视觉上完整还原你原本在 `experiment` 分支设计的播放器外观与交互，并将 17 项实时调试面板放在 `apps/demo` 中通过 `defineExpose` 驱动。
>
> 如果你更希望回退到 `experiment` 分支的 Tailwind + Nuxt Icon 写法，请先告知我，我会调整方案。

> [!NOTE]
> **关于 `.opencode/package-lock.json`**：该文件是在上次重构提交 `f02e13b` 中误提交的 npm 锁文件（本仓库使用 `pnpm`）。本方案默认将其删除以保持仓库整洁；如果你刻意保留它，请告知。

---

## Proposed Changes

### 1. 恢复内置 SVG 图标组件 (`packages/gplayer/src/components/icons/`)

从提交 `1662054` 完整恢复 16 个零外部依赖的 Vue SVG 图标组件及统一导出入口，并检查各个 SVG 路径在 `20px`（控制栏）和 `48px`（遮罩层）下的显示效果与居中对齐。

#### [NEW] `packages/gplayer/src/components/icons/index.ts`
#### [NEW] `packages/gplayer/src/components/icons/IconError.vue`
#### [NEW] `packages/gplayer/src/components/icons/IconFullscreen.vue`
#### [NEW] `packages/gplayer/src/components/icons/IconFullscreenExit.vue`
#### [NEW] `packages/gplayer/src/components/icons/IconLoader.vue`
#### [NEW] `packages/gplayer/src/components/icons/IconPause.vue`
#### [NEW] `packages/gplayer/src/components/icons/IconPiP.vue`
#### [NEW] `packages/gplayer/src/components/icons/IconPiPExit.vue`
#### [NEW] `packages/gplayer/src/components/icons/IconPlay.vue`
#### [NEW] `packages/gplayer/src/components/icons/IconPlayCircle.vue`
#### [NEW] `packages/gplayer/src/components/icons/IconSkipBack.vue`
#### [NEW] `packages/gplayer/src/components/icons/IconSkipForward.vue`
#### [NEW] `packages/gplayer/src/components/icons/IconSubtitles.vue`
#### [NEW] `packages/gplayer/src/components/icons/IconSubtitlesOff.vue`
#### [NEW] `packages/gplayer/src/components/icons/IconVolumeDown.vue`
#### [NEW] `packages/gplayer/src/components/icons/IconVolumeMute.vue`
#### [NEW] `packages/gplayer/src/components/icons/IconVolumeUp.vue`

---

### 2. 公共类型与导出 (`packages/gplayer/src/types/` & `src/index.ts`)

遵循仓库规范：所有公共类型定义在 `packages/gplayer/src/types/index.ts`，由 `src/index.ts` 使用 `export type` 重新导出。

#### [MODIFY] [index.ts](../../packages/gplayer/src/types/index.ts)
- 新增 `GPlayerExposedState` / `GPlayerInstance` 类型（描述 `GPlayer.vue` 通过 `defineExpose` 暴露的只读响应式状态与常用控制方法，供 `apps/demo` 和业务方通过模板 `ref` 安全访问）。
- 为 `VideoOptions` 增加可选 `volume?: number`，避免初始化时因先 `volumeChange` 再 `toggleMuted` 导致静音状态反复切换。

#### [MODIFY] [index.ts](../../packages/gplayer/src/index.ts)
- Re-export 新增的公开类型 `GPlayerExposedState`、`GPlayerInstance`。

---

### 3. 核心播放器类修复 (`packages/gplayer/src/composables/usePlayer.ts`)

#### [MODIFY] [usePlayer.ts](../../packages/gplayer/src/composables/usePlayer.ts)
- **初始化音量与静音分离**：构造函数中若传入 `options.volume`，直接设置 `this.video.volume` 与 `this.state.volume`，不破坏 `options.muted`。
- **修复 DOM 事件监听泄漏**：将 `initVideoEvents()` 中注册的所有 `<video>` 事件监听器保存到数组（如 `private videoListeners: Array<[string, EventListener]> = []`），在 `destroy()` 中统一 `removeEventListener`，并在 `initVideoEvents()` 前确保不重复绑定。
- **切集状态完整重置**：在 `src(newSrc, type)` 中重置：
  ```ts
  this._hasEverPlayed = false
  this.state.loaded = false
  this.state.canplay = false
  this.state.error = false
  this.state.paused = true
  this.state.currentTime = 0
  this.state.duration = 0
  this.state.playPercentage = 0
  this.state.bufferPercentage = 0
  this.state.qualityList = []
  this.state.currentQuality = null
  ```
- **防 `NaN` 缓冲进度**：在 `progress` 事件中检查 `Number.isFinite(v.duration) && v.duration > 0`，避免初始阶段 `bufferPercentage` 变成 `NaN`。

---

### 4. 播放器主组件修复与图标还原 (`packages/gplayer/src/components/GPlayer.vue`)

#### [MODIFY] [GPlayer.vue](../../packages/gplayer/src/components/GPlayer.vue)
- **恢复全部 SVG 图标与中文文案**：
  - 遮罩层：`IconPlayCircle`（48px）、`IconLoader`（48px + 旋转动画）、`IconError`（48px）。
  - 控制栏：`IconSkipBack`、`IconPlay` / `IconPause`、`IconSkipForward`、`IconVolumeMute` / `IconVolumeDown` / `IconVolumeUp`、`IconSubtitles` / `IconSubtitlesOff`、`IconPiP` / `IconPiPExit`、`IconFullscreen` / `IconFullscreenExit`。
  - 恢复中文文案：`暂无视频源`、`双语字幕`、`主字幕`、`副字幕`，同时保留 `aria-label` 无障碍属性。
- **修复异步 `videoList` 初始化与鼠标悬停追踪**：
  - `useMouseInElement(playerRef)` 绑定到始终挂载的根容器 `playerRef`（不再依赖条件渲染的 `videoRef`，且悬停在控制栏和菜单区域时稳定保持显示）。
  - `watch(currentVideo, ..., { flush: 'post' })` 确保 `<video>` 挂载进 DOM 之后再执行 `createPlayer(video)`。
- **修复单击/双击播放与控制栏即时响应**：
  - 拆分 `togglePlayImmediate()`（控制栏播放/暂停按钮与封面按钮立即响应，无 200ms 延迟）和 `onVideoClick()`（`<video>` 单击使用 200ms 防抖，并在新点击或 `dblclick` 全屏时正确 `clearTimeout(clickTimer)`）。
- **修复遮罩层级与互斥**：
  - Loading 遮罩条件改为 `v-show="!canplay && !error"`，Poster 遮罩改为 `v-show="loaded && !error"`，避免报错时与加载/封面叠在一起。
- **优化进度条交互**：
  - 同步 `thumbRef` 位置时限制在 `[0, 100%]` 并与 CSS 居中对齐（`transform: translate(-50%, -50%)` 或边界裁剪），拖动体验平滑无右溢。
  - 修复双语开关使用 `@change="toggleDoubleSubtitle"`。
- **通过 `defineExpose` 暴露只读状态与控制接口**：
  - 暴露 `state`（含 `mouseInElement`、`mouseInVideo`、`canplay`、`paused`、`currentTime`、`duration`、`bufferPercentage`、`playPercentage`、`currentQuality`、`isFullscreen`、`isPictureInPicture`、`volume`、`isShowSubtitles`、`doubleSubtitle`、`muted`、`preload`、`autoplay`、`currentVideo`、`index` 等），供 `apps/demo` 或外部用户按需读取。

---

### 5. 完善组件库样式 (`packages/gplayer/src/styles/index.css`)

#### [MODIFY] [index.css](../../packages/gplayer/src/styles/index.css)
- **对齐原有精致外观与图标布局**：
  - 调整 `.guo-control-button` 适配 SVG 图标按钮（正方形图标尺寸 `1.75rem × 1.75rem` / 干净透明背景 + 轻 hover 反馈，不再按文字宽度拉长挤压进度条）。
  - 确保 `.guo-poster-icon svg` / `.guo-loading-icon svg` / `.guo-error-icon svg` 占满 `3rem × 3rem`，与控制栏 `1.25rem × 1.25rem` 互不冲突。
  - 修正 `.guo-progress-thumb` 初始 `left: 0` 与居中定位；修正 `.guo-progress-bar-current` 与 `.guo-progress-bar-buffer` 的叠放层级与圆角。
  - 修正 `.guo-volume` 悬停展开音量滑块时的垂直居中与对齐（避免 `<input type="range">` 偏移）。
  - 修正 `.guo-quality` / `.guo-subtitles-btn` 悬停弹出菜单的位置、对齐与悬停过渡（包含双语开关 `.guo-toggle` 轨道与圆点位置微调）。
  - 确保 `.guo-bottom` 在全屏与普通模式下贴底定位且不被视频内容遮挡。
  - 修正 `.guo-video` 默认背景（使用 `#000` 或深色，避免加载前刺眼灰白闪烁，同时支持 CSS 变量覆盖）。

---

### 6. Demo 应用修复与 Monorepo 开发防过期配置 (`apps/demo/`)

#### [MODIFY] [nuxt.config.ts](../../apps/demo/nuxt.config.ts)
- 添加 `alias`，将 `@guoxk/gplayer/style.css` 指向 `../../packages/gplayer/src/styles/index.css`，将 `@guoxk/gplayer` 指向 `../../packages/gplayer/src/index.ts`（注意 CSS 子路径写在前面），确保 `pnpm dev:demo` 始终直接编译最新源码并支持 HMR，**彻底杜绝因忘记执行 `pnpm build:lib` 导致加载过期 `dist/` 的问题**。
- 移除 `tailwindcss.config.content` 中不再需要的 `'../../packages/gplayer/src/**/*.{vue,js,ts}'` 扫描路径。

#### [MODIFY] [index.vue](../../apps/demo/app/pages/index.vue)
- 为 `<GVideo>` 绑定 `ref="playerRef"`。
- 将当前硬编码的 8 项静态 `demoStatus` 还原为与 `experiment` 一致的 **17 项实时响应式状态面板**（鼠标是否在视频内、控制栏显示、是否可播放、是否暂停、当前时长、完整时长、视频预加载百分比、视频进度百分比、当前画质、是否全屏、是否画中画、音量、字幕、双语字幕、是否静音、预加载模式、自动播放）。

---

### 7. 仓库清理与产物重编

#### [DELETE] `.opencode/package-lock.json`
- 删除误提交的 npm 锁文件。

- 执行 `pnpm build:lib` 重新生成最新的 `packages/gplayer/dist/`（`index.js`、`index.cjs`、`index.d.ts`、`index.d.cts`、`style.css`）。

---

## Verification Plan

### Automated Verification

按顺序执行以下命令，确保零 lint 错误、零类型错误、三个包全部构建通过：

```bash
pnpm build:lib
pnpm lint
pnpm typecheck
pnpm build:demo
pnpm build:docs
```

额外检查 `packages/gplayer/dist/` 产物内容：
- 确认 `dist/style.css` 与 `src/styles/index.css` 一致；
- 确认 `dist/index.js` 中不再包含旧的 `guo-desc` / `ri:play-fill` / Tailwind class，且正确包含新组件与图标。

### Manual Verification

1. 运行 `pnpm dev:demo`，在浏览器打开 Demo 页面验证：
   - 播放器区域正确显示封面播放图标 / 加载旋转图标（均为 SVG 图标，无纯文字占位）。
   - 鼠标移入播放器显示控制栏，移出 1.5s 后平滑隐藏；悬停在控制栏及画质/字幕菜单时不意外消失。
   - 单击画面播放/暂停、双击画面全屏切换、点击控制栏播放按钮无延迟。
   - 上一集 / 下一集切换正常（DASH / MP4 / HLS），切集后进度条、画质、字幕状态正确重置。
   - 进度条点击跳转与拖拽滑块平滑准确。
   - 音量图标悬停展开滑块、静音/取消静音及三态图标切换正常。
   - 画质菜单（DASH / HLS）悬停弹出、切换与高亮正常。
   - 字幕开关、中文文案（`双语字幕` / `主字幕` / `副字幕`）、双语开关与两栏切换动画正常，画面底部字幕随播放器宽度自适应字号。
   - 画中画与全屏按钮图标与状态切换正常。
   - Demo 顶部的 17 项状态调试面板随播放操作实时更新。
