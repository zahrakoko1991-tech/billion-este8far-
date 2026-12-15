# Dependency decision: `puppeteer-core`

**Decision:** upgrade the development-only dependency to exactly `puppeteer-core@26.1.0`.

## Usage review

Repository-wide search (excluding generated `node_modules` and build output) found:

- `scripts/ui-e2e-test.mjs`: imports `puppeteer-core` and calls `puppeteer.launch()` to drive the signed-in browser UI.
- `package.json` / `package-lock.json`: package declaration and dependency resolution.
- No production server, Worker, application, or client import of Puppeteer, `@puppeteer/browsers`, or Puppeteer APIs. The package is in `devDependencies`; it is used by the optional UI E2E test only.

The UI test uses stable APIs (`launch`, browser contexts, pages, viewport, navigation, selectors, screenshots). The new package supports Node >=22.12; project engine is >=22.14. The script still requires a separately installed Chromium executable and the `CHROME_PATH`, `UI_DB_FILE`, and test-server setup, so this dependency update does not itself run the visual UI test.

## Change and verification

- Changed `package.json` to exact `"puppeteer-core": "26.1.0"` and updated the root lockfile. Resolved Puppeteer components include `@puppeteer/browsers@3.3.2` and `chromium-bidi@157.0.8090-0`.
- `npm audit`: **0 vulnerabilities** (0 high, 0 critical, 0 moderate, 0 low); exit 0. The previous nine high findings in the Puppeteer dependency chain are no longer reported.
- `npm run build`: passed.
- `npm test`: passed — unit 13/13, queue 14/14, PWA validation 44/44.
- `npm run worker:build`: passed.
- `npm run test:worker`: passed **9/9 suites**, including 62-route authz, 68/68 status parity, and the Durable Object isolation/concurrency/restart test.

The first Worker-gate attempt could not spawn Wrangler because `cloudflare/node_modules/.bin/wrangler` was absent in this environment. This was an environment dependency-install issue, not an assertion or build failure. I installed the exact Cloudflare lockfile dependencies with `npm ci --prefix cloudflare --ignore-scripts` (no tracked manifest/lock changes), then reran the Worker build and complete gate successfully.

No test or build failed due to Puppeteer 26.1.0; package manifests were not reverted. No production dependencies or deployment configuration were changed as part of this decision.
