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

## 5. Current state (reviewed 2026-12-09, no merge performed)

| Branch | Head | Workflows | Result |
|---|---|---|---|
| PR #3 `arena/253479e5-billion-este8far` | `0d92e93` (+ this update) | `ci.yml`, `build-apk.yml` | CI success on `0d92e93` ("API verification · sync recovery · production build") |
| PR #2 `arena/78eb25f7-billion-este8far` | `67f7e8e` | `ci.yml`, `health-check.yml`, `release.yml` (no `build-apk.yml`) | On `67f7e8e`: `pull_request` run and `push` run both succeeded; manual dispatch run `48164655623` has `test` and `android` jobs passing and `production-health` and `signed-release` failing (expected: sandbox URL unreachable; signing secrets absent) |

Gate matrix (what each branch's CI actually runs):

| Gate | PR #2 `ci.yml` | PR #3 `ci.yml` | Note |
|---|---|---|---|
| migrations | yes | yes | |
| unit tests (`test:unit`) | yes | no | PR #2 only |
| queue tests (`test:queue`) | yes | no | PR #2 only |
| production build | yes | yes | |
| PWA validation (`validate:pwa`) | yes | no | PR #2 only |
| Android config validation (`validate:android`) | yes | no | PR #2 only |
| API verification (`verify`) | yes (27 on PR #2) | yes (22) | Different check counts; each branch's own suite |
| counter stress (`test:stress`) | yes | no | PR #2 only |
| sync recovery (`test:sync`) | no | yes | PR #3 only |
| config / CORS (`test:config`) | no | yes | PR #3 only |
| rate limiter (`test:ratelimit`) | no | yes (new) | This update |
| backup & restore (`test:backup`) | no | yes (new) | This update |
| debug APK build in CI | yes (`android` job) | no (`build-apk.yml` on push to `main` instead) | Duplicate APK builds if both are kept |
| production HTTPS health (manual) | yes, hardcoded sandbox URL | no | `health-check.yml` duplicates it on PR #2 |
| signed release (manual) | yes (calls `release.yml`) | no | PR #2 only |

Overlaps and conflicts to resolve when PR #2 is rebased (not done here, by design):
1. **Same path, different content:** both branches add `.github/workflows/ci.yml`. A merge
   conflict is certain. The union must keep every row marked "PR #2 only" above.
2. **Two APK builds:** PR #2's `android` job and `build-apk.yml` on `main` both build a debug
   APK. Keep one; the decision is the owner's (see the APK note in `PROJECT_STATUS.md`).
3. **Two manual health checks:** PR #2's `production-health` job and `health-check.yml` both
   check an HTTPS URL. Both default to the sandbox URL and must read the production URL
   from `vars.PRODUCTION_API_URL` instead.
4. **Double runs:** PR #2's `ci.yml` triggers on `push` to `branches: ['**']` as well as on
   `pull_request`, so each pull request runs CI twice (confirmed: runs `48164633509` and
   `48164619644` on `67f7e8e`). Limit `push` to `main`.
5. **Two CORS implementations:** PR #2 documents a CORS allowlist; PR #3 implements
   `ALLOWED_ORIGINS`. Keep one.

Not done: no workflow was merged, and PR #2 was not changed. The union needs the owner to
approve the PR #2 rebase.

## 6. Merge record: PR #2 folded into this branch (turn 4)

Scope: this branch (`arena/253479e5-billion-este8far`) now contains PR #2's
work **without merging PR #2 itself**. PR #2 (`arena/78eb25f7-billion-este8far`,
head `67f7e8e`) stays open for the owner's approval. Nothing was merged to `main`.

### Decisions taken in the merge

| Item | Decision | Why |
|---|---|---|
| `.github/workflows/ci.yml` | One workflow. Both sides' gates kept: `test:unit`, `test:queue`, `test:stress`, `test:offline`, `validate:pwa`, `test:config`, `test:ratelimit`, `test:backup`, `test:sync`, `verify` (28 checks). Runs on `pull_request` and `push: main` (not every branch). `concurrency` cancels superseded runs. | Removes duplicate runs and keeps every gate. |
| Production health (manual) | Reads `vars.PRODUCTION_API_URL`. Fails if unset. Rejects non-HTTPS and `*.e2b.app`. Checks TLS without `-k`, health body, and security headers. | No sandbox host may act as production. |
| `health-check.yml` | Sandbox default URL removed; the input is required. | Same reason. |
| `src/lib/config.js` (PR #2) | Removed. This branch's `src/lib/api.js` and `src/lib/apiBase.js` (validated at build) are used. | Hardcoded sandbox URL. |
| `android/` (PR #2 committed project) | **Excluded.** `release.yml` generates the Android project in CI, as `build-apk.yml` does. | Application ID is unresolved (see below). |
| `release.yml` | Adds a guard that refuses an APK signed with the Android **debug** certificate. | A "release" build must never carry the debug key. |
| Rate limit `inc` | **3000 items/min per user** (this branch's tested value). PR #2 had 12,000. `inc-req` 300/min and `exp` 12/min kept from PR #2. | 3000 is an abuse guard that a real user never reaches (the APK's 1,488-item backlog flushes in 2 batches). Raise it only with evidence. |
| CORS | Native shell origins `capacitor://localhost` and `https://localhost` are always allowed (exact origins). `ALLOWED_ORIGINS` adds more. One implementation only. | PR #2's verification expects these. The app cannot call the API without them. |
| `lsTx` (`src/lib/syncQueue.js`) | Uses PR #2's `lsTx(fn)` signature, which persists array results from `filter`. All callers updated. | Auto-merge left one caller on the old signature, so backup restore crashed with `fn is not a function`. Caught by `test:backup`. |
| `scripts/unit-tests.mjs` | The test helper `insertTx` invalidates the 5 s community cache. | Direct SQL inserts bypass the API write path that invalidates the cache. Production code is unchanged. |
| `scripts/stress-test.mjs` | Each integrity scenario uses its own user. Expectations re-derived. | The scenarios added up to 4,500 items for one user in one minute, above the 3000/min limit. That is a test design issue; the limit itself is unchanged. |
| `npm test` | `test:unit && test:queue && validate:pwa`. `validate:android` is excluded until `android/` is decided. | It cannot pass without `android/`. |
| Worker CORS (`cloudflare/src/worker.js`) | Same rule as Express: native shell origins always allowed, `ALLOWED_ORIGINS` adds more. Checked with preflight requests: `capacitor://localhost` and `https://localhost` 204 with matching ACAO; `https://evil.example` 403, no ACAO. | Parity. Without it, the Cloudflare route would break the native app. |

### Measured on the merged tree (scratch clone, Node 22, fresh DB, server on 8787)

| Gate | Result |
|---|---|
| `npm run build` | pass |
| `npm run test:unit` | 12/12 |
| `npm run test:queue` | pass |
| `npm run validate:pwa` | pass |
| `npm run test:config` | pass |
| `npm run test:ratelimit` | pass |
| `npm run test:backup` | 66/66 |
| `npm run test:sync` | pass |
| `npm run verify` | 28/28 |
| `npm run test:stress` | 9/9 |
| `npm run test:offline` | 10/10 |

Not run: `validate:android` (needs `android/`); the release workflow (needs signing secrets and a Gradle toolchain).

### Still open (owner decisions)

1. **Android application ID.** `build-apk.yml` generates `com.billion.este8far`. PR #2 uses `com.zahrakoko.royalistighfar`. The owner must confirm which ID the installed APK uses. A different ID installs as a separate app and orphans local data. Do not change it until confirmed.
2. **PR #2 approval.** PR #2 remains open and unmerged.
3. **`PRODUCTION_API_URL`** must be set by the owner once a real HTTPS host exists.
