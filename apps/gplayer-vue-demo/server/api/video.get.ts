import type { VideoInfo } from '@guoxk/gplayer-vue'

const videoList: VideoInfo[] = [
  {
    name: '3',
    url: '/video/3/output.mpd',
    type: 'mpd',
    subtitles: [
      {
        lang: 'cmn',
        label: '中文',
      },
      {
        lang: 'kor',
        label: '韩文',
      },
    ],
  },
  {
    name: '2',
    url: '/video/2/output.mpd',
    type: 'mpd',
    subtitles: [
      {
        lang: 'cmn',
        label: '中文',
      },
      {
        lang: 'kor',
        label: '韩文',
      },
    ],
  },
  {
    name: '1',
    url: '/video/1/output.mpd',
    type: 'mpd',
    subtitles: [
      {
        lang: 'cmn',
        label: '中文',
      },
      {
        lang: 'kor',
        label: '韩文',
      },
    ],
  },
  {
    name: '4',
    url: '/video/4/4.mp4',
    type: 'mp4',
    subtitles: [
      {
        lang: 'cmn',
        label: '中文',
      },
      {
        lang: 'kor',
        label: '韩文',
      },
    ],
  },
  {
    name: '5',
    url: '/video/5/output.m3u8',
    type: 'm3u8',
    subtitles: [
      {
        lang: 'cmn',
        label: '中文',
      },
      {
        lang: 'kor',
        label: '韩文',
      },
    ],
  },
]

// AI modified: preserve the original local playlist and offer two playable streams on fresh installs.
const sampleVideos: VideoInfo[] = [
  { name: 'DASH', url: '/streams/sample.mpd', type: 'mpd', subtitles: [] },
  { name: 'HLS', url: '/streams/sample.m3u8', type: 'm3u8', subtitles: [] },
]

export default defineEventHandler(event => useRuntimeConfig(event).hasLocalVideos ? videoList : sampleVideos)
