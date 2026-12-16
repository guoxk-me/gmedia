import type { Page } from '@playwright/test'
import type { PlaybackTarget } from '../../packages/gplayer/src/index'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  // AI modified: load the built modules directly so no framework or workspace alias can supply an engine.
  await page.route(/\/controller\/(gaudio|gvideo|gplayer)\/[\w.-]+\.js$/, route => {
    const [, , pkg, filename] = new URL(route.request().url()).pathname.split('/')
    const path = fileURLToPath(new URL(`../../packages/${pkg}/dist/${filename}`, import.meta.url))
    return route.fulfill({ path, contentType: 'text/javascript' })
  })
})

async function openClip(page: Page, kind: 'audio' | 'video') {
  const fixture = kind === 'audio'
    ? '../../apps/gaudio-docs/public/audio/mp3/signal-bloom.mp3'
    : './fixtures/color-change.webm'
  await page.route('**/controller/clip', route => route.fulfill({
    path: fileURLToPath(new URL(fixture, import.meta.url)),
    contentType: kind === 'audio' ? 'audio/mpeg' : 'video/webm',
  }))
  await page.goto('/')
}

for (const kind of ['audio', 'video'] as const) {
  test(`headless controller drives the built ${kind} player`, async ({ page }) => {
    await openClip(page, kind)

    const playback = await page.evaluate(async (kind) => {
      const controlsEntry = '/controller/gplayer/index.js'
      const engineEntry = `/controller/g${kind}/index.js`
      const { PlayerController } = await import(controlsEntry) as typeof import('../../packages/gplayer/src/index')
      async function createPlayer() {
        if (kind === 'audio') {
          const { AudioPlayer } = await import(engineEntry) as typeof import('../../packages/gaudio/src/index')
          return new AudioPlayer({ muted: true })
        }
        const { VideoPlayer } = await import(engineEntry) as typeof import('../../packages/gvideo/src/index')
        return new VideoPlayer({ muted: true })
      }

      const player = await createPlayer()
      const url = URL.createObjectURL(await (await fetch('/controller/clip')).blob())
      const controls = new PlayerController<string, { source: string }>(player)
      const states: string[] = []
      controls.subscribe(snapshot => states.push(snapshot.state))
      try {
        controls.setPlaylist([{ source: url }, { source: url }])
        // AI modified: the same toggle must cancel load-time autoplay before either native engine starts.
        player.setAutoplay(true)
        const loading = controls.load()
        await controls.togglePlay()
        await loading
        const pausedAfterLoad = player.isPaused()
        player.setAutoplay(false)
        await controls.seekToProgress(0.75)
        const progress = controls.getSnapshot().progress
        // AI modified: a completed paused seek must expose the green frame, not just the updated clock.
        let green: number | undefined
        if ('drawToCanvas' in player) {
          const canvas = document.createElement('canvas')
          player.drawToCanvas(canvas)
          green = canvas.getContext('2d')!.getImageData(10, 10, 1, 1).data[1]
        }
        await controls.togglePlay()
        const diagnostics = controls.getPlaybackDiagnostics()
        controls.pause()
        const isPaused = controls.getSnapshot().isPaused
        // AI modified: a pause during playlist loading must cancel the pending autoplay for either SDK.
        const navigation = controls.next({ autoplay: true })
        await controls.togglePlay()
        await navigation
        const pausedAfterNavigation = player.isPaused()
        await controls.previous({ autoplay: false })
        await controls.next({ autoplay: false })
        const index = controls.getSnapshot().playlistIndex
        controls.dispose()
        const lastUpdate = states.length
        await player.previous()
        return { diagnostics, progress, green, isPaused, pausedAfterLoad, pausedAfterNavigation, index, states, lastUpdate, playerIndex: player.getPlaylistIndex() }
      } finally {
        controls.dispose()
        await player.dispose()
        URL.revokeObjectURL(url)
      }
    }, kind)

    expect(playback.diagnostics?.readyMs).toBeGreaterThanOrEqual(0)
    expect(playback.diagnostics?.firstPlayMs).toBeGreaterThanOrEqual(playback.diagnostics!.readyMs!)
    if (kind === 'video') expect(playback.diagnostics?.firstFrameMs).toBeGreaterThanOrEqual(0)
    else expect(playback.diagnostics?.firstFrameMs).toBeUndefined()
    expect(playback.progress).toBeCloseTo(0.75, 1)
    if (kind === 'video') expect(playback.green).toBeGreaterThan(200)
    expect(playback.isPaused).toBe(true)
    expect(playback.pausedAfterLoad).toBe(true)
    expect(playback.pausedAfterNavigation).toBe(true)
    expect(playback.index).toBe(1)
    expect(playback.states).toEqual(expect.arrayContaining(['idle', 'loading', 'ready', 'playing']))
    expect(playback.states).toHaveLength(playback.lastUpdate)
    expect(playback.playerIndex).toBe(0)
  })

  test(`concurrent ${kind} play requests share one explicit load for every preload hint`, async ({ page }) => {
    await openClip(page, kind)
    const attempts = await page.evaluate(async (kind) => {
      const controlsEntry = '/controller/gplayer/index.js'
      const engineEntry = `/controller/g${kind}/index.js`
      const { PlayerController } = await import(controlsEntry) as typeof import('../../packages/gplayer/src/index')
      const sdk = kind === 'audio'
        ? await import(engineEntry) as typeof import('../../packages/gaudio/src/index')
        : await import(engineEntry) as typeof import('../../packages/gvideo/src/index')
      const attempts = []
      for (const preload of ['none', 'metadata', 'auto'] as const) {
        let opens = 0
        // AI modified: count SDK opens independently of browser-specific HTTP byte ranges.
        const source = {
          kind: 'url' as const,
          url: '/controller/clip',
          async open() {
            opens++
            return { url: this.url }
          },
          async close() {},
        }
        const options = { source, preload, muted: true }
        const player = 'AudioPlayer' in sdk ? new sdk.AudioPlayer(options) : new sdk.VideoPlayer(options)
        const controls = new PlayerController<typeof source, never>(player)
        try {
          const initial = opens
          await Promise.all([controls.load(), controls.play(), controls.play()])
          const first = opens
          const state = controls.getSnapshot().state
          controls.pause()
          await controls.load()
          attempts.push({ initial, first, state, reload: opens, hint: player.getPreload() })
        } finally {
          controls.dispose()
          await player.dispose()
        }
      }
      return attempts
    }, kind)
    expect(attempts).toEqual(['none', 'metadata', 'auto'].map(hint => ({ initial: 0, first: 1, state: 'playing', reload: 2, hint })))
    expect(await page.pageErrors()).toEqual([])
  })

  test(`rapid ${kind} replacement cancels old loads and revokes every owned URL`, async ({ page }) => {
    await openClip(page, kind)
    const changes = await page.evaluate(async (kind) => {
      const controlsEntry = '/controller/gplayer/index.js'
      const engineEntry = `/controller/g${kind}/index.js`
      const { PlayerController } = await import(controlsEntry) as typeof import('../../packages/gplayer/src/index')
      const sdk = kind === 'audio'
        ? await import(engineEntry) as typeof import('../../packages/gaudio/src/index')
        : await import(engineEntry) as typeof import('../../packages/gvideo/src/index')
      const Source = 'BlobAudioSource' in sdk ? sdk.BlobAudioSource : sdk.BlobVideoSource
      const clip = await (await fetch('/controller/clip')).blob()
      const player = 'AudioPlayer' in sdk ? new sdk.AudioPlayer({ muted: true }) : new sdk.VideoPlayer({ muted: true })
      const controls = new PlayerController<InstanceType<typeof Source>, never>(player)
      // AI modified: a second player must keep its own playback and source throughout the first player's churn.
      const siblingUrl = URL.createObjectURL(clip)
      const options = { source: siblingUrl, muted: true, loop: true }
      const sibling = 'AudioPlayer' in sdk ? new sdk.AudioPlayer(options) : new sdk.VideoPlayer(options)
      const siblingControls = new PlayerController<string, never>(sibling)
      const revoked: string[] = []
      const revoke = URL.revokeObjectURL
      URL.revokeObjectURL = (url) => {
        revoked.push(url)
        revoke.call(URL, url)
      }
      const errors: string[] = []
      const urls: string[] = []
      const loads: Promise<string>[] = []
      controls.subscribe(({ error }) => { if (error) errors.push(error.code) })
      try {
        await siblingControls.play()
        for (let index = 0; index < 25; index++) {
          const source = new Source(clip)
          // AI modified: replace each source after allocation but before native metadata can arrive.
          const open = source.open.bind(source)
          const opened = new Promise<void>((resolve) => {
            source.open = async () => {
              const handle = await open()
              urls.push(handle.url)
              resolve()
              return handle
            }
          })
          controls.setSource(source)
          const loading = controls.load().then(() => 'ready', (error: Error & { code: string }) => error.code)
          loads.push(loading)
          await Promise.race([opened, loading])
        }
        const outcomes = await Promise.all(loads)
        const snapshot = controls.getSnapshot()
        controls.dispose()
        await player.dispose()
        // Video releases the last open handle asynchronously after disposal.
        await new Promise(resolve => setTimeout(resolve, 0))
        siblingControls.refresh()
        const siblingState = siblingControls.getSnapshot()
        return {
          outcomes, errors, urls, revoked, state: snapshot.state, current: snapshot.sourceUrl,
          stillPlaying: siblingState.state === 'playing' && !siblingState.isPaused && siblingState.sourceUrl === siblingUrl,
        }
      } finally {
        URL.revokeObjectURL = revoke
        controls.dispose()
        siblingControls.dispose()
        await player.dispose()
        await sibling.dispose()
        URL.revokeObjectURL(siblingUrl)
      }
    }, kind)
    expect(changes.stillPlaying).toBe(true)
    expect(changes.errors).toEqual([])
    expect(changes.outcomes).toEqual([...Array(24).fill('LOAD_ABORTED'), 'ready'])
    expect(changes.state).toBe('ready')
    expect(changes.current).toBe(changes.urls.at(-1))
    expect(new Set(changes.urls).size).toBe(25)
    expect(changes.revoked.sort()).toEqual(changes.urls.sort())
    expect(await page.pageErrors()).toEqual([])
  })

  test(`a live ${kind} controller releases previously played sources before disposal`, async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Forced garbage collection requires Chromium CDP')
    await openClip(page, kind)
    const session = await page.context().newCDPSession(page)
    const playback = await page.evaluateHandle(async (kind) => {
      const controlsEntry = '/controller/gplayer/index.js'
      const engineEntry = `/controller/g${kind}/index.js`
      const { PlayerController } = await import(controlsEntry) as typeof import('../../packages/gplayer/src/index')
      const sdk = kind === 'audio'
        ? await import(engineEntry) as typeof import('../../packages/gaudio/src/index')
        : await import(engineEntry) as typeof import('../../packages/gvideo/src/index')
      const Source = 'BlobAudioSource' in sdk ? sdk.BlobAudioSource : sdk.BlobVideoSource
      const player = 'AudioPlayer' in sdk ? new sdk.AudioPlayer({ muted: true }) : new sdk.VideoPlayer({ muted: true })
      const controls = new PlayerController<InstanceType<typeof Source>, never>(player)
      const clip = await (await fetch('/controller/clip')).blob()
      const sources: WeakRef<object>[] = []
      const errors: string[] = []
      controls.subscribe(({ error }) => { if (error) errors.push(error.code) })
      // AI modified: keep both the controller and the engine alive while replacing fully started sources.
      for (let cycle = 0; cycle < 25; cycle++) {
        const source = new Source(clip)
        sources.push(new WeakRef(source))
        controls.setSource(source)
        await controls.play()
        controls.pause()
      }
      return { player, controls, sources, errors }
    }, kind)
    try {
      await expect.poll(async () => {
        await session.send('HeapProfiler.collectGarbage')
        return playback.evaluate(({ sources }) => sources.flatMap((source, index) => source.deref() ? [index] : []))
      }).toEqual([24])
      const resumed = await playback.evaluate(async ({ player, controls, errors }) => {
        const paused = controls.getSnapshot().isPaused && player.isPaused()
        await controls.togglePlay()
        return { paused, state: controls.getSnapshot().state, errors }
      })
      expect(resumed).toEqual({ paused: true, state: 'playing', errors: [] })
      expect(await page.pageErrors()).toEqual([])
    } finally {
      await playback.evaluate(async ({ player, controls }) => {
        controls.dispose()
        await player.dispose()
      })
      await playback.dispose()
      await session.detach()
    }
  })

  test(`controller retries ${kind} from the error notification after HTTP 503`, async ({ page }) => {
    await openClip(page, kind)
    // AI modified: only the first attempt fails. The subscriber must be able to replay the same URL.
    await page.route('**/controller/clip', route => route.fulfill({ status: 503, body: '' }), { times: 1 })
    const playback = await page.evaluate(async (kind) => {
      const controlsEntry = '/controller/gplayer/index.js'
      const engineEntry = `/controller/g${kind}/index.js`
      const { PlayerController } = await import(controlsEntry) as typeof import('../../packages/gplayer/src/index')
      const player = kind === 'audio'
        ? new (await import(engineEntry) as typeof import('../../packages/gaudio/src/index')).AudioPlayer({ muted: true })
        : new (await import(engineEntry) as typeof import('../../packages/gvideo/src/index')).VideoPlayer({ muted: true })
      const controls = new PlayerController<string, { source: string }>(player)
      let retry: Promise<void> | undefined
      let failure: Error | undefined
      controls.subscribe(({ error }) => {
        if (!error || failure) return
        failure = error
        retry = controls.togglePlay()
      })
      try {
        controls.setSource('/controller/clip')
        const rejected = await controls.play().catch((error: unknown) => error)
        await retry
        const snapshot = controls.getSnapshot()
        return {
          sameError: !!failure && failure === rejected,
          state: snapshot.state,
          isPaused: snapshot.isPaused,
          cleared: !snapshot.error && !controls.getPlaybackDiagnostics()?.lastErrorCode,
        }
      } finally {
        controls.dispose()
        await player.dispose()
      }
    }, kind)
    expect(playback).toEqual({ sameError: true, state: 'playing', isPaused: false, cleared: true })
  })

  test(`controller follows ${kind} fallback and only reports the final failure`, async ({ page }) => {
    await openClip(page, kind)
    const recovery = await page.evaluate(async (kind) => {
      const controlsEntry = '/controller/gplayer/index.js'
      const engineEntry = `/controller/g${kind}/index.js`
      const { PlayerController } = await import(controlsEntry) as typeof import('../../packages/gplayer/src/index')
      const element = document.createElement(kind)
      async function createPlayer() {
        if (element instanceof HTMLVideoElement) {
          const { VideoPlayer } = await import(engineEntry) as typeof import('../../packages/gvideo/src/index')
          return new VideoPlayer({ muted: true, element })
        }
        const { AudioPlayer, MediaElementAudioEngine } = await import(engineEntry) as typeof import('../../packages/gaudio/src/index')
        return new AudioPlayer({ muted: true }, new MediaElementAudioEngine(element))
      }
      const player = await createPlayer()
      const clip = await (await fetch('/controller/clip')).blob()
      const primary = URL.createObjectURL(clip)
      const backup = URL.createObjectURL(clip)
      const target: PlaybackTarget<string, { source: string, fallbackSources: string[] }> = player
      const controls = new PlayerController(target)
      const errors: string[] = []
      // AI modified: a synchronous UI refresh must not expose a failure before its cause arrives.
      target.on('statechange', () => controls.refresh())
      try {
        controls.setPlaylist([{ source: primary, fallbackSources: [backup] }])
        await controls.load()
        await controls.seekToProgress(0.25)
        await controls.play()
        const position = element.currentTime
        const resumed = new Promise<void>((resolve, reject) => {
          controls.subscribe((snapshot) => {
            if (snapshot.state === 'error') {
              errors.push(snapshot.error?.code ?? 'missing')
              reject(snapshot.error)
            }
            if (snapshot.sourceUrl === backup && snapshot.state === 'playing') resolve()
          })
        })
        // AI modified: inject the failure only. Both native elements must actually load, seek and resume the backup.
        element.dispatchEvent(new Event('error'))
        await resumed
        const snapshot = controls.getSnapshot()
        const diagnostics = controls.getPlaybackDiagnostics()
        const recoveredTime = element.currentTime
        const paused = element.paused
        const recoveredErrors = errors.length
        // AI modified: a second failure exhausts the chain. Deliver the SDK error once, then clear it on replacement.
        let original: Error | undefined
        target.on('error', (error) => {
          original = error
        })
        element.dispatchEvent(new Event('error'))
        const failed = controls.getSnapshot()
        controls.setSource(primary)
        const replacement = controls.getSnapshot()
        return {
          diagnostics, position, recoveredTime, index: snapshot.playlistIndex, paused, recoveredErrors,
          errorCount: errors.length, failedState: failed.state,
          sameError: original !== undefined && failed.error === original,
          cleared: replacement.state === 'idle' && replacement.error === undefined && replacement.sourceUrl === primary,
        }
      } finally {
        controls.dispose()
        await player.dispose()
        URL.revokeObjectURL(primary)
        URL.revokeObjectURL(backup)
      }
    }, kind)
    expect(recovery.diagnostics?.fallbacks).toMatchObject([{ fromIndex: 0, toIndex: 1, errorCode: recovery.diagnostics?.lastErrorCode }])
    expect(JSON.stringify(recovery.diagnostics)).not.toContain('blob:')
    expect(recovery.recoveredErrors).toBe(0)
    expect(recovery.errorCount).toBe(1)
    expect(recovery.failedState).toBe('error')
    expect(recovery.sameError).toBe(true)
    expect(recovery.cleared).toBe(true)
    expect(recovery.index).toBe(0)
    expect(recovery.paused).toBe(false)
    expect(recovery.position).toBeGreaterThan(0)
    expect(recovery.recoveredTime).toBeGreaterThanOrEqual(recovery.position - 0.1)
  })
}

test('retaining cleanup functions releases disposed subscribers and frame observers', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Forced garbage collection requires Chromium CDP')
  await page.goto('/')
  const session = await page.context().newCDPSession(page)
  const probe = await page.evaluateHandle(async () => {
    const audioEntry = '/controller/gaudio/index.js'
    const videoEntry = '/controller/gvideo/index.js'
    const controlsEntry = '/controller/gplayer/index.js'
    const { AudioPlayer } = await import(audioEntry) as typeof import('../../packages/gaudio/src/index')
    const { VideoPlayer } = await import(videoEntry) as typeof import('../../packages/gvideo/src/index')
    const { PlayerController } = await import(controlsEntry) as typeof import('../../packages/gplayer/src/index')
    // AI modified: simulate a host retaining its cleanup list across unmounts.
    const cleanups: Array<() => void> = []
    const watched = new Map<string, WeakRef<object>>()
    for (const player of [new AudioPlayer(), new VideoPlayer()]) {
      const kind = player instanceof VideoPlayer ? 'video' : 'audio'
      const target: PlaybackTarget<string, { source: string }> = player
      const controller = new PlayerController(target)
      const onTime = () => {}
      const onChange = () => {}
      watched.set(`${kind} player`, new WeakRef(player))
      watched.set(`${kind} controller`, new WeakRef(controller))
      watched.set(`${kind} subscriber`, new WeakRef(onChange))
      watched.set(`${kind} event`, new WeakRef(onTime))
      cleanups.push(controller.subscribe(onChange), target.on('timeupdate', onTime))
      if (player instanceof VideoPlayer) {
        const onFrame = () => {}
        watched.set('frame observer', new WeakRef(onFrame))
        cleanups.push(player.observeFrames(onFrame))
        const element = player.getVideoElement()
        if (element) watched.set('video element', new WeakRef(element))
      }
      controller.dispose()
      await player.dispose()
    }
    return { cleanups, watched }
  })
  try {
    await expect.poll(async () => {
      await session.send('HeapProfiler.collectGarbage')
      return probe.evaluate(({ watched }) => [...watched].filter(([, ref]) => ref.deref()).map(([name]) => name))
    }).toEqual([])
    await probe.evaluate(({ cleanups }) => cleanups.forEach(cleanup => cleanup()))
  } finally {
    await probe.dispose()
    await session.detach()
  }
})

test('stalled engine operations release disposed players even when the vendor keeps the promises', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Forced garbage collection requires Chromium CDP')
  await page.goto('/')
  const session = await page.context().newCDPSession(page)
  const probe = await page.evaluateHandle(async () => {
    const audioEntry = '/controller/gaudio/index.js'
    const videoEntry = '/controller/gvideo/index.js'
    const controlsEntry = '/controller/gplayer/index.js'
    const { AudioPlayer, MediaElementAudioEngine } = await import(audioEntry) as typeof import('../../packages/gaudio/src/index')
    const { VideoPlayer, MediaElementVideoEngine } = await import(videoEntry) as typeof import('../../packages/gvideo/src/index')
    const { PlayerController } = await import(controlsEntry) as typeof import('../../packages/gplayer/src/index')
    // AI modified: keep vendor promises reachable across disposal, including plays already interrupted by a control.
    const failures: Array<(error: Error) => void> = []
    const watched = new Map<string, WeakRef<object>>()
    const stall = () => new Promise<void>((_, reject) => failures.push(reject))
    for (const command of ['pause', 'stop', 'replace', 'dispose', 'load', 'seek', 'quality']) {
      for (const engine of [new MediaElementAudioEngine(), new MediaElementVideoEngine()]) {
        engine.load = command === 'load' ? stall : async () => {}
        engine.play = stall
        engine.seek = stall
        Object.assign(engine, { setAdaptiveQuality: stall })
        const player = engine instanceof MediaElementAudioEngine ? new AudioPlayer({}, engine) : new VideoPlayer({}, engine)
        const name = (player instanceof AudioPlayer ? 'audio ' : 'video ') + command
        const controls = new PlayerController<string, { source: string }>(player)
        controls.setSource('/primary')
        if (command !== 'load') await controls.load()
        const pending = command === 'load' ? controls.load()
          : command === 'seek' ? controls.seek(1)
            : command === 'quality' ? controls.setAdaptiveQuality('auto') : controls.play()
        const settled = pending.catch((error: unknown) => error)
        await Promise.resolve()
        if (command === 'replace') controls.setSource('/next')
        if (command === 'pause' || command === 'stop') controls[command]()
        controls.dispose()
        await player.dispose()
        await settled
        watched.set(name, new WeakRef(player))
        watched.set(name + ' controller', new WeakRef(controls))
      }
    }
    return { watched, failures }
  })
  try {
    expect(await probe.evaluate(({ failures }) => failures.length)).toBe(14)
    await expect.poll(async () => {
      await session.send('HeapProfiler.collectGarbage')
      return probe.evaluate(({ watched }) => [...watched].filter(([, ref]) => ref.deref()).map(([name]) => name))
    }, { timeout: 3000 }).toEqual([])
    await probe.evaluate(async ({ failures }) => {
      failures.forEach(reject => reject(new Error('Late engine rejection')))
      await new Promise(resolve => setTimeout(resolve, 0))
    })
    expect(await page.pageErrors()).toEqual([])
  } finally {
    await probe.dispose()
    await session.detach()
  }
})

test('system controls follow confirmed playback and restore the previous player', async ({ page }) => {
  await page.route('**/controller/video', route => route.fulfill({
    path: fileURLToPath(new URL('./fixtures/color-change.webm', import.meta.url)),
    contentType: 'video/webm',
  }))
  await page.goto('/')
  test.skip(!await page.evaluate(() => !!navigator.mediaSession && typeof MediaMetadata === 'function'), 'Browser has no Media Session metadata')

  const owners = await page.evaluate(async () => {
    const audioEntry = '/controller/gaudio/index.js'
    const videoEntry = '/controller/gvideo/index.js'
    const controlsEntry = '/controller/gplayer/index.js'
    const { AudioPlayer } = await import(audioEntry) as typeof import('../../packages/gaudio/src/index')
    const { VideoPlayer } = await import(videoEntry) as typeof import('../../packages/gvideo/src/index')
    const { PlayerController } = await import(controlsEntry) as typeof import('../../packages/gplayer/src/index')
    const title = () => navigator.mediaSession.metadata?.title
    const audio = new AudioPlayer({ mediaSession: { metadata: { title: 'Song' } } })
    audio.activateMediaSession()
    const video = new VideoPlayer({ muted: true, mediaSession: { metadata: { title: 'Film' } } })
    const controls = new PlayerController(video)
    const url = URL.createObjectURL(await (await fetch('/controller/video')).blob())
    try {
      controls.setSource(url)
      await controls.load()
      const ready = title()
      const playing = new Promise<void>(resolve => video.once('playing', () => resolve()))
      await Promise.all([playing, controls.play()])
      const started = title()
      audio.activateMediaSession()
      const activated = title()
      controls.dispose()
      await audio.dispose()
      const restored = title()
      video.dispose()
      return { ready, started, activated, restored, cleared: navigator.mediaSession.metadata === null }
    } finally {
      controls.dispose()
      await audio.dispose()
      video.dispose()
      URL.revokeObjectURL(url)
    }
  })
  expect(owners).toEqual({ ready: 'Song', started: 'Film', activated: 'Song', restored: 'Film', cleared: true })
})
