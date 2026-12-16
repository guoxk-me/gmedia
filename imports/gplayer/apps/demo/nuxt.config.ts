import { fileURLToPath } from 'node:url'

export default defineNuxtConfig({
  compatibilityDate: '2025-05-15',
  // AI modified: keep the running dev server's manifest when nuxt prepare clears .nuxt.
  $development: {
    buildDir: '.cache/dev/.nuxt',
  },
  // AI modified: develop against matching player code and styles, even before a library build.
  alias: {
    '@guoxk/gplayer/style.css': fileURLToPath(new URL('../../packages/gplayer/src/styles/index.css', import.meta.url)),
    '@guoxk/gplayer': fileURLToPath(new URL('../../packages/gplayer/src/index.ts', import.meta.url)),
  },
  devtools: { enabled: true },
  app: {
    head: {
      viewport: 'width=device-width,initial-scale=1',
      link: [
        { rel: 'icon', href: '/logo.ico', sizes: 'any' },
        { rel: 'icon', type: 'image/png', href: '/logo.png', sizes: '32x32' },
        { rel: 'icon', type: 'image/svg+xml', href: '/logo.svg' },
        { rel: 'apple-touch-icon', href: '/logo.png' },
      ],
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        {
          name: 'description',
          content: 'gplayer demo — Vue 3 视频播放器组件示例',
        },
        {
          name: 'apple-mobile-web-app-status-bar-style',
          content: 'black-translucent',
        },
      ],
    },
  },
  modules: [
    '@nuxt/eslint',
    '@nuxt/icon',
    '@nuxt/image',
    '@vueuse/nuxt',
    '@nuxtjs/tailwindcss',
  ],
  plugins: [
    { src: '~/plugins/hls', mode: 'client' },
    { src: '~/plugins/flv', mode: 'client' },
    { src: '~/plugins/dash', mode: 'client' },
  ],
  icon: {
    mode: 'css',
    cssLayer: 'base',
  },
  tailwindcss: {
    config: {
      content: [
        './app/**/*.{vue,js,ts}',
        './server/**/*.{js,ts}',
      ],
    },
  },
})
