# Proxy IP attribution and rate-limit review

## Code findings

### Address extraction / trust boundary

- **Cloudflare Worker:** `cloudflare/src/worker.js` now obtains the client address through `cloudflareClientIp()` in `server/lib/clientIp.js`. It uses the `CF-Connecting-IP` header only. It does not read or fall back to `X-Forwarded-For`; a missing/empty CF header becomes the conservative shared key `unknown` (which may throttle unrelated clients, so production Cloudflare traffic must provide the header).
- **Express:** startup now calls `configureTrustProxy(app)`. With no `TRUST_PROXY`, Express trust proxy is explicitly disabled; `expressClientIp()` uses `req.ip`/the socket address, not a manually parsed forwarding header. `X-Forwarded-For` cannot change the limiter identity by default.
- Optional `TRUST_PROXY` is a comma-separated explicit list of trusted IPs/CIDRs or Express network aliases. Boolean trust (`true`/`false`) and numeric hop counts are rejected; Express validates entries at startup. Set only the actual proxy's address/network and ensure the service cannot be reached around that proxy. Avoid broad aliases such as `uniquelocal` in an internet-reachable deployment unless the network boundary makes them safe.
- The Worker uses an Express-like shim without `.set()`. The shared trust-configuration helper deliberately skips that shim; the Worker has its own CF-header-only path.

### Rate-limit keys and limits

All local in-memory rate-limit windows are fixed windows of **60 seconds**, with up to **50,000 keys per limiter**. The limiter evicts oldest keys at its cap, which can reset a key under high-cardinality load; it is a bounded-memory safeguard, not a globally durable quota.

| Operation | Key(s) | Limit |
|---|---|---:|
| Account registration | client IP | 20/min |
| Login | client IP **and** normalized email | 30/min/IP; 10/min/email |
| Password change | account ID | 10/min |
| Failed group invite-code lookup | server-issued user ID **and** client IP | 19/min/account; 100/min/IP |
| Group creation | user ID | 10/min |
| Group invitations | actor ID | 30/min, plus daily invitation cap |
| Friend requests | user ID | 10/min |
| Competition join/create | user ID | 30/min / 10/min |
| Admin competition creation | account ID | 20/min |
| Increment ingest | user ID | 3,000 items/min and 300 requests/min |
| Data export | user ID | 12 weighted units/min; each export costs 6 units (at most 2 calls/min) |

Failed invite-code guesses consume both the per-account and per-network buckets; successful lookups consume neither. The split makes a single account hit its own 19/min cap while allowing a shared network up to 100/min before the network-wide cap. Authenticated identities come from the session, not a client-chosen user ID.

## Changes and tests

- Added `server/lib/clientIp.js`; wired explicit Express proxy trust and the Worker's CF-only extraction through the shared helper.
- Changed group invite-code brute-force limiting from 19 attempts per IP alone to dual per-account (19/min) and per-IP (100/min) limits.
- Added `scripts/proxy-ip-test.mjs` (included in `npm test`): tests CF header selection over forged XFF, missing-CF fallback, Express's default rejection of spoofed XFF, explicit trusted-proxy handling, and refusal of blanket/hop-count trust settings.
- Added `scripts/worker-ip-test.mjs` to the real Wrangler suite: attempts to bypass registration throttling using varied forged XFF; validates per-account group-code caps, a 100/min network cap across accounts, and independent network buckets. This test ran on the local Worker/DO, not on a deployed Cloudflare zone.
- The first Worker gate run after wiring trust configuration exposed that the Worker’s Express shim has no `.set()` method. The shared configurator was corrected to apply trust settings only to real Express apps; the Worker remains on its CF-only adapter. The rerun succeeded.
- Verification after the changes: `npm test` passed (unit 13, queue 14, proxy-IP 3, PWA 47); Express `scripts/verify.mjs` passed 43/43; Express authorization audit passed 447 checks/0 failures; `npm run test:ratelimit` passed 21/21; Worker build passed; Worker gate passed 10/10, including 4 Worker IP/rate-limit checks and route parity 68/68.

## Staging operator actions still required

1. **Cloudflare Worker staging:** route API traffic through Cloudflare so the Worker receives the platform-supplied `CF-Connecting-IP`. Do not use a client-supplied `X-Forwarded-For` for attribution. Confirm at the staging edge that inbound client-provided `CF-Connecting-IP` is replaced/controlled by Cloudflare; the local Wrangler test cannot establish an edge trust boundary.
2. **If staging runs Express behind a proxy:** configure `TRUST_PROXY` with the proxy's exact peer IP/CIDR list and configure firewall/network access so only that proxy can reach Express. Leave it unset when directly exposed. Never set it to `true` or a hop count; the code rejects those values.
3. Configure an edge/shared rate-limit service if Express is horizontally scaled or the deployment needs quotas to survive process/DO eviction/restart. The current in-memory limiter is per running application instance; it is not a durable or cross-instance abuse-control system.
4. Exercise registration, login, and group-code limits through the actual staging route/proxy and review logs/429 behavior without recording credentials or invite secrets.

No dashboard values, live proxy configuration, production endpoint, or hosted edge behavior were changed or tested in this local review.
