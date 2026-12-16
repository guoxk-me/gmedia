import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import process from 'node:process'

// AI modified: run from an isolated npm install so workspace aliases cannot hide missing exports.
const require = createRequire(import.meta.url)
async function verifyVideoConsumer(packageName) {
  if (packageName === 'gvideo') {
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
    throw new Error('Expected gvideo or gplayer-vue')
  }
}

verifyVideoConsumer(process.argv[2]).catch((error) => {
  console.error(error)
  process.exitCode = 1
})
