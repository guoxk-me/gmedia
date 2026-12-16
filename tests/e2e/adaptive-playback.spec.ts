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

test('DASH plays the inline period after its XLink download fails', async ({ page }) => {
  let requests = 0
  await page.route('**/streams/sample.mpd', async (route) => {
    // AI modified: dash.js can continue with the inline period if its external replacement is unavailable.
    const response = await route.fetch()
    const external = new URL('optional-period.xml', route.request().url())
    const body = (await response.text()).replace('<Period ', `<Period xlink:href="${external}" xlink:actuate="onLoad" `)
    await route.fulfill({ response, body })
  })
  await page.route('**/optional-period.xml', (route) => {
    requests++
    return route.fulfill({ status: 503, body: '' })
  })
  await page.goto('/')
  const preview = page.getByRole('region', { name: '自适应流播放' })
  await preview.getByRole('button', { name: '加载 DASH' }).click()
  await expect(preview.getByRole('status')).toContainText('ready · dash.js', { timeout: 12000 })
  expect(requests).toBeGreaterThan(0)
  const video = preview.locator('video')
  await video.evaluate((element: HTMLVideoElement) => element.play())
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(0)
  await expect(preview.getByRole('alert')).toHaveCount(0)
  expect(await page.pageErrors()).toEqual([])
})

test('DASH refreshes quality choices when playback enters a preloaded period', async ({ page }) => {
  await page.route('**/streams/sample.mpd', async (route) => {
    // AI modified: reuse the local eight-second clip with only its low rendition in period two.
    const response = await route.fetch()
    const manifest = await response.text()
    const first = manifest.slice(manifest.indexOf('<Period '), manifest.indexOf('</MPD>'))
    const second = first.replace('id="0" start="PT0.0S"', 'id="1" start="PT8S"')
      .replace(/<Representation id="1"[\s\S]*?<\/Representation>/, '')
    const body = manifest.replace('PT8.0S', 'PT16S').replace('</MPD>', () => second + '</MPD>')
    await route.fulfill({ response, body })
  })
  await page.goto('/')
  const preview = page.getByRole('region', { name: '自适应流播放' })
  const quality = preview.getByLabel('清晰度')
  await preview.getByRole('button', { name: '加载 DASH' }).click()
  await expect(quality.locator('option')).toHaveCount(3)
  await quality.selectOption('1')
  await expect(quality).toHaveValue('1')
  const video = preview.locator('video')
  await video.evaluate(async (element: HTMLVideoElement) => {
    element.playbackRate = 3
    await element.play()
  })
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), { timeout: 10000 }).toBeGreaterThan(8.2)
  await expect(quality.locator('option')).toHaveCount(2)
  await expect(quality).toHaveValue('auto')
  await expect(quality).toContainText('160 × 90')
  await expect(preview.getByRole('alert')).toHaveCount(0)
  expect(await page.pageErrors()).toEqual([])
})

for (const protocol of ['HLS', 'DASH']) {
  test(`${protocol} resumes after a temporary loss of the second segment`, async ({ page }) => {
    let interrupted = false
    let retried = false
    await page.route('**/streams/chunk-stream*-00002.m4s', async (route) => {
      if (!interrupted) {
        interrupted = true
        await route.abort('internetdisconnected')
        return
      }
      retried = true
      await route.continue()
    })
    await page.goto('/')
    const preview = page.getByRole('region', { name: '自适应流播放' })
    await preview.getByRole('button', { name: '加载 ' + protocol }).click()
    const video = preview.locator('video')
    await video.evaluate((element: HTMLVideoElement) => element.play())
    await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), { timeout: 10000 }).toBeGreaterThan(4)
    expect(interrupted).toBe(true)
    expect(retried).toBe(true)
    await expect(preview.getByRole('alert')).toHaveCount(0)
    expect(await page.pageErrors()).toEqual([])
  })
}

test('HLS resumes a sliding live playlist after a failed refresh', async ({ page }) => {
  let requests = 0
  let loadedLastSegment = false
  page.on('response', response => {
    if (response.url().endsWith('chunk-stream0-00004.m4s') && response.ok()) loadedLastSegment = true
  })
  await page.route('**/streams/sample.m3u8', async (route) => {
    requests++
    if (requests === 2) return route.abort('internetdisconnected')
    const response = await route.fetch({ url: new URL('media_0.m3u8', route.request().url()).href })
    const playlist = await response.text()
    // AI modified: initially expose segments 1–3, then slide to 2–4 after the dropped refresh.
    const body = requests === 1
      ? playlist.slice(0, playlist.lastIndexOf('#EXTINF'))
      : playlist.replace('#EXT-X-MEDIA-SEQUENCE:1', '#EXT-X-MEDIA-SEQUENCE:2')
          .replace(/#EXTINF:[^\n]+\nchunk-stream0-00001\.m4s\n/, '')
    await route.fulfill({ response, body })
  })
  await page.goto('/')
  const preview = page.getByRole('region', { name: '自适应流播放' })
  await preview.getByRole('button', { name: '加载 HLS' }).click()
  const video = preview.locator('video')
  await video.evaluate((element: HTMLVideoElement) => element.play())
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), { timeout: 14000 }).toBeGreaterThan(6.2)
  expect(requests).toBeGreaterThanOrEqual(3)
  expect(loadedLastSegment).toBe(true)
  await expect(preview.getByRole('alert')).toHaveCount(0)
  expect(await page.pageErrors()).toEqual([])
})
