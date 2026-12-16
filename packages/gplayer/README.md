# @guoxk/gplayer

工作区内部的播放控制层。将已有的 `AudioPlayer` 或 `VideoPlayer` 交给 `PlayerController`，即可用相同的方式控制播放、订阅进度和切换列表。控制器不创建媒体元素，也不引入 Vue 或播放引擎。此包暂不发布到 npm。需要带控件的 Vue 组件时，使用 [@guoxk/gplayer-vue](../gplayer-vue/README.md)。

## 接入

在工作区应用中用 `workspace:*` 引用控制层和所选播放器。首次使用前在仓库根目录运行 `pnpm exec turbo run build --filter=@guoxk/gplayer`。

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
- `currentTime`、`duration` 和 `seek(seconds)` 使用秒。`progress` 和 `bufferedProgress` 取值为 0 到 1。缓冲进度只计算包含播放位置的连续区间。时长未知或无限时，两种比例均为 0，调用 `seekToProgress(fraction)` 会拒绝并返回 `RangeError`。
- `setSource` 和 `setPlaylist` 只选择资源，随后调用 `load` 或 `play`。`next` 和 `previous` 到达边界时返回 `false`。要指定切换后是否播放，可传入 `{ autoplay: true }` 或 `{ autoplay: false }`。
- `togglePlay` 在播放请求尚未完成时再次调用会暂停。还可以使用 `pause`、`stop`、`setVolume`、`setMuted`、`setLoop`、`setPlaybackRate`。清晰度选项由原播放器的 `getAdaptiveVariants()` 提供，使用 `setAdaptiveQuality(id)` 选择，传入 `'auto'` 恢复自动选择。
- 控制器同步底层事件，并保留命令本身的异常。播放失败后可读取 `snapshot.error`。直接操作原播放器且没有触发事件时，调用 `refresh()` 同步。
- `controls.dispose()` 可重复调用，只解除本控制器的监听。原播放器可继续使用，其资源仍由创建者释放。
