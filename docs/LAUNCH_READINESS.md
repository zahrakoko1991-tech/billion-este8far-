# Launch readiness — BILLION ESTE8FAR (turn 7)

Branch `arena/253479e5-billion-este8far`, PR #3. Nothing here is merged, deployed, or published.

## 1. Environments: local, staging, production (kept separate)

| Environment | What it is | Status |
|---|---|---|
| Local tests | Express server + fresh SQLite DB on this sandbox; headless Chromium browser test | Passing (see report) |
| Staging | Not created. Needs a free host account, owner approval, and a non-production DB | Not done |
| Production | Not created. Needs owner approval and a real HTTPS host | Not done |

Nothing is verified on staging or production. Do not describe any URL as live.

## 2. Free hosting options (no card, no paid resource)

Preferred: **Cloudflare Workers + D1** (the Worker PoC is in `cloudflare/`). Free plan
limits, as published by Cloudflare and summarised by third parties (re-check on Cloudflare's
own pricing page at signup):

- Workers Free: 100,000 requests/day; 10 ms CPU per request; 50 subrequests per invocation.
- D1 Free: 5 million rows read/day; **100,000 rows written/day**; 500 MB per database; 10 databases.
- Limits reset at 00:00 UTC. Past a limit, requests fail until reset. Upgrading to the paid
  plan removes the limits but costs money; do not upgrade without approval.
- Third-party sources say the free plans need no card. **Confirm this on the signup page.
  If a card is requested, stop and ask the owner.**

Known risks for this app on the free tier:
- The 10 ms CPU limit is unmeasured for the bootstrap path (open risk from earlier turns).
- 100,000 written rows/day caps sync volume across all users. A large restore (1,488 items
  is well within it) can use a noticeable part of one day's allowance.
- Rate limits are per isolate, not global. A global limit needs a Durable Object (paid tier).

Alternative (not chosen): any host that needs a card. Do not use one without approval.

### Deployment steps (for when the owner approves)
1. Create a free Cloudflare account (no card, to be confirmed on the signup page).
2. `cd cloudflare && npx wrangler login` on the owner's machine (not in this sandbox).
3. `npx wrangler d1 create billion-este8far-staging` and put the binding in `wrangler.toml`.
4. Apply the migrations in `cloudflare/migrations/` to the staging database (check that they match `server/migrations/` 001 to 004 before applying).
5. Deploy the Worker to a **staging** route only. Then, inside `cloudflare/`, run `npm run test:contract` against it.
6. Set `PRODUCTION_API_URL` in the Android build only after staging passes and the owner approves.
7. Production deploy: owner approval required; no automated step does this.

## 3. Android release and install

- Application ID: `com.zahrakoko.royalistighfar` (owner-approved). Set in `build-apk.yml`
  and `release.yml` through `cap init`. The Android project is generated in CI, not committed.
- **Unresolved, must be decided by the owner before installing:** the repo cannot see the
  installed legacy app's package name or signing key. If it has the same application ID and
  the same signing certificate, installing a new APK **updates the legacy app in place**
  (its data stays, but the app is replaced). If the certificate differs, Android refuses the
  install. Confirm the installed app's package name and certificate on the phone, read-only,
  and decide before anything is installed.
- Debug builds: `build-apk.yml` (CI debug key, for testing only).
- Release builds: `release.yml` needs the owner's keystore, supplied as the
  `ANDROID_KEYSTORE_BASE64` / `ANDROID_KEYSTORE_PASSWORD` secrets. The workflow refuses
  debug-signed output. Keep the keystore out of git; never generate a new release key per build.
- The keystore must be backed up by the owner. Losing it means no future updates for this app.

### Safe test install (after the owner decides the update question above)
1. Export the old app's data first (see `LEGACY_RECOVERY.md`). Save the file and its hash.
2. Install the new APK on a **second** device or emulator if possible.
3. On the first device, install only after the owner has confirmed the package and certificate.
4. Sign in, restore the legacy file (dry run first), and check the restore report.

## 4. Security and privacy audit (this turn)

Checked with tests and code reading:

| Area | Result |
|---|---|
| Sessions | 32-byte random tokens stored only as SHA-256; 30-day TTL; password change revokes other sessions (accounts test) |
| Passwords | scrypt; same error for unknown accounts; per-IP and per-email login limits |
| Admin | `is_admin` read from the DB on every admin request; only `scripts/make-admin.mjs` grants it; admins cannot hold themselves (compete test) |
| Invite codes | Owner-only in every response: group list, detail, members, activity, stats, community, notifications (ownership and social tests; UI test confirms a member does not see it) |
| Rankings | Anonymous (0) and held users excluded; rows carry per-scope tokens; no internal user id in any ranking response (compete test) |
| Backups | Export requires a session for account users; restore is add-only and identity-checked (backup and legacy tests) |
| Rate limits | Login, registration, friend requests, invitations, group create/join, competitions, ingestion all limited (tests) |
| Data isolation | Two accounts in separate browser contexts: each sees its own friend code and own groups; no email leak (UI test) |

Findings still open (not fixed here):

1. **Ranking privacy default is `privacy_mode = 1` (nickname shown).** New users appear in
   the global ranking under their nickname by default. The safer default is 0 (not listed) with
   opt-in. This is an owner decision (item 5 in the owner list). Not changed.
2. **Group member lists expose the internal `userId` to co-members** (the UI uses it for role
   and remove actions). Other users' ids are not otherwise exposed. Recommended fix: an opaque
   per-group member token, like the ranking tokens. Not yet implemented.
3. **No password recovery and no email verification.** Needs an email provider (owner item 12).
   Until then a forgotten password means the account is lost.
4. Admin audit view shows raw action keys (e.g. `admin.grant`) rather than Arabic labels. Cosmetic.
5. An admin who was just granted the flag must reload the page once. Cosmetic/UX.
6. Backup files contain the device identity and all records. They are personal data; store
   them encrypted off-platform (owner item 7).
7. Rate-limit state is in memory: a restart resets it. Acceptable for a single process; not
   global on the Worker.

## 5. Owner checklist (single list)

1. Approve or refuse reading the installed old app's data (required for the real import).
2. Confirm the installed old app's package name and signing certificate, read-only, and decide the update question in section 3.
3. Confirm no-card signup on Cloudflare; approve creating a staging account.
4. Hold the release keystore and back it up.
5. Decide the ranking privacy default (recommend: not listed until opt-in).
6. Approve or refuse the group member-token change (finding 2).
7. Choose an email provider for password recovery (confirm it is free).
8. Test on a physical Android device (none has been used so far).
9. Decide where encrypted backup copies may be kept.
10. Approve PR #2 closure or retention; approve merge of PR #3 (not done).
11. Approve any staging or production deployment (none done).
