# Backend route parity matrix (audited 2026-12-10)

Scope: all routes registered in `server/index.js`. The checkout at base/working HEAD contains an Express + Node `node:sqlite` server and **no Cloudflare Worker entrypoint, Wrangler configuration, Durable Object, D1/SQLite adapter, or Worker workflow**. Therefore Worker coverage is 0/15; this is not a claim of parity. “Integration suite” means HTTP requests against a fresh, isolated SQLite file and the real Express process.

| Method | API path | Function | Express status | Worker status | Test name / result | Security notes |
|---|---|---|---|---|---|---|
| GET | `/api/health` | Liveness + DB connectivity + migration count | Implemented | Missing | health/db check — passed | No secrets in response |
| GET | `/api/version` | API/product contract | Implemented | Missing | version contract — passed | Static version 1 |
| GET | `/api/bootstrap` | Profile, preferences, stats, community, memberships | Implemented | Missing | bootstrap/private default — passed | `userId` is not authenticated |
| POST | `/api/increments` | Idempotent count batches | Implemented | Missing | insert/replay/mixed batch/cross-account UUID collision/validation — passed | Transactional; membership checked; identity remains spoofable |
| GET | `/api/stats` | Daily/lifetime/streak history | Implemented | Missing | real transaction sums — passed | `userId` is not authenticated |
| GET | `/api/achievements` | Derived milestones and source totals | Implemented | Missing | totals derived from records — passed | `userId` is not authenticated |
| GET | `/api/community` | Global real aggregates | Implemented | Missing | aggregates + no group data — passed | Private group names/codes removed from global output |
| PUT | `/api/profile` | Display fields/privacy mode | Implemented | Missing | anonymous-label privacy flow — passed | No authentication; submitted identity can be spoofed |
| PUT | `/api/settings` | Persisted preferences | Implemented | Missing | validated persistence round-trip — passed | Group membership checked for activeGroup |
| POST | `/api/groups` | Create circle and owner membership | Implemented | Missing | create/invite — passed | Invite code is a bearer secret; visible to members only |
| POST | `/api/groups/join` | Join by invite code | Implemented | Missing | second account joins — passed | Approved product behavior is direct entry by code; no approval toggle exists |
| GET | `/api/groups` | Caller-ID membership list | Implemented | Missing | group list — passed | Caller ID is not authenticated |
| GET | `/api/groups/:id` | Private group detail | Implemented | Missing | member detail/non-member 404/no raw account IDs — passed | Membership gate applied before reading details |
| POST | `/api/groups/:id/leave` | Member/owner departure | Implemented | Missing | member leave/owner conflict/last-owner deletion — passed | Owner cannot leave while others remain |
| GET | `/api/export` | Export profile/settings/transactions | Implemented | Missing | complete user-data export — passed | Export is currently selected by unauthenticated `userId` |

## Missing product APIs

Authentication/accounts/sessions/password reset, friends, blocks, notifications, competitions, rankings/leaderboards, group privacy configuration and admin tools are **not implemented** in Express or Worker. They have not been substituted with mock routes or UI. They require product/backend work before multi-user launch.

## Test evidence

`npm test` starts the real Express server with a newly generated temporary SQLite file and runs 37 HTTP assertions in `scripts/verify.mjs`, including calls covering all 15 API routes, CORS, validation, group privacy, idempotency collisions, concurrent replays and rate limits. It then restarts the server against the same SQLite file and verifies a committed count remains. The initial migration runs on the clean DB and is skipped on restart; only the temporary test directory is removed. Latest result: 37 passed, 0 failed, plus migration/restart persistence passed. No Worker test is possible because Worker code/configuration is absent. No staging deployment or Android-device test was performed.
