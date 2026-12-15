# PR #3 semantic comparison

**Compared:** PR #3 head `244803fe960f5546bbd312e9051f94b87c542dd4` against the saved local workspace, without changing Git refs. The PR archive was read from GitHub's source archive, not fetched into Git. The exact-path comparison yielded **33 differing paths of 136 examined, 103 byte-identical, none missing locally**. The list below explains the code/document meaning of every differing path; “local” means the workspace version, not a claim that the PR version was applied.

## Per-path findings

| Path | Semantic difference / review finding |
|---|---|
| `.github/workflows/build-apk.yml` | Local build workflow runs `npx cap sync android` before Gradle, to generate/synchronize the native project. The checkout-step label is cosmetic. This does not prove an APK was built locally. |
| `README.md` | Local docs replace the unconditional durability/release impression with explicit NOT READY status; document account-required cloud access, local-only guest counts, legacy identity isolation, and test limitations. They clarify that status parity is not full Worker feature parity. |
| `cloudflare/worker-gate.mjs` | Local Worker gate adds authz coverage and a real Wrangler/DO persistence exercise: two isolated accounts, cross-account denial, duplicate replay, parallel writes, and state/session survival after process restart. Cleanup waits for Worker shutdown and uses a temporary state directory. |
| `docs/PROJECT_STATUS.md` | Local status section identifies older content as historical, records the current integration/audit state, outstanding skips and blockers, and says no production verification occurred. Historical rows remain and must be interpreted with the new disclaimer. |
| `docs/ROUTE_PARITY.json` | Regenerated local status matrix: 68 routes rather than 67; statuses change to match the stricter session policy. The JSON is generated evidence for statuses, not response-body/business parity. |
| `docs/ROUTE_PARITY.md` | Local docs update 67→68 and explicitly limit the matrix to routing/status parity; social/competition feature suites are not claimed as Worker-tested. |
| `package-lock.json` | Project rename and Node engine metadata; resolves the `tar` override to 8.1.7 and removes its former transitive packages. Does not remove the separately reported Puppeteer-chain advisories. |
| `package.json` | Project rename; adds `test:security`, requires Node >=22.14 for `node:sqlite`, and pins an override for `tar` 8.1.7. No Puppeteer major upgrade. |
| `scripts/accounts-test.mjs` | Account tests now reject anonymous cloud writes and verify registration ignores a claimed client/device ID, issues a new server identity, and starts with no inherited anonymous totals. |
| `scripts/android-brand.mjs` | Makes cleartext manifest configuration idempotent/replaces an existing literal, and enforces minSdk 24 while preserving higher settings. Static script change only; not evidence of an Android build. |
| `scripts/compete-test.mjs` | Uses the server-issued account ID returned by registration instead of the untrusted ID supplied by the test. |
| `scripts/e2e-api.mjs` | Registration helper now sends a claimed ID only as adversarial input, tracks the server-issued ID, and asserts they differ. |
| `scripts/offline-sim-test.mjs` | Adapts offline/reconnect scenarios to authenticated server identities and local guest queue semantics; tests no longer treat arbitrary client IDs as cloud principals. |
| `scripts/ownership-test.mjs` | Reworks ownership scenarios around server-issued IDs/tokens and rejects anonymous or cross-account access. Direct database-specific cases are not all Worker-executable. |
| `scripts/parity-test.mjs` | Functional API scenarios now use account sessions and server-issued IDs; it is separate from the 68-route status-only matrix. |
| `scripts/queue-test.mjs` | Adds account queue isolation and guest-local-count/no-cloud-write assertions; confirms another account's queued contributions are not included. |
| `scripts/social-test.mjs` | Social integration setup follows server-issued account identities rather than trusting registration input. |
| `scripts/stress-test.mjs` | Stress identities are registered and authenticated; the stress exercise no longer depends on anonymous client-selected cloud identities. |
| `scripts/sync-recovery-test.mjs` | Recovery cases register accounts and attach bearer tokens for each server-issued identity. |
| `scripts/verify.mjs` | Verification client uses bearer tokens; cleanup removes test account/session rows; assertions reflect session ownership and non-trust of client IDs. It remains a local integration test, not production verification. |
| `server/index.js` | Main security/behavior change: cloud personal-data routes now require sessions; supplied IDs are checked against the session rather than selecting the principal; registration creates a server ID and does not claim old anonymous rows. Also adds API version, cross-owner idempotency-key conflict handling (409), private-group suppression from community output, and passes client IP to group rate limiting. These are substantive changes, covered by route/authz and integration tests described below. |
| `server/lib/competitions.js` | Only trailing blank-line/EOF formatting; no executable behavior change detected. |
| `server/lib/groups.js` | Failed invite-code guesses are rate-limited by client IP instead of user ID, which is client-independent; successful code lookup no longer consumes the failed-guess budget. Requires deployment proxy/IP configuration to be trustworthy in production. |
| `server/lib/queries.js` | Global community output now suppresses private groups; missing privacy values default hidden instead of public. Group member-label behavior is therefore fail-closed for legacy nulls. |
| `server/migrations/002_accounts.sql` | Comment-only description change: account identity is server-created and historical anonymous identities stay isolated. No SQL schema/migration operation changed in this file. |
| `src/lib/api.js` | Personal-data requests stop sending client IDs as identity; registration no longer submits one. Bearer session is the identity source. Legacy function arguments are retained for source compatibility. |
| `src/lib/syncEngine.js` | Adds a `canSync` gate before flushing; AppContext supplies whether a session token exists. Default is permissive for callers that do not pass the option, so security relies on the app wiring plus server-side enforcement. |
| `src/lib/syncQueue.js` | Adds owner-filtered queue flush/sum helpers. Guest identities can see old unowned local items; authenticated accounts only see their own owner-tagged queue entries. |
| `src/screens/Account.jsx` | Arabic registration/login copy now tells users guest/legacy contributions remain local and are not transferred into the new account. |
| `src/screens/Achievements.jsx` | Escapes the profile display name before interpolation into the generated SVG (mitigates SVG injection); updates downloaded image branding. |
| `src/screens/Profile.jsx` | Removes the browser notification-reminder toggle/permission prompt; changes export filename branding and adjusts backup/privacy wording. This is a feature removal to verify as an intentional product decision. |
| `src/state/AppContext.jsx` | Enforces local-only guest initialization and mutations, gates flush on session, partitions queued writes by owner, and registers/logs in without sending client identity. Account switching recreates the sync engine. This is the client counterpart to server authorization. |
| `src/styles/app.css` | Brand text plus Arabic header styling. No security behavior. |

## Review conclusions and caveats

- The broad semantic change is security hardening with a consequential compatibility/data-policy change: registration starts a fresh server identity; historical unlinked cloud rows are not claimed or deleted. The README, account UI, server behavior, and privacy migration/tests consistently describe this. Users who expected device contributions to migrate will not get that behavior.
- Community-group suppression and default-hidden legacy labels reduce disclosure; the local migration `server/migrations/006_legacy_privacy.sql` is additional local work not present in the compared PR path list. Its unit test verifies a linked account's setting and an old transaction's owner/amount are retained.
- The IP limiter depends on `clientIp(req)` and the deployment's trusted-proxy configuration. Local tests do not establish production proxy correctness.
- The changed profile reminder control is a user-visible feature removal, not just refactoring.
- `scripts/syncEngine.js` has `canSync = () => true` for backward compatibility. The current app passes a token-dependent predicate, and the server rejects unauthenticated cloud writes; new engine call sites should preserve that explicit gate.
- Only `server/lib/competitions.js` (newline) and `server/migrations/002_accounts.sql` (comments) are nonfunctional differences among the 33. The rest alter runtime, tests, documentation, generated status data, or project metadata as described.
- Exact diff list is `33` files; the whole PR's `gh pr diff` endpoint was previously rejected at its 20,000-line limit. This comparison used the fixed PR-head source archive instead; no remote refs were updated.
