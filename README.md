# ROYAL ISTIGHFAR 👑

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
| `npm run test:unit` | migrations idempotence, schema CHECK constraints, daily/lifetime/streak math (UTC), community sums, server-side group privacy, achievements | no |
| `npm run test:queue` | offline queue: enqueue, UUID dedupe, 1,000 rapid taps, sums, parked items, replay-safe removal, persistence | no |
| `npm run build` + `npm run validate:pwa` | production build; manifest icons/viewport/service-worker/shell correctness | no |
| `npm run validate:android` | Capacitor config, app id/name, minimal permissions, SDK levels, launcher/splash resources, brand colors | no |
| `npm run verify` | **22 end-to-end API checks** incl. idempotent replay, validation, group authz, privacy labels | yes |
| `npm run test:stress` | 1 tap · 100 concurrent taps · 1,000-item batch · duplicate replays · **5 simultaneous identical flushes** · 413 atomicity · exact final totals | yes |

```bash
npm test   # unit + queue + pwa + android validators (no server needed)
```

Test data uses run-scoped identities and **cleans up after itself** —
verification never contaminates real data.

## Data safety: backup, restore, migrations

- **Migrations** (`server/migrations/*.sql`): versioned, applied once inside
  a transaction, recorded in `schema_migrations`. All statements are
  `IF NOT EXISTS` / `INSERT OR IGNORE` — re-running never destroys data.
  The server also runs pending migrations automatically on boot.
- **Backup**: `npm run backup` uses `VACUUM INTO` → a consistent snapshot
  *even while the server is running*, then verifies it with
  `PRAGMA integrity_check` and prints row counts. Output in `backups/`.
- **Restore**: `npm run restore -- backups/<file>.db --force` verifies the
  backup first, then **moves the current DB aside** (`.pre-restore-<ts>`) —
  nothing is ever deleted.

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
   failures) so one bad record never blocks the rest of the queue.
5. The service worker caches the shell and API reads for offline start;
   mutations are **never** cached — the queue owns durability.

Verified by `test:stress`: 1 / 100 / 1,000 taps, duplicate batches,
5 simultaneous identical flushes → every id applied exactly once.

---

## API

| Method | Route | Purpose |
|---|---|---|
| GET | `/api/health` | liveness |
| GET | `/api/bootstrap?userId=` | profile + prefs + stats + community + groups |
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
`com.zahrakoko.royalistighfar`, name **ROYAL ISTIGHFAR**, minSdk 24,
targetSdk 36, permissions: `INTERNET` only).

### Debug APK (personal testing)

**CI (recommended):** every green push runs the `android` job and uploads a
verified artifact — download **`royal-istighfar-debug-apk`** from the
workflow run (Actions → CI → artifacts).

**Locally** (needs JDK 17 + Android SDK):

```bash
npm run build && npx cap sync android
cd android && ./gradlew assembleDebug
# → android/app/build/outputs/apk/debug/app-debug.apk
```

### Talking to your server from the app

The WebView loads bundled assets (works fully offline); API calls go to:

1. `localStorage.ri_api_base` if set (runtime override), else
2. `VITE_API_BASE` at build time, else
3. `http://10.0.2.2:8787` — the Android **emulator's** host loopback.

For a physical device on your LAN:

```bash
VITE_API_BASE=http://192.168.1.10:8787 npm run build && npx cap sync android
```

`android:usesCleartextTraffic="true"` exists so this HTTP LAN/emulator API
works — **remove it when deploying against HTTPS**.

### Release signing (GitHub Secrets — never committed)

CI never publishes a signed release unless secrets exist. Configure
(Settings → Secrets and variables → Actions):

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | base64 of your `.jks` (`base64 -w0 royal-istighfar.jks`) |
| `ANDROID_KEYSTORE_PASSWORD` | keystore password |
| `ANDROID_KEY_ALIAS` | key alias |
| `ANDROID_KEY_PASSWORD` | key password |

Create the keystore locally and keep it offline:

```bash
keytool -genkey -v -keystore royal-istighfar.jks -keyalg RSA \
  -keysize 2048 -validity 10000 -alias royalistighfar
```

Then run the **“Release APK (signed)”** workflow (Actions →
release.yml → Run workflow). It **fails loudly if any secret is missing**
and never uploads an unsigned/mislabeled APK.

---

## GitHub Actions

- **`ci.yml`** (every push & PR): `npm ci` → migrate → unit tests → queue
  tests → production build → PWA validation → Android config validation →
  start server (health-gated) → 22-check verification → counter stress test
  → build debug APK (ZIP-magic verified) → upload artifact.
  No step uses error suppression; a failed health poll or missing APK fails
  the job.
- **`release.yml`** (manual): secrets-gated signed release build.

## Known limitations / roadmap

- Identity is device-local (no cross-device sync yet); the schema is ready
  for an auth provider to attach `users.id` to real accounts.
- Rate limits are per-device-id — real anti-fraud needs authentication.
- Day boundaries are computed in **UTC** for server/client agreement.
- The Android APK build itself runs in CI (this environment has no Android
  SDK/JDK); configuration is validated locally by `npm run validate:android`.
