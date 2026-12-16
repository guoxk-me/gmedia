import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AdaptivePlaybackPreset } from './index'
import { FakeAudioElement } from './test-support/fake-media'

const projectRoot = resolve(import.meta.dirname, '..')

describe('package exports', () => {
  it('loads URLs and closes replaced sources through the SSR-safe lite entry', async () => {
    const { LiteAudioPlayer } = await import('./lite')
    const audio = new FakeAudioElement()
    audio.load = () => audio.dispatchEvent(new Event('loadedmetadata'))
    const player = new LiteAudioPlayer(audio as unknown as HTMLAudioElement)
    const closed: string[] = []
    const firstUrl = 'https://example.com/first.mp3'
    const nextUrl = 'https://example.com/next.mp3'
    // AI modified: URL convenience must preserve ownership of caller-provided sources.
    await player.load({
      kind: 'url',
      open: async () => ({ url: firstUrl }),
      close: async () => { closed.push(firstUrl) },
    })
    expect(audio.src).toBe(firstUrl)
    await player.load(nextUrl, { crossOrigin: 'anonymous' })
    expect(closed).toEqual([firstUrl])
    expect(audio.src).toBe(nextUrl)
    expect(audio.crossOrigin).toBe('anonymous')
    await player.dispose()
    expect(audio.src).toBe('')
    await expect(player.load(firstUrl)).rejects.toMatchObject({ code: 'ENGINE_ERROR' })
  })

  it('exports adaptive playback presets from the root entry', () => {
    expect(AdaptivePlaybackPreset).toEqual({
      FastStart: 'fast-start',
      Balanced: 'balanced',
      Stable: 'stable',
    })
  })

  it('imports the DASH entry point without browser globals', async () => {
    const { createDashAdapter } = await import('./adapters/dash')
    const dashAdapter = createDashAdapter()

    expect(dashAdapter.protocol).toBe('dash')
    expect(dashAdapter.isSupported()).toBe(false)
  })

  it('imports the HLS entry point without browser globals', async () => {
    const { createHlsAdapter } = await import('./adapters/hls')
    const hlsAdapter = createHlsAdapter()

    expect(hlsAdapter.protocol).toBe('hls')
    expect(hlsAdapter.isSupported()).toBe(false)
  })

  it('publishes isolated HLS and DASH entry points with optional peers', async () => {
    const [packageJsonText, tsdownConfig, rootEntry, hlsEntry, hlsEngine] = await Promise.all([
      readFile(resolve(projectRoot, 'package.json'), 'utf8'),
      readFile(resolve(projectRoot, 'tsdown.config.ts'), 'utf8'),
      readFile(resolve(projectRoot, 'src/index.ts'), 'utf8'),
      readFile(resolve(projectRoot, 'src/adapters/hls/index.ts'), 'utf8'),
      readFile(resolve(projectRoot, 'src/adapters/hls/hls-audio-engine.ts'), 'utf8'),
    ])
    const packageJson = JSON.parse(packageJsonText) as {
      devDependencies: Record<string, string>
      exports: Record<string, unknown>
      peerDependencies: Record<string, string>
      peerDependenciesMeta: Record<string, { optional?: boolean }>
    }

    expect(packageJson.exports).toHaveProperty('./hls')
    expect(packageJson.exports).toHaveProperty('./dash')
    // AI modified: hls.js 1.7 publishes types that are not compatible with the supported consumer matrix.
    expect(packageJson.peerDependencies['hls.js']).toBe('>=1.6.16 <1.7.0')
    // AI modified: verify the version actually installed from the shared catalog.
    expect(packageJson.devDependencies['hls.js']).toBe('catalog:')
    const hlsManifest = JSON.parse(await readFile(resolve(projectRoot, 'node_modules/hls.js/package.json'), 'utf8')) as { version: string }
    expect(hlsManifest.version).toMatch(/^1\.6\.\d+$/)
    expect(Number(hlsManifest.version.split('.')[2])).toBeGreaterThanOrEqual(19)
    expect(packageJson.peerDependencies.dashjs).toMatch(/^\^5\./)
    expect(packageJson.peerDependenciesMeta['hls.js']?.optional).toBe(true)
    expect(packageJson.peerDependenciesMeta.dashjs?.optional).toBe(true)
    expect(tsdownConfig).toContain('hls: \'src/adapters/hls/index.ts\'')
    expect(tsdownConfig).toContain('dash: \'src/adapters/dash/index.ts\'')
    expect(rootEntry).not.toContain('from \'hls.js\'')
    expect(rootEntry).not.toContain('from \'dashjs\'')
    expect(hlsEntry).toContain('import(\'hls.js\')')
    expect(hlsEntry).not.toContain('import Hls from \'hls.js\'')
    expect(hlsEngine).not.toContain('import { ErrorTypes, Events } from \'hls.js\'')
  })
})
