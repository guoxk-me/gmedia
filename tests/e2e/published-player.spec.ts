import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  const distribution = new URL('../../packages/gvideo/dist/', import.meta.url)
  const clip = await readFile(new URL('./fixtures/color-change.webm', import.meta.url))
  // AI modified: built entries may share generated chunks with the adaptive subpaths.
  await page.route(/\/published-player\/[\w.-]+\.js$/, route => {
    const filename = new URL(route.request().url()).pathname.split('/').pop()!
    return route.fulfill({ path: fileURLToPath(new URL(filename, distribution)), contentType: 'text/javascript' })
  })
  await page.route('**/sequential.webm', route => route.fulfill({ body: clip, contentType: 'video/webm' }))
  await page.route('**/color-change.webm', route => {
    // AI modified: serve byte ranges so the browser can seek beyond its initial HTTP buffer.
    const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range ?? '')
    const start = Number(range?.[1] ?? 0)
    const end = range?.[2] ? Math.min(Number(range[2]), clip.length - 1) : clip.length - 1
    return route.fulfill({
      status: range ? 206 : 200,
      headers: range ? { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${clip.length}` } : { 'Accept-Ranges': 'bytes' },
      body: clip.subarray(start, end + 1),
      contentType: 'video/webm',
    })
  })
  await page.goto('/')
})

test('built ESM player loads an HTTP source into a supplied video element and draws a cropped frame', async ({ page }) => {
  const playback = await page.evaluate(async () => {
    const entry = '/published-player/index.js'
    const { GVideoError, VideoPlayer } = await import(entry) as typeof import('../../packages/gvideo/src/index')
    const element = document.createElement('video')
    const player = new VideoPlayer({ element, preload: 'none', source: '/color-change.webm', playbackRate: 1.5 })
    try {
      await player.load()
      await player.seek(3)
      const canvas = document.createElement('canvas')
      canvas.width = 64
      canvas.height = 32
      player.drawToCanvas(canvas, { x: 8, y: 4, sourceWidth: 32, sourceHeight: 20, width: 16, height: 10 })
      const context = canvas.getContext('2d')!
      const renderedFrame = {
        isMountedElement: element === player.getVideoElement(),
        playbackRate: player.getPlaybackRate(),
        currentTime: player.getCurrentTime(),
        size: [canvas.width, canvas.height],
        outsideAlpha: context.getImageData(0, 0, 1, 1).data[3],
        insideGreen: context.getImageData(10, 6, 1, 1).data[1],
      }
      player.setSource('/sequential.webm')
      await player.load()
      try {
        await player.seek(3)
        return { ...renderedFrame, sequentialTime: player.getCurrentTime() }
      } catch (error) {
        if (!(error instanceof GVideoError) || error.code !== 'SOURCE_UNAVAILABLE') throw error
        return { ...renderedFrame, sequentialTime: undefined }
      }
    } finally {
      player.dispose()
    }
  })
  expect(playback.isMountedElement).toBe(true)
  expect(playback.playbackRate).toBe(1.5)
  expect(playback.currentTime).toBeCloseTo(3)
  expect(playback.size).toEqual([64, 32])
  expect(playback.outsideAlpha).toBe(0)
  expect(playback.insideGreen).toBeGreaterThan(200)
  // Some browsers can seek in a fully downloaded file even if the server does not support ranges.
  if (playback.sequentialTime !== undefined) expect(playback.sequentialTime).toBeCloseTo(3)
})

test('a playlist recovers from invalid media and selects native caption tracks', async ({ page }) => {
  const playback = await page.evaluate(async () => {
    const entry = '/published-player/index.js'
    const { BlobVideoSource, VideoPlayer } = await import(entry) as typeof import('../../packages/gvideo/src/index')
    const element = document.createElement('video')
    const player = new VideoPlayer({ element, poster: '/poster.png' })
    const broken = new BlobVideoSource(new Blob(['invalid media'], { type: 'video/webm' }))
    const failures: string[] = []
    player.on('error', error => failures.push(error.code))
    try {
      player.setPlaylist([{ source: broken, fallbackSources: ['/color-change.webm'] }, { source: '/sequential.webm' }])
      await player.load()
      const recovered = player.getSource()?.url
      const captions = element.addTextTrack('captions', 'English', 'en')
      player.selectTextTrack(captions)
      const selected = player.getTextTracks().find(track => track.mode === 'showing')?.language
      player.selectTextTrack(null)
      const advanced = await player.next()
      return { recovered, selected, mode: captions.mode, index: player.getPlaylistIndex(), advanced, failures, poster: element.getAttribute('poster') }
    } finally {
      player.dispose()
    }
  })
  expect(playback).toEqual({ recovered: '/color-change.webm', selected: 'en', mode: 'disabled', index: 1, advanced: true, failures: [], poster: '/poster.png' })
})

test('observes presented frames and exports decoded pixels from the built player', async ({ page }) => {
  const frames = await page.evaluate(async () => {
    const entry = '/published-player/index.js'
    const { VideoPlayer } = await import(entry) as typeof import('../../packages/gvideo/src/index')
    const player = new VideoPlayer({ source: '/color-change.webm' })
    try {
      await player.load()
      const first = await player.captureFrame({ time: 0, width: 80, height: 80, fit: 'contain' })
      const canvas = document.createElement('canvas')
      const context = canvas.getContext('2d')!
      const preview = await createImageBitmap(first)
      context.drawImage(preview, 0, 0)
      const red = context.getImageData(40, 40, 1, 1).data[0]
      const margin = context.getImageData(40, 5, 1, 1).data[3]
      preview.close()
      const url = await player.captureFrame({ output: 'dataURL', mimeType: 'image/jpeg', quality: 0.85 })
      const rotated = await player.captureFrame({ time: 3, output: 'imageBitmap', rotation: 90, flipX: true })
      context.drawImage(rotated, 0, 0)
      const size = [rotated.width, rotated.height]
      const green = context.getImageData(40, 40, 1, 1).data[1]
      rotated.close()
      const position = player.getCurrentTime()
      const presented = new Promise<number>(resolve => {
        const stop = player.observeFrames(frame => {
          stop()
          resolve(frame.metadata?.mediaTime ?? -1)
        }, { fallback: 'none' })
      })
      await player.play()
      const presentationTime = await presented
      const quality = player.getPlaybackQuality()
      return { red, margin, green, size, position, presentationTime, total: quality?.totalVideoFrames,
        dropped: quality?.droppedVideoFrames, jpeg: url.startsWith('data:image/jpeg;base64,') }
    } finally {
      player.dispose()
    }
  })
  expect(frames.red).toBeGreaterThan(200)
  expect(frames.margin).toBe(0)
  expect(frames.jpeg).toBe(true)
  expect(frames.size).toEqual([90, 160])
  expect(frames.green).toBeGreaterThan(200)
  expect(frames.position).toBeCloseTo(3)
  expect(frames.presentationTime).toBeGreaterThanOrEqual(2.9)
  expect(frames.total).toBeGreaterThan(0)
  expect(frames.dropped).toBeGreaterThanOrEqual(0)
})

test('paused captures follow the new frame even when presentation counters stay at zero', async ({ page }) => {
  const pixels = await page.evaluate(async () => {
    const entry = '/published-player/index.js'
    const { VideoPlayer } = await import(entry) as typeof import('../../packages/gvideo/src/index')
    const element = document.createElement('video')
    // AI modified: reproduce missing compositor signals while leaving decoding and pixel export native.
    element.getVideoPlaybackQuality = () => ({ creationTime: 0, totalVideoFrames: 0, droppedVideoFrames: 0, corruptedVideoFrames: 0 })
    element.requestVideoFrameCallback = () => 1
    element.cancelVideoFrameCallback = () => {}
    const player = new VideoPlayer({ element, source: '/color-change.webm' })
    try {
      await player.load()
      const context = document.createElement('canvas').getContext('2d')!
      const samples = []
      for (const time of [3, 1]) {
        const frame = await player.captureFrame({ time, output: 'imageBitmap' })
        context.drawImage(frame, 0, 0)
        frame.close()
        const [red, green] = context.getImageData(10, 10, 1, 1).data
        samples.push({ red, green })
      }
      return samples
    } finally {
      player.dispose()
    }
  })
  expect(pixels[0].green).toBeGreaterThan(200)
  expect(pixels[1].red).toBeGreaterThan(200)
})

test('extracts ordered thumbnails in an isolated session and releases its URL', async ({ page }) => {
  const batch = await page.evaluate(async () => {
    const entry = '/published-player/index.js'
    const thumbnails = '/published-player/thumbnails.js'
    const { VideoPlayer, BlobVideoSource } = await import(entry) as typeof import('../../packages/gvideo/src/index')
    const { generateThumbnails } = await import(thumbnails) as typeof import('../../packages/gvideo/src/thumbnails')
    const file = await (await fetch('/sequential.webm')).blob()
    const source = new BlobVideoSource(file)
    const player = new VideoPlayer({ source })
    try {
      await player.load()
      await player.seek(1)
      const url = source.url
      const isolated = new BlobVideoSource(file)
      const images = await generateThumbnails(isolated, [3, 0, 3], { width: 60, height: 60, fit: 'cover' })
      const canvas = document.createElement('canvas')
      const context = canvas.getContext('2d')!
      const pixels = []
      for (const image of images) {
        const bitmap = await createImageBitmap(image)
        context.drawImage(bitmap, 0, 0)
        bitmap.close()
        const [red, green, , alpha] = context.getImageData(2, 2, 1, 1).data
        pixels.push(alpha === 255 ? (green > red ? 'green' : 'red') : 'blank')
      }
      const broken = new BlobVideoSource(new Blob(['broken']))
      const failure = await generateThumbnails(broken, [0]).then(() => false, () => true)
      return { pixels, position: player.getCurrentTime(), state: player.getState(), failure,
        released: !isolated.url && !broken.url, retained: !!url && source.url === url }
    } finally {
      player.dispose()
    }
  })
  expect(batch).toEqual({ pixels: ['green', 'red', 'green'], position: 1, state: 'ready', failure: true, released: true, retained: true })
})

test('rotates and mirrors a two-color frame without changing neighboring canvas pixels', async ({ page }) => {
  const drawing = await page.evaluate(async () => {
    const entry = '/published-player/index.js'
    const { VideoFrameRenderer } = await import(entry) as typeof import('../../packages/gvideo/src/index')
    const pattern = document.createElement('canvas')
    pattern.width = 80
    pattern.height = 40
    const paint = pattern.getContext('2d')!
    const stream = pattern.captureStream()
    const video = document.createElement('video')
    video.muted = true
    video.srcObject = stream
    try {
      // AI modified: asymmetric pixels distinguish rotation and mirroring from a resize.
      const presented = new Promise<void>(resolve => video.requestVideoFrameCallback(() => resolve()))
      paint.fillStyle = 'red'
      paint.fillRect(0, 0, 40, 40)
      paint.fillStyle = 'blue'
      paint.fillRect(40, 0, 40, 40)
      await video.play()
      await presented
      const renderer = new VideoFrameRenderer(video)
      const canvas = document.createElement('canvas')
      const context = canvas.getContext('2d')!
      renderer.drawToCanvas(canvas, { x: 30, y: 30, width: 40, height: 40, rotation: 90, flipY: true, fit: 'cover' })
      renderer.drawToCanvas(canvas, { x: 90, y: 30, flipX: true })
      const pixel = (x: number, y: number) => context.getImageData(x, y, 1, 1).data
      return {
        topBlue: pixel(50, 40)[2], bottomRed: pixel(50, 60)[0], outside: pixel(50, 20)[3],
        leftBlue: pixel(100, 40)[2], rightRed: pixel(160, 40)[0], restored: context.getTransform().isIdentity,
      }
    } finally {
      for (const track of stream.getTracks()) track.stop()
      video.srcObject = null
    }
  })
  expect(drawing.topBlue).toBeGreaterThan(200)
  expect(drawing.bottomRed).toBeGreaterThan(200)
  expect(drawing.outside).toBe(0)
  expect(drawing.leftBlue).toBeGreaterThan(200)
  expect(drawing.rightRed).toBeGreaterThan(200)
  expect(drawing.restored).toBe(true)
})
