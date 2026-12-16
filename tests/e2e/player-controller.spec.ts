import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'

for (const kind of ['audio', 'video'] as const) {
  test(`headless controller drives the built ${kind} player`, async ({ page }) => {
    // AI modified: load the built modules directly so no framework or workspace alias can supply an engine.
    await page.route(/\/controller\/(gaudio|gvideo|gplayer)\/[\w.-]+\.js$/, route => {
      const [, , pkg, filename] = new URL(route.request().url()).pathname.split('/')
      const path = fileURLToPath(new URL(`../../packages/${pkg}/dist/${filename}`, import.meta.url))
      return route.fulfill({ path, contentType: 'text/javascript' })
    })
    const fixture = kind === 'audio'
      ? '../../apps/gaudio-docs/public/audio/mp3/signal-bloom.mp3'
      : './fixtures/color-change.webm'
    await page.route('**/controller/clip', route => route.fulfill({
      path: fileURLToPath(new URL(fixture, import.meta.url)),
      contentType: kind === 'audio' ? 'audio/mpeg' : 'video/webm',
    }))
    await page.goto('/')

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
        await controls.load()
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
        controls.pause()
        const isPaused = controls.getSnapshot().isPaused
        await controls.next({ autoplay: false })
        const index = controls.getSnapshot().playlistIndex
        controls.dispose()
        const lastUpdate = states.length
        await player.previous()
        return { progress, green, isPaused, index, states, lastUpdate, playerIndex: player.getPlaylistIndex() }
      } finally {
        controls.dispose()
        await player.dispose()
        URL.revokeObjectURL(url)
      }
    }, kind)

    expect(playback.progress).toBeCloseTo(0.75, 1)
    if (kind === 'video') expect(playback.green).toBeGreaterThan(200)
    expect(playback.isPaused).toBe(true)
    expect(playback.index).toBe(1)
    expect(playback.states).toEqual(expect.arrayContaining(['idle', 'loading', 'ready', 'playing']))
    expect(playback.states).toHaveLength(playback.lastUpdate)
    expect(playback.playerIndex).toBe(0)
  })
}
