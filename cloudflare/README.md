# BILLION ESTE8FAR — Cloudflare Worker (staging)

The Worker runs the **same server code** as `server/index.js`. `cloudflare/build.mjs`
bundles it with a synchronous SQL shim over one SQLite-backed Durable Object
(`BillionState`). It is not a separate re-implementation, and it is not deployed
to production.

| File | Purpose |
| --- | --- |
| `src/worker.js` | Entry point. Forwards `/api/*` to the Durable Object and serves static assets otherwise. Includes the staging-only `/api/staging/grant-admin` hook. |
| `shim/db-do.js` | `getDb()` / `tx()` over `ctx.storage.sql`. Replaces `server/db.js` in the bundle. |
| `shim/express.js`, `shim/fs.js` | Minimal Express-compatible router and the file shims the server needs. |
| `build.mjs` | Builds `dist/worker.js` and embeds the migrations. |
| `wrangler.toml` | Worker config. `ENVIRONMENT = "staging"`. There is no production environment here. |
| `worker-gate.mjs` | Runs the black-box suites on a fresh Worker per suite, plus the route-parity check. |

## Verification

- `node cloudflare/worker-gate.mjs` (after `npm run build && node cloudflare/build.mjs`):
  - `e2e-api`, `verify`, `accounts`, `ownership`, `stress`: black-box suites. `accounts` and `ownership` skip a few direct-database checks, and the count is printed.
  - `parity-test`: one two-account-plus-one scenario covering accounts, friends, blocks, groups and invite codes, competitions, rankings, admin, notifications, privacy and logout. It takes every reference from an API response. The same file runs against Express (`API_BASE=http://127.0.0.1:8787`).
  - `route parity`: every registered route is sent to Express and to the Worker with the same requests. The matrix is written to `docs/ROUTE_PARITY.json`.
- `social-test` and `compete-test` remain Node-only. Their opaque references are read from the database, so they cannot run against the Worker. Their Express results are in the Node gate.

## Staging secrets

- `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`: GitHub `staging` environment secrets, used only by the deploy steps of `deploy-staging.yml`.
- `STAGING_BOOTSTRAP_SECRET` (32+ characters): optional. When set, enables the staging-only admin grant hook. Without it the hook returns 404.
- Locally, put these in `cloudflare/.dev.vars`. That file is gitignored and must never be committed.

## Known limits (not verified)

- Real Cloudflare behaviour: latency, per-object storage limits, Durable Object eviction.
- Concurrency under load on the real platform.
- Restore from backup on the platform.

`contract-test.mjs` belongs to the earlier D1 proof of concept and is kept only for reference. It is not part of any gate.
