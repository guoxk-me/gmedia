# Changelog

## 0.6.0 - 2026-12-16

- Avoid redundant range copies during playback and create cancellation errors only for matching pending controls. Reduce the size of bundled player internals.
- Reject exact native seeks with `SOURCE_UNAVAILABLE` when the browser falls back to the start or a buffered edge, or reports zero duration and no seekable range for a positive target. Keep the loaded source playable.
- Skip unused native HLS and Media Source checks when the preferred implementation is available.
- Avoid retaining ordinary representation IDs from past DASH periods during long live streams.
- Keep DASH audio playable after timed text errors and report them through `streamerror`.
- Release disposed players even when custom engines retain unresolved operations. Avoid rescanning retired HLS quality IDs during live playback.
- Add `AudioPlayer.getPlaybackDiagnostics()` for per-load readiness, first playback, stalls and backup attempts.
- Classify DASH clock synchronization failures as recoverable network diagnostics and retain the original vendor event.
- Allow live HLS latency in seconds without mixing in the preset's segment counts.
- Refresh DASH quality choices on period switches and ignore quality events from inactive periods.
- Skip stale recovery seeks when an engine reports a fatal error while reading the backup timeline.
- Recover from fatal playback errors using the remaining sources of the selected playlist track or language. Restore seekable positions and honor newer controls.
- Settle pending seek and quality requests when a source fails or is replaced.

## 0.5.1 - 2026-12-16

- Fixed native relative URL loads hanging after a route change in both `AudioPlayer` and `LiteAudioPlayer`.
- Preserved the original DASH manifest during metadata loading and the original HLS manifest during configuration reloads after navigation.

## 0.5.0 - 2026-12-15

- Added `gaudio/lite` for native URL playback and optional reusable `target` buffers for frequency and waveform analysis.
- Reduced event dispatch allocations and released player references after disposal.
- Removed runtime source maps from the npm package while keeping declaration maps.

## 0.4.0 - 2026-12-15

- Initial public preview of GAudio, available through the `next` dist-tag.
- Kept playback results consistent when pause, stop, source replacement, or disposal interrupts a pending play request.
- Prevented late playback and alternate-track seeks from interfering with a new load. Released failed analyzer instances before retries.

- Kept DASH UTC synchronization and XLink fallback failures recoverable instead of terminating playback initialization.
- Preserved newer playback and position controls during HLS configuration reloads, including explicit paused player state.
- Rejected fatal engine errors arriving during load completion before readiness, analyzer creation, or autoplay.
- Published DASH segment completion only for successful downloads, excluding failed attempts before a retry succeeds.
- Prevented cross-origin Web Audio silence by applying anonymous CORS before built-in analysis loads; added explicit `crossOrigin` and per-load `AudioEngineLoadOptions` for credentialed media.
- Closed engines created during cancelled router loads and removed the redundant replacement stage that left them unowned.
- Refreshed DASH live variants on active-stream updates and preserved HLS public variant identities after level removal, reordering, and content steering.
- Preserved manual DASH quality during unrelated settings updates and synchronized explicit ABR changes with public selection state.
- Kept superseded load errors isolated and preserved playback attempts started synchronously inside pause/stop listeners; stopping native playback now cancels an unfinished seek.
- Made eight browser-specific `AudioEngine` members optional with documented player/router fallbacks, while retaining required playback and asynchronous cleanup contracts.
- Strengthened adaptive configuration types and added independent Chromium, Firefox, and WebKit core media regressions to CI.

- Added the core `AudioPlayer`, typed events, playlist support, fallback sources, alternate audio tracks, Media Session integration, and Web Audio analysis helpers.
- Added optional HLS and DASH entry points with adaptive playback presets, content-type tuning, manifest/segment events, variant reporting, and quality controls where supported.
- Prepared ESM, CommonJS, and TypeScript declaration entry points for `gaudio`, `gaudio/hls`, and `gaudio/dash`.
- Rejected child `<source>` elements in directly injected media engines so cleanup cannot reactivate browser-owned media candidates.
- Preserved active-engine volume, mute, and playback-rate changes when later source loads switch playback protocols.
- Made Media Session ownership follow the last-playing or explicitly activated player, with transactional restoration and retryable cleanup failures.
- Made player and engine disposal return `Promise<void>`, wait for browser/source/vendor cleanup, and remove router knowledge of concrete media-engine cleanup state.
- Restricted the optional `hls.js` peer to `>=1.6.16 <1.7.0` because the declarations published by `hls.js` 1.7 do not pass the supported TypeScript consumer matrix.
