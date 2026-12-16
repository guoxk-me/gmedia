# Releasing GMedia packages

[Release package](.github/workflows/release.yml) handles one package per manual run. Each package owns its version, changelog, npm dist-tags and Git tags. The workflow rejects private packages.

| Workflow choice | npm package | Version and release notes | Example annotated tag |
| --- | --- | --- | --- |
| media-core | `@guoxk/media-core` | [Manifest](packages/media-core/package.json) · [Changelog](packages/media-core/CHANGELOG.md) | `media-core@0.1.0` |
| gaudio | `@guoxk/gaudio` | [Manifest](packages/gaudio/package.json) · [Changelog](packages/gaudio/CHANGELOG.md) | `gaudio@0.6.0` |
| gvideo | `@guoxk/gvideo` | [Manifest](packages/gvideo/package.json) · [Changelog](packages/gvideo/CHANGELOG.md) | `gvideo@0.1.0` |
| gplayer | `@guoxk/gplayer` | [Manifest](packages/gplayer/package.json) · [Changelog](packages/gplayer/CHANGELOG.md) | `gplayer@0.1.0` |
| gplayer-vue | `@guoxk/gplayer-vue` | [Manifest](packages/gplayer-vue/package.json) · [Changelog](packages/gplayer-vue/CHANGELOG.md) | `gplayer-vue@0.1.0` |

Use `next` for the first standalone release of `@guoxk/media-core@0.1.0`. Pack with pnpm so the workspace source entry is replaced by compiled ESM and declarations. Both SDKs still bundle the helpers.

The first headless controller candidate is `@guoxk/gplayer@0.1.0`. Select `gplayer` and `next` for both rehearsal and publication. The workflow rejects `latest` for this version. The previous Vue components and stylesheet use `@guoxk/gplayer-vue` and `@guoxk/gplayer-vue/style.css`. Confirm scope ownership and the migration notice before releasing. A registry 404 alone does not establish publish access.

Do not assume any external setting is already configured. Confirm each prerequisite before the first release and after ownership or credential changes.

## One-time prerequisites

### Vercel documentation project

<!-- AI modified: GitHub Actions owns preview and production publication, so Vercel receives only verified prebuilt artifacts. -->
Create a Vercel project for `apps/gaudio-docs` and keep automatic Git deployments disabled to avoid publishing the same commit twice. Link the project once with Vercel CLI, then copy the `orgId` and `projectId` from the ignored `apps/gaudio-docs/.vercel/project.json` file.

Configure these repository Actions values:

- Secret `VERCEL_TOKEN`: a scoped Vercel token that can deploy this project.
- Secret `VERCEL_ORG_ID`: the linked project's `orgId`.
- Secret `VERCEL_PROJECT_ID`: the linked project's `projectId`.
- Variable `DOCS_SITE_URL`: the canonical production URL, including `https://` (normally the Vercel project or custom domain root).

CI verifies pull requests. The documentation workflow runs only when dispatched manually on `main`. Configure the new repository before triggering production deployment.

<!-- AI modified: HTTP probes cannot prove that each browser can initialize and play adaptive media from the deployed CDN. -->
For the first Vercel deployment, and after any CDN or media-generation change, open the deployed interactive demo in current Chromium, Firefox, and Safari. Play both the HLS and DASH sample through a segment transition and confirm audio, seeking, and pause/resume work. The automated post-deploy smoke verifies routes, MIME families, manifests, media segments, byte ranges, and license attribution, but it does not replace this real-browser first-release check.

### Protected npm environment

Create a GitHub environment named `npm`, matching the `environment` value in the release workflow. Restrict it to the intended release tags and add required reviewers when the repository plan supports them. Protect `main` with required CI checks, and use a tag ruleset so an unreviewed commit cannot become a release.

The first publication must bootstrap package ownership with the credential expected by the current workflow:

1. Create a short-lived npm granular access token with **Read and write** permission and **Bypass 2FA** enabled for non-interactive publishing. Limit it to the selected package or `@guoxk` organization scope npm permits. If an unpublished package cannot be selected, use the narrowest account or organization grant npm allows. Granular tokens can last at most 90 days; choose a much shorter expiry for this bootstrap and revoke the token as soon as trusted publishing is proven.
2. Store it as the `NPM_TOKEN` secret on the protected `npm` environment, not in source, logs, workflow inputs, or an unprotected repository variable.
3. Confirm the environment policy applies before the first real release is dispatched.

The publish job also receives `id-token: write` for npm provenance. That OIDC permission does not replace `NPM_TOKEN` in the current workflow.

After the first version exists on npm, configure its trusted publisher with these exact values:

- Provider: GitHub Actions
- Organization or user: `guoxk-me`
- Repository: `gmedia`
- Workflow filename: `release.yml`
- Environment: `npm`
- Allowed action: `npm publish`

Trusted publishing requires Node.js 22.14.0 or newer and npm CLI 11.5.1 or newer. The release baseline is maintained Node.js 24; verify `npm --version` in the publish job and update npm there if it is below 11.5.1 before migrating.

Make the migration as a reviewed workflow change. Remove the explicit `NPM_TOKEN` validation, secret references, and `NODE_AUTH_TOKEN` publish environment variable; retain the narrowly scoped publish-job `id-token: write` permission and the protected `npm` environment. Complete the dry run, perform a reviewer-approved publication, and confirm npm recorded provenance from the configured workflow. Then delete the `NPM_TOKEN` environment secret and revoke the bootstrap token.

## Prepare a release

1. Start from a clean commit on `main` with required CI checks passing.
2. Choose a version that has never been published.
3. Update only the selected manifest. For example, run `pnpm --filter @guoxk/gvideo exec npm version patch --no-git-tag-version --ignore-scripts` from the root, then review the diff.
4. In that package’s CHANGELOG.md, keep non-empty pending notes under the first `## [Unreleased]` heading. Do not assign a release date until the release is ready to tag; finalized changelog dates use the real, non-future UTC date recorded for that release. Keep that date unchanged when retrying the same reviewed tag.
5. Update public documentation for any API, compatibility, or migration change.
6. Run the local release gates:

   ```bash
   pnpm install --frozen-lockfile
   pnpm audit --audit-level high
   pnpm run typecheck
   pnpm run lint
   pnpm run test
   pnpm run coverage
   pnpm run build
   pnpm run verify:gplayer
   pnpm exec playwright install chromium firefox webkit
   pnpm exec playwright test --config playwright.video.config.ts
   pnpm run test:browser:core
   pnpm run e2e
   pnpm run benchmark
   pnpm --filter @guoxk/gvideo pack --dry-run  # substitute the selected name
   ```

For GAudio the release workflow checks the [package and playback budgets](CONTRIBUTING.md#package-and-playback-budgets) on the same tarball it passes to the publish job. Review the job summary before approving publication.

The package defaults to the `next` dist-tag. Keep `next` for pre-release distribution. Choose `latest` only when the version is intentionally the default install for users; the workflow rejects a SemVer pre-release version published as `latest`.

<!-- AI modified: document the package-owned validation boundary used by npm lifecycle publishing. -->
The GAudio `prepublishOnly` lifecycle invokes the changelog validator in `--package-publish` mode. That mode always requires a finalized release section matching `packages/gaudio/package.json` and always reads `packages/gaudio/CHANGELOG.md`; it ignores inherited `DRY_RUN`, `PACKAGE_VERSION`, and `CHANGELOG_PATH` values. Those environment overrides remain available only for the explicit release-workflow and validator-test paths.

## Run the dry run

Open **Actions → Release package → Run workflow** and select:

- `package`: the selected workflow choice from the table
- Ref: `main`
- `npm_tag`: the tag intended for the real release
- `dry_run`: `true`

The dry run accepts either a first `## [Unreleased]` section or a finalized first section matching the package version and a real, non-future ISO date. A finalized section must contain release notes. The workflow validates the remaining release metadata, confirms the commit belongs to `main`, runs the full quality and browser gates, packs one immutable artifact, and exercises npm's publish dry run against that exact tarball.

Package-consumer verification deliberately separates Node.js packaging guarantees from browser playback:

- For Media Core on Node.js 24, verify that an isolated install resolves the compiled ESM entry, includes its declarations and runs media helpers without a DOM.
- For GPlayer on Node.js 24, the controller tarball must import on its own as ESM without Vue, a DOM or either SDK. The verifier checks package contents and source maps, then installs both local SDK tarballs alongside it. It compiles a strict consumer with NodeNext and Bundler resolution and runs the same example to verify original error objects, snapshot delivery and disposal. To check an existing archive after a workspace build, run `node tooling/verify-gplayer-package.mjs path/to/guoxk-gplayer-0.1.0.tgz`.
- For GVideo and GPlayer Vue, a Node.js 24 consumer installs the selected archive without optional peers and exercises ESM and CommonJS, including the thumbnails or CSS entry. The browser suite verifies the bundled demo streams.
- For GAudio on Node.js 24, a clean consumer installs the tarball with `hls.js`, `dashjs`, TypeScript 5.8.3, and the current project compiler. It verifies that both optional peers resolve, imports the `@guoxk/gaudio`, `@guoxk/gaudio/lite`, `@guoxk/gaudio/hls`, and `@guoxk/gaudio/dash` ESM and CommonJS entry points, and compiles external `.mts` and `.cts` consumers against the published declarations. TypeScript 5.8 is the supported compiler floor.
- For GAudio on Node.js 18, a clean consumer installs the same tarball without optional peers. It verifies the ESM and CommonJS entry points and the stable `ADAPTER_UNAVAILABLE` errors produced when lazy HLS or DASH loading cannot find its peer. Node.js 18 is EOL; this is only a packed-artifact/SSR compatibility floor and is not a recommendation for new secure deployments.
- Node.js checks do not emulate a DASH-capable browser or initialize vendor playback engines. Real HLS and DASH playback, including vendor runtime creation, remains covered by the Chromium, Firefox, and WebKit E2E suite.

The dry run does not enter the `npm` environment, read `NPM_TOKEN`, request publish OIDC credentials, or upload to npm.

Do not create the release tag until this run is green.

## Tag and publish

Replace the first `## [Unreleased]` heading with the exact package version and the real UTC date recorded for the release, for example `## 0.4.1 - 2026-07-28`. The date may precede a retry, but it cannot be impossible or in the future; do not rewrite it merely because registry publication is rerun later. Commit that change to `main` and rerun the dry run so the exact release commit is green. Real publishing rejects an unreleased, stale, mismatched, or invalid-date first changelog section.

Create an annotated or signed `<package>@<version>` tag on that exact reviewed `main` commit and push it without moving or reusing an existing release tag:

```bash
git tag -s gvideo@0.1.0 -m "Release @guoxk/gvideo 0.1.0"
git push origin gvideo@0.1.0
```

If signed tags are not available, use an annotated tag and retain the same review and protection requirements.

Run **Release package** again with:

- `package`: the same choice used for the dry run
- Ref: the new `<package>@<version>` tag
- `npm_tag`: the value proven by the dry run
- `dry_run`: `false`

The workflow refuses a tag that does not exactly match the package version, a commit outside `main`, a missing or empty changelog section, an existing npm version, or a pre-release version paired with `latest`. Verification and isolated package consumption must pass before the protected publish job can start.

## Verify the release

After upload, a separate verification job without the protected npm environment, `NPM_TOKEN`, or OIDC permission waits for registry visibility and installs the exact published version. When it finishes, independently confirm:

```bash
npm view @guoxk/gvideo@0.1.0 version dist-tags repository homepage
npm dist-tag ls @guoxk/gvideo
```

Install the published package in a clean consumer project and verify the entry points used by the release:

```bash
npm install @guoxk/gvideo@0.1.0
```

Also confirm:

- The selected dist-tag points to the intended version.
- The npm package shows provenance from the expected repository workflow.
- The documentation workflow is green and the package homepage is reachable.
- Release notes match the changelog. Create a GitHub Release from the immutable tag when release notes are published there.

## Failure and recovery

- **Before npm upload:** fix the cause on `main` and rerun the dry run. If an unpublished tag is wrong, delete it explicitly and recreate it from the reviewed commit; never force-move a release tag. Confirm that no GitHub Release or external consumer references it first.
- **After npm upload:** the version is immutable. Do not rerun as though it were unpublished, and do not use routine unpublishing as rollback. Publish a corrected patch version with a new changelog entry and tag. Deprecate the bad version with a clear message when users must avoid it.
- **Wrong dist-tag:** point the intended dist-tag at the verified version before removing the incorrect assignment. Recheck `npm dist-tag ls @guoxk/gvideo`.
- **Post-publish verification failure:** first query npm to determine whether the upload succeeded. If it did, repair verification separately or make a forward release; the duplicate-version guard will correctly reject another upload of the same version.
- **Documentation deployment failure:** repair or enable Pages and rerun the documentation workflow. Do not republish an unchanged npm version only to repair documentation.
- **Credential exposure:** revoke the npm token immediately, rotate the protected environment secret, inspect workflow logs and package activity, and follow [`SECURITY.md`](SECURITY.md).

Record the failed run, cause, and recovery in the release notes or maintainer log so the next release does not repeat it.
