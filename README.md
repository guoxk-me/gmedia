# GMedia

<img src="docs/brand/logo.svg" width="64" height="64" alt="" />

浏览器音视频工具与 Vue 播放器组件库。使用 pnpm workspace 和 Turborepo 管理，克隆一次即可开发全部项目。

| 包 | 用途 | 状态 |
| --- | --- | --- |
| [@guoxk/gaudio](GAUDIO.md) | 音频播放、播放列表、音频分析和自适应流 | 原 `gaudio`，已迁移 |
| [@guoxk/gvideo](docs/gvideo/README.md) | 视频播放、Canvas 绘制、截图和批量缩略图 | 已迁移 |
| [@guoxk/gplayer-vue](packages/gplayer-vue/README.md) | 自带控件、字幕和样式的 Vue 3 播放器 | 原 `@guoxk/gplayer` 组件，已迁移 |
| [@guoxk/media-core](packages/media-core) | 事件订阅、异步操作、协议识别、清晰度标识、备用源恢复条件、时间区间、错误码和系统媒体控件归属 | 公开候选版 `0.1.0`，标签 `next` |
| [@guoxk/gplayer](packages/gplayer/README.md) | 与框架无关的播放控制、进度和状态订阅 | 首发候选 `0.1.0`，标签 `next` |

## 播放器之间如何协作

- `media-core` 处理两端共用的浏览器行为。`gaudio` 和 `gvideo` 分别将这些实现打入产物，两者可以独立安装。音频分析和音轨切换归 `gaudio`，视频帧、字幕和画中画归 `gvideo`。两个库各自保留公开类型、错误类和事件派发策略。
- 备用源恢复时，`media-core` 判断错误是否允许重试、原进度是否落在备用源的可定位区间。`gaudio` 和 `gvideo` 各自管理候选源、暂停与切源，并在读取时间区间后再次检查用户是否发出了新指令。
- `gplayer` 通过 [PlaybackTarget](packages/gplayer/src/playback-target.ts) 接收已有的 `AudioPlayer` 或 `VideoPlayer`，提供统一命令和只读快照。它不引入播放引擎。共同行为用两个库的实际构建产物验证，媒体专属操作直接调用原播放器。
- `gplayer-vue` 通过 `gplayer` 控制 `gvideo`，组件保留 `GVideo`、`GPlayer`、插件导出和毫秒时间单位。两个内部实现都随组件打包，应用无需额外安装。历史 npm 版本与本仓库的工作区包名分别管理，使用前请核对版本。

### 两个播放器的行为差异

| 场景 | `gaudio` | `gvideo` |
| --- | --- | --- |
| 默认静音 | 否 | 是 |
| `next()`、`previous()` 省略 `autoplay` | 沿用播放器配置 | 切换后不自动播放 |
| 错误类型 | `GAudioError` | `GVideoError` |
| 释放播放器 | `await audio.dispose()`，保留可读的播放列表 | `video.dispose()`，同步清空播放列表 |

复用同一套控件时，显式传入 `{ autoplay: true }` 或 `{ autoplay: false }`。卸载时先调用 `controls.dispose()`，再由播放器的创建者调用 `await player.dispose()`，这种写法适用于两端。控制器保留最后一次快照，解除订阅后即可释放对播放器的引用。

### 同一页面的系统媒体控件

音视频播放器分别设置 `mediaSession: true` 后，最近确认播放的实例接管系统按键、标题和进度。可调用 `audio.activateMediaSession()` 主动交给音频实例。新建或加载一个未播放的播放器不会抢走已激活实例的控件。接管只改变系统控件的归属，不会暂停其他播放器。

释放当前实例时恢复上一位仍可用的播放器，释放后台实例不会清空前台控件。仅调用 `controls.dispose()` 会解除订阅，播放器仍由调用方释放。两个库需使用包含这套协调逻辑的版本，在同一个页面环境中访问同一个 `navigator.mediaSession`。

## 本地开发

使用 Node.js 24（至少 24.11）和 pnpm 10.30.3。在仓库根目录执行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm dev:player
```

| 命令 | 启动项目 |
| --- | --- |
| `pnpm dev:audio` | 音频文档与交互示例 |
| `pnpm dev:video` | 独立视频示例 |
| `pnpm dev:video-docs` | 视频文档 |
| `pnpm dev:player` | Vue 播放器 Demo |
| `pnpm dev:player-docs` | Vue 组件文档 |

Vue Demo 默认使用 [8 秒测试流](packages/gvideo-examples/public/streams)。放入旧 Demo 的本地媒体目录 `apps/gplayer-vue-demo/public/video` 和 `public/lyric` 后重启开发服务即可恢复原播放列表。这些目录不纳入版本控制。

## 迁移现有应用

在本工作区中用 `workspace:*` 引用库。外部项目可先执行 `pnpm exec turbo run build --filter=@guoxk/gplayer-vue` 和 `pnpm --filter @guoxk/gplayer-vue pack`，再安装生成的本地压缩包。其他库同理。

```ts
import { AudioPlayer } from '@guoxk/gaudio'
import { VideoPlayer } from '@guoxk/gvideo'
import { generateThumbnails } from '@guoxk/gvideo/thumbnails'
import { GVideo } from '@guoxk/gplayer-vue'
import '@guoxk/gplayer-vue/style.css'
```

音频子入口也加上 `@guoxk/` 前缀。已有 Vue 用户需同时修改组件和样式的导入路径。

## 验证

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm coverage
pnpm build
pnpm run verify:gplayer
pnpm exec playwright install chromium firefox webkit
pnpm test:e2e
pnpm test:browser:core
DOCS_E2E_USE_EXISTING_BUILD=true pnpm run e2e
```

单元测试覆盖共享内核、控制层、音频库、音频文档和视频库。覆盖率统计涵盖共享内核、控制层和音频库，音频库沿用原有门槛。后三条命令依次检查控制层及视频与 Vue 示例、音频内核和音频文档。发布和部署均由手动工作流控制。

## 独立发布

`media-core`、`gaudio`、`gvideo`、`gplayer`、`gplayer-vue` 分别维护版本号和 CHANGELOG。`pnpm run verify:gplayer` 在临时目录中检查控制器能否独立安装，再使用两个 SDK 的压缩包验证类型和运行行为。

无头控制器的首个候选版本为 `@guoxk/gplayer@0.1.0`，使用 `next` 标签。旧 Vue 组件用户请先按上方说明迁移组件和样式。在 GitHub Actions 的 `Release package` 中选择目标包，先在 `main` 上执行模拟发布。正式发布使用形如 `gvideo@0.1.0` 的独立 Git 标签。详见[发布指南](RELEASING.md)。

## 迁移来源

保留 [gaudio](https://github.com/guoxk-me/gaudio/tree/e8386ab49fe9899349db10c1d8329aa67d6aa656)、[gvideo](https://github.com/guoxk-me/gvideo/tree/673d8bd8ae9ea1c870c7b59cb7104b1dc5776220) 和 [gplayer](https://github.com/guoxk-me/gplayer/tree/6e216daf51eb4909ee0e934987953f07a760bf69) 的原始提交历史。视频帧工具的本地改动在迁移时单独提交。

[MIT 许可证](LICENSE)
