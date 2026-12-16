# gvideo

`gvideo` 是面向浏览器的视频内核。加载 URL 或本地文件后，可以播放、暂停、定位到指定时间，读取宽高与时长，或把解码帧裁剪并绘制到 Canvas。

[运行本地视频示例](/examples/) · [快速开始](/guide/getting-started) · [API 参考](/api/)

## 与 gaudio 组合

两个库独立管理自己的媒体资源。应用可以使用 `gaudio` 的音频时间控制 `gvideo` 的预览位置，也可以单独使用 `gvideo` 播放视频。了解[架构与组合方式](/guide/architecture)。
