# Cloudflare Workers + D1 — isolated proof of concept

**Status: IMPLEMENTED and LOCALLY TESTED. NOT DEPLOYED. No Cloudflare account has been used.**

This folder is a proof of concept. It does not replace the Express server in `server/`,
and it does not hold or migrate any real user data.

## What it contains

| File | Purpose |
|---|---|
| `src/worker.js` | The API, route-for-route with `server/index.js`, using D1 instead of `node:sqlite`. |
| `migrations/0001_init.sql` | Same schema as `server/migrations/001_init.sql`. |
| `wrangler.toml` | Worker config. The database id is a **placeholder**: create a real one with `wrangler d1 create` only after owner approval. |
| `contract-test.mjs` | Runs one scenario (57 steps) against two base URLs and compares every response. |

The rate limiter is the same module as the Express server (`server/lib/rateLimit.js`).

## Run locally

```sh
cd cloudflare && npm install
npx wrangler d1 migrations apply royal-istighfar-poc --local --persist-to /tmp/ri-poc
npx wrangler dev --local --port 8788 --persist-to /tmp/ri-poc      # Worker
DB_FILE=/tmp/ri-express.db PORT=8787 node ../server/index.js      # Express, same contract
npm run test:contract -- --a http://127.0.0.1:8787 --b http://127.0.0.1:8788
```

Both servers must start with empty databases for a clean run. Each run uses fresh user and
transaction IDs, so repeated runs against the same servers also pass.

## Test results (2026-12-09, local only)

- Contract test: **57/57 passed**, repeated twice on the same servers.
- Mutation: reintroducing `invite_code` in the Worker's public community query → the
  contract test fails with `community: no invite codes exposed` and `community (public)`.
- Backup and restore (local D1): `wrangler d1 export` produced a 9,121-line dump. Loading it
  into a fresh database restored **9,042 transactions, total 9,159, 9,042 unique IDs, 15 users**,
  matching the source exactly.

## Not yet verified (requires a Cloudflare account or a deploy)

- Behaviour on real Cloudflare infrastructure, including latency and D1 write speed.
- CPU time per request on the real platform (Free plan limit: 10 ms). Local `wrangler dev`
  does not measure this. Bootstrap is the heaviest route.
- Daily quotas under load (100,000 requests/day; 100,000 rows written/day; 5,000,000 rows read/day).
- Concurrency behaviour under real load. The contract test's concurrency step runs locally only.
- Restore into a real D1 database and Time Travel restore.

## Known differences from the Express server (documented, accepted for the PoC)

1. **Rate limit is per isolate**, not global. A global limit needs a Durable Object (paid).
2. **No 5-second community cache.** Stats are computed per request.
3. **Batch writes are chunked** (100 statements per D1 batch). Each chunk is atomic, and the
   whole request is idempotent by transaction id, so retries cannot double-count.
4. **Health reports `uptimeSec: null`** (no process uptime in Workers).
5. **Static frontend is not served** by this Worker. The PoC covers the API only.

## Limits that matter (see docs/HOSTING_EVALUATION.md)

- 10 ms CPU per request on Free (not measurable locally).
- 100,000 requests per day across the account; 100,000 rows written per day.

## Owner actions before any deploy

1. Create or confirm a Cloudflare account (email signup). No card should be needed on the Free
   plan, but confirm this on the signup page.
2. Run `wrangler d1 create royal-istighfar-poc` and put the returned id in `wrangler.toml`.
3. Decide the off-platform backup location (encrypted export).
