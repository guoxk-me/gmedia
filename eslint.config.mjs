import antfu from '@antfu/eslint-config'

export default antfu({
  ignores: [
    '.turbo/**',
    'apps/gaudio-docs/.nuxt/**',
    'apps/gaudio-docs/.output/**',
    'apps/gaudio-docs/api/**',
    // AI modified: HLS transport-stream fixtures use .ts as media files, not TypeScript source.
    'apps/gaudio-docs/public/audio/**',
    'dist/**',
    'packages/*/dist/**',
    'project/plans/**',
  ],
})
