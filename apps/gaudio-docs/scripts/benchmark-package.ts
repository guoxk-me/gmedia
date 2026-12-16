import type { AudioEngine } from '@guoxk/gaudio'
import type { Browser } from '@playwright/test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFile, cp, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import process from 'node:process'
import { gzipSync } from 'node:zlib'
import { chromium } from '@playwright/test'
import { build, preview } from 'vite'
import { checkContinuousPlayback, checkPlaybackStability } from './check-playback-stability.ts'

const docsRoot = resolve(import.meta.dirname, '..')
const archiveLimit = 250_000
const sampleCount = 7
const slowNetwork = { urlPattern: '', latency: 300, downloadThroughput: 32_000, uploadThroughput: 16_000 }
const peers = ['hls.js', 'dashjs']
const scenarios = [
  { name: 'Native MP3', entry: '', file: 'mp3/signal-bloom.mp3', peer: '', limit: 0 },
  { name: 'Lite MP3', entry: 'lite', file: 'mp3/signal-bloom.mp3', peer: '', limit: 10_000 },
  { name: 'Core MP3', entry: 'core', file: 'mp3/signal-bloom.mp3', peer: '', limit: 16_000 },
  { name: 'Both adapters MP3', entry: 'adaptive', file: 'mp3/signal-bloom.mp3', peer: '', limit: 26_000 },
  { name: 'HLS', entry: 'adaptive', file: 'hls/signal-bloom.m3u8', peer: 'hls.js', limit: 195_000 },
  { name: 'DASH', entry: 'adaptive', file: 'dash/signal-bloom.mpd', peer: 'dashjs', limit: 285_000 },
]
type Scenario = typeof scenarios[number]
type PlayerModule = typeof import('@guoxk/gaudio') & typeof import('@guoxk/gaudio/hls') & typeof import('@guoxk/gaudio/dash')
interface ScriptChunk {
  bytes: number
  peers: string[]
}

// AI modified: use the same packed artifact as release verification, isolated from workspace links.
async function prepareConsumer(root: string, archive?: string) {
  if (!archive) {
    execFileSync('pnpm', ['--filter', '@guoxk/gaudio', 'pack', '--pack-destination', root], { cwd: docsRoot })
    const archives = (await readdir(root)).filter(file => file.endsWith('.tgz'))
    assert.equal(archives.length, 1, 'Expected one gaudio archive')
    archive = resolve(root, archives[0])
  }
  const packageRoot = resolve(root, 'node_modules/@guoxk/gaudio')
  await mkdir(packageRoot, { recursive: true })
  execFileSync('tar', ['-xzf', archive, '--strip-components=1', '-C', packageRoot])
  // AI modified: check the packed files too, since npm exclusions can leave dangling map references.
  const dist = resolve(packageRoot, 'dist')
  const files = new Set(await readdir(dist, { recursive: true }))
  for (const file of files) {
    assert(!/\.[cm]?js\.map$/.test(file), `Unexpected runtime map: ${file}`)
    if (/\.[cm]?js$/.test(file))
      assert.doesNotMatch(await readFile(resolve(dist, file), 'utf8'), /^\/\/# sourceMappingURL=/m, file)
    if (/\.d\.[cm]?ts$/.test(file))
      assert(files.has(`${file}.map`), `Missing declaration map for ${file}`)
  }
  return (await stat(archive)).size
}

async function bundlePlayers(root: string) {
  const scripts = new Map<string, ScriptChunk>()
  // AI modified: build native consumers without optional peers before testing the adapter bundle.
  const entries = {
    lite: 'export { LiteAudioPlayer } from "@guoxk/gaudio/lite"',
    core: 'export { AudioPlayer } from "@guoxk/gaudio"',
    adaptive: `export { AudioPlayer } from "@guoxk/gaudio"
      export { createHlsAdapter } from "@guoxk/gaudio/hls"
      export { createDashAdapter } from "@guoxk/gaudio/dash"`,
  }
  for (const [entry, imports] of Object.entries(entries)) {
    if (entry === 'adaptive') {
      for (const peer of peers)
        await symlink(resolve(docsRoot, 'node_modules', peer), resolve(root, 'node_modules', peer), 'junction')
    }
    const input = resolve(root, 'player.js')
    await writeFile(input, imports)
    await build({
      root,
      configFile: false,
      publicDir: false,
      base: './',
      logLevel: 'error',
      build: {
        outDir: `dist/${entry}`,
        minify: true,
        rolldownOptions: {
          input,
          preserveEntrySignatures: 'strict',
          output: { entryFileNames: 'player.js' },
        },
      },
      plugins: [{
        name: 'measure-player-chunks',
        writeBundle(_, bundle) {
          for (const chunk of Object.values(bundle)) {
            if (chunk.type !== 'chunk')
              continue
            const requestedPeers = peers.filter(peer =>
              chunk.moduleIds.some(id => id.includes(`/node_modules/${peer}/`)))
            scripts.set(`/${entry}/${chunk.fileName}`, {
              bytes: gzipSync(chunk.code, { level: 9 }).length,
              peers: requestedPeers,
            })
          }
        },
      }],
    })
  }
  await writeFile(resolve(root, 'dist/index.html'), '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="data:,">')
  await cp(resolve(docsRoot, 'public/audio'), resolve(root, 'dist/audio'), { recursive: true })
  return scripts
}

async function measurePlayback(browser: Browser, origin: string, scenario: Scenario, scripts: Map<string, ScriptChunk>, isThrottled = false) {
  const page = await browser.newPage()
  const requested = new Set<string>()
  page.on('request', (request) => {
    if (request.resourceType() === 'script')
      requested.add(new URL(request.url()).pathname)
  })
  try {
    await page.goto(origin)
    // AI modified: throttle both module and media requests after the blank consumer page loads.
    if (isThrottled) {
      const session = await page.context().newCDPSession(page)
      await session.send('Network.emulateNetworkConditionsByRule', { matchedNetworkConditions: [slowNetwork] })
    }
    const elapsed = await page.evaluate(async ({ entry, file }) => {
      const start = performance.now()
      const source = `/audio/${file}`
      const playback = async () => {
        if (!entry) {
          const audio = new Audio()
          const playing = new Promise<number>(resolvePlaying =>
            audio.addEventListener('playing', () => resolvePlaying(performance.now() - start), { once: true }))
          audio.src = source
          await audio.play()
          return playing
        }
        // AI modified: measure both public APIs from import through the same playing event.
        const moduleUrl = `/${entry}/player.js`
        const play = async (player: Pick<AudioEngine, 'on' | 'play' | 'dispose'>, load: () => Promise<void>) => {
          const playing = new Promise<number>(resolvePlaying =>
            player.on('playing', () => resolvePlaying(performance.now() - start)))
          await load()
          await player.play()
          const elapsed = await playing
          await player.dispose()
          return elapsed
        }
        if (entry === 'lite') {
          const { LiteAudioPlayer }: typeof import('@guoxk/gaudio/lite') = await import(moduleUrl)
          const player = new LiteAudioPlayer()
          player.setPreload('auto')
          return play(player, () => player.load(source))
        }
        const api: PlayerModule = await import(moduleUrl)
        const adapters = entry === 'adaptive'
          ? [api.createHlsAdapter({ playbackStrategy: 'hls-only' }), api.createDashAdapter()]
          : []
        const player = new api.AudioPlayer({ source, preload: 'auto', adapters })
        return play(player, () => player.load())
      }
      return Promise.race([
        playback(),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`Playback timed out for ${file}`)), 10_000)),
      ])
    }, scenario)

    const chunks = Array.from(requested, (url) => {
      const chunk = scripts.get(url)
      assert(chunk, `Unmeasured script requested: ${url}`)
      return chunk
    })
    // AI modified: a small bundle must not pass by silently dropping an adapter or preloading an unused peer.
    assert.equal(chunks.length > 0, Boolean(scenario.entry))
    assert.deepEqual(new Set(chunks.flatMap(chunk => chunk.peers)), new Set(scenario.peer ? [scenario.peer] : []), scenario.name)
    return { elapsed, bytes: chunks.reduce((sum, chunk) => sum + chunk.bytes, 0) }
  }
  finally {
    await page.close()
  }
}

async function reportMeasurements(report: string) {
  process.stdout.write(report)
  if (process.env.GITHUB_STEP_SUMMARY)
    await appendFile(process.env.GITHUB_STEP_SUMMARY, report)
}

async function checkPlayback(browser: Browser, origin: string, scripts: Map<string, ScriptChunk>, archiveBytes: number) {
  const rows = []
  for (const scenario of scenarios) {
    // AI modified: discard a warm-up and measure fresh pages to avoid reusing the module cache.
    await measurePlayback(browser, origin, scenario, scripts)
    const samples = []
    for (let attempt = 0; attempt < sampleCount; attempt++)
      samples.push(await measurePlayback(browser, origin, scenario, scripts))

    const medianMs = samples.map(sample => sample.elapsed).sort((a, b) => a - b)[Math.floor(sampleCount / 2)]
    const bytes = Math.max(...samples.map(sample => sample.bytes))
    rows.push({ scenario, bytes, medianMs })
  }

  const throttled = []
  for (const scenario of scenarios.filter(({ entry }) => entry === 'lite' || entry === 'core')) {
    const { elapsed } = await measurePlayback(browser, origin, scenario, scripts, true)
    assert(elapsed >= slowNetwork.latency, `Network throttling inactive for ${scenario.name}`)
    throttled.push(`${scenario.name} ${elapsed.toFixed(0)} ms`)
  }

  await reportMeasurements([
    `GAudio package: ${archiveBytes} / ${archiveLimit} bytes. Chromium ${browser.version()}, ${sampleCount} samples per scenario.`,
    '',
    '| Playback | JS gzip bytes | Limit | Median to playing (ms) |',
    '| --- | ---: | ---: | ---: |',
    ...rows.map(({ scenario, bytes, medianMs }) => `| ${scenario.name} | ${bytes} | ${scenario.limit} | ${medianMs.toFixed(2)} |`),
    '',
    `Throttled startup (${slowNetwork.latency} ms latency, ${slowNetwork.downloadThroughput} B/s): ${throttled.join(', ')}.`,
    '',
  ].join('\n'))

  assert(archiveBytes <= archiveLimit, 'Packed gaudio exceeds 250 KB')
  for (const { scenario, bytes } of rows)
    assert(bytes <= scenario.limit, `${scenario.name} exceeds its gzip budget`)

  // AI modified: use the same runner's native playback as a control for scheduling and decoding noise.
  const native = rows.find(row => !row.scenario.entry)
  assert(native)
  for (const row of rows) {
    if (row.scenario.entry === 'core' || row.scenario.entry === 'lite')
      assert(row.medianMs <= native.medianMs * 3 + 50, `${row.scenario.name} startup regressed relative to native playback`)
  }
}

async function benchmark(root: string) {
  assert(process.argv.length <= 3, 'Expected one gaudio archive')
  const archiveBytes = await prepareConsumer(root, process.argv[2])
  const scripts = await bundlePlayers(root)
  const server = await preview({ root, configFile: false, logLevel: 'error', preview: { host: '127.0.0.1', port: 0 } })
  try {
    const origin = server.resolvedUrls?.local[0]
    assert(origin)
    const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] })
    try {
      await checkPlayback(browser, origin, scripts, archiveBytes)
      const stability = await checkPlaybackStability(browser, origin)
      await reportMeasurements(`\n${stability.join('\n\n')}\n`)
      if (process.env.GAUDIO_SOAK_SECONDS) {
        const soak = await checkContinuousPlayback(browser, origin, Number(process.env.GAUDIO_SOAK_SECONDS))
        await reportMeasurements(`\n${soak}\n`)
      }
    }
    finally {
      await browser.close()
    }
  }
  finally {
    await server.close()
  }
}

const root = await mkdtemp(resolve(tmpdir(), 'gaudio-benchmark-'))
try {
  await benchmark(root)
}
finally {
  await rm(root, { recursive: true, force: true })
}
