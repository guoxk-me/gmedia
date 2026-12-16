import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import process from 'node:process'

// AI modified: run from an isolated npm install so workspace aliases cannot hide missing exports.
const require = createRequire(import.meta.url)
async function verifyPlayerConsumer(packageName) {
  if (packageName === 'media-core') {
    // AI modified: pnpm must replace the workspace TypeScript entry with compiled ESM.
    const core = await import('@guoxk/media-core')
    assert.ok(import.meta.resolve('@guoxk/media-core').endsWith('/dist/index.js'))
    assert.equal(core.mediaElementErrorCode(2), 'NETWORK_ERROR')
    assert.equal(core.reachedMediaTime(12, 12.5), false)
    assert.ok(readFileSync(new URL('./index.d.ts', import.meta.resolve('@guoxk/media-core'))).length > 0)
  }
  else if (packageName === 'gplayer') {
    // AI modified: a headless install must load without the browser, Vue or either playback SDK.
    const controller = await import('@guoxk/gplayer')
    assert.deepEqual(Object.keys(controller), ['PlayerController'])
    assert.equal(typeof controller.PlayerController, 'function')
    const root = new URL('../', import.meta.resolve('@guoxk/gplayer'))
    const manifest = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'))
    assert.equal(manifest.name, '@guoxk/gplayer')
    assert.ok(!manifest.private)
    for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies'])
      assert.deepEqual(Object.keys(manifest[field] ?? {}), [])
    for (const file of ['LICENSE', 'README.md', 'CHANGELOG.md', manifest.types])
      assert.ok(readFileSync(new URL(file, root)).length > 0)
  }
  else if (packageName === 'gvideo') {
    for (const entry of [await import('@guoxk/gvideo'), require('@guoxk/gvideo')]) {
      assert.equal(typeof entry.VideoPlayer, 'function')
      new entry.VideoPlayer().dispose()
    }
    for (const entry of [await import('@guoxk/gvideo/thumbnails'), require('@guoxk/gvideo/thumbnails')]) {
      assert.equal(typeof entry.generateThumbnails, 'function')
    }
  }
  else if (packageName === 'gplayer-vue') {
    for (const entry of [await import('@guoxk/gplayer-vue'), require('@guoxk/gplayer-vue')]) {
      assert.ok(entry.GVideo)
      assert.equal(entry.GVideo, entry.GPlayer)
      assert.equal(typeof entry.default.install, 'function')
    }
    assert.ok(readFileSync(require.resolve('@guoxk/gplayer-vue/style.css')).length > 0)
  }
  else {
    throw new Error('Expected media-core, gplayer, gvideo or gplayer-vue')
  }
}

verifyPlayerConsumer(process.argv[2]).catch((error) => {
  console.error(error)
  process.exitCode = 1
})
