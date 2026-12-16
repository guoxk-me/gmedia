# GMedia

浏览器音视频工具与 Vue 播放器组件库。使用 pnpm workspace 和 Turborepo 管理，克隆一次即可开发全部项目。

| 包 | 用途 | 状态 |
| --- | --- | --- |
| [@guoxk/gaudio](GAUDIO.md) | 音频播放、播放列表、音频分析和自适应流 | 原 `gaudio`，已迁移 |
| [@guoxk/gvideo](docs/gvideo/README.md) | 视频播放、Canvas 绘制、截图和批量缩略图 | 已迁移 |
| [@guoxk/gplayer-vue](packages/gplayer-vue/README.md) | 自带控件、字幕和样式的 Vue 3 播放器 | 原 `@guoxk/gplayer` 组件，已迁移 |
| [@guoxk/media-core](packages/media-core) | 事件订阅、协议识别、媒体时间区间和错误码 | 私有工作区包 |
| [@guoxk/gplayer](packages/gplayer/README.md) | 与框架无关的播放控制、进度和状态订阅 | 私有工作区包 |

`gaudio` 和 `gvideo` 在构建时将 `media-core` 的实现打入各自的产物，使用者无需单独安装。两个库各自保留公开类型、错误类和事件派发策略。

`gplayer` 接收已有的 `AudioPlayer` 或 `VideoPlayer`，不依赖 Vue。`gplayer-vue` 通过 `gplayer` 控制 `gvideo`，组件保留 `GVideo`、`GPlayer`、插件导出和毫秒时间单位。两个内部实现都随组件打包，应用无需额外安装。历史 npm 版本与本仓库的工作区包名分别管理，使用前请核对版本。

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
pnpm exec playwright install chromium firefox webkit
pnpm test:e2e
pnpm test:browser:core
DOCS_E2E_USE_EXISTING_BUILD=true pnpm run e2e
```

单元测试覆盖共享内核、控制层、音频库、音频文档和视频库。覆盖率统计涵盖共享内核、控制层和音频库，音频库沿用原有门槛。后三条命令依次检查控制层及视频与 Vue 示例、音频内核和音频文档。发布和部署均由手动工作流控制。

## 独立发布

三个实现包分别维护自己的版本号和 CHANGELOG。在 GitHub Actions 的 `Release package` 中选择目标包，先在 `main` 上执行模拟发布。正式发布使用形如 `gvideo@0.1.0` 的独立 Git 标签。详见[发布指南](RELEASING.md)。

## 迁移来源

保留 [gaudio](https://github.com/guoxk-me/gaudio/tree/e8386ab49fe9899349db10c1d8329aa67d6aa656)、[gvideo](https://github.com/guoxk-me/gvideo/tree/673d8bd8ae9ea1c870c7b59cb7104b1dc5776220) 和 [gplayer](https://github.com/guoxk-me/gplayer/tree/6e216daf51eb4909ee0e934987953f07a760bf69) 的原始提交历史。视频帧工具的本地改动在迁移时单独提交。

[MIT 许可证](LICENSE)
