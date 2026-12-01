# gvideo

`gvideo` 是一个独立的视频处理库，专注视频画面加载、元信息读取、seek、帧绘制和后续处理能力。

它和 `gaudio` 是同级关系：

```txt
gaudio  -> 音频处理
gvideo  -> 视频处理
player  -> 组合音频时钟和视频帧渲染
```

## 模块

- [指南](/guide/)：了解定位、安装和使用方式。
- [API](/api/)：查看当前核心 API。
- [Example](/examples/)：在文档中直接运行 Vue 示例。
