import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests/e2e',
  use: { baseURL: 'http://127.0.0.1:4191', trace: 'retain-on-failure' },
  webServer: [
    {
      command: 'pnpm --filter @guoxk/gvideo-example exec vite preview --host 127.0.0.1 --port 4191 --strictPort',
      url: 'http://127.0.0.1:4191',
    },
    {
      command: 'pnpm --filter @guoxk/gvideo-docs exec vitepress preview src --host 127.0.0.1 --port 4192',
      url: 'http://127.0.0.1:4192',
    },
  ],
})
