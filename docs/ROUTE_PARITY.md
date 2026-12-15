# Route parity matrix

Generated from `node scripts/route-parity.mjs` (Express vs Worker) and checked against the
suites that run on the Worker. Regenerate with the Worker gate; the JSON is `docs/ROUTE_PARITY.json`.

- Routes registered on Express: 68 (introspected from the app, not guessed)
- Identical HTTP status on both targets for the same requests: 68 / 68
- Routes missing on the Worker: 0
- Routes not referenced by any Worker-run suite: 2 (GET /manifest.webmanifest, GET /sw.js)

This is a routing/status contract check, not proof of full business-function parity. Social and competition suites exercise the Node backend; worker-gate currently reports those behaviors as unverified on the Worker.

**anon** and **auth** show HTTP status codes as `Express / Worker` for the same request
(auth = a registered account, unknown probe id). These show routing and access-control parity.
**Functional coverage** lists the Worker-run suites whose source names the route. It is a text
reference, not a pass/fail result. Pass/fail is in each suite's output (see the Worker gate).

Worker-run suites: `e2e-api` (48 checks), `verify` (29), `accounts` (28), `ownership` (31),
`stress` (9), `parity` (73, same assertions on Express and Worker). Node-only: `social` (193),
`compete` (84), which read the database directly.

| Method | Route | anon (Express / Worker) | auth (Express / Worker) | Match | Functional coverage (Worker-run suites) |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/achievements` | 400 / 400 | 200 / 200 | yes | verify, ownership, parity |
| GET | `/api/admin/audit` | 401 / 401 | 403 / 403 | yes | parity |
| POST | `/api/admin/competitions/:id/cancel` | 401 / 401 | 403 / 403 | yes | parity |
| POST | `/api/admin/competitions` | 401 / 401 | 403 / 403 | yes | parity |
| POST | `/api/admin/flags/:id` | 401 / 401 | 403 / 403 | yes | parity |
| GET | `/api/admin/flags` | 401 / 401 | 403 / 403 | yes | parity |
| GET | `/api/admin/holds` | 401 / 401 | 403 / 403 | yes | parity |
| GET | `/api/admin/overview` | 401 / 401 | 403 / 403 | yes | parity |
| POST | `/api/admin/users/:userId/hold` | 401 / 401 | 403 / 403 | yes | parity |
| POST | `/api/auth/change-password` | 401 / 401 | 400 / 400 | yes | accounts, parity |
| POST | `/api/auth/login` | 401 / 401 | 401 / 401 | yes | e2e-api, accounts, parity |
| POST | `/api/auth/logout-all` | 401 / 401 | 200 / 200 | yes | accounts, parity |
| POST | `/api/auth/logout` | 401 / 401 | 401 / 401 | yes | e2e-api, accounts, ownership, parity |
| GET | `/api/auth/me` | 401 / 401 | 401 / 401 | yes | e2e-api, accounts, parity |
| POST | `/api/auth/register` | 400 / 400 | 400 / 400 | yes | e2e-api, accounts, ownership, parity |
| DELETE | `/api/blocks/:userId` | 401 / 401 | 401 / 401 | yes | parity |
| POST | `/api/blocks` | 401 / 401 | 401 / 401 | yes | parity |
| GET | `/api/bootstrap` | 400 / 400 | 401 / 401 | yes | verify, ownership, parity |
| GET | `/api/community` | 200 / 200 | 200 / 200 | yes | verify, stress, parity |
| POST | `/api/competitions/:id/join` | 400 / 400 | 401 / 401 | yes | e2e-api, parity |
| POST | `/api/competitions/:id/leave` | 400 / 400 | 401 / 401 | yes | e2e-api, parity |
| GET | `/api/competitions/:id` | 400 / 400 | 401 / 401 | yes | e2e-api, parity |
| GET | `/api/competitions` | 400 / 400 | 401 / 401 | yes | e2e-api, parity |
| GET | `/api/export` | 400 / 400 | 401 / 401 | yes | e2e-api, verify, ownership, parity |
| DELETE | `/api/friends/:userId` | 401 / 401 | 401 / 401 | yes | e2e-api, parity |
| POST | `/api/friends/requests/:userId/accept` | 401 / 401 | 401 / 401 | yes | e2e-api, parity |
| POST | `/api/friends/requests/:userId/decline` | 401 / 401 | 401 / 401 | yes | e2e-api, parity |
| DELETE | `/api/friends/requests/:userId` | 401 / 401 | 401 / 401 | yes | e2e-api, parity |
| POST | `/api/friends/requests` | 401 / 401 | 401 / 401 | yes | e2e-api, parity |
| GET | `/api/groups/:id/activity` | 400 / 400 | 401 / 401 | yes | e2e-api, verify, ownership, parity |
| POST | `/api/groups/:id/competitions` | 400 / 400 | 401 / 401 | yes | e2e-api, verify, ownership, parity |
| POST | `/api/groups/:id/invitations/:inviteId/revoke` | 400 / 400 | 401 / 401 | yes | e2e-api, verify, ownership, parity |
| GET | `/api/groups/:id/invitations` | 400 / 400 | 401 / 401 | yes | e2e-api, verify, ownership, parity |
| POST | `/api/groups/:id/invitations` | 400 / 400 | 401 / 401 | yes | e2e-api, verify, ownership, parity |
| POST | `/api/groups/:id/invite-code/rotate` | 400 / 400 | 401 / 401 | yes | e2e-api, verify, ownership, parity |
| POST | `/api/groups/:id/join` | 400 / 400 | 401 / 401 | yes | e2e-api, verify, ownership, parity |
| POST | `/api/groups/:id/leave` | 400 / 400 | 401 / 401 | yes | e2e-api, verify, ownership, parity |
| PUT | `/api/groups/:id/members/:userId/role` | 400 / 400 | 401 / 401 | yes | e2e-api, verify, ownership, parity |
| DELETE | `/api/groups/:id/members/:userId` | 400 / 400 | 401 / 401 | yes | e2e-api, verify, ownership, parity |
| GET | `/api/groups/:id/members` | 400 / 400 | 401 / 401 | yes | e2e-api, verify, ownership, parity |
| POST | `/api/groups/:id/requests/:requestId/decision` | 400 / 400 | 401 / 401 | yes | e2e-api, verify, ownership, parity |
| DELETE | `/api/groups/:id/requests/mine` | 400 / 400 | 401 / 401 | yes | e2e-api, verify, ownership, parity |
| GET | `/api/groups/:id/requests` | 400 / 400 | 401 / 401 | yes | e2e-api, verify, ownership, parity |
| GET | `/api/groups/:id/stats` | 400 / 400 | 401 / 401 | yes | e2e-api, verify, ownership, parity |
| POST | `/api/groups/:id/transfer` | 400 / 400 | 401 / 401 | yes | e2e-api, verify, ownership, parity |
| DELETE | `/api/groups/:id` | 400 / 400 | 401 / 401 | yes | e2e-api, verify, ownership, parity |
| GET | `/api/groups/:id` | 400 / 400 | 401 / 401 | yes | e2e-api, verify, ownership, parity |
| PATCH | `/api/groups/:id` | 400 / 400 | 401 / 401 | yes | e2e-api, verify, ownership, parity |
| GET | `/api/groups/discover` | 400 / 400 | 401 / 401 | yes | parity |
| POST | `/api/groups/join` | 400 / 400 | 401 / 401 | yes | e2e-api, verify, ownership, parity |
| GET | `/api/groups` | 400 / 400 | 401 / 401 | yes | e2e-api, verify, ownership, parity |
| POST | `/api/groups` | 400 / 400 | 401 / 401 | yes | e2e-api, verify, ownership, parity |
| GET | `/api/health` | 200 / 200 | 200 / 200 | yes | e2e-api, verify, accounts, ownership, stress, parity |
| POST | `/api/increments` | 400 / 400 | 401 / 401 | yes | e2e-api, verify, accounts, ownership, stress, parity |
| POST | `/api/invitations/:inviteId/:decision` | 400 / 400 | 401 / 401 | yes | parity |
| GET | `/api/invitations` | 400 / 400 | 401 / 401 | yes | parity |
| POST | `/api/notifications/read` | 400 / 400 | 401 / 401 | yes | e2e-api, parity |
| GET | `/api/notifications` | 400 / 400 | 401 / 401 | yes | e2e-api, parity |
| PUT | `/api/profile` | 400 / 400 | 401 / 401 | yes | verify, ownership, parity |
| GET | `/api/rankings/friends` | 401 / 401 | 401 / 401 | yes | parity |
| GET | `/api/rankings` | 400 / 400 | 401 / 401 | yes | e2e-api, parity |
| PUT | `/api/settings` | 400 / 400 | 401 / 401 | yes | verify, ownership, parity |
| POST | `/api/social/friend-code/rotate` | 401 / 401 | 401 / 401 | yes | parity |
| GET | `/api/social` | 401 / 401 | 401 / 401 | yes | e2e-api, parity |
| GET | `/api/stats` | 400 / 400 | 401 / 401 | yes | e2e-api, verify, accounts, ownership, stress, parity |
| GET | `/manifest.webmanifest` | 200 / 200 | 200 / 200 | yes | NONE |
| GET | `/sw.js` | 200 / 200 | 200 / 200 | yes | NONE |
