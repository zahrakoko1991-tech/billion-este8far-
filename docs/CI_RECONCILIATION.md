# CI reconciliation: PR #2 vs PR #3

Two branches each add a `.github/workflows/ci.yml`. Both can't land at the same path, so
one file must become the union. This document records what each side requires and how each
requirement is carried forward. No required test is dropped.

- **PR #3** — `arena/253479e5-billion-este8far` (sync fix). Its `ci.yml` runs on
  `pull_request` and `push` to `main`.
- **PR #2** — `arena/78eb25f7-billion-este8far` (audit, Android release prep). Its `ci.yml`
  runs on `push` to every branch, plus `pull_request` and manual dispatch.

## 1. Measured status of each side (on its own branch)

| Gate | PR #3 | PR #2 |
|---|---|---|
| `npm ci`, `npm run migrate`, `npm run build` | pass | pass |
| API verification (`npm run verify`) | 22/22 | 27/27 |
| Sync recovery (`npm run test:sync`) | 26/26 | — (not present) |
| Configuration (`npm run test:config`) | 16/16 | — (not present) |
| Unit (`npm run test:unit`) | — | pass |
| Offline queue (`npm run test:queue`) | — | pass |
| Counter stress (`npm run test:stress`) | — | 9/9 |
| PWA validation (`npm run validate:pwa`) | — | 48/48 |
| Android config validation (`npm run validate:android`) | — | 43/43 |
| Android debug APK job | — | defined (in `ci.yml`) |
| Production HTTPS health (manual) | — | **hardcodes an E2B sandbox URL** |
| Signed release (manual, secrets-gated) | — | defined (`release.yml`) |
| `build-apk.yml` | kept, unchanged on main | **deleted** |

The PR #2 numbers were measured in a scratch export of its branch on this machine
(`npm ci` then each script). They are not a GitHub Actions run.

## 2. Disposition of each PR #2 item in the reconciled `ci.yml`

| PR #2 item | Disposition | Reason |
|---|---|---|
| `on: push: branches: ['**']` | **change** to `pull_request` + `push: main` | Every branch push otherwise runs CI twice (branch push and pull request). |
| Checkout / Node 22 / `npm ci` | keep | |
| `npm run migrate` | keep | |
| `npm run test:unit` | **keep (required)** | Passes on PR #2. Must still be in the union. |
| `npm run test:queue` | **keep (required)** | Passes on PR #2. |
| `npm run build` | keep | |
| `npm run validate:pwa` | **keep (required)** | Passes on PR #2. |
| `npm run validate:android` | **keep (required)** | Passes on PR #2. |
| Start server + health wait | keep | |
| `npm run verify` (27 checks) | keep | This is PR #2's stronger version. |
| `npm run test:stress` | **keep (required)** | Passes on PR #2. |
| **from PR #3:** `npm run test:sync` | **add** | The sync recovery gate. |
| **from PR #3:** `npm run test:config` | **add** | API base and CORS gate. |
| Stop server | keep | |
| Android debug APK job | keep **or** consolidate with `build-apk.yml` | Two APK builds otherwise run per change. Decide with the owner (see §3). |
| `production-health` job (manual) | **change**: read the URL from `vars.PRODUCTION_API_URL`; run `npm run prod:check` | The hardcoded `https://8787-…e2b.app` is a sandbox preview. It must not be the production gate. |
| `signed-release` (manual) | keep | Gated on secrets; refuses to publish without them. |
| `build-apk.yml` deletion | **reject** | Must be preserved (see §3). |
| `src/lib/config.js` `PRODUCTION_API_BASE = 'https://8787-…e2b.app'` | **replace** with `VITE_API_BASE` (PR #3's `src/lib/apiBase.js`, validated at build) | Hardcoded sandbox URL shipped to users. |
| PR #2 CORS allowlist in `server/index.js` (per its README) | **reconcile** with PR #3's `ALLOWED_ORIGINS` allowlist | Two CORS implementations must not coexist. Keep one, exact-origin, no wildcard. |

## 3. Decisions required from the owner before PR #2 is rebased

1. **APK path.** Keep `build-apk.yml` (preserved on this branch; triggers on push to `main`) **and** PR #2's android job? Or make `build-apk.yml` the only APK build? Recommendation: keep `build-apk.yml` (it is the APK build the owner asked to preserve), and keep PR #2's android job only if its release-kit output is needed.
2. **Production URL.** Set the repository variable `PRODUCTION_API_URL` to the real production HTTPS origin. Until it is set, `build-apk.yml` builds an APK that cannot reach the API.
3. **PR #2 rebase.** PR #2 changes `server/index.js`, `README.md`, `package.json`, and `src/lib/config.js`. Each conflicts with PR #3 and must be resolved by hand. Do not force-resolve by taking either side wholesale.

## 4. Order of operations (recommended)

1. Merge PR #3 (sync fix + `ci.yml` gates + APK workflow fixes), after review.
2. Rebase PR #2 onto `main`. Apply §2 when resolving `ci.yml`. Keep every row marked **keep** or **add**.
3. Re-run the reconciled `ci.yml` on the rebased PR #2 and confirm every required gate in §1 still runs and passes.
4. Close whichever duplicate is superseded, after the other is green.
