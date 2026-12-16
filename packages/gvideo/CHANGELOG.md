# Changelog

## 0.1.0 - 2026-12-16

- Draw the decoded frame when an offscreen video has no compositor frames, fixing transparent Canvas output on Linux WebKit.
- Bundle only the live event dispatcher and reduce native range reads when tracking buffered media.
- Avoid false frame timeouts during paused seeks and captures when Firefox or WebKit decodes a frame without updating its presentation count.
- Avoid creating a temporary video element for HLS support checks when hls.js is preferred and supported.
- Release ordinary DASH IDs from past periods. Finish confirmed paused seeks when the page hides before the first paint, while still requiring a frame for capture.
- Keep DASH video playable when dash.js can use inline content after an XLink download failure. Ignore errors from detached sources during loading, seeking and frame presentation.
- Release disposed players even when custom engines retain unresolved operations. Avoid rescanning retired HLS quality IDs during live playback.
- Add `VideoPlayer.getPlaybackDiagnostics()` for per-load readiness, first frame availability, first playback, stalls and backup attempts.
- Ignore stale playback events after a pause, stop, source change or failure.
- Classify HLS alternate playlists and DASH linked manifests and fragments consistently with audio. Diagnostic listeners can no longer change HLS error severity.
- Allow live HLS latency in seconds without mixing in the preset's segment counts.
- Refresh DASH quality choices on period switches and ignore quality events from inactive periods.
- Skip stale recovery seeks when an engine reports a fatal error while reading the backup timeline.
- Preserve seekable positions across failed backups and respect pause, stop and source changes during recovery.
- Reject interrupted playlist loads during autoplay and report terminal failures during readiness or automatic navigation once.

- Fixed paused seeks timing out when WebKit reports the first presented frame after the seek completes.
- Video playback, HLS and DASH adapters, Canvas rendering, frame capture and isolated thumbnail generation.
