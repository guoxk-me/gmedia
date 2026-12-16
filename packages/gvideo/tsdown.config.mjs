import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    // AI modified: keep the batch decoder out of the main playback entry.
    thumbnails: 'src/thumbnails.ts',
    hls: 'src/adapters/hls/index.ts',
    dash: 'src/adapters/dash/index.ts',
  },
  format: ['esm', 'cjs'],
  platform: 'browser',
  target: 'es2022',
  dts: true,
  sourcemap: true,
  clean: true,
  // AI modified: match the .js and .cjs filenames in the package exports.
  fixedExtension: false,
})
