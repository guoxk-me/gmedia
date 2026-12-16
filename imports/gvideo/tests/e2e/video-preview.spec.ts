import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'

const videoFile = fileURLToPath(new URL('./fixtures/color-change.webm', import.meta.url))
const docsUrl = 'http://127.0.0.1:4192'

for (const [site, entry] of [['example', '/'], ['docs', `${docsUrl}/examples/`]] as const) {
  test(`${site}: select, play, seek, draw, recover and release video files`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => {
      if (message.type() === 'error')
        errors.push(message.text())
    })

    // AI modified: observe real Blob URL ownership through replacement and client-side navigation.
    await page.addInitScript(() => {
      const activeUrls = new Set<string>()
      const createUrl = URL.createObjectURL.bind(URL)
      const releaseUrl = URL.revokeObjectURL.bind(URL)
      URL.createObjectURL = (source) => {
        const url = createUrl(source)
        activeUrls.add(url)
        return url
      }
      URL.revokeObjectURL = (url) => {
        activeUrls.delete(url)
        releaseUrl(url)
      }
      Object.defineProperty(window, 'activeVideoUrls', { get: () => [...activeUrls] })
    })
    const activeUrls = () => page.evaluate((): string[] => Reflect.get(window, 'activeVideoUrls'))
    await page.goto(entry)
    await expect(page).toHaveTitle(site === 'docs' ? /gvideo/ : 'gvideo example')
    const demo = page.getByRole('region', { name: '视频帧预览' })
    const picker = demo.getByLabel('本地视频')
    const play = demo.getByRole('button', { name: '播放', exact: true })
    const status = demo.getByRole('status')
    const canvas = demo.locator('canvas')
    const color = () => canvas.evaluate((element: HTMLCanvasElement) => {
      const pixel = element.getContext('2d')!.getImageData(10, 10, 1, 1).data
      return pixel[0] > 200 && pixel[1] < 30 ? 'red' : pixel[1] > 200 && pixel[0] < 30 ? 'green' : 'other'
    })

    await expect(play).toBeDisabled()
    await picker.setInputFiles(videoFile)
    await expect(demo.getByText('color-change.webm · 160 × 90 · 4.00s')).toBeVisible()
    await expect(status).toContainText('ready')
    await expect.poll(color).toBe('red')
    const [firstUrl] = await activeUrls()
    expect(firstUrl).toMatch(/^blob:/)

    await demo.getByRole('button', { name: '取消静音' }).click()
    await demo.getByRole('button', { name: '静音', exact: true }).click()
    await play.click()
    await expect(status).toContainText('playing')
    await demo.getByRole('button', { name: '暂停' }).click()
    await expect(status).toContainText('paused')

    const slider = demo.getByRole('slider')
    await slider.evaluate((input: HTMLInputElement) => {
      // AI modified: issue several input events in one turn to exercise overlapping seeks.
      for (const seconds of [0.5, 2.5, 1, 3]) {
        input.value = String(seconds)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      }
    })
    await expect(slider).toHaveValue('3')
    await expect.poll(color).toBe('green')
    await demo.getByRole('button', { name: '抽取当前帧' }).click()
    await expect(demo.getByRole('alert')).toHaveCount(0)

    await picker.setInputFiles({ name: 'broken.webm', mimeType: 'video/webm', buffer: Buffer.from('invalid video') })
    await expect(demo.getByRole('alert')).toContainText(/UNSUPPORTED_FORMAT|DECODE_FAILED/)
    await expect(play).toBeDisabled()
    await expect.poll(activeUrls).not.toContain(firstUrl)

    await picker.setInputFiles({ name: 'replacement.webm', mimeType: 'video/webm', buffer: await readFile(videoFile) })
    await expect(demo.getByText('replacement.webm · 160 × 90 · 4.00s')).toBeVisible()
    await expect.poll(color).toBe('red')
    await expect(demo.getByRole('alert')).toHaveCount(0)
    await expect.poll(activeUrls).toHaveLength(1)

    if (site === 'docs') {
      const nav = page.getByRole('navigation', { name: 'Main Navigation' })
      await nav.getByRole('link', { name: 'API', exact: true }).click()
      await expect(page.getByRole('heading', { name: '核心 API' })).toBeVisible()
      await expect.poll(activeUrls).toHaveLength(0)
      await nav.getByRole('link', { name: '指南' }).click()
      await expect(page.getByRole('heading', { name: '介绍' })).toBeVisible()
    }

    await expect(page.locator('vite-error-overlay')).toHaveCount(0)
    expect(errors).toEqual([])
  })
}
