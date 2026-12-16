# Changelog

## 0.1.0 - 2026-12-16

- Reuse playback settings on buffer updates while checking the latest timeline and buffered ranges.
- Reuse the current snapshot for unchanged time updates while tracking changes to the buffer, duration, pause and seek status.
- Allow an error subscriber to retry immediately with `togglePlay()` while the failed command settles.
- Read optional per-load diagnostics with `getPlaybackDiagnostics()` independently of snapshot subscriptions.
- Coalesce synchronous refreshes during a failed state transition so subscribers receive the original error in one snapshot.
- Introduce the headless `PlayerController`, `PlaybackTarget` and `PlayerSnapshot` as an ESM package with TypeScript declarations and no runtime dependencies.
- Control audio or video playback, playlists, seeking and adaptive quality through a caller-owned player. Subscriptions receive immutable snapshots and retain the original playback errors.
- Reuse playback settings during progress updates and preserve the latest snapshot across nested commands, disposal and failed source cleanup.
- The former Vue components and stylesheet now live in `@guoxk/gplayer-vue` and `@guoxk/gplayer-vue/style.css`. Applications using the old component imports must migrate before switching to the headless package.
