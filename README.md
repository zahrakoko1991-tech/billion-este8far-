# ROYAL ISTIGHFAR 👑

A bespoke, luxury **Islamic Istighfar counter** — offline-first Web & PWA in
Black Onyx & Champagne Gold, built around a single principle:

> **Zero data loss. Every tap is durable, idempotent, and verifiably counted.**

![stack](https://img.shields.io/badge/stack-React%20%2B%20Vite%20%2B%20Express%20%2B%20SQLite-D4AF37)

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

Verification & data safety:

```bash
npm run verify         # 22 end-to-end API checks (server must be running)
npm run test:sync      # sync recovery: outages, lost acks, resets, reloads, exactly-once
                       # (spawns its own server + temp DB; touches no real data)
npm run backup         # consistent snapshot → backups/*.db (safe while running)
npm run restore -- backups/<file>.db --force   # restore (archives current DB first)
```

---

## Architecture

```
┌─────────────── Browser (PWA) ───────────────┐
│  React screens (Home · Sebha · Community ·  │
│  Honors · Circles · Profile)                │
│        │ optimistic +1                      │
│        ▼                                    │
│  IndexedDB sync queue  (UUID per tap)       │
│        │ debounced batch flush              │
└────────┼────────────────────────────────────┘
         ▼  POST /api/increments  (idempotent)
┌─────────────── Node.js (Express) ───────────┐
│  validation · rate limit · privacy rules    │
│        │ INSERT … ON CONFLICT DO NOTHING    │
│        ▼                                    │
│  SQLite (WAL) — data/royal-istighfar.db     │
│  transactions = single source of truth      │
└─────────────────────────────────────────────┘
```

### Offline-first & idempotent sync (the core guarantee)

1. Every tap is written **locally first** (IndexedDB) with a client-generated
   **UUID** — the same UUID is the server's idempotency key.
2. A debounced flush POSTs batches; the server inserts with
   `ON CONFLICT(id) DO NOTHING`, so **replays, retries, and duplicate
   flushes can never double-count or lose a tap**.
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

### Database & migrations

- SQLite via Node's built-in `node:sqlite` (no native build step).
- Versioned SQL in `server/migrations/*.sql`, applied once, inside a
  transaction, recorded in `schema_migrations`. All statements are
  `IF NOT EXISTS` / `INSERT OR IGNORE` — **re-running never destroys data**.
- The server runs pending migrations automatically on boot.

### Backup & restore

- `npm run backup` uses `VACUUM INTO` → a consistent snapshot **even while
  the server is running**, then verifies it with `PRAGMA integrity_check`.
- `npm run restore -- <file> --force` verifies the backup, then **moves the
  current DB aside** (`.pre-restore-<ts>`) — nothing is ever deleted.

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

Security posture: prepared statements everywhere, input validation &
clamping, control-character stripping, per-user rate limiting, no CORS
(same-origin), no stack traces leaked, membership checks on every
group-attributed write.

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

> **Platform status:** this repository does not define a production hosting
> platform. There is no Dockerfile, `fly.toml`, `render.yaml`, or similar, and
> no deploy workflow. Until one is chosen, production = whichever host runs
> `npm start` against the live `data/` directory. Record that host here.

Procedure (applies to any host):

1. **Back up first.** `npm run backup` → confirm `backups/*.db` passed
   `integrity_check`. Copy it off the host.
2. **Deploy the code** (both halves together): `npm ci && npm run build`.
3. **Migrate** (idempotent; no pending migrations in this release):
   `npm run migrate`.
4. **Restart gracefully**: send `SIGTERM` to the old process, then start with
   `npm start`. The server closes the DB cleanly; devices keep their queues.
5. **Verify**: `curl -i https://<host>/api/health` → `200 {"ok":true,"db":"ok"}`.
   Then open the app and confirm the header shows *synced* or *pending*, not
   *failed*. Queued contributions on devices are unaffected by the deploy.

Rollback: stop the new process, restore the previous build, start. The schema
is unchanged, so no database rollback is needed.

## Design system

Tokens live in `src/styles/tokens.css`:

- Canvas `#070709` · surfaces `#101115→#16181E` · ivory text `#F4F0E8` ·
  sand metadata `#9A958C`
- Multi-stop champagne-gold gradients (`#E6C775 / #D4AF37 / #C5A059`) for
  every metallic surface — no flat `#FFD700`
- Sparse dark emerald (`#0D3B2E / #145340`) for spiritual/active states
- Type: **Amiri** (Arabic) + **Cormorant Garamond** (display) +
  **Plus Jakarta Sans** (UI), with local fallbacks for offline
- 8-point-star geometric lattice at 4 % opacity, mihrab-arch headings,
  arabesque hairline dividers, safe-area insets everywhere

## PWA

- `manifest.webmanifest` (standalone, theme `#070709`, shortcuts)
- Service worker: precached shell, network-first navigation, network-first
  API reads with offline fallback, cache-first static
- Viewport lock (`user-scalable=no`) + `touch-action: manipulation` on
  controls → no double-tap zoom while counting fast
- Haptics (`navigator.vibrate`) and synthesized acoustic clicks (no audio
  assets), both user-toggleable

## Privacy

- **No passwords, no trackers, no third-party analytics.** Identity is a
  device-local UUID stored in `localStorage`.
- Group visibility is chosen per user (full name / nickname / anonymous)
  and enforced **server-side** in every member listing.
- Achievement sharing renders a watermarked card with aggregates only —
  never ids or private history.
- Full self-serve export at Profile → *Export my data*.

## Known limitations / roadmap

- Identity is device-local (no cross-device account sync yet) — the schema
  is ready for an auth provider to attach `users.id` to real accounts.
- Community totals are server-authoritative but refresh every 30 s on the
  Community screen (no push channel yet).
- Day boundaries are computed in **UTC** for server/client agreement.
- Community aggregates are cached for 5 s and invalidated on every write in
  the process. A multi-process deployment would need a shared cache or a
  maintained totals table.
