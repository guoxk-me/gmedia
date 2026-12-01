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
