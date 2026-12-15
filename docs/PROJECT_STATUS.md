# BILLION ESTE8FAR — project audit and status

The sections below the current integration status are a **historical record as of 2026-12-09**;
their phase tables, application-ID notes, feature lists, and test counts describe an older
checkout and are superseded where they conflict with the update below. “Production verified”
means checked against the real production server. No current status is production verified.

## Current integration status (2026-12-10)

- Work is on `arena/fdb70d07-billion-este8far`, branched from `6779f1882e3e819b126ce7aa2ed0c073ecfa1d95`. The current local work was consolidated into one commit; it was not pushed or merged, and no deployment or production modification was performed. Historical branch/merge notes below do not describe this checkout.
- Cloud data routes require account sessions. Client `userId`/`deviceId` values do not establish a cloud principal. Anonymous legacy cloud rows remain isolated, unclaimed, and undeleted; guest counting stays offline-only. See `ANONYMOUS_DATA_POLICY.md`.
- Web privacy: the service worker caches only shell/static assets and never stores API responses in Cache API; activation removes old app cache namespaces. Manifest and document direction are Arabic RTL (`lang=ar`, `dir=rtl`).
- Express authorization audit: 62 protected routes, 447 checks passed, 0 failed. Local Worker gate: 10/10 suites; Worker authorization audit: 62 routes, 383 checks passed, 0 failed; Worker IP tests: 4 passed; route parity: 68/68 statuses match. Worker Durable Object tests cover account isolation, cross-account read/write denial, duplicate replay, concurrent writes, and persistence across restart.
- Worker suites explicitly skip some direct-database checks. Do not count those skips as passes; expired-session direct SQL checks run on Express. Full limitations: `SECURITY_TEST_REPORT.md`.
- Web verification: Vite production build passed; `npm test` passed (unit 13, queue 14, proxy-IP 3, PWA 47); Express API verification passed 43/43 plus restart persistence; Express authz passed 447/447; rate limiter passed 21/21; Worker build and gate passed. `npm audit --audit-level=high` reports zero vulnerabilities. `git diff --check` passes.
- No APK or visual browser RTL inspection was performed; PWA static validation is not visual verification. No Cloudflare deployment occurred.

---

## Phase status

Status vocabulary: DESIGNED → IMPLEMENTED → LOCALLY TESTED → CI VERIFIED → STAGING VERIFIED →
PRODUCTION VERIFIED → REAL DEVICE VERIFIED. A row shows the highest status actually reached.

| Phase | Scope | Status | Production verified |
|---|---|---|---|
| A | Data safety, backup/restore, sync, test stability | CI VERIFIED on `de82ee6` (GitHub Actions run 48356964754: success). Local: backup 66/66, sync pass, rate limit 21/21, unit 13/13. Bugs found and fixed during the merge: restore crashed after auto-merge (`lsTx` signature); community stats served stale after writes from another connection (now keyed on `data_version`). | No |
| B | Cloudflare Workers + D1 proof of concept | IMPLEMENTED and LOCALLY TESTED. Contract test 57/57 on empty state for both Express and the Worker, and again on reused state. Worker CORS now matches Express (native shell origins always allowed). D1 export and restore round trip verified locally (9,042 rows, same total). **Not deployed. Signup and card status not confirmed. CPU limit (10 ms) not measured on Cloudflare: local `wrangler dev` cannot measure it.** Hosting decision pending. | No |
| C | Backend completion, API compatibility, CI reconciliation | Partly done: invite-code leak fixed (regression check in `verify`, mutation-checked); request IDs (`x-request-id`); PR #2 folded into this branch with one CI workflow (`docs/CI_RECONCILIATION.md` §6). CI VERIFIED on `de82ee6`. PR #2 itself is **not merged** and awaits approval. Not done: structured logs, monitoring, admin tools, readiness details. | No |
| D | Android configuration, release signing, design system | Not started in this round. Release keystore is owner-held (decision 2). | No |
| E | Core counting experience, accounts, account recovery | Counting exists and is tested (queue, dedupe, retry). Accounts and account recovery: DESIGNED only. | No |
| F | Public community, private groups, privacy | Groups exist (create, join by code, leave, totals, privacy labels). Invite codes are now private. Challenges, announcements, and group admin roles: not started. | No |
| G | Competitions, rankings, anti-fraud | Not started. | No |
| H | Admin dashboard, notifications, moderation | Not started. | No |
| I | Prize infrastructure, legal readiness | **Blocked: legal review (Egypt) and sponsor confirmation.** Public prize activation stays disabled. | No |
| J | Security testing, performance, staging | Partly: rate-limit and contract tests exist. No security review, no load test, no staging environment. | No |
| K | Production migration, device verification, stable APK | **Blocked: production host decision, owner-held signing key, physical device.** | No |
| L | Staged onboarding and public launch | **Not ready. Do not announce.** | No |

## Current test results (local, final tree of this round)

| Suite | Command | Result |
|---|---|---|
| Backup and restore (incl. restore→sync) | `npm run test:backup` | 66 passed, 0 failed |
| Rate limiter (expiry, sweep, 50,000 cap) | `npm run test:ratelimit` | 21 passed, 0 failed |
| API verification (incl. invite-code privacy, native CORS) | `npm run verify` | 28 passed, 0 failed (fresh database, merged tree) |
| Unit (migrations, stats, streaks, privacy, community) | `npm run test:unit` | 12 passed, 0 failed |
| Offline queue, stress, offline sync simulation | `test:queue`, `test:stress`, `test:offline` | pass; stress 9/9; offline 10/10 |
| Sync recovery | `npm run test:sync` | 26 passed, 0 failed |
| Config and CORS | `npm run test:config` | 16 passed, 0 failed |
| Worker vs Express contract | `cd cloudflare && node contract-test.mjs` | 57 passed, 0 failed (fresh state, then reused state) |
| D1 export → restore round trip | `wrangler d1 export` / `d1 execute --file` | 9,042 transactions, total 9,159, unique IDs 9,042, 15 users: identical |
| Production build | `npm run build` | passes |

Every suite above was rerun after the rate-limiter refactor (`server/lib/rateLimit.js`). The
rate-limit suite was checked with a mutant (eviction disabled): it fails 4 checks, so it catches
regressions. The backup suite was checked with an overwrite-on-restore mutant earlier.

CI (`.github/workflows/ci.yml`) is a single workflow (PR #2 and PR #3 consolidated) and runs every suite above, plus the manual production HTTPS check, which reads `vars.PRODUCTION_API_URL` and fails when it is unset.

## Phase 1 findings, prioritized

### P0 — blockers for any real user
1. **No production host.** The only server is an E2B sandbox that does not respond. Nothing
   in the repo points at durable production storage. (`docs/PRODUCTION_RUNBOOK.md`)
2. **The installed APK cannot reach a server.** Builds before `5e59dc6` use the emulator
   address `10.0.2.2`; builds from `5e59dc6` to `67f7e8e` use the sandbox URL; builds from
   `main` and this branch use a relative `/api`, which fails inside the Android WebView.
   (`docs/APK_BUILD_INDEX.md`)
3. **Unstable signing.** Debug builds use the CI runner's generated debug key, so each
   build probably has a different signature. A normal update over the installed app would
   fail, and uninstalling deletes the local queue.
4. **Device identity is not recoverable.** `ri_user_id` is created at first launch. A
   reinstall or device change loses the identity, and the queued contributions with it.

### P1 — correctness and security
5. **Rate limit memory was unbounded.** Fixed in this change (time pruning and a cap).
6. ~~**Service worker cached API GETs by URL** (`public/sw.js`).~~ Historical finding as of 2026-12-09; current worker caches only shell/static assets and removes the prior API-cache namespace on activation.
7. **The API has no authentication.** Anyone who knows a device identity can post or read
   its totals. Blocks accounts, private circles and rankings.
8. **`ensureUser` and the rate limit run before per-item validation** (`server/index.js`).
9. **Per-item group lookups** in `POST /api/increments` (efficiency, not correctness).
10. **Sticky memory fallback** in `src/lib/syncQueue.js`: once IndexedDB fails in a session,
    the app stays on localStorage until reload.
11. ~~**Stale README**~~ Fixed: README now states the 28-check verification.

### P2 — missing product features (phases 7–12)
12. Accounts, login, recovery, profiles, privacy settings, device management.
13. Private circles, invite codes, group leaderboards, group challenges.
14. Competitions with rules, dates, tie-breaking, audit logs, and history.
15. Prize management, winner verification, delivery tracking, notices.
16. Administrator dashboard with role-based access and strong authentication.
17. Notifications, invitations, referrals, shareable milestones.

## Phase 2 design: device replacement without identity theft

Requirements: a legitimate user can move to a new device without losing credit; nobody
can claim another person's totals; no duplicate credit.

Proposed design (to be built after the owner approves the account model):
- Account = a sign-in identity (email or phone, with a verified one-time code). Device
  identity becomes one of several device credentials on the account.
- Replacement on a new device requires a sign-in plus a code sent to a previously verified
  channel, or an approved recovery request. Old devices can be revoked.
- Contributions keep their original IDs, so moving devices cannot create duplicate credit.
  The server dedupes by ID, as it does today.
- Until accounts exist, the device backup and restore (`docs/BACKUP_RESTORE.md`) is the
  only recovery path. It is intentionally refused across different device identities.

This design needs owner decisions (see below) before any code is written.

## Owner decisions required (blocking)

1. **Production hosting (free only, per owner).** Full comparison in `docs/HOSTING_EVALUATION.md`.
   - No free option gives an always-on backend with durable storage and no card.
     Render's free tier is ephemeral. Koyeb has closed its free tier. Oracle and Fly.io need a card.
     Supabase pauses and has no free backups.
   - Recommended: **Cloudflare Workers + D1**. The proof of concept is in `cloudflare/` and passes
     the contract tests locally. Free-plan limits were verified from Cloudflare's docs: 100,000
     requests/day, 10 ms CPU per request, 100,000 rows written/day, 5 GB total. Daily caps fail
     requests but delete nothing. A real deployment is needed to measure CPU time.
   - Runner-up: Neon Postgres (persistent) plus a separate free API host, which is low-traffic only.
   - **Decision needed:** (a) accept the Cloudflare route (you create the free account with your
     email and send me nothing but confirmation; I cannot sign up for you), or (b) accept a card on
     file with $0 usage. Nothing is created or deployed until you decide.
   - Card status for Cloudflare is not confirmed by signing up. Confirm on the sign-up page.
2. **Release signing.** A release keystore must be created and kept by you. I cannot
   generate or hold a secret that gives the same key across builds. Store it as a GitHub
   secret and do not share it.
3. **Account model.** Email, phone, or both? Who may create an account (anyone, or
   invitation only)? Is device-only use still allowed?
4. **Prizes.** The prize plan needs a legal review for your jurisdiction (Egypt) before any
   prize is promised, and a named sponsor for each prize. No prize feature ships without
   both.
5. **Ranking rules.** Should competition rankings be public by name, by nickname, or
   anonymous by default? This determines the privacy model.
6. **Physical device.** Real-device testing needs an Android phone connected to you.
7. **Off-platform backup location.** Encrypted copies of user data need a storage location you
   approve (for example, a storage account you own). Nothing is uploaded until you choose.
8. **Overlapping PR #2 and PR #3.** Choose which workflow set to keep (see CI_RECONCILIATION §5).

## Next actions (in order)
1. Owner: choose the hosting route (decision 1). If Cloudflare, create the free account and
   share the database id for a staging deploy. Nothing is deployed before then.
2. Owner: create the release keystore and add it as a secret (decision 2).
3. Owner: answer decisions 3–8.
4. Engineering (no owner action needed): staging-ready Worker (wire the CI contract test),
   account API design and tests after decision 3, and the security review.
5. PR #2 and PR #3 must be reconciled before either merges (`docs/CI_RECONCILIATION.md` §5).
   Both are open and unmerged. Neither is merged without your approval.
6. No production deploy until persistence and restore are verified on the chosen host.

## Turn 5: identity, accounts foundation

Owner decisions applied (final): display name BILLION ESTE8FAR (Arabic: بليون استغفار),
Android application ID `com.zahrakoko.royalistighfar` (new, independent app; the old
installed app is not touched), free hosting preferred, no merges or production deploys
without approval.

| Area | Status | Evidence |
|---|---|---|
| Identity: display name, PWA manifest, page title, Android build config (both workflows), legal pages | IMPLEMENTED and LOCALLY TESTED. Storage keys (`ri_*`) and the backup file format identifier are unchanged, so existing local data and backup files still work. | `validate:pwa` 43/43 on a fresh build |
| Accounts backend: register, login, logout, logout-all, me, change password. scrypt passwords, hashed session tokens, 30-day sessions, generic login errors, per-email and per-IP rate limits. Registration keeps the device's existing data. | IMPLEMENTED and LOCALLY TESTED | `npm run test:accounts` 29/29. A mutant that ignores revocation fails 3 checks, so the test catches it. |
| Regression run (merged code) | verify 28/28, stress 9/9, offline 10/10, unit 13/13, queue, config, ratelimit, backup, sync, build all pass | local, fresh DB |

**Not done in this turn (honest list):**
- No sign-in, register, or account screen in the app yet. Accounts exist only in the API.
- Existing data routes (`/api/increments`, groups, and so on) still trust the device id and do not require a session. Enforcing sessions on them comes after the sign-in screen, since it would break the current app.
- Password reset and email verification need an email provider, which is not configured. No provider has been chosen, and nothing is sent.
- Account deletion policy and data export for accounts are not implemented.
- Friends, group roles, invite approval, competitions, anti-fraud, admin dashboard, notifications, prizes: NOT STARTED.
- Cloudflare Worker PoC does not yet include the account routes (it is still a PoC, not the live backend).
- Staging deployment, real-device testing, and a signed release: blocked. The sandbox cannot reach Cloudflare's API or deploy, and no physical device is connected.
- Privacy and terms pages describe the app as it was. They must be updated for accounts (email and hashed password storage) and reviewed before accounts go live. This is a legal-review item, not a code edit.

## Turn 6: sign-in screens, enforced ownership, group privacy

| Area | Status | Evidence |
|---|---|---|
| Arabic RTL account screens: login, register, signed-in account, sign out (this device / all devices), change password. Arabic error messages mapped from API status. | IMPLEMENTED. Server-side render verified (RTL markup, tabs, error mapping). **Not clicked in a real browser: Chromium download is blocked in this sandbox.** | SSR smoke test (scratch, not committed); `npm run build` |
| Session persistence (`bi_session` in local storage), expiry check on load, revocation handled: a 401 from the server drops the session and returns to sign-in. | IMPLEMENTED and tested at the API level | `test:accounts` (revocation, expiry via DB), `test:ownership` |
| Personal data routes require the account session. A session's user id is the only one that can be used; another user's id gets 403. A device id that has an account gets 401 without a session. Invalid or non-bearer auth headers get 401. | IMPLEMENTED | `test:ownership` 32/32; mutant tests below |
| Private groups: non-members get 404 (no member list, no totals); only the owner gets the invite code; the group list shows the code to the owner only. | IMPLEMENTED. **This closes a leak**: any user who knew a group id could read its invite code and join. | `test:ownership` (group checks); mutant (non-member check removed) fails |
| Sign-out refused while contributions are unsynced (they would otherwise be attributed to the next person on the device). | IMPLEMENTED | UI and context logic; not browser-tested |

**Mutant checks (restored byte-identical after each):** session revocation ignored → `test:accounts` fails 3; non-member group check removed → `test:ownership` fails.

**Gate run on the merged tree, fresh DB:** verify 28/28, accounts 30/30, ownership 32/32, stress 9/9, offline 10/10, unit 13/13, queue, PWA, config, rate limit, backup, sync, build, `npm test`.

**Historical transition rules from the original account rollout (superseded by session enforcement):**
- Earlier documentation described binding device contributions during registration. Client device/user IDs are untrusted; anonymous cloud contributions are not automatically claimed.
- Signing in establishes the account for that session; anonymous records are not claimed automatically.
- Unauthenticated counting remains available offline only. Cloud data routes reject device-only identity. See `ANONYMOUS_DATA_POLICY.md` and `SECURITY_TEST_REPORT.md` for current behavior.

**Not done in this turn:**
- Friends, friend requests, group roles beyond owner/member, membership requests, public groups, competitions, rankings, anti-fraud, admin dashboard, notifications, prizes. These remain NOT STARTED.
- Old-app import (1,488 contributions): needs an export from the installed old app. The old app's export path is not verified, and nothing on the phone has been touched.
- Password recovery and email verification: need an email provider; none is configured. Nothing is sent.
- The Cloudflare Worker PoC does not yet enforce sessions or include account routes.
- Privacy and terms pages do not yet describe accounts. Legal review is still required.
- Real-device and staging tests: not performed.

## Turn 6 (continued): friends, blocks and groups

Built on the session model above. Groups that predate accounts keep working in device mode; friends and invitations require a session.

| Feature | Backend | UI | Tests |
|---|---|---|---|
| Friend codes (10 characters, no 0/O/1/I). No user search. Rotate the code to invalidate it. | `server/lib/social.js` | Friends tab | `test:social` |
| Friend requests: send, accept, decline, cancel, remove. Accepting only by the recipient, once (conditional update). | `social.js` | Friends tab | `test:social` (cross-account, double accept) |
| Block and unblock. A block removes the friendship and revokes pending invitations from the blocked person. Blocked people get "not found" (no disclosure). | `social.js` | Friends tab | `test:social` |
| Public and private groups. Discovery lists public groups only. | `server/lib/groups.js` | Circles tab | `test:social` (private hidden, discovery) |
| Create, edit, join, leave, delete (soft delete; contributions keep their group id). | `groups.js` | Circle detail | `test:social` |
| Join modes: `open` (code or public join adds the member at once) or `approval` (creates a request). | `groups.js`, migration 003 | Create/edit forms | `test:social` (202, duplicate, concurrent) |
| Roles: owner, admin, member. Role changes, transfer, removal, and request/invite decisions are checked on the server inside the write transaction. | `groups.js` | Member actions (only shown where allowed) | `test:social` (role escalation, admin limits) |
| Invitations: friends only, no blocks, no duplicates, 30 per inviter per day, revocable. The invitation payload never includes the invite code. | `groups.js` | Invites tab, circle detail | `test:social` (non-friend, blocked, duplicate, wrong recipient) |
| Member list, activity (audit trail, labels only, members only), statistics (total, mine, active in 7 days, daily bars). | `groups.js` | Circle detail | `test:social` |
| Audit log for every membership, role, invitation, request, and settings change. Audit detail never stores invite codes. | migration 003 `audit_log` | Activity list | `test:social` |

**Access rules, enforced on the server:**
- A non-member gets 404 for any group they cannot see, including private groups and deleted groups. A 403 would reveal that the group exists.
- Only the owner sees the invite code, and only the owner can rotate it.
- Owner-only: visibility, join mode, role changes, transfer, deletion, code rotation. Admins can remove plain members only, and cannot touch the owner or other admins.
- Contributions to a deleted group are refused, and so are contributions from a non-member. The increments check was changed to ignore deleted groups.

**Fixes made during this work (found by the tests):**
- Group routes used `req.body.userId` both as the acting user (`requireUser`) and as a target. Target fields are now `targetUserId`, so a transfer or invitation cannot be read as acting for someone else.
- Leaving as the sole owner used to hard-delete the group, which would orphan contribution history. It is now a soft delete.

**Migration 003 (`003_social.sql`):** rebuilds `group_members` to allow `admin`, and copies existing rows. Existing groups get `visibility = private` and `join_mode = open`, so existing invite codes keep working. Verified by an upgrade test: 2 members, 25 contributions (sum 250), invite code preserved, `integrity_check` ok, no foreign-key violations.

**Test results (local, fresh databases):** verify 28/28, accounts 30/30, ownership 32/32, stress 9/9, offline 10/10, unit, queue, PWA, config, rate limit, backup, sync, build, `test:social` 159/159 (its own server on port 8790 and its own database, as in CI).

**Not verified:**
- The new screens have not been clicked in a browser (Chromium download blocked in this sandbox). SSR render checks pass: RTL, Arabic tabs, Arabic error messages, no English UI strings.
- The Cloudflare Worker PoC does not include the friend, block, or group routes. Those routes exist only in the Express API.
- No staging deployment, no real-device test, no email.

**Still missing (next steps, in order):** browser click-through of the Friends/Circles screens; Worker parity for social routes; competitions; rankings; anti-fraud; admin dashboard; notifications.

## Turn 6 (continued): competitions, rankings, anti-fraud, admin, notifications

Built and tested (server + API tests + Arabic RTL screens):

- **Competitions** (`server/lib/competitions.js`, migration `004_compete.sql`): global (admin-created) and group (owner/admin-created) competitions with a 1-hour to 90-day window. Join and leave, with a 409 once a competition has ended or been cancelled. Group competitions are visible only to group members. Notifications go to group members when a competition is created.
- **Rankings**: sum of contributions in a week, month, or all-time window, global or friends-only. Anonymous users (privacy 0) and users on a ranking hold are excluded. A user's own total is always shown. Rows carry an opaque per-scope `token` (never an internal user id) and an `isYou` flag.
- **Anti-fraud** (`server/lib/antifraud.js`): future timestamp (>60s ahead of server receipt), burst (>3000 in 60s by receipt time), daily volume (>100,000 per UTC day). Signals are recorded in `fraud_flags`; contributions are never rejected or deleted. Three open flags in 24h set `ranking_hold` and write an `antifraud.hold` audit row.
- **Admin** (`server/lib/admin.js`, `scripts/make-admin.mjs`): `is_admin` is granted only by the local script, never by the API. The admin dashboard covers overview, flag review (dismiss or confirm), hold list and clearing holds, global competition create and cancel, and the audit feed. Admins cannot hold their own account.
- **Notifications** (`server/lib/notify.js`): in-app only. Kinds are allowlisted and `data` keys are restricted. No invite code is ever stored in a notification.
- **UI**: `src/screens/Competitions.jsx` (contests, rankings, group competition form), `Notifications.jsx`, `Admin.jsx` (admin-only), and `src/lib/compete.js`. Links to them are on the signed-in Account screen. Routes: `#/competitions`, `#/notifications`, `#/admin`.

Tests: `npm run test:compete` (82 checks), added to CI with its own server, port 8791, and fresh DB.

Corrections made during this round:
- Ranking responses used to expose internal user ids. They now expose opaque tokens only.
- An admin-route validation error came back as 500 because two `HttpError` classes existed. There is now one shared class.
- The social re-friend check was a no-op assertion. It is now a real check against `/api/social`.

Not yet verified: the signed-in screens in a real browser (no Chromium download in this sandbox). Only server-rendered markup and the API tests are verified.
