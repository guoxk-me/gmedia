import type { Browser } from '@playwright/test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium, devices, webkit } from '@playwright/test'

type AdaptivePlayer = typeof import('@guoxk/gaudio') & typeof import('@guoxk/gaudio/hls') & typeof import('@guoxk/gaudio/dash')

// AI modified: Playwright action timeouts do not cover unresolved promises inside evaluateHandle.
async function withPlaybackTimeout<Playback>(operation: Promise<Playback>, label: string) {
  const deadline = Promise.withResolvers<never>()
  const timer = setTimeout(() => deadline.reject(new Error(`Timed out: ${label}`)), 15000)
  try {
    return await Promise.race([operation, deadline.promise])
  }
  finally {
    clearTimeout(timer)
  }
}

// AI modified: stall every rendition of segment two so an adaptive switch cannot bypass the interruption.
async function checkRecovery(browser: Browser, origin: string, protocol: 'HLS' | 'DASH') {
  const page = await browser.newPage()
  const segment = protocol === 'HLS' ? /_001\.ts$/ : /-00002\.m4s$/
  const release = Promise.withResolvers<void>()
  let hasBlockedSegment = false
  try {
    await page.goto(origin)
    await page.route(segment, async (route) => {
      hasBlockedSegment = true
      await release.promise
      await route.continue()
    })
    const playback = await page.evaluateHandle(async (protocol) => {
      const entry = '/adaptive/player.js'
      const api: AdaptivePlayer = await import(entry)
      const source = protocol === 'HLS' ? '/audio/hls/signal-bloom.m3u8' : '/audio/dash/signal-bloom.mpd'
      const adapters = [api.createHlsAdapter({ playbackStrategy: 'hls-only' }), api.createDashAdapter()]
      const player = new api.AudioPlayer({ source, adapters, preload: 'auto' })
      const events = { stalledAt: 0, resumedAt: 0, error: '' }
      player.on('waiting', () => {
        if (player.getCurrentTime() > 3 && !events.stalledAt)
          events.stalledAt = performance.now()
      })
      player.on('playing', () => {
        if (events.stalledAt && !events.resumedAt)
          events.resumedAt = performance.now()
      })
      player.on('error', (error) => {
        events.error = error.message
      })
      player.play().catch((error: unknown) => {
        events.error = String(error)
      })
      return { player, events }
    }, protocol)
    await page.waitForFunction(({ events }) => events.error || events.stalledAt, playback, { timeout: 12000 })
    assert.equal(await playback.evaluate(({ events }) => events.error), '', protocol)
    assert(hasBlockedSegment, `${protocol} did not request segment two`)
    await delay(500)
    // AI modified: a blocked real segment must appear in the live sample before playback resumes.
    const stalled = await playback.evaluate(({ player }) => player.getPlaybackDiagnostics())
    assert(stalled && stalled.stallCount > 0 && stalled.stallDurationMs > 0, `${protocol} missed the open stall`)
    const releasedAt = await page.evaluate(() => performance.now())
    release.resolve()
    await page.waitForFunction(({ events, player }) => events.error || player.getCurrentTime() > 4.5, playback, { timeout: 10000 })
    const { error, resumedAt, diagnostics } = await playback.evaluate(({ events, player }) => ({
      ...events,
      diagnostics: player.getPlaybackDiagnostics(),
    }))
    assert.equal(error, '', protocol)
    assert(resumedAt >= releasedAt, `${protocol} did not resume after segment release`)
    assert(diagnostics && diagnostics.stallDurationMs >= stalled.stallDurationMs, `${protocol} lost its stall on resume`)
    assert.equal(diagnostics.fallbackCount, 0, `${protocol} mistook a segment retry for a source switch`)
    await withPlaybackTimeout(playback.evaluate(({ player }) => player.dispose()), protocol)
    return `${protocol} resumed ${(resumedAt - releasedAt).toFixed(0)} ms after segment release.`
  }
  finally {
    release.resolve()
    await page.close()
  }
}

// AI modified: let hls.js time out the request itself, distinguishing a retry from a player fallback.
async function checkManifestTimeout(browser: Browser, origin: string, shouldExhaustRetries: boolean) {
  const page = await browser.newPage()
  const release = Promise.withResolvers<void>()
  let requests = 0
  try {
    await page.goto(origin)
    await page.route('**/audio/hls/signal-bloom.m3u8', async (route) => {
      requests++
      if (requests === 1 || shouldExhaustRetries) {
        await release.promise
        await route.abort()
        return
      }
      await route.continue()
    })
    const playback = await withPlaybackTimeout(page.evaluate(async () => {
      const entry = '/adaptive/player.js'
      const api: AdaptivePlayer = await import(entry)
      const adapter = api.createHlsAdapter({
        playbackStrategy: 'hls-only',
        config: {
          manifestLoadPolicy: {
            default: {
              maxTimeToFirstByteMs: 500,
              maxLoadTimeMs: 1000,
              timeoutRetry: { maxNumRetry: 1, retryDelayMs: 50 },
            },
          },
        },
      })
      const player = new api.AudioPlayer({ adapters: [adapter] })
      const errors: string[] = []
      player.on('error', error => errors.push(error.code))
      try {
        player.setPlaylist([{ source: '/audio/hls/signal-bloom.m3u8', fallbackSources: ['/audio/mp3/signal-bloom.mp3'] }])
        await player.play()
        return { errors, diagnostics: player.getPlaybackDiagnostics(), source: player.getSource()?.url, isPaused: player.isPaused() }
      }
      finally {
        await player.dispose()
      }
    }), 'HLS manifest timeout')
    assert.equal(requests, 2)
    assert.deepEqual(playback.errors, [])
    assert.equal(playback.isPaused, false)
    assert.equal(playback.source, shouldExhaustRetries ? '/audio/mp3/signal-bloom.mp3' : '/audio/hls/signal-bloom.m3u8')
    assert.equal(playback.diagnostics?.fallbackCount, shouldExhaustRetries ? 1 : 0)
    assert.equal(playback.diagnostics?.lastErrorCode, shouldExhaustRetries ? 'MANIFEST_ERROR' : undefined)
    return shouldExhaustRetries ? 'HLS timeouts exhausted one retry before MP3 fallback.' : 'HLS recovered on the first manifest retry.'
  }
  finally {
    release.resolve()
    await page.close()
  }
}

// AI modified: start a fresh browser without the benchmark's autoplay override and tap real controls.
async function checkTouchPlayback(origin: string, device: 'Pixel 5' | 'iPhone 13') {
  const browser = await (device === 'Pixel 5' ? chromium : webkit).launch()
  try {
    for (const entry of ['core', 'lite']) {
      const page = await browser.newPage(devices[device])
      page.setDefaultTimeout(10000)
      await page.goto(origin)
      const player = await withPlaybackTimeout(page.evaluateHandle(async (entry) => {
        const source = '/audio/mp3/signal-bloom.mp3'
        const url = `/${entry}/player.js`
        const loadPlayer = async () => {
          if (entry === 'lite') {
            const { LiteAudioPlayer }: typeof import('@guoxk/gaudio/lite') = await import(url)
            const player = new LiteAudioPlayer()
            player.setPreload('auto')
            await player.load(source)
            return player
          }
          const { AudioPlayer }: typeof import('@guoxk/gaudio') = await import(url)
          const player = new AudioPlayer({ source, preload: 'auto' })
          await player.load()
          return player
        }
        const player = await loadPlayer()
        const button = document.createElement('button')
        button.style.minHeight = '48px'
        button.textContent = 'Toggle playback'
        button.onclick = () => player.isPaused() ? player.play() : player.pause()
        document.body.append(button)
        return player
      }, entry), `${device} ${entry} load`)
      const toggle = page.getByRole('button')
      await toggle.tap()
      await page.waitForFunction(player => player.getCurrentTime() > 0.2 && !player.isPaused(), player)
      await toggle.tap()
      await page.waitForFunction(player => player.isPaused(), player)
      await withPlaybackTimeout(player.evaluate(player => player.seek(4)), `${device} ${entry} seek`)
      await page.waitForFunction(player => Math.abs(player.getCurrentTime() - 4) < 0.1 && player.isPaused(), player)
      await toggle.tap()
      await page.waitForFunction(player => player.getCurrentTime() > 4.2 && !player.isPaused(), player)
      await withPlaybackTimeout(player.evaluate(player => player.dispose()), `${device} ${entry} disposal`)
      assert.deepEqual(await page.pageErrors(), [])
      await page.close()
    }
    return `${device} emulation (${browser.browserType().name()}): core and lite touch playback, pause, seek and resume passed.`
  }
  finally {
    await browser.close()
  }
}

export async function checkPlaybackStability(browser: Browser, origin: string) {
  return [
    await checkManifestTimeout(browser, origin, false),
    await checkManifestTimeout(browser, origin, true),
    await checkRecovery(browser, origin, 'HLS'),
    await checkRecovery(browser, origin, 'DASH'),
    await checkTouchPlayback(origin, 'Pixel 5'),
    await checkTouchPlayback(origin, 'iPhone 13'),
  ]
}

// AI modified: compare live objects after GC, outside the timed playback window.
export async function checkContinuousPlayback(browser: Browser, origin: string, seconds: number) {
  assert(Number.isSafeInteger(seconds) && seconds >= 20 && seconds <= 86400, 'GAUDIO_SOAK_SECONDS must be 20–86400')
  const page = await browser.newPage()
  try {
    await page.goto(origin)
    const session = await page.context().newCDPSession(page)
    const snapshot = async () => {
      await session.send('HeapProfiler.collectGarbage')
      const { usedSize } = await session.send('Runtime.getHeapUsage')
      const { nodes, jsEventListeners } = await session.send('Memory.getDOMCounters')
      return `${usedSize} B, ${nodes} nodes, ${jsEventListeners} listeners`
    }

    const playback = await withPlaybackTimeout(page.evaluateHandle(async (entry) => {
      const { AudioPlayer }: typeof import('@guoxk/gaudio') = await import(entry)
      const player = new AudioPlayer({ source: '/audio/mp3/signal-bloom.mp3', loop: true, analyzer: true, preload: 'auto' })
      let errors = 0
      player.on('error', () => errors++)
      await player.load()
      await player.play()
      const analyzer = player.getAnalyzer()
      if (!analyzer)
        throw new Error('Analyzer unavailable')
      const frequency = { target: new Uint8Array(1024) }
      const waveform = { target: new Uint8Array(2048) }
      let frames = 0
      let missedTargets = 0
      let loops = 0
      let previous = 0
      let lastProgress = performance.now()
      let lastSample = lastProgress
      let maxSampleGap = 0
      let maxStall = 0
      const timer = setInterval(() => {
        const now = performance.now()
        const position = player.getCurrentTime()
        // AI modified: a late timer alone does not mean the audio clock stopped.
        maxSampleGap = Math.max(maxSampleGap, now - lastSample)
        lastSample = now
        if (position < previous)
          loops++
        if (position !== previous)
          lastProgress = now
        else
          maxStall = Math.max(maxStall, now - lastProgress)
        previous = position
        if (analyzer.getFrequencyData(frequency) === frequency.target && analyzer.getWaveformData(waveform) === waveform.target)
          frames++
        else
          missedTargets++
      }, 1000 / 60)
      return {
        stats: () => ({ errors, loops, frames, missedTargets, maxStall, maxSampleGap }),
        async stop() {
          clearInterval(timer)
          await player.dispose()
        },
      }
    }, '/core/player.js'), 'soak startup')
    const start = await snapshot()
    await page.waitForTimeout(seconds * 1000)
    const { errors, loops, frames, missedTargets, maxStall, maxSampleGap } = await playback.evaluate(run => run.stats())
    const end = await snapshot()
    await withPlaybackTimeout(playback.evaluate(run => run.stop()), 'soak disposal')
    await playback.dispose()
    const disposed = await snapshot()
    // AI modified: repeat creation on the same page so navigation cannot hide retained listeners.
    await withPlaybackTimeout(page.evaluate(async (entry) => {
      const { AudioPlayer }: typeof import('@guoxk/gaudio') = await import(entry)
      for (let cycle = 0; cycle < 20; cycle++) {
        const player = new AudioPlayer({ source: '/audio/mp3/signal-bloom.mp3', analyzer: true })
        await player.play()
        await player.dispose()
      }
    }, '/core/player.js'), '20 playback cycles')
    const recycled = await snapshot()
    assert.deepEqual(await page.pageErrors(), [])
    assert.equal(errors, 0, 'Playback errors during soak')
    assert.equal(missedTargets, 0, 'Analysis did not reuse both sample buffers')
    assert(loops >= Math.floor(seconds / 9), `Too few loops: ${loops}`)
    assert(frames >= seconds * 10, `Analysis stopped: ${frames} samples`)
    assert(maxStall < 5000, `No playback progress for ${maxStall} ms`)
    return [
      `Chromium soak: ${seconds}s, ${loops} loops, ${frames} samples, longest unchanged position ${maxStall.toFixed(0)} ms, longest sampling gap ${maxSampleGap.toFixed(0)} ms.`,
      `After GC (JS heap, DOM, listeners): start ${start}. End ${end}. Disposed ${disposed}. After 20 more cycles ${recycled}.`,
    ].join('\n')
  }
  finally {
    await page.close()
  }
}
