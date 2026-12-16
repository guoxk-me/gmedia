# Contributing

GMedia development and release automation require Node.js 24.11.0 or newer within the maintained Node.js 24 release line, as enforced by the root `engines` field. It uses pnpm 10.30.3 from the root `packageManager` field. Node.js 18 is EOL and is verified only as a packed-artifact/SSR compatibility floor; do not use it for new secure deployments.

## Setup

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm exec playwright install chromium firefox webkit
```

On a fresh Linux machine or container, use `pnpm exec playwright install --with-deps chromium firefox webkit` so Playwright also installs the required operating-system packages.

## Verification

Run the same primary checks used by CI:

```bash
pnpm audit --audit-level high
pnpm run typecheck
pnpm run lint
pnpm run test
pnpm run coverage
pnpm run build
pnpm exec playwright test --config playwright.video.config.ts
pnpm exec playwright test --config playwright.video.config.ts --browser=firefox player-controller.spec.ts
pnpm exec playwright test --config playwright.video.config.ts --browser=webkit player-controller.spec.ts
pnpm run test:browser:core
DOCS_E2E_USE_EXISTING_BUILD=true pnpm run e2e
pnpm run benchmark
pnpm --filter @guoxk/gaudio run pack:dry-run
```

The core browser suite exercises the library directly in Chromium, Firefox and WebKit. The E2E command previews the documentation artifact produced by `pnpm run build`. If another process owns the default preview port `4173`, choose an unused loopback port, for example `DOCS_E2E_USE_EXISTING_BUILD=true DOCS_PREVIEW_PORT=4174 pnpm run e2e`. Local runs do not retry failed browser tests. Failure traces and the HTML report are written below `output/playwright/`. CI retries once and uploads the same diagnostics.

Keep changes focused, add regression tests for behavior changes, and update English and Chinese documentation together when a public contract changes. Do not commit generated `dist`, `apps/gaudio-docs/api`, coverage, or test-result directories.

## Package and playback budgets

`pnpm run benchmark` builds and packs GAudio, bundles three isolated Vite consumers and plays local fixtures in Chromium and WebKit. To check an existing tarball, run `node apps/gaudio-docs/scripts/benchmark-package.ts path/to/guoxk-gaudio-0.5.1.tgz`. CI and release jobs use this form and write the measurements to the GitHub Actions job summary.

The tarball must fit in 250,000 bytes and retain declaration maps. Release builds omit JavaScript maps and their references. Use `pnpm --filter @guoxk/gaudio dev` for runtime source maps while debugging.

The benchmark totals the gzip size of the unique JavaScript chunks requested through playback startup. Lite MP3 has a 10,000-byte budget and core MP3 has a 16,000-byte budget. Both are bundled before installing the optional runtime links. With both adapters registered, MP3 has 26,000 bytes, HLS has 195,000 and DASH has 285,000. MP3 must load neither optional runtime. Each stream must load only its own runtime.

Each scenario gets one warm-up and seven fresh browser contexts. Timing starts before importing the player or creating native audio and ends at the `playing` event. The lite and core MP3 medians must each stay within three times the same run's native median plus 50 ms. Other timings are reported for comparison. These local timings exclude real network conditions and speaker latency.

### Playback stability

The same benchmark also runs three checks against the packed consumers.

- Chromium starts lite and core MP3 once each with 300 ms latency and a 32,000 B/s download limit on scripts and media. Both must start within 10 seconds. These samples are separate from the unthrottled medians.
- Chromium holds the second HLS or DASH segment across all renditions until 500 ms after midstream buffering begins. Playback must resume without another play request and advance beyond 4.5 seconds within 10 seconds of release.
- Playwright emulates Pixel 5 in Chromium and iPhone 13 in WebKit. Touch controls start, pause and resume both players, with a seek while paused. These checks do not cover physical devices, audio routing or OS interruptions.

Run `GAUDIO_SOAK_SECONDS=300 pnpm run benchmark` for a five-minute Chromium run. Set the duration to an integer from 20 to 86400 seconds for longer or shorter checks. This optional step loops the eight-second MP3 in real time with the core analyzer and reuses both sample buffers. It fails on playback errors, an unchanged playback position for five seconds, too few loops or samples, or a failure to reuse either buffer. The longest interval between timer callbacks is reported separately to help distinguish delayed sampling from stalled playback.

The report records the JS heap, DOM nodes and event listeners after garbage collection at startup, at the end of playback, after disposal and after 20 additional player lifecycles on the same page. Use these measurements to investigate growth across runs. They exclude native decoder memory and vary by browser version.

The core browser suite also changes the route during relative URL loads and interrupts 20 consecutive playlist loads. It checks that only the final selection reaches playback.

### Physical device checks

Use the same build on iOS Safari and Android Chrome. Record the device, OS, browser, commit and audio output with each result. Mark unavailable devices as untested.

1. Start playback from a tap. Pause, seek and resume. Confirm audible output and an advancing position.
2. Switch tracks rapidly while loading. Check that only the final selection is audible and the controls match it.
3. Lock and unlock the device, then background and reopen the browser. Compare the controls with actual playback and check that a tap resumes interrupted audio.
4. Disconnect headphones during playback. Check for duplicate playback, stale controls and errors when resuming on the new output.

## Pull requests

Describe the root cause, user-visible impact, verification performed, and any public API or migration implications. Changes to public API, authentication, release permissions, or other irreversible behavior require maintainer approval.

## Releases

Publishing is a maintainer operation with protected GitHub and npm prerequisites. Follow [`RELEASING.md`](RELEASING.md); do not create a release tag or expose a publishing credential from a contributor workflow.
