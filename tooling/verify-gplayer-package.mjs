import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import process from 'node:process'

const root = resolve(import.meta.dirname, '..')
const consumer = mkdtempSync(resolve(tmpdir(), 'gplayer-consumer-'))
const manifest = JSON.parse(readFileSync(resolve(root, 'packages/gplayer/package.json'), 'utf8'))
const compiler = resolve(root, 'node_modules/typescript/bin/tsc')

function pack(name) {
  const archive = resolve(consumer, `${name}.tgz`)
  execFileSync('pnpm', ['--filter', `@guoxk/${name}`, 'pack', '--out', archive], { cwd: root })
  return archive
}

function install(...archives) {
  // AI modified: isolated installs must not fetch an SDK or silently resolve workspace links.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toLowerCase().startsWith('npm_config_')))
  execFileSync('npm', ['install', '--offline', '--ignore-scripts', '--omit=optional', '--no-audit', '--no-fund', ...archives], { cwd: consumer, env, stdio: 'inherit' })
}

function run(...args) {
  execFileSync(process.execPath, args, { cwd: consumer, stdio: 'inherit' })
}

try {
  assert.ok(process.argv.length <= 3, 'Expected at most one controller archive')
  const archive = process.argv[2] ? resolve(process.argv[2]) : pack('gplayer')
  writeFileSync(resolve(consumer, 'package.json'), JSON.stringify({ private: true, type: 'module' }))
  install(archive)
  const installed = resolve(consumer, 'node_modules/@guoxk/gplayer')
  const candidate = JSON.parse(readFileSync(resolve(installed, 'package.json'), 'utf8'))
  assert.equal(candidate.version, manifest.version)
  assert.deepEqual(candidate.publishConfig, { access: 'public', tag: 'next' })
  // AI modified: TypeScript maps point to shipped sources. Reject stale output and missing sources.
  const sources = readdirSync(resolve(installed, 'src'))
  const outputs = readdirSync(resolve(installed, 'dist'))
  assert.ok(sources.every(source => source.endsWith('.ts') && !source.endsWith('.test.ts')))
  assert.deepEqual(outputs.sort(), sources.flatMap(source =>
    ['.js', '.d.ts', '.js.map', '.d.ts.map'].map(extension => source.slice(0, -3) + extension)).sort())
  for (const filename of outputs.filter(name => name.endsWith('.map'))) {
    const sourceMap = JSON.parse(readFileSync(resolve(installed, 'dist', filename), 'utf8'))
    const source = filename.replace(/\.(?:d\.ts|js)\.map$/, '.ts')
    assert.deepEqual(sourceMap.sources, [`../src/${source}`])
  }
  for (const filename of ['verify-player-consumer.mjs', 'verify-gplayer-consumer.mts'])
    copyFileSync(resolve(import.meta.dirname, filename), resolve(consumer, filename))
  run('verify-player-consumer.mjs', 'gplayer')

  // AI modified: the controller alone needs no DOM types. The SDKs bring their own browser types.
  const checks = [compiler, '--strict', '--noEmit', '--target', 'ES2022', '--skipLibCheck', 'false']
  run(...checks, '--lib', 'ES2022', '--module', 'NodeNext', resolve(installed, candidate.types))
  install(pack('gaudio'), pack('gvideo'))
  for (const [mode, resolver] of [['NodeNext', 'NodeNext'], ['ESNext', 'Bundler']])
    run(...checks, '--module', mode, '--moduleResolution', resolver, 'verify-gplayer-consumer.mts')
  run('--input-type=module', '--eval', 'import { verifyPlayback } from \'./verify-gplayer-consumer.mts\'; await verifyPlayback()')
  process.stdout.write(`Verified ${candidate.name}@${candidate.version} standalone and with both SDKs.\n`)
}
finally {
  rmSync(consumer, { recursive: true, force: true })
}
