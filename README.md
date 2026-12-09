# BILLION ESTE8FAR 👑

A bespoke, luxury **Islamic Istighfar counter** — offline-first Web & PWA in
Black Onyx & Champagne Gold, plus a native **Android** build, built around
one principle:

> **Zero data loss. Every tap is durable, idempotent, and verifiably counted.**

![CI](https://github.com/zahrakoko1991-tech/billion-este8far-/actions/workflows/ci.yml/badge.svg)
![stack](https://img.shields.io/badge/stack-React%20%2B%20Vite%20%2B%20Express%20%2B%20SQLite%20%2B%20Capacitor-D4AF37)

---

## Quick start

```bash
npm install
npm run migrate        # create/upgrade the SQLite schema (idempotent)
npm run build          # build the PWA into dist/
npm start              # serve UI + API on http://localhost:8787
```

Development (hot reload, API on :8787, web on :5173):

```bash
npm run dev
```

---

## Testing (all required to pass — CI enforces every one)

| Command | What it proves | Needs server |
|---|---|---|
| `npm run test:unit` | migrations idempotence, schema CHECK constraints, daily/lifetime/streak math (UTC), **day-bucket partition (no loss/duplication across UTC boundaries)**, community sums, server-side group privacy, achievements, monotonic invariants | no |
| `npm run test:queue` | offline queue: enqueue, UUID dedupe, 1,000 rapid taps, sums, parked items, replay-safe removal, persistence | no |
| `npm run build` + `npm run validate:pwa` | production build; manifest icons/viewport/service-worker/shell correctness | no |
| `npm run validate:android` | Capacitor config, app id/name, minimal permissions, SDK levels, launcher/splash resources, brand colors, **per-build cleartext control** | no |
| `npm run verify` | **27 end-to-end API checks** incl. idempotent replay, validation, group authz, privacy labels, **CORS allowlist (native app yes / foreign origin no)**, `daily ≤ lifetime`, `community ≥ individual` | yes |
| `npm run test:stress` | 1 tap · 100 concurrent taps · 1,000-item batch · duplicate replays · **5 simultaneous identical flushes** · 413 atomicity · exact final totals | yes |
| `npm run test:offline` | **offline → reconnect → sync simulation** with the real queue module: 50 offline taps, exact flush, lost-response retry = 0 duplicates, queue survives reload, **uninstall/reinstall identity-wipe scenario** (old data intact + exportable, new identity starts at 0) | yes |

```bash
npm run verify         # 28 end-to-end API checks (server must be running)
npm run test:config    # API base rules + CORS allowlist
npm run test:sync      # sync recovery: outages, lost acks, resets, reloads, exactly-once
                       # (spawns its own server + temp DB; touches no real data)
npm run backup         # consistent snapshot → backups/*.db (safe while running)
npm run restore -- backups/<file>.db --force   # restore (archives current DB first)
npm test                 # unit + queue + PWA validators (no server needed)
npm run test:backup      # backup/restore, incl. restore→sync (66 checks)
npm run test:ratelimit   # rate limiter expiry + 50,000-entry cap (21 checks)
npm run test:accounts    # register/login/logout, revocation, password change, hashing, rate limits (29 checks, server must be running; run once per server start)
```

Test data uses run-scoped identities and **cleans up after itself** —
verification never contaminates real data. Full total across all seven
suites: **153 checks (0 failures)** — regenerated live inside every CI
release-kit build (`TEST_REPORT.md` in the artifact).

## Data safety: backup, restore, migrations

- **Migrations** (`server/migrations/*.sql`): versioned, applied once inside
  a transaction, recorded in `schema_migrations`. All statements are
  `IF NOT EXISTS` / `INSERT OR IGNORE` — re-running never destroys data.
  The server also runs pending migrations automatically on boot.
- **Backup**: `npm run backup` uses `VACUUM INTO` → a consistent snapshot
  *even while the server is running*, then verifies it with
  `PRAGMA integrity_check` and prints row counts. Output in `backups/`.
- **Scheduled backup**: `npm run backup:schedule` runs verified backups on
  an interval (`BACKUP_INTERVAL_MS`, default 6 h) with retention
  (`BACKUP_KEEP`, default 14) and never prunes the newest verified
  snapshot. On classic hosts, cron works too:
  `0 */6 * * * cd /app && npm run backup >> backups/backup.log 2>&1`.
- **Restore**: `npm run restore -- backups/<file>.db --force` verifies the
  backup first, then **moves the current DB aside** (`.pre-restore-<ts>`) —
  nothing is ever deleted.
- **Restore drill (executed)**: seed known data → backup → add more →
  full server restart (data survives) → stop server → restore → start →
  totals return **exactly** to the snapshot state, then the drill data is
  removed (live DB left at 0 rows).

### Deployment & storage persistence

SQLite lives in `data/royal-istighfar.db` (WAL mode). **Most cloud hosts
treat the container filesystem as ephemeral** — on any real deployment:

1. Mount a persistent volume over `/app/data` (and `/app/backups`).
2. Run `npm run backup` on a schedule (cron) and copy `backups/` to
   object storage.
3. Never commit `data/` or `backups/` — they are gitignored by design.

---

## Architecture

```
┌─────────────── Browser / Android WebView ───┐
│  React screens (Home · Sebha · Community ·  │
│  Honors · Circles · Profile)                │
│        │ optimistic +1                      │
│        ▼                                    │
│  IndexedDB sync queue  (UUID per tap)       │
│        │ debounced batch flush              │
└────────┼────────────────────────────────────┘
         ▼  POST /api/increments  (idempotent)
┌─────────────── Node.js (Express) ───────────┐
│  validation · dual rate limits · authz      │
│        │ INSERT … ON CONFLICT DO NOTHING    │
│        ▼                                    │
│  SQLite (WAL) — data/royal-istighfar.db     │
│  transactions = single source of truth      │
└─────────────────────────────────────────────┘
```

### Offline-first & idempotent sync (the core guarantee)

1. Every tap is written **locally first** (IndexedDB) with a client-generated
   **UUID** — the same UUID is the server's idempotency key.
2. A debounced flush POSTs batches (≤200 items each); the server inserts with
   `ON CONFLICT(id) DO NOTHING`, so **replays, retries, and duplicate or
   simultaneous flushes can never double-count or lose a tap**.
3. The UI always displays `server totals + queued totals`, so counts are
   correct in-session *and* after a reload before the queue flushes.
4. Poison items are isolated (batch → single-item retry → park after 5
   failures) so one bad record never blocks the rest of the queue. Parked
   items are **kept**, shown as *failed*, and can be re-armed from Profile.
5. Retryable failures (network, timeout, 408/429/5xx) back off exponentially
   with jitter: 2 s, 4 s, 8 s … capped at 5 min. The engine retries on its own;
   the user's *Sync now* and reconnecting bypass the backoff.
6. Sync states, per contribution and overall: **pending** (queued) →
   **syncing** (in flight) → **synced** (server-confirmed) or **failed**
   (retrying, or parked). The engine lives in `src/lib/syncEngine.js`, has no
   React dependency, and is covered by `npm run test:sync`.
7. The service worker caches the shell and API reads for offline start;
   mutations are **never** cached — the queue owns durability.

Verified by `test:stress`: 1 / 100 / 1,000 taps, duplicate batches,
5 simultaneous identical flushes → every id applied exactly once.

---

## API

| Method | Route | Purpose |
|---|---|---|
| GET | `/api/health` | liveness + DB probe (`503` if SQLite is unreachable) |
| GET | `/api/bootstrap?userId=` | profile + prefs + stats + community + groups (one round-trip) |
| POST | `/api/increments` | **idempotent** batch `{userId, items:[{id(uuid), amount(1-500), source, dhikr?, groupId?, createdAt}]}` |
| GET | `/api/stats?userId=` | daily/lifetime/streaks/90-day series |
| GET | `/api/achievements?userId=` | milestones, goal-days, source breakdown |
| GET | `/api/community` | global totals vs 1,000,000,000 goal, top circles |
| PUT | `/api/profile?userId=` | name/nickname/privacy mode |
| PUT | `/api/settings?userId=` | prefs (validated & clamped) |
| POST | `/api/groups` · `/api/groups/join` | create / join via 6-char code |
| GET | `/api/groups/:id` | members with **server-enforced** privacy labels |
| POST | `/api/groups/:id/leave` | leave (owner rules enforced) |
| GET | `/api/export?userId=` | full JSON data export |

## Security & privacy

- **Legal**: [Privacy Policy](docs/PRIVACY_POLICY.md) ·
  [Terms of Use](docs/TERMS_OF_USE.md) — also hosted by the app at
  `/privacy.html` and `/terms.html`. No accounts, no passwords, no ads,
  no analytics, no paid services — device-local UUID only.
- **Headers**: strict CSP (shell), `default-src 'none'` on API responses,
  `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`,
  COOP/CORP, minimal `Permissions-Policy`.
- **Input**: prepared statements everywhere, UUID/amount/source validation,
  control-char stripping, clamped settings, atomic batch rejection
  (one bad item → whole batch 400, zero partial writes).
- **Rate limits** (per userId, auto-pruned): increments 12,000 items/min +
  300 req/min; export 12/min. These guard availability — *identity-based
  fraud prevention requires authentication, a documented roadmap item*.
- **Authorization**: every group-attributed write checks membership (403);
  group member lists apply each member's privacy choice (name / nickname /
  anonymous) **server-side**.
- **No passwords, no trackers, no third-party analytics** (by design —
  nothing added without explicit approval). Identity is a device-local UUID.
- **CORS**: same-origin only (no CORS headers emitted).
- Achievement sharing renders aggregates only — never ids or private history.
  Full self-serve export at Profile → *Export my data*.

---

## Operations runbook

**Symptom: app shows `Sync failed: Server unavailable (HTTP 502)`.** A 502 is
generated by the reverse proxy, not by the app (the API never returns 502). It
means the proxy could not get a response from the Node process.

1. `curl -i https://<host>/api/health` — `200` means the process answers now;
   `503` means the DB probe failed; a proxy-generated 502 means Node is down
   or unreachable.
2. Check the process manager and logs for restarts or crashes around the
   incident (`[error]`, `[health]`, `ShutdownSignal` lines).
3. Confirm the proxy's idle timeout is below `keepAliveTimeout` (65 s).
4. Confirm the DB file is intact: `npm run backup` then the integrity check.

Nothing is lost during an outage: contributions stay in each device's queue
and are retried with backoff until the server confirms them. Server writes are
idempotent, so retries never double-count.

## Deploying to production

Full procedure: **[docs/PRODUCTION_RUNBOOK.md](docs/PRODUCTION_RUNBOOK.md)**
(backup, deploy, post-deploy checks, device reconciliation, recovery).

> This repository does not define a production hosting platform. Record the
> host in the runbook's "Host facts" table before deploying.

Configuration: `PORT`, `DATA_DIR`, `DB_FILE`, `ALLOWED_ORIGINS` (server, runtime)
and `VITE_API_BASE` (build time; `https://` origin only, never a sandbox host).
See the runbook §1.

Read-only production check: `npm run prod:check -- --url https://<host>`.

## Design system

Tokens in `src/styles/tokens.css`:

- Canvas `#070709` · surfaces `#101115→#16181E` · ivory `#F4F0E8` · sand `#9A958C`
- Multi-stop champagne-gold gradients (`#E6C775 / #D4AF37 / #C5A059`) —
  no flat `#FFD700`, ever
- Sparse dark emerald (`#0D3B2E / #145340`) for spiritual/active states
- **Amiri** (Arabic) + **Cormorant Garamond** (display) +
  **Plus Jakarta Sans** (UI), local fallbacks for offline
- 8-point-star lattice @ 4 % opacity, mihrab-arch headings, arabesque
  hairlines, safe-area insets everywhere

`npm run icons` re-renders all PNG assets (PWA + Android) from
`public/icon.svg` via `sharp`.

## PWA

- `manifest.webmanifest` with SVG + **PNG icons** (192/512/512-maskable)
- Service worker: precached shell, network-first navigation, network-first
  API reads with offline fallback, cache-first static; `sw.js` and
  `index.html` are always served `no-cache` so updates apply immediately
- Viewport lock (`user-scalable=no`) + `touch-action: manipulation` →
  no double-tap zoom while counting fast
- Haptics + synthesized acoustic clicks (no audio assets), both toggleable

---

## Android

The app is packaged with **Capacitor** (`android/`, app id
`com.zahrakoko.billioneste8far`, name **BILLION ESTE8FAR**, minSdk 24,
targetSdk 36, permissions: `INTERNET` only).

### Debug APK (personal testing)

**CI (recommended):** every green push runs the `android` job and uploads a
verified artifact — download **`royal-istighfar-debug-apk`** from the
workflow run (Actions → CI → artifacts).

**Locally** (needs JDK 21 + Android SDK):

```bash
npm run build && npx cap sync android
cd android && ./gradlew assembleDebug
# → android/app/build/outputs/apk/debug/app-debug.apk
```

### Talking to your server from the app

The WebView loads bundled assets (works fully offline); API calls go to:

1. `localStorage.ri_api_base` if set (runtime override), else
2. `VITE_API_BASE` at build time, else
3. **the published HTTPS server** (`PRODUCTION_API_BASE` in
   `src/lib/config.js`) — this is what the shipped APK uses, so the app
   talks to the real backend, never to `10.0.2.2`.

For the Android **emulator** or a LAN device over plain HTTP:

```bash
VITE_API_BASE=http://10.0.2.2:8787 npm run build && npx cap sync android   # emulator
VITE_API_BASE=http://192.168.1.10:8787 npm run build && npx cap sync android # LAN
```

HTTP API access in development is controlled **per build type**:
`android:usesCleartextTraffic` is a manifest placeholder — `true` for
`debug` builds, **`false` for `release` builds** (production is HTTPS-only),
and `android.allowMixedContent` defaults to `false`. Flip
`allowMixedContent` to `true` only for local HTTP experiments.

The server also ships a strict CORS allowlist: `capacitor://localhost` /
`https://localhost` (the native WebView origins) are allowed; every other
web origin gets no `Access-Control-Allow-Origin` header, so foreign sites
cannot drive the JSON API.

### Release signing (GitHub Secrets — never committed)

**Rules this project enforces:** the repository never generates, commits,
or prints private keys or passwords; CI never publishes anything
automatically; the debug APK artifact is never overwritten (release
uploads use the separate `royal-istighfar-release-apk` artifact).

**Step 1 — create the keystore on YOUR machine** (passwords are entered
interactively; never paste them into chat, issues, or files):

```bash
keytool -genkey -v -keystore royal-istighfar.jks -keyalg RSA \
  -keysize 2048 -validity 10000 -alias billioneste8far
```

Keep `royal-istighfar.jks` offline and backed up **outside** git — losing
it means you can never update the app under the same identity. It is
already covered by `.gitignore` (`*.jks`).

**Step 2 — add the four secrets** (web UI: Settings → Secrets and
variables → Actions → New repository secret; or CLI — the value is read
from a file/hidden prompt, never from command history):

```bash
base64 -w0 royal-istighfar.jks > keystore.b64        # macOS: base64 -i …
gh secret set ANDROID_KEYSTORE_BASE64 < keystore.b64
gh secret set ANDROID_KEYSTORE_PASSWORD              # typed at hidden prompt
gh secret set ANDROID_KEY_ALIAS                      # billioneste8far
gh secret set ANDROID_KEY_PASSWORD                   # typed at hidden prompt
rm -f keystore.b64                                   # remove the local copy
```

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | base64 of your `.jks` (file redirect only — never on the command line) |
| `ANDROID_KEYSTORE_PASSWORD` | keystore password (hidden prompt) |
| `ANDROID_KEY_ALIAS` | key alias (`billioneste8far`) |
| `ANDROID_KEY_PASSWORD` | key password (hidden prompt) |

**Step 3 — run the signed build** (Actions → “Release APK (signed)” →
Run workflow, or `gh workflow run release.yml`). The workflow:

- **refuses to run** with a clear `::error::` if any secret is missing —
  it never uploads an unsigned or mislabeled “release” APK;
- materializes the keystore only inside the job, then **purges it**
  (`if: always()`);
- **verifies the signature with `apksigner verify --print-certs`** —
  an unsigned/tampered APK fails the job;
- uploads artifact `royal-istighfar-release-apk` (90-day retention),
  separate from `royal-istighfar-debug-apk`;
- **publishes nothing** (no GitHub Release, no store upload).

**Step 4 — verify locally after download:**

```bash
apksigner verify --print-certs royal-istighfar-release.apk
```

**Legal pages:** [`docs/PRIVACY_POLICY.md`](docs/PRIVACY_POLICY.md) ·
[`docs/TERMS_OF_USE.md`](docs/TERMS_OF_USE.md) — also served by the app
itself at `/privacy.html` and `/terms.html` (bilingual AR/EN, Royal
styling, zero third-party resources).

**Production URL check:** `gh workflow run health-check.yml
-f url=https://your-domain` runs an HTTPS + certificate + security-header
health check from GitHub’s network (manual only).

---

## GitHub Actions

- **`ci.yml`** (every push & PR): `npm ci` → migrate → unit tests → queue
  tests → production build → PWA validation → Android config validation →
  start server (health-gated) → 28-check verification → counter stress
  test → offline/reinstall simulation → build debug APK (ZIP-magic
  verified) → **release-kit build** (re-runs all seven suites against a
  fresh private server and embeds the results in `TEST_REPORT.md`) →
  upload two artifacts: `royal-istighfar-release-kit`
  (ZIP: APK + `TEST_REPORT.md` + `INSTALL.md` + `SHA256SUMS.txt`) and
  `royal-istighfar-debug-apk` (the raw APK).
  No step uses error suppression; a failed health poll, missing APK, or
  any failing suite fails the job.
- **`release.yml`** (manual): secrets-gated signed release build.

## Known limitations / roadmap

- Identity is device-local (no cross-device sync yet); the schema is ready
  for an auth provider to attach `users.id` to real accounts.
- Rate limits are per-device-id — real anti-fraud needs authentication.
- Day boundaries are computed in **UTC** for server/client agreement.
- Community aggregates are cached for 5 s and invalidated on every write in
  the process. A multi-process deployment would need a shared cache or a
  maintained totals table.
