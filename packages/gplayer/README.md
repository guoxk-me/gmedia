# @guoxk/gplayer

与框架无关的无头播放控制器。向 `PlayerController` 传入已有的音频或视频播放器，统一控制播放、订阅进度和切换播放列表。仅提供 ESM 和 TypeScript 类型，无运行时依赖。

**旧版 Vue 用户请注意**　`GVideo`、`GPlayer` 和插件已迁移到 [@guoxk/gplayer-vue](https://github.com/guoxk-me/gmedia/tree/main/packages/gplayer-vue#readme)，样式从 `@guoxk/gplayer-vue/style.css` 导入。本包不导出组件或样式。

## 安装

首个候选版本为 `0.1.0`，使用 `next` 标签。通过 `pnpm add @guoxk/gplayer@next` 安装。另行安装兼容的 `@guoxk/gaudio@next` 或 `@guoxk/gvideo@next`，也可以传入实现 `PlaybackTarget<Source, Track>` 的播放器。

发布前可在仓库根目录运行 `pnpm run verify:gplayer` 验证本地压缩包。工作区应用用 `workspace:*` 引用控制器和所选播放器。

## 接入

```ts
import { PlayerController } from '@guoxk/gplayer'
import { VideoPlayer } from '@guoxk/gvideo'

const video = document.createElement('video')
document.body.append(video)
const player = new VideoPlayer({ element: video })
const controls = new PlayerController(player)
const unsubscribe = controls.subscribe(({ state, progress }) => {
  console.log(state, Math.round(progress * 100))
})

controls.setSource('/movie.mp4')
await controls.load()

const button = document.createElement('button')
button.textContent = '播放 / 暂停'
button.onclick = () => controls.togglePlay().catch(console.error)
document.body.append(button)

// 在页面卸载时调用
function dispose() {
  unsubscribe()
  controls.dispose()
  player.dispose()
  video.remove()
  button.remove()
}
```

音频场景从 `@guoxk/gaudio` 导入 `AudioPlayer`，用 `const player = new AudioPlayer()` 创建实例并传给同一个控制器类。音频播放器的释放是异步的，卸载时请执行 `await player.dispose()`。

## 状态与生命周期

- `subscribe(listener)` 立即发送当前快照，之后只在字段变化时通知。返回的函数可取消订阅。`getSnapshot()` 在状态未变化时返回同一个只读对象。
- 同一资源、列表位置和播放状态下，`timeupdate` 和 `bufferupdate` 会重新读取进度、缓冲区、暂停和定位状态，沿用最近同步的音量、静音、循环、倍速和清晰度设置。设置变化事件会触发完整同步。直接修改播放器设置且没有对应事件时，请调用 `controls.refresh()`。
- `currentTime`、`duration` 和 `seek(seconds)` 使用秒。`progress` 和 `bufferedProgress` 取值为 0 到 1。缓冲进度只计算包含播放位置的连续区间。时长未知或无限时，两种比例均为 0，调用 `seekToProgress(fraction)` 会拒绝并返回 `RangeError`。
- `setSource` 和 `setPlaylist` 只选择资源，随后调用 `load` 或 `play`。`next` 和 `previous` 到达边界时返回 `false`。需要音频和视频采用相同的切换行为时，显式传入 `{ autoplay: true }` 或 `{ autoplay: false }`。省略时音频继承播放器配置，视频默认暂停。显式启用自动播放后，在切换过程中调用 `togglePlay()` 可以取消本次自动播放。
- 播放器开启自动播放时，调用 `controls.load()` 后可在加载期间用 `togglePlay()` 取消本次自动播放。
- 播放中切换备用源由原播放器负责。恢复时列表索引保持不变，可调用 `pause()` 取消自动续播。恢复成功后，`snapshot.sourceUrl` 指向备用源，`snapshot.error` 为空。
- `togglePlay` 在播放请求尚未完成时再次调用会暂停。还可以使用 `pause`、`stop`、`setVolume`、`setMuted`、`setLoop`、`setPlaybackRate`。开启单曲或单集循环后，播放结束时不会自动进入下一项。
- 切换资源会让之前未完成的加载、定位和清晰度请求以 `LOAD_ABORTED` 结束。已经开始的播放请求会静默结束。控制器保留 `GAudioError` 或 `GVideoError`，应用可按错误码识别取消操作。
- 播放失败时，控制器将相邻的 `statechange` 和 `error` 合并为一次通知。如需在错误通知中立即重试，可调用一次 `togglePlay()`。请限制重试次数，避免持续失败时反复触发。`snapshot.error` 保留原播放器发出的错误对象，切换资源时清除。若接入时已经失败，或底层只通知了状态变化，错误对象可能为空。
- `controls.dispose()` 可重复调用，只解除本控制器的监听。如果某个监听解绑失败，会尝试解除其余监听并抛出首个错误，再次调用只重试失败项。原播放器可继续使用，其资源仍由创建者释放。

## 播放诊断

`controls.getPlaybackDiagnostics()` 按需读取当前播放器的只读诊断。尚未加载、刚换源或自定义播放器未实现此方法时返回 `undefined`。读取不会改变 `getSnapshot()` 的引用，也不会触发订阅。控制器释放后请直接从仍在使用的播放器读取。

```ts
const diagnostics = controls.getPlaybackDiagnostics()
if (diagnostics) {
  console.log(diagnostics.readyMs, diagnostics.firstPlayMs, diagnostics.firstFrameMs)
  console.log(diagnostics.stallCount, diagnostics.stallDurationMs)
  console.log(diagnostics.fallbackCount, diagnostics.fallbacks, diagnostics.lastErrorCode)
}
```

各时间点从本次加载开始计时，单位为毫秒。`firstPlayMs` 包含用户点击播放前的等待。`firstFrameMs` 对应视频首次 `loadeddata`，音频该字段为 `undefined`。自动切备用源沿用本次统计，手动重新加载后重置。

## 清晰度选择

音频和视频使用相同的命令。监听原播放器的 `manifestloaded` 获取最新选项，或调用 `player.getAdaptiveVariants()` 主动读取。向 `controls.setAdaptiveQuality(id)` 传入列表中的 ID，传入 `'auto'` 恢复自动选择。

- `snapshot.adaptiveQuality` 表示选择策略。实际生效的档位由原播放器的 `variantchange` 报告，自动模式下也会变化。
- 同一资源的清单刷新时，播放器会保留仍能识别的手动档位。该档位消失后，选择策略回到 `'auto'`。清单可能仅改变排序或增加档位，此时控制器快照不一定变化。
- 切集、切源或重新加载后，重新读取清晰度列表。ID 只在当前资源会话内有效，数组位置和码率都不能代替 ID。

## ESM and TypeScript

Import `PlayerController` as a runtime export. Import `PlaybackTarget` and `PlayerSnapshot` with `import type`. The controller accepts an existing compatible player and infers its source and playlist types. Install the playback engine separately. Vue users should import components from `@guoxk/gplayer-vue` and styles from `@guoxk/gplayer-vue/style.css`.

## Controller lifetime

Subscriptions deliver the current snapshot synchronously and skip unchanged updates. For the same source, playlist index and state, `timeupdate` and `bufferupdate` read the current timeline and buffering status while reusing playback settings. If you change a setting directly without a corresponding event, call `controls.refresh()`.

Use `togglePlay()` to cancel pending autoplay during `controls.load()`. During source recovery, `pause()` prevents automatic resume. Successful recovery keeps the playlist index, updates `sourceUrl` and leaves `error` unset. An error subscriber can retry immediately with `togglePlay()`. Limit retries to avoid a loop on persistent failures.

The controller does not own its player. Calling `controls.dispose()` removes subscriptions and keeps the last snapshot readable. If an unsubscribe callback throws, the controller attempts the remaining callbacks before throwing the first error. Call `dispose()` again to retry failed callbacks. Release the underlying player separately, using `await` for audio.
