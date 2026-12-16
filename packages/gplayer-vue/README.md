# @guoxk/gplayer-vue

A Vue 3 video player component supporting DASH/MPD, HLS/M3U8, FLV and MP4.

## Features

- Multiple formats: MP4 (native), M3U8/HLS (via hls.js), MPD/DASH (via dashjs), FLV (via flv.js)
- Dual subtitles with auto font-size
- Quality switching (HLS & DASH)
- Fullscreen & Picture-in-Picture
- Draggable progress bar
- Volume control
- Playlist support
- Package CSS with no Tailwind or Nuxt Icon runtime requirement
- TypeScript ready

## Install

Use the workspace build until the scoped package is published.

```bash
npm install @guoxk/gplayer-vue
# optional peer deps based on your formats
npm install hls.js      # for M3U8/HLS
npm install dashjs      # for MPD/DASH
npm install flv.js      # for FLV
```

## Usage

```ts
// main.ts
import GVideoPlugin from '@guoxk/gplayer-vue'
import '@guoxk/gplayer-vue/style.css'

app.use(GVideoPlugin)
```

```vue
<template>
  <GVideo :video-list="videoList" :subtitle-loader="subtitleLoader" />
</template>
```

## Development

From the GMedia root, run `pnpm dev:player` for the Nuxt demo or `pnpm dev:player-docs` for the component guide. The headless `@guoxk/gplayer` package is reserved for future development.

## License

MIT
