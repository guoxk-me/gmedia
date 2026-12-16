import { expect, test } from '@playwright/test'

// AI modified: a clean checkout must support the Vue demo without the original local video folder.
test('Vue player loads the bundled playlist and plays the first stream', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  const demo = 'http://127.0.0.1:4193'
  const playlist = await page.request.get(demo + '/api/video')
  expect(await playlist.json()).toMatchObject([
    { url: '/streams/sample.mpd', type: 'mpd' },
    { url: '/streams/sample.m3u8', type: 'm3u8' },
  ])
  await page.goto(demo)
  const video = page.locator('video')
  await expect(video).toBeVisible()
  await video.evaluate((element: HTMLVideoElement) => element.play())
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(0)
  expect(errors).toEqual([])
})
