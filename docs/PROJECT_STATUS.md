# ROYAL ISTIGHFAR — project audit and status

Status as of 2026-12-09. This is the single consolidated status document. Each row says
what is **done and tested**, what is **blocked** (and by whom), and what is **not started**.
"Production verified" means checked against the real production server. No row is marked
verified until that check has run.

## Phase status

| Phase | Scope | Status | Production verified |
|---|---|---|---|
| 1 | Full audit and prioritized plan | Done (this document) | n/a |
| 2 | Protect existing contributions; backup and restore | Backup/restore done and tested (`npm run test:backup`, 54/54). Account-based device recovery not started. | No |
| 3 | Backend hardening and sync | Partly done (see below). Production 502 not reproduced or resolved. | No |
| 4 | Real production hosting | **Blocked: owner decision and account** | No |
| 5 | Android release management | **Blocked: owner must create and hold the release keystore** | No |
| 6 | Premium design | Not started | n/a |
| 7 | User accounts, communities, invite codes | Not started (large; needs product decisions) | No |
| 8 | Competitions | Not started | No |
| 9 | Prizes and rewards | **Blocked: legal and sponsor decisions** | No |
| 10 | Anti-fraud and fairness | Not started (design needed before any ranking ships) | No |
| 11 | Administrator dashboard | Not started | No |
| 12 | Notifications and growth | Not started | No |
| 13 | Full test suite | Existing suites pass (see below). New suites for phases 7–12 do not exist yet. | No |
| 14 | GitHub and release management | Partly done (PR #3 CI green; PR #2 not reconciled) | n/a |
| 15 | Final production launch | **Not ready. Do not announce.** | No |

## Current test results (local, on this branch)

| Suite | Command | Result |
|---|---|---|
| Backup and restore | `npm run test:backup` | 54 passed, 0 failed |
| Configuration and CORS | `npm run test:config` | 16 passed, 0 failed |
| Sync recovery (fault injection, exactly-once) | `npm run test:sync` | 26 passed, 0 failed |
| API smoke test | `npm run verify` | 22 passed, 0 failed |
| Production build | `npm run build` | Passes |

The rate-limit change in `server/index.js` (time pruning and a 50,000-entry cap) is covered
only by the API smoke test, which passes. It has no dedicated unit test yet.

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
6. **Service worker caches API GETs by URL** (`public/sw.js`). Responses from one device
   could be served to another after a sign-in change. Needed before accounts exist.
7. **The API has no authentication.** Anyone who knows a device identity can post or read
   its totals. Blocks accounts, private circles and rankings.
8. **`ensureUser` and the rate limit run before per-item validation** (`server/index.js`).
9. **Per-item group lookups** in `POST /api/increments` (efficiency, not correctness).
10. **Sticky memory fallback** in `src/lib/syncQueue.js`: once IndexedDB fails in a session,
    the app stays on localStorage until reload.
11. **Stale README** ("22 end-to-end checks"; sync guarantees).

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

1. **Production hosting.** Free hosting does not meet the requirements:
   - Render's free web services have an ephemeral disk, so a SQLite database is lost on
     every restart or redeploy, and they spin down after 15 minutes idle. Render says they
     are not for production. Its paid plans add a persistent disk.
   - **Decision:** approve a paid host with a persistent disk (or a database service with
     backups), and the monthly cost. Nothing will be created or charged until you approve it.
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

## Next actions (in order)
1. Owner: choose a hosting plan and approve its cost (decision 1).
2. Owner: create the release keystore and add it as a secret (decision 2).
3. Owner: answer decisions 3–5.
4. Engineering (no owner action needed): build the account API and device credentials
   after decision 3; add authentication tests; add a dedicated rate-limit test.
