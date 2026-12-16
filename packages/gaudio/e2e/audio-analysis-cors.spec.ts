import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve, sep } from 'node:path'
import { expect, test } from '@playwright/test'

const packageRoot = resolve(import.meta.dirname, '..')
const distRoot = resolve(packageRoot, 'dist')
const sampleRate = 16_000
const sampleCount = sampleRate * 4
// AI modified: deterministic decoded audio exposes CORS silence without remote fixtures or microphone access.
const audioFixture = Buffer.alloc(44 + sampleCount * 2)
audioFixture.write('RIFF', 0)
audioFixture.writeUInt32LE(audioFixture.length - 8, 4)
audioFixture.write('WAVEfmt ', 8)
audioFixture.writeUInt32LE(16, 16)
audioFixture.writeUInt16LE(1, 20)
audioFixture.writeUInt16LE(1, 22)
audioFixture.writeUInt32LE(sampleRate, 24)
audioFixture.writeUInt32LE(sampleRate * 2, 28)
audioFixture.writeUInt16LE(2, 32)
audioFixture.writeUInt16LE(16, 34)
audioFixture.write('data', 36)
audioFixture.writeUInt32LE(sampleCount * 2, 40)
for (let sampleIndex = 0; sampleIndex < sampleCount; sampleIndex += 1) {
  audioFixture.writeInt16LE(Math.round(Math.sin(sampleIndex * 2 * Math.PI * 440 / sampleRate) * 12_000), 44 + sampleIndex * 2)
}

interface PlaybackEvidence {
  error?: string
  peak: number
  currentTime: number
  state: string
}

const mediaRequests: Array<{ mode?: string, origin?: string, cookie?: string, scenario: string | null }> = []
const rangeStarts: number[] = []
let browserServer: Server
let mediaServer: Server
let browserOrigin: string
let mediaOrigin: string

test.beforeAll(async () => {
  mediaServer = createServer((request, response) => {
    const scenario = new URL(request.url ?? '/', 'http://fixture.invalid').searchParams.get('mode')
    mediaRequests.push({ mode: request.headers['sec-fetch-mode'], origin: request.headers.origin, cookie: request.headers.cookie, scenario })
    if (scenario === 'credentials' && !request.headers.cookie?.includes('gaudio-fixture=allowed')) {
      response.writeHead(401)
      response.end()
      return
    }
    response.writeHead(200, {
      'Content-Type': 'audio/wav',
      'Content-Length': audioFixture.length,
      ...(scenario !== 'plain'
        ? { 'Access-Control-Allow-Origin': browserOrigin, 'Access-Control-Allow-Credentials': 'true' }
        : {}),
    })
    response.end(audioFixture)
  })
  await new Promise<void>(resolveListening => mediaServer.listen(0, '127.0.0.1', resolveListening))
  mediaOrigin = `http://127.0.0.1:${(mediaServer.address() as AddressInfo).port}`

  browserServer = createServer(async (request, response) => {
    try {
      const requestedUrl = new URL(request.url ?? '/', 'http://fixture.invalid')
      if (requestedUrl.pathname === '/long.wav') {
        // AI modified: stream a ten-minute WAV slowly enough that a far seek cannot use the initial buffer.
        const length = 44 + sampleRate * 2 * 600
        const range = requestedUrl.searchParams.has('ranges') && /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '')
        const start = range ? Number(range[1]) : 0
        const end = range && range[2] ? Math.min(length, Number(range[2]) + 1) : length
        if (start >= end) {
          response.writeHead(416, { 'Content-Range': `bytes */${length}` }).end()
          return
        }
        if (range)
          rangeStarts.push(start)
        response.writeHead(range ? 206 : 200, {
          'Content-Type': 'audio/wav',
          'Content-Length': end - start,
          'Accept-Ranges': requestedUrl.searchParams.has('ranges') ? 'bytes' : 'none',
          ...(range ? { 'Content-Range': `bytes ${start}-${end - 1}/${length}` } : {}),
        })
        const header = Buffer.from(audioFixture.subarray(0, 44))
        header.writeUInt32LE(length - 8, 4)
        header.writeUInt32LE(length - 44, 40)
        if (start < header.length)
          response.write(header.subarray(start, end))
        const silence = Buffer.alloc(64 * 1024)
        let offset = Math.max(start, header.length)
        const timer = setInterval(() => {
          if (offset >= end) {
            clearInterval(timer)
            response.end()
            return
          }
          const chunk = silence.subarray(0, end - offset)
          response.write(chunk)
          offset += chunk.length
        }, 40)
        response.on('close', () => clearInterval(timer))
        return
      }
      if (requestedUrl.pathname.startsWith('/dist/')) {
        const requestedPath = resolve(packageRoot, requestedUrl.pathname.slice(1))
        if (!requestedPath.startsWith(`${distRoot}${sep}`)) {
          response.writeHead(403)
          response.end()
          return
        }
        const sourceCode = await readFile(requestedPath)
        response.writeHead(200, { 'Content-Type': 'text/javascript' })
        response.end(sourceCode)
        return
      }
      if (requestedUrl.pathname === '/redirect.wav') {
        response.writeHead(302, { Location: `${mediaOrigin}/audio.wav?mode=redirect` })
        response.end()
        return
      }
      response.writeHead(200, { 'Content-Type': 'text/html' })
      // AI modified: the lite fixture must start without importing the full player.
      if (requestedUrl.pathname === '/lite') {
        response.end('<!doctype html><button>Play audio</button>')
        return
      }
      response.end(`<!doctype html><title>Media request policy</title>
        <button id="play">Play audio</button><pre id="evidence">Pending</pre>
        <script type="module">
          import { AudioPlayer } from '/dist/index.js'
          document.querySelector('#play').onclick = async () => {
            const mode = new URL(location.href).searchParams.get('mode')
            const player = new AudioPlayer({
              source: mode === 'redirect' ? '/redirect.wav' : '${mediaOrigin}/audio.wav?mode=' + mode,
              analyzer: mode !== 'plain',
              loop: true,
              ...(mode === 'credentials' ? { crossOrigin: 'use-credentials' } : {}),
            })
            let evidence
            try {
              await player.load()
              await player.play()
              let peak = 0
              // AI modified: allow audio startup time independently of the display refresh rate.
              const deadline = performance.now() + 8000
              while (performance.now() < deadline) {
                await new Promise(requestAnimationFrame)
                const samples = player.getAnalyzer()?.getWaveformData()
                if (samples) peak = Math.max(...samples.map(sample => Math.abs(sample - 128)))
                if (peak > 10 || (mode === 'plain' && player.getCurrentTime() > 0.05)) break
              }
              evidence = { peak, currentTime: player.getCurrentTime(), state: player.getState() }
            } catch (error) {
              evidence = { error: String(error), peak: 0, currentTime: player.getCurrentTime(), state: player.getState() }
            } finally {
              await player.dispose()
            }
            window.playbackEvidence = evidence
            document.querySelector('#evidence').textContent = JSON.stringify(evidence)
          }
        </script>`)
    }
    catch {
      response.writeHead(500)
      response.end()
    }
  })
  await new Promise<void>(resolveListening => browserServer.listen(0, '127.0.0.1', resolveListening))
  browserOrigin = `http://127.0.0.1:${(browserServer.address() as AddressInfo).port}`
})

test.afterAll(async () => {
  await Promise.all([browserServer, mediaServer].filter(Boolean).map(server => new Promise<void>((resolveClosed, rejectClosed) => {
    server.close(error => error ? rejectClosed(error) : resolveClosed())
  })))
})

test('a far seek fetches a new byte range and supersedes the earlier drag', async ({ page }) => {
  rangeStarts.length = 0
  await page.goto(`${browserOrigin}/lite`)
  const playback = await page.evaluate(async (entry) => {
    const { AudioPlayer, GAudioError }: typeof import('../src/index') = await import(entry)
    const player = new AudioPlayer({ source: '/long.wav?ranges', preload: 'metadata' })
    try {
      await player.load()
      const initial = player.getBufferedRanges()
      const first = player.seek(120).catch((error: unknown) => error instanceof GAudioError ? error.code : String(error))
      await player.seek(480)
      return { initial, first: await first, position: player.getCurrentTime(), isPaused: player.isPaused() }
    }
    finally {
      await player.dispose()
    }
  }, '/dist/index.js')
  expect(playback.initial.every(range => range.end < 480)).toBe(true)
  expect(playback.first).toBe('LOAD_ABORTED')
  expect(playback.position).toBeCloseTo(480, 1)
  expect(playback.isPaused).toBe(true)
  expect(rangeStarts.some(start => start > sampleRate * 2 * 400 && start <= sampleRate * 2 * 480 + 44)).toBe(true)
})

test('a sequential response cannot silently complete a far seek at its buffered edge', async ({ page, browserName }) => {
  test.setTimeout(30_000)
  await page.goto(`${browserOrigin}/lite`)
  const playback = await page.evaluate(async (entry) => {
    const { AudioPlayer, GAudioError }: typeof import('../src/index') = await import(entry)
    const player = new AudioPlayer({ source: '/long.wav' })
    const errors: string[] = []
    player.on('error', error => errors.push(error.code))
    try {
      // AI modified: WebKit can reject a sequential WAV while probing its header, before seeking is possible.
      const loadError = await player.load().catch((error: unknown) => error instanceof GAudioError ? error.code : String(error))
      if (loadError)
        return { loadError, errors, state: player.getState(), position: player.getCurrentTime() }
      const code = await player.seek(480).catch((error: unknown) => error instanceof GAudioError ? error.code : String(error))
      return { code, errors, state: player.getState(), position: player.getCurrentTime() }
    }
    finally {
      await player.dispose()
    }
  }, '/dist/index.js')
  if (browserName === 'webkit' && 'loadError' in playback) {
    expect(playback).toMatchObject({ loadError: 'UNSUPPORTED_FORMAT', errors: ['UNSUPPORTED_FORMAT'], state: 'error' })
    return
  }
  expect(playback).toMatchObject({ code: 'SOURCE_UNAVAILABLE', errors: [], state: 'ready' })
  expect(playback.position).toBeLessThan(480)
})

for (const entry of ['core', 'lite'] as const) {
  test(`${entry} completes a relative load across SPA navigation`, async ({ page }) => {
    await page.route('**/album/track.wav', route => route.fulfill({ body: audioFixture, contentType: 'audio/wav' }))
    await page.goto(`${browserOrigin}/album/home`)
    const durations = await page.evaluate(async ({ entry, coreUrl, liteUrl }) => {
      const { AudioPlayer }: typeof import('../src/index') = await import(coreUrl)
      const { LiteAudioPlayer }: typeof import('../src/lite') = await import(liteUrl)
      const source = 'track.wav'
      const player = entry === 'core' ? new AudioPlayer({ source }) : new LiteAudioPlayer()
      const durations: number[] = []
      // AI modified: change the document base after the request starts but before metadata arrives.
      const navigate = () => history.pushState({}, '', '/library/home')
      const recordDuration = ({ duration }: { duration: number }) => durations.push(duration)
      try {
        if (player instanceof AudioPlayer) {
          player.on('loadstart', navigate)
          player.on('loadedmetadata', recordDuration)
          await player.load()
        }
        else {
          player.on('loadstart', navigate)
          player.on('loadedmetadata', recordDuration)
          await player.load(source)
        }
        return durations
      }
      finally {
        await player.dispose()
      }
    }, { entry, coreUrl: '/dist/index.js', liteUrl: '/dist/lite.js' })
    expect(page.url()).toBe(`${browserOrigin}/library/home`)
    expect(durations).toEqual([sampleCount / sampleRate])
  })
}

test('rapid playlist changes cancel pending loads and play only the last selection', async ({ page }) => {
  await page.route('**/switch/*.wav', route => route.fulfill({ body: audioFixture, contentType: 'audio/wav' }))
  await page.goto(`${browserOrigin}/lite`)
  const playback = await page.evaluateHandle(async (entry) => {
    const { AudioPlayer, GAudioError }: typeof import('../src/index') = await import(entry)
    const player = new AudioPlayer()
    const errors: string[] = []
    const loaded: number[] = []
    player.on('error', error => errors.push(error.code))
    player.on('loadedmetadata', () => loaded.push(player.getPlaylistIndex()))
    player.setPlaylist(Array.from({ length: 21 }, (_, index) => ({ source: `/switch/${index}.wav` })))
    const interruptions: Promise<string>[] = []
    for (let index = 0; index < 20; index++) {
      // AI modified: interrupt actual browser loads instead of cancelling before the engine starts.
      const started = new Promise<void>(resolve => player.once('loadstart', resolve))
      interruptions.push(player.selectPlaylistTrack(index).then(
        () => 'completed',
        (error: unknown) => error instanceof GAudioError ? error.code : String(error),
      ))
      await started
    }
    await player.selectPlaylistTrack(20)
    const button = document.querySelector('button')
    if (!button)
      throw new Error('Missing playback control')
    button.onclick = () => player.play()
    return { player, errors, loaded, interruptions: await Promise.all(interruptions) }
  }, '/dist/index.js')
  try {
    await page.getByRole('button').click()
    await page.waitForFunction(({ player }) => player.getCurrentTime() > 0.05, playback)
    expect(await playback.evaluate(({ player, errors, loaded, interruptions }) => ({
      source: player.getSource()?.url,
      state: player.getState(),
      errors,
      loaded,
      interruptions,
    }))).toEqual({
      source: '/switch/20.wav',
      state: 'playing',
      errors: [],
      loaded: [20],
      interruptions: Array.from({ length: 20 }).fill('LOAD_ABORTED'),
    })
  }
  finally {
    await playback.evaluate(({ player }) => player.dispose())
    await playback.dispose()
  }
})

test('Web Audio reuses the two supplied sampling buffers across frames', async ({ page }) => {
  await page.goto(browserOrigin)
  const sampling = await page.evaluate(async (entry) => {
    const { AudioAnalyzer }: typeof import('../src/index') = await import(entry)
    // AI modified: use the public AudioContext contract and close the graph even if a read fails.
    const context = new AudioContext()
    const analyzer = new AudioAnalyzer(context, context.createGain())
    try {
      const frequency = { target: new Uint8Array(1024) }
      const waveform = { target: new Uint8Array(2048) }
      let reused = 0
      for (let frame = 0; frame < 600; frame += 1) {
        if (analyzer.getFrequencyData(frequency) === frequency.target)
          reused += 1
        if (analyzer.getWaveformData(waveform) === waveform.target)
          reused += 1
      }
      return { reused, silence: waveform.target[0] }
    }
    finally {
      analyzer.dispose()
      await context.close()
    }
  }, '/dist/index.js')
  expect(sampling).toEqual({ reused: 1200, silence: 128 })
})

for (const mode of ['anonymous', 'credentials', 'redirect'] as const) {
  test(`decoded cross-origin analysis stays audible with ${mode} requests`, async ({ page, context }) => {
    if (mode === 'credentials') {
      await context.addCookies([{ name: 'gaudio-fixture', value: 'allowed', url: mediaOrigin }])
    }
    await page.goto(`${browserOrigin}/?mode=${mode}`)
    await page.getByRole('button', { name: 'Play audio' }).click()
    await page.waitForFunction(() => Reflect.get(window, 'playbackEvidence') !== undefined)
    const evidence = await page.evaluate(() => Reflect.get(window, 'playbackEvidence') as PlaybackEvidence)

    expect(evidence.error).toBeUndefined()
    expect(evidence.peak).toBeGreaterThan(10)
    expect(evidence.state).toBe('playing')
    const scenarioRequests = mediaRequests.filter(request => request.scenario === mode)
    expect(scenarioRequests.length).toBeGreaterThan(0)
    // AI modified: WebKit range probes omit Fetch Metadata headers, but CORS requests still carry Origin.
    for (const mediaRequest of scenarioRequests) {
      expect(mediaRequest.origin).toBe(browserOrigin)
      if (mediaRequest.mode !== undefined) {
        expect(mediaRequest.mode).toBe('cors')
      }
    }
    if (mode === 'credentials') {
      expect(scenarioRequests.every(request => request.cookie?.includes('gaudio-fixture=allowed'))).toBe(true)
    }
  })
}

test('lite plays a cross-origin URL without loading the root player', async ({ page }) => {
  const scripts: string[] = []
  page.on('request', (request) => {
    if (request.resourceType() === 'script')
      scripts.push(new URL(request.url()).pathname)
  })
  await page.goto(`${browserOrigin}/lite`)
  await page.evaluate(async ({ entry, url }) => {
    const { LiteAudioPlayer }: typeof import('../src/lite') = await import(entry)
    const player = new LiteAudioPlayer()
    await player.load(url, { crossOrigin: 'anonymous' })
    const button = document.querySelector('button')
    if (!button)
      throw new Error('Missing playback control')
    button.onclick = async () => {
      await player.play()
      button.textContent = 'Playing'
      await player.dispose()
      button.textContent = 'Disposed'
    }
  }, { entry: '/dist/lite.js', url: `${mediaOrigin}/audio.wav?mode=lite` })
  await page.getByRole('button', { name: 'Play audio' }).click()
  await expect(page.getByRole('button')).toHaveText('Disposed')
  expect(scripts).toContain('/dist/lite.js')
  expect(scripts).not.toContain('/dist/index.js')
  expect(mediaRequests.find(request => request.scenario === 'lite')?.origin).toBe(browserOrigin)
})

test('plain playback still accepts cross-origin media without CORS response headers', async ({ page }) => {
  await page.goto(`${browserOrigin}/?mode=plain`)
  await page.getByRole('button', { name: 'Play audio' }).click()
  await page.waitForFunction(() => Reflect.get(window, 'playbackEvidence') !== undefined)
  const evidence = await page.evaluate(() => Reflect.get(window, 'playbackEvidence') as PlaybackEvidence)

  expect(evidence.error).toBeUndefined()
  expect(evidence.currentTime).toBeGreaterThan(0)
  expect(evidence.state).toBe('playing')
  expect(mediaRequests.find(request => request.scenario === 'plain')?.mode).toBe('no-cors')
})
