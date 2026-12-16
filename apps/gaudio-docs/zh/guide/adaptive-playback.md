# 自适应播放

GAudio 把自适应流作为可选能力。导入根入口 `@guoxk/gaudio` 不会加载 `hls.js` 或 `dashjs`；只有应用导入 `@guoxk/gaudio/hls` 或 `@guoxk/gaudio/dash` 时才需要对应 vendor。

## 安装

使用 `next` 标签安装预览版。可通过 `npm view @guoxk/gaudio dist-tags` 查看可用标签。

只安装实际使用的协议依赖：

```bash
pnpm add @guoxk/gaudio@next hls.js@~1.6.16
pnpm add @guoxk/gaudio@next dashjs
```

## 注册适配器

```ts
import { AdaptivePlaybackPreset, AudioPlayer } from '@guoxk/gaudio'
import { createDashAdapter } from '@guoxk/gaudio/dash'
import { createHlsAdapter } from '@guoxk/gaudio/hls'

const hlsAdapter = createHlsAdapter({
  playbackStrategy: 'native-first',
  contentType: 'vod',
  preset: AdaptivePlaybackPreset.Balanced,
})

const dashAdapter = createDashAdapter({
  contentType: 'vod',
  preset: AdaptivePlaybackPreset.Balanced,
})

const player = new AudioPlayer({
  adapters: [hlsAdapter, dashAdapter],
})

player.setSource('https://example.com/program.m3u8')
await player.load()
```

同一个 player 可以通过 `setSource()` 再 `load()` 在普通媒体、HLS 和 DASH 之间切换。协议切换不是 gapless：当前 engine 会被卸载，新协议会创建新的 engine。

## 协议识别

GAudio 按下面顺序选择 engine：

| 优先级 | Source metadata | 结果 |
| --- | --- | --- |
| 1 | `AudioSourceDescription` 或自定义 `AudioSource` 上的显式 `protocol` | 严格使用指定的 `media`、`hls` 或 `dash`。 |
| 2 | 已知 MIME type | `application/vnd.apple.mpegurl`、`application/x-mpegurl`、`application/mpegurl`、`audio/mpegurl` 和 `audio/x-mpegurl` 选择 `hls`；`application/dash+xml` 选择 `dash`。匹配不区分大小写，并忽略 MIME 参数。 |
| 3 | URL pathname 后缀 | `.m3u8` 或旧式 `.m3u` 选择 `hls`；`.mpd` 选择 `dash`；query string 和 fragment 会被忽略。 |
| 4 | 没有匹配 | 回退到内置 media element engine。 |

签名 URL、CDN 网关 URL 或无后缀 endpoint 应使用显式 metadata：

```ts
player.setSource({
  url: 'https://example.com/media?id=42',
  protocol: 'dash',
  mimeType: 'application/dash+xml',
})
```

如果 source 选择了 `hls` 或 `dash`，但没有注册对应 adapter，加载会失败并返回 `ADAPTER_UNAVAILABLE`。如果 adapter 在当前浏览器不可用，加载会失败并返回 `PROTOCOL_UNSUPPORTED`。

## HLS adapter 参数

```ts
const hlsAdapter = createHlsAdapter({
  preset: AdaptivePlaybackPreset.Stable,
  contentType: 'long-form',
  playbackStrategy: 'hls-first',
  config: {
    maxBufferLength: 75,
    fragLoadPolicy: {
      default: {
        errorRetry: { maxNumRetry: 6 },
      },
    },
  },
})
```

| 参数 | 类型 | 默认值 | 描述 |
| --- | --- | --- | --- |
| `contentType` | `AdaptiveContentType` | `'vod'` | 按 `'vod'`、`'long-form'` 或 `'live'` 调整缓冲、直播延迟和重试策略。 |
| `preset` | `AdaptivePlaybackPreset` | `Balanced` | 在 content type 调优和显式 `config` 覆盖前应用音频配置 profile。 |
| `playbackStrategy` | `'native-first' \| 'hls-first' \| 'native-only' \| 'hls-only'` | `'native-first'` | 决定优先使用浏览器原生 HLS 还是 `hls.js`。 |
| `config` | `HlsAdapterConfig` | `{}` | Partial `hls.js` 构造配置。只有 manifest、playlist、fragment 与 key load policy 接受嵌套 partial 覆盖。显式字段会覆盖 preset 和 content type。 |

Strategy 行为是确定性的：

| Strategy | 行为 |
| --- | --- |
| `native-first` | 优先使用原生 HLS，不可用时使用 `hls.js`。 |
| `hls-first` | 优先使用 `hls.js`，不可用时使用原生 HLS。 |
| `native-only` | 只使用原生 HLS，不可用则 `PROTOCOL_UNSUPPORTED`。 |
| `hls-only` | 只使用 `hls.js`，不可用则 `PROTOCOL_UNSUPPORTED`。 |

选择原生 HLS 时，adapter 会保存 preset 和 `config`，但浏览器不会暴露 `hls.js` 控制项。这些设置只有之后某次 load 选择 `hls.js` 时才会生效。

HLS request policy 覆盖会递归合并。只修改一个 retry 值，不会丢掉 preset 中剩余 timeout、retry 和 backoff 字段。

## DASH adapter 参数

```ts
const dashAdapter = createDashAdapter({
  preset: AdaptivePlaybackPreset.FastStart,
  contentType: 'live',
  settings: {
    streaming: {
      buffer: {
        bufferTimeDefault: 10,
      },
      abr: {
        autoSwitchBitrate: {
          audio: true,
        },
      },
    },
  },
})
```

| 参数 | 类型 | 默认值 | 描述 |
| --- | --- | --- | --- |
| `contentType` | `AdaptiveContentType` | `'vod'` | 按 `'vod'`、`'long-form'` 或 `'live'` 调整缓冲、直播延迟和重试策略。 |
| `preset` | `AdaptivePlaybackPreset` | `Balanced` | 在 content type 调优和显式 `settings` 覆盖前应用音频 dash.js settings profile。 |
| `settings` | `DashSettingsChanges` | `{}` | 创建 DASH engine 时应用的递归稀疏 dash.js settings。显式字段会覆盖 preset 和 content type。 |

DASH settings 使用导出的 `DashSettingsChanges` 类型并递归合并，active 状态下通过 dash.js `updateSettings()` 应用；`getSettings()` 返回完整的 `MediaPlayerSettingClass` snapshot。

## 播放预设

两个自适应 adapter 在未指定 preset 时都会使用 `AdaptivePlaybackPreset.Balanced`。

| Preset | 适用场景 | 缓冲行为 | 网络行为 |
| --- | --- | --- | --- |
| `FastStart` | 快速启动、试听、频繁切换 source | 更小缓冲、更短 back buffer | 更快失败与重试 |
| `Balanced` | 常规音乐、播客、有声书 | 中等缓冲和内存占用 | 默认重试与卡顿恢复 profile |
| `Stable` | 弱网、网络波动、长时间收听 | 更大缓冲、更长保留 | 更长超时和更多重试 |

HLS 关键 profile 数值：

| Setting | `FastStart` | `Balanced` | `Stable` |
| --- | ---: | ---: | ---: |
| `maxBufferLength` | 12 s | 30 s | 60 s |
| `maxMaxBufferLength` | 30 s | 90 s | 180 s |
| `backBufferLength` | 15 s | 30 s | 60 s |
| `maxBufferSize` | 16 MiB | 32 MiB | 48 MiB |
| `abrEwmaDefaultEstimate` | 256 kbps | 384 kbps | 256 kbps |
| `abrBandWidthFactor` | 0.9 | 0.9 | 0.8 |
| `abrBandWidthUpFactor` | 0.7 | 0.65 | 0.55 |
| `maxStarvationDelay` | 2 s | 4 s | 8 s |
| `maxLoadingDelay` | 2 s | 4 s | 8 s |
| Fragment first-byte timeout | 6 s | 10 s | 15 s |
| Fragment total timeout | 30 s | 60 s | 120 s |
| Fragment error retries | 2 | 4 | 6 |

DASH 关键 profile 数值：

| Setting | `FastStart` | `Balanced` | `Stable` |
| --- | ---: | ---: | ---: |
| `bufferTimeDefault` | 8 s | 18 s | 30 s |
| `bufferTimeAtTopQuality` | 12 s | 30 s | 60 s |
| `bufferTimeAtTopQualityLongForm` | 20 s | 60 s | 120 s |
| `bufferToKeep` | 15 s | 30 s | 60 s |
| `bufferPruningInterval` | 5 s | 10 s | 15 s |
| Throughput safety factor | 0.95 | 0.9 | 0.8 |
| VOD throughput samples | 3 | 4 | 6 |
| Manifest timeout | 8 s | 10 s | 15 s |
| Fragment timeout | 15 s | 20 s | 30 s |
| MPD retries | 2 | 3 | 5 |
| Media-segment retries | 2 | 3 | 5 |

Preset 会配置音频 VOD 的缓冲、内存限制、ABR 估计、请求超时、重试、小间隙恢复、播放卡顿恢复、暂停状态下载调度和长音频缓冲。

## 内容类型

`contentType` 会在 `preset` 之后、显式 vendor 覆盖之前应用。它适合在保留同一套速度/稳定性 preset 的同时切换 source 形态：

| 内容类型 | 适用场景 | HLS 调优 | DASH 调优 |
| --- | --- | --- | --- |
| `'vod'` | 单曲、专辑、播客单集和常规点播文件 | 保持所选 preset 数值 | 保持所选 preset 数值 |
| `'long-form'` | 有声书、长播客、归档节目和多小时媒体 | 更大的前向和后向缓冲、更高内存上限、更长 segment 超时、更多 segment 重试 | 更大的高质量和保留缓冲、更低长音频阈值、更长 segment 超时、更多 segment 重试 |
| `'live'` | 直播电台、滚动 HLS/DASH 活动和类似 DVR 的流 | 启用低延迟模式、短前向缓冲、有界直播 back buffer、更强 playlist/segment 重试 | 启用 suggested live delay、live catch-up、短前向缓冲、保留 DVR 缓冲、更强 MPD/segment 重试 |

对于 HLS，浏览器原生播放不会使用 `hls.js` 构造配置。需要强制应用直播或长音频 HLS 调优时，请使用 `playbackStrategy: 'hls-first'` 或 `'hls-only'`。

HLS 直播预设按分片数控制延迟。使用 `hls.js` 时，可传入 `config: { liveSyncDuration: 4, liveMaxLatencyDuration: 12 }` 改用秒数。最大延迟应大于目标延迟，同一次配置中请只使用一种单位。通过 `updateConfig()` 切换单位时，适配器会移除之前使用的另一组延迟设置。

浏览器 media element 能直接播放的 Icecast 和 Shoutcast 流目前应走普通 `media` 路径。专门的 Icecast/Shoutcast metadata 和重连 helper 属于后续独立 adapter 范围。

## 自动音质切换

HLS 和 DASH vendor engine 负责 ABR 决策。GAudio 通过协议中立事件报告这些决策：

```ts
player.on('manifestloaded', ({ variants }) => {
  console.log(variants.map(variant => ({
    id: variant.id,
    bitrate: variant.bitrate,
    codecs: variant.codecs,
  })))
})

player.on('variantchange', ({ variantId, bitrate, reason }) => {
  console.log(variantId, bitrate, reason) // reason 是 'initial'、'automatic' 或 'manual'
})
```

DASH 时钟同步失败、可选 XLink 下载失败或字幕解析失败时，播放器通过 `streamerror` 上报 `isFatal: false`。此时可让 dash.js 继续播放。若后续清单加载失败，播放器会先尝试剩余的备用源，全部失败后才发出 `error`。

原生 HLS 可以发出 `adaptivechange`，但通常不暴露 vendor 级 manifest、variant、segment 或可恢复错误细节。

## 手动音质选择

HLS 或 DASH manifest 加载后，可以使用 player 级 API：

```ts
player.on('manifestloaded', async ({ variants }) => {
  // AI modified: manifest 顺序由 vendor 决定，因此按 bitrate 选择音质。
  const preferredVariant = [...variants]
    .sort((leftVariant, rightVariant) => rightVariant.bitrate - leftVariant.bitrate)[0]
  if (!preferredVariant) {
    return
  }

  await player.setAdaptiveQuality(preferredVariant.id)
})

// 回到自动 ABR。
await player.setAdaptiveQuality('auto')
```

Variant 顺序由 implementation 决定，不代表音质排名。音质顺序有意义时，应按 `bitrate` 选择或排序。

DASH 预加载下一时段（Period）时，当前档位列表保持不变。进入新时段后，播放器通过 `manifestloaded` 发布新列表。如果手动选择的档位已消失，播放器会恢复自动选择。

Vendor 接受指定 variant 后，手动音质选择会发出 `reason: 'manual'` 的 `variantchange`。原生 HLS 不暴露等价 level 控制，因此 active implementation 是浏览器原生 HLS 时，手动选择可能以 `PROTOCOL_UNSUPPORTED` 拒绝。

高级集成仍然可以查看 active vendor instance：

```ts
hlsAdapter.hlsInstance
dashAdapter.dashInstance
```

交互 demo 在 HLS 或 DASH manifest 加载后会显示质量选择器。

## 运行时配置更新

HLS update 默认只保存到后续 load：

```ts
await hlsAdapter.updateConfig({
  maxBufferLength: 48,
})
```

`hls.js` 构造参数不能全部原子化运行时修改，因此立即应用需要显式 reload：

```ts
await hlsAdapter.updateConfig(
  { maxBufferLength: 48 },
  {
    apply: 'reload',
    restorePosition: true,
    resumePlayback: true,
  },
)
```

`reload` 可能重新下载 manifest 和 segment，可能中断播放，并且不会保留 buffered 数据、retry state 或带宽估计。

重载开始后发出的播放器控制优先于重载保存的状态。暂停会阻止自动续播；停止还会阻止恢复旧位置。新的定位操作保留其请求的位置，新的播放操作接管播放且不会重复续播。如果控制操作取消了已经开始的位置或播放恢复，重载会以 `LOAD_ABORTED` 拒绝，但保留已创建的替代引擎。

DASH settings 使用 dash.js 运行时更新：

```ts
dashAdapter.updateSettings({
  streaming: {
    buffer: {
      bufferTimeDefault: 24,
    },
  },
})
```

`getConfig()` 和 `getSettings()` 返回有效 preset 加显式覆盖后的隔离副本。

## 诊断

Adapter 会暴露支持状态和 active vendor instance：

```ts
hlsAdapter.isSupported()
hlsAdapter.implementation // 'native', 'hls.js', or undefined
hlsAdapter.hlsInstance
hlsAdapter.getConfig()

dashAdapter.isSupported()
dashAdapter.dashInstance
dashAdapter.getSettings()
```

`isSupported()` 是同步的浏览器能力探测，不会加载可选的 `hls.js` 或 `dashjs` peer。因此，返回 `true` 并不等于依赖预检通过：如果所选 peer 无法 import，创建 engine 仍会以 `ADAPTER_UNAVAILABLE` reject；如果 vendor runtime 检查失败，则会以 `PROTOCOL_UNSUPPORTED` reject。

一个 adapter instance 由一个 player router 独占，直到该 router 的清理全部完成。`dispose()` 会立即让 player 不再可用，并返回等待 source 与 vendor 清理的 Promise。在该 Promise resolve 前把同一个 adapter 注册给另一个 player 会抛出 `TypeError`；替换 player 时请创建新的 adapter instance。

## 范围

自适应播放当前面向音频 VOD、长音频和 HLS/DASH 直播调优。GAudio playlist 可以包含自适应 source；manifest 制作、DRM、转码、离线媒体、Icecast/Shoutcast metadata 处理，以及只对视频有意义的调优项不在当前包范围内。
