# 自适应流与播放列表

## 加载 HLS 或 DASH

使用 HLS 子入口的应用安装 `hls.js@^1.6.16`，使用 DASH 子入口的应用安装 `dashjs@^5.2.0`。普通视频文件可以直接通过 `@guoxk/gvideo` 播放。下面的例子假设页面已经提供一个用于挂载视频的 `host` 元素。

```ts
import { AdaptivePlaybackPreset, VideoPlayer } from '@guoxk/gvideo'
import { createHlsAdapter } from '@guoxk/gvideo/hls'
import { createDashAdapter } from '@guoxk/gvideo/dash'

const player = new VideoPlayer({
  source: '/streams/sample.m3u8',
  fallbackSources: ['/streams/sample.mpd'],
  adapters: [
    createHlsAdapter({ playbackStrategy: 'hls-first', preset: AdaptivePlaybackPreset.Balanced }),
    createDashAdapter({ contentType: 'vod' }),
  ],
})
player.on('loadedmetadata', () => {
  // 回退或跨协议切换时，当前引擎可能提供一个新的视频元素。
  const video = player.getVideoElement()
  if (video) {
    video.controls = true
    host.replaceChildren(video)
  }
})
player.on('manifestloaded', ({ variants }) => console.table(variants))
player.on('streamerror', ({ category, isFatal }) => console.log(category, isFatal))
await player.load()
```

清晰度列表使用 `getAdaptiveVariants()` 读取。每项提供 ID、码率，以及清单提供的尺寸、帧率和编解码信息。将选中的 ID 传给 `await player.setAdaptiveQuality(id)`；传入 `'auto'` 恢复自动选择。`getAdaptiveQualitySelection()` 返回选择策略，`variantchange` 报告实际生效的轨道。`segmentloadstart` 与 `segmentloaded` 可用于观察分片请求。在[交互示例](/examples/)中可播放两种协议并切换分辨率。

| 选项 | 说明 |
| --- | --- |
| `playbackStrategy`（HLS） | 默认 `native-first`，可选 `hls-first`、`native-only`、`hls-only`。浏览器原生 HLS 自行选轨，此路径仅提供原生媒体事件与播放实现信息，手动选轨及 SDK 清单、分片事件仅在 hls.js 路径可用。 |
| `preset` | `FastStart`、`Balanced`、`Stable` 分别面向较短启动缓冲、均衡播放和较长缓冲。 |
| `contentType` | `vod`、`long-form`、`live` 调整缓冲与直播设置。 |
| SDK 配置 | HLS 的 `config`、DASH 的 `settings` 可覆盖内置配置。DASH 播放需要浏览器媒体源及对应编解码器支持。跨域播放要求清单与分片服务器均允许相应的跨域请求。 |

## 多源回退与连播

```ts
player.setPlaylist([
  { source: '/episode-1.m3u8', fallbackSources: ['/backup/episode-1.mp4'] },
  { source: '/episode-2.mpd', metadata: { title: '第二集' } },
])
await player.play()
// 用户主动切集并播放，位于列表边界时返回 false。
await player.next({ autoplay: true })
```

备用源应指向同一段内容。加载失败时会按顺序尝试备用源；已加载的源发生致命错误时，会尝试在备用源可定位的区间恢复播放位置。全部失败后通过 `error` 报告错误。播放列表默认在正常结束时进入下一集，开启单集循环时重复当前集。离开页面时调用 `player.dispose()` 释放引擎与监听器。

## 字幕、封面与系统控制

- 对包含 `<track kind="subtitles" src="captions.vtt">` 的原生视频元素，可用 `getTextTracks()` 查询字幕，传入其中一项调用 `selectTextTrack(track)`，传 `null` 关闭字幕。
- 通过构造参数 `poster` 或 `setPoster(url)` 设置封面。传空字符串可清除封面。
- 用户点击按钮时，先通过 `canPictureInPicture()` 检查当前元素与文档是否支持画中画，再调用 `await requestPictureInPicture()`。浏览器权限、用户手势和媒体就绪状态仍可能导致请求被拒绝。`exitPictureInPicture()` 退出当前播放器的画中画。
- `mediaSession` 默认为 `false`。传 `true` 或 `{ metadata, seekOffset }` 可将播放、暂停、定位与切集操作交给系统媒体控件。组合 `gaudio` 时，由一个播放器接管这套系统控件即可。
