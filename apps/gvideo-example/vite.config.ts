import vue from '@vitejs/plugin-vue'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

export default defineConfig({
  publicDir: fileURLToPath(new URL('../../packages/gvideo-examples/public', import.meta.url)),
  plugins: [vue()]
})
