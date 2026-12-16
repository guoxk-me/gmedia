import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const packageRoot = resolve(import.meta.dirname, '..')
const publicExports = [
  'AdaptivePlaybackPreset', 'BlobVideoSource', 'EventEmitter', 'GVideoError',
  'HttpVideoSource', 'MediaElementVideoEngine', 'VideoFrameRenderer', 'VideoPlayer',
]

describe('published root entry', () => {
  it('runs without either optional streaming SDK installed', () => {
    // AI modified: isolate the distribution so workspace dev dependencies cannot hide a root import of an SDK.
    const consumer = mkdtempSync(resolve(tmpdir(), 'gvideo-isolation-'))
    try {
      cpSync(resolve(packageRoot, 'dist'), resolve(consumer, 'dist'), { recursive: true })
      cpSync(resolve(packageRoot, 'package.json'), resolve(consumer, 'package.json'))
      for (const [mode, statement] of [
        ['module', "import { VideoPlayer } from '@guoxk/gvideo'; import { generateThumbnails } from '@guoxk/gvideo/thumbnails'"],
        ['commonjs', "const { VideoPlayer } = require('@guoxk/gvideo'); const { generateThumbnails } = require('@guoxk/gvideo/thumbnails')"],
      ]) {
        execFileSync(process.execPath, ['--input-type', mode, '--eval', statement + '; new VideoPlayer().dispose(); generateThumbnails("", [])'], { cwd: consumer })
      }
    } finally {
      rmSync(consumer, { recursive: true, force: true })
    }
  })

  it.each([['hls', 'createHlsAdapter', 'hls.js'], ['dash', 'createDashAdapter', 'dashjs']])(
    'provides the %s adapter through both package conditions', (protocol, factory, sdk) => {
      const manifest = JSON.parse(readFileSync(resolve(packageRoot, 'package.json'), 'utf8'))
      expect(manifest.peerDependenciesMeta[sdk]).toEqual({ optional: true })
      expect(manifest.peerDependencies[sdk]).toBeTruthy()
      for (const [mode, statement] of [
        ['module', `import { ${factory} } from '@guoxk/gvideo/${protocol}'`],
        ['commonjs', `const { ${factory} } = require('@guoxk/gvideo/${protocol}')`],
      ]) {
        const output = execFileSync(process.execPath, ['--input-type', mode, '--eval', statement + `; console.log(${factory}().protocol)`], { cwd: packageRoot })
        expect(output.toString().trim()).toBe(protocol)
      }
      for (const ext of ['d.ts', 'd.cts']) expect(existsSync(resolve(packageRoot, 'dist', protocol + '.' + ext))).toBe(true)
    },
  )
  it.each([
    ['module', "import * as video from '@guoxk/gvideo'"],
    ['commonjs', "const video = require('@guoxk/gvideo')"],
  ])('loads the %s entry without a browser', (mode, loadPackage) => {
    // AI modified: Node resolves the built package directly, outside Vitest's source loader.
    const output = execFileSync(process.execPath, [
      '--input-type', mode, '--eval', loadPackage + '\nconsole.log(JSON.stringify(Object.keys(video)))',
    ], { cwd: packageRoot, encoding: 'utf8' })
    const exports: unknown = JSON.parse(output)
    expect(exports).toEqual(expect.arrayContaining(publicExports))
    expect(exports).not.toContain('GVideoController')
    expect(exports).not.toContain('generateThumbnails')
  })

  it.each(['index.js', 'index.cjs', 'index.d.ts', 'index.d.cts', 'thumbnails.js', 'thumbnails.cjs', 'thumbnails.d.ts', 'thumbnails.d.cts'])('ships %s with a source map', (file) => {
    expect(existsSync(resolve(packageRoot, 'dist', file))).toBe(true)
    expect(existsSync(resolve(packageRoot, 'dist', file + '.map'))).toBe(true)
  })
})
