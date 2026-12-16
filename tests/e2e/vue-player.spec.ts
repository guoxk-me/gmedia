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

test('Vue controls seek, mute and switch streams without losing the mounted video', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('http://127.0.0.1:4193')
  const video = page.locator('video')
  const controls = page.locator('.guo-controls')
  const poster = page.locator('.guo-poster')
  const timeline = controls.locator('.guo-progress-bar')
  await expect(poster).toBeVisible()
  const mounted = await video.elementHandle()
  await poster.click()
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(0)
  await controls.getByRole('button', { name: '暂停视频' }).click()
  await expect(video).toHaveJSProperty('paused', true)
  const seconds = await video.evaluate((element: HTMLVideoElement) => element.duration)
  expect(seconds).toBeCloseTo(8, 0)
  await expect(controls.locator('.guo-time')).toHaveText(`00:0${Math.floor(seconds)}`)

  // AI modified: exercise the Vue millisecond API against the controller's seconds.
  await timeline.hover()
  const bounds = await timeline.boundingBox()
  if (!bounds) throw new Error('Missing progress bar')
  await controls.locator('.guo-progress-thumb').hover()
  await page.mouse.down()
  await page.mouse.move(bounds.x + bounds.width * 0.65, bounds.y + bounds.height / 2, { steps: 4 })
  await page.mouse.up()
  await expect(controls.locator('.guo-current-time')).toHaveText('00:05')
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeCloseTo(5.2, 0)

  await controls.getByRole('button', { name: '静音', exact: true }).click()
  await expect(video).toHaveJSProperty('muted', true)

  const hls = page.waitForResponse('**/streams/sample.m3u8')
  await controls.getByRole('button', { name: '下一个视频' }).click()
  await hls
  await expect(poster).toBeVisible()
  await expect(controls.locator('.guo-current-time')).toHaveText('00:00')
  await expect(video).toHaveJSProperty('muted', true)
  await poster.click()
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(0)

  const dash = page.waitForResponse('**/streams/sample.mpd')
  await controls.getByRole('button', { name: '上一个视频' }).click()
  await dash
  await expect(poster).toBeVisible()
  expect(await mounted?.evaluate(element => element === document.querySelector('video'))).toBe(true)
  await expect(page.locator('.guo-error')).toBeHidden()
  expect(errors).toEqual([])
})
