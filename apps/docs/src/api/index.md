# 核心 API

## `GVideoController.createDetached()`

创建一个不挂载到 DOM 的视频处理实例。

## `load(source)`

加载视频源并返回元信息。

```ts
await video.load({
  url: '/sample.mp4',
  preload: 'metadata'
})
```

## `seek(seconds)`

跳转到指定秒数。

## `drawToCanvas(canvas, options?)`

把当前视频帧绘制到 Canvas。

## `destroy()`

释放当前视频资源引用。
