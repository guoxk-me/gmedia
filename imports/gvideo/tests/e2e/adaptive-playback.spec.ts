import { expect, test } from '@playwright/test'

for (const url of ['/', 'http://127.0.0.1:4192/examples/']) {
  test(`plays and switches between local HLS and DASH streams on ${url}`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(url)
    const preview = page.getByRole('region', { name: '自适应流播放' })
    const quality = preview.getByLabel('清晰度')
    for (const [protocol, implementation] of [['HLS', 'hls.js'], ['DASH', 'dash.js']]) {
      await preview.getByRole('button', { name: '加载 ' + protocol }).click()
      await expect(preview.getByRole('status')).toContainText('ready · ' + implementation)
      await expect(quality.locator('option')).toHaveCount(3)
      await expect(quality).toContainText('160 × 90')
      await expect(quality).toContainText('320 × 180')
      const video = preview.locator('video')
      await video.evaluate((element: HTMLVideoElement) => element.play())
      await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(0)
      const width = await video.evaluate((element: HTMLVideoElement) => element.videoWidth)
      const targetWidth = width === 320 ? 160 : 320
      await quality.selectOption({ index: targetWidth === 320 ? 2 : 1 })
      await expect(quality).not.toHaveValue('auto')
      await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.videoWidth), { timeout: 8000 }).toBe(targetWidth)
      await expect(preview).toContainText(/已加载分片 [1-9]/)
      await quality.selectOption('auto')
      await expect(quality).toHaveValue('auto')
      await expect(preview.getByRole('alert')).toHaveCount(0)
    }
    expect(errors).toEqual([])
  })
}
