# Identity and cloud authorization verification

Date: 2026-12-10 (UTC)

## Scope and result

The cloud API requires a valid Bearer session for personal data, contribution writes, social, group, competition, notification, and admin operations. The principal is derived from the session record; a client-supplied `userId`/`deviceId` does not confer ownership. Local offline counting remains available without uploading guest queue items. Historical anonymous cloud rows are retained but inaccessible and are not claimed by new accounts. See `ANONYMOUS_DATA_POLICY.md` for the transition and recovery boundaries.

## HTTP and integration counts

| Target / suite | Protected routes | Checks | Passed | Failed | Notes |
|---|---:|---:|---:|---:|---|
| Express authorization audit (`npm run test:security`) | 62 | 318 | 318 | 0 | Includes missing/invalid/expired credentials, cross-account IDs, and every protected route/method in the enumerated surface. |
| Cloudflare Worker authorization audit | 62 | 255 | 255 | 0 | Same protected-route inventory; checks that require direct SQLite edits are excluded on Worker. |
| Worker gate | — | 9 suites | 9 | 0 | E2E, verify, accounts, ownership, authz, stress, parity, route parity, and Durable Object database persistence. |
| Worker route parity | 68 Express routes | 68 matched | 68 | 0 | No mismatches and no missing Worker routes. |
| Functional Worker parity scenario | — | 82 | 82 | 0 | Three independent accounts; friends/blocks, private group and approval request, opaque references, competition entry/ranking, account isolation, notification privacy/read, admin hook/overview/flags/holds/global competition, settings, password/session operations. |
| Worker Durable Object database test | — | migration + persistence + concurrency | pass | 0 | Two registered accounts; cross-account stats read and contribution-write attempts return 403; duplicate UUID replayed concurrently 8 ways (one apply, seven duplicates); 20 concurrent distinct writes; separate totals 38 and 9 and both sessions survive Worker process restart using the same persisted state directory. |
| Account tests (Express) | — | 30 | 30 | 0 | Registration, untrusted device IDs, login, token hashing/revocation, password change and rate limiting. |
| Ownership tests (Express) | — | 40 | 40 | 0 | Cross-account denial; revoked and expired session; personal data/export; group privacy. |
| Social tests (Express) | — | 193 | 193 | 0 | Friends/blocks, private/public groups, approval workflow, roles, race checks, audit trail. |
| Competition/admin tests (Express) | — | 84 | 84 | 0 | Notifications, group/global competitions, rankings, privacy, anti-fraud, admin and holds. |
| E2E API (Express) | — | 49 | 49 | 0 | 2 items explicitly not covered in this suite: admin-only competition creation and joining; covered in Worker parity and competition/admin tests. |
| Stress (Express) | — | 9 | 9 | 0 | Concurrent taps, batches, replay/idempotency, validation and cleanup. |
| Offline reconnect simulation (Express) | — | 10 | 10 | 0 | Durable local queue, reconnect, retry, reinstall identity separation. |
| Sync recovery (Express) | — | 26 | 26 | 0 | 1,488-item recovery, outage/reload, poison-item retention and backoff. |
| Unit / queue / PWA | — | 13 / 14 / 44 | 71 | 0 | `npm test`; PWA checks validate RTL markup, not visual RTL rendering. |

The HTTP tests use separately registered accounts and actual Bearer tokens. The verification records are created on isolated temporary databases; test records are cleaned where the scripts provide cleanup. The Worker gate uses temporary local Wrangler Durable Object state and deletes its state after each suite.

## Explicit limitations

- Worker-side forced expiration/revocation through direct SQLite manipulation is unavailable through the Worker HTTP interface; those specific database-mutant checks were **not performed against Worker**. Worker does exercise logout/revocation over HTTP. Express checks expired and revoked sessions directly and through HTTP.
- Worker `verify`, `accounts`, `ownership`, and `stress` report some checks skipped because they directly query/edit the Node SQLite database. The counts above exclude skipped cases; no skipped check is counted as passing.
- HTTP/API behavior was tested; no production deployment or Cloudflare production resource was changed. Worker tests use `wrangler dev --local` only.
- No APK was built in this verification. No claim of Android-ready status.
- PWA validation verifies `lang=ar`, `dir=rtl` and shipped assets; it is **not** a visual RTL/browser test. No claim of visually verified RTL.

## Dependency lockfile review

- `package-lock.json` matches the root manifest at top-level: `npm ls --depth=0` exits successfully; no root dependency is missing or invalid. The lockfile includes direct package/engine changes also present in `package.json` and resolved transitive/platform packages.
- `npm audit fix --dry-run --ignore-scripts` was run and did not apply changes to the working tree. It reports 9 high vulnerabilities in the current tree (`basic-ftp`, `extract-zip`, `zod` paths). The suggested fix is `npm audit fix --force`, which would move `puppeteer-core` to 26.1.0 (a breaking major update). No force fix or automatic major upgrade was performed. Assess a compatible targeted dependency update separately.

## Git / PR observation

At inspection, current branch `arena/fdb70d07-billion-este8far` is active and its HEAD is `6779f1882e3e819b126ce7aa2ed0c073ecfa1d95`, the same commit as `main`/`origin/main`; the working tree contains uncommitted local changes. The referenced commits `5ee1857` and `47ed4ef` are not present in the local object database. GitHub reports PR #3 is still **OPEN**, base `main`, head `arena/253479e5-billion-este8far`, and `mergedAt` is null; its head commit `244803fe960f5546bbd312e9051f94b87c542dd4` is present locally, but is not the current branch tip. Compared with PR #3's diff from main, all 136 PR-changed paths exist in the working tree; 103 are byte-identical to that commit, 33 have further local content differences, and there are 9 additional local paths. This confirms no PR-added path is absent, but the differing files are still uncommitted and were not reconstructed or overwritten. No push, merge, or deploy was performed.
