import { defineConfig } from 'vitepress'

export default defineConfig({
  title: 'gvideo',
  description: 'Independent video processing library for browser applications.',
  lang: 'zh-CN',
  cleanUrls: true,
  lastUpdated: true,
  themeConfig: {
    nav: [
      { text: '指南', link: '/guide/' },
      { text: 'API', link: '/api/' },
      { text: 'Example', link: '/examples/' }
    ],
    sidebar: {
      '/guide/': [
        {
          text: '指南',
          items: [
            { text: '介绍', link: '/guide/' },
            { text: '快速开始', link: '/guide/getting-started' },
            { text: '架构分层', link: '/guide/architecture' }
          ]
        }
      ],
      '/api/': [
        {
          text: 'API',
          items: [{ text: '核心 API', link: '/api/' }]
        }
      ],
      '/examples/': [
        {
          text: 'Example',
          items: [{ text: '视频帧抽取', link: '/examples/' }]
        }
      ]
    },
    search: {
      provider: 'local'
    },
    footer: {
      message: 'Released under the MIT License.',
      copyright: 'Copyright © 2026 gvideo'
    }
  }
})
