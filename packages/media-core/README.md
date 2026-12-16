# @guoxk/media-core

音视频播放器共用的浏览器媒体工具，提供 ESM 和 TypeScript 声明，无运行时依赖。使用 `@guoxk/gaudio` 或 `@guoxk/gvideo` 时无需另行安装本包。

## 安装

```bash
pnpm add @guoxk/media-core@next
```

## 读取媒体状态

```ts
import { mediaElementErrorCode, mediaTimeRanges, reachedMediaTime } from '@guoxk/media-core'

function inspectPlayback(element: HTMLMediaElement, target: number) {
  return {
    buffered: mediaTimeRanges(element.buffered),
    error: element.error ? mediaElementErrorCode(element.error.code) : null,
    atTarget: reachedMediaTime(element.currentTime, target),
  }
}
```

时间以秒为单位。`mediaTimeRanges` 返回各段的起止时间快照，保留区间之间的空隙。`reachedMediaTime` 允许浏览器的时间精度产生最多 0.1 秒的偏差。

包根入口还提供 HLS 和 DASH 档位标识、异步操作管理、备用源恢复、Media Session 协调与播放诊断工具。需要直接加载和播放媒体时，请使用对应的音频或视频 SDK。
