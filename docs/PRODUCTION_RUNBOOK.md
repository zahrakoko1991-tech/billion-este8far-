# Production runbook — BILLION ESTE8FAR

Scope: deploying the sync fix (PR #3) and protecting the production database.
Status of this document: the **production host is not defined in this repository**.
Every step below is written so it works on any host that runs `npm start` with a
persistent `data/` directory. Fill in the "Host facts" table before deploying.

## 0. Host facts (fill in, then keep this file current)

| Item | Value |
|---|---|
| Hosting platform | _unknown — to be recorded_ |
| Public HTTPS origin (API + app) | _unknown_ (must not be an `*.e2b.app` sandbox URL) |
| Process manager / how `npm start` runs | _unknown_ |
| Absolute path of `DB_FILE` on the host | _unknown_ (default: `<app>/data/royal-istighfar.db`) |
| Is that path on a persistent volume? | _unknown_ |
| Off-host backup destination | _unknown_ |
| Environment variables set | `PORT`, `DATA_DIR`, `DB_FILE`, `ALLOWED_ORIGINS` (see §1) |

## 1. Configuration reference

| Variable | Where | Default | Meaning |
|---|---|---|---|
| `PORT` | server | `8787` | HTTP port |
| `DATA_DIR` | server | `<app>/data` | directory for the database |
| `DB_FILE` | server + scripts | `$DATA_DIR/royal-istighfar.db` | the one database file. **Never point it at a sandbox path in production.** |
| `ALLOWED_ORIGINS` | server | _empty_ | exact origins allowed to call `/api` cross-origin, comma-separated. Native Android app: `https://localhost`. No wildcards. |
| `VITE_API_BASE` | **build time** | _empty_ (same-origin) | origin the app calls. Validated at build: `https://` only, no `*.e2b.app`, no path. |
| `PRODUCTION_API_URL` | GitHub repo variable | _unset_ | value fed to `VITE_API_BASE` by `build-apk.yml`. Must be set for a useful APK. |

## 2. Is the production database real and persistent? (verify before deploying)

Run on the production host (not in a sandbox):

```bash
readlink -f "${DB_FILE:-$PWD/data/royal-istighfar.db}"   # the real file
ls -l "$(dirname "$(readlink -f "${DB_FILE:-$PWD/data/royal-istighfar.db}")")"
df -h "$(dirname "$(readlink -f "${DB_FILE:-$PWD/data/royal-istighfar.db}")")"
```

Confirm all of the following. If any fails, stop: do not deploy.

- The file exists and is non-empty, and it is on a **persistent volume** (not the container's ephemeral layer).
- `npm run backup` succeeds and reports `integrity=ok`.
- Row counts are recorded (the backup prints them: `transactions`, `users`, `groups`).

## 3. Pre-deploy backup (mandatory, non-destructive)

```bash
cd /path/to/app
npm run backup                              # writes backups/royal-istighfar-<ts>.db
# or to an explicit, persistent location:
npm run backup -- --out /var/backups/ri/pre-deploy-$(date -u +%Y%m%dT%H%M%SZ).db
sha256sum /var/backups/ri/pre-deploy-*.db   # record the checksum
```

- `VACUUM INTO` produces a consistent snapshot **while the server is running**. You do not need to stop the server to back up.
- Copy the backup **off the host** (object storage or another machine) and check the copy's checksum.
- Record in this runbook: backup file name, checksum, and row counts.

## 4. Deploy

Deploy the code and the frontend build together.

```bash
git fetch origin && git checkout main && git pull --ff-only   # after PR #3 is merged
npm ci
VITE_API_BASE=https://<production-origin> npm run build       # omit the variable only for same-origin hosting
npm run migrate                                               # idempotent; this release adds no migrations
```

Restart gracefully. The server closes the database cleanly on `SIGTERM` (WAL checkpoint). Clients keep their queues on the device.

```bash
kill -TERM <old-pid>     # or your process manager's stop; wait for "shutting down"
npm start                # or your process manager's start
```

The schema is unchanged by this release, so there is no database migration to reverse.

## 5. Post-deploy verification

```bash
npm run prod:check -- --url https://<production-origin>
```

Expected: `PASS`, with `/api/health` returning `db: "ok"` and `/api/community` returning totals. This check only sends GET requests.

Then, on a test device (not a real user's): add one tap, and watch the header move to *pending* and then *synced*.

## 6. Reconciling the 1,488 pending contributions (device vs server)

The pending contributions are held on each device in IndexedDB, not on the server. The server holds only what has already been acknowledged.

1. On the affected device, open **Profile** and note:
   - *Queued taps awaiting sync* (must be 1,488 before the fix),
   - *Queued amount (today / total)*,
   - the device identity shown in the footer (`ri-…`).
2. Check the server for that device:
   ```bash
   npm run prod:check -- --url https://<production-origin> --user ri-xxxxxxxx
   ```
   This prints the server's `lifetime` for the device.
3. Interpretation:
   - Server lifetime **unchanged** from before the failures: nothing has been uploaded yet; all 1,488 are still only on the device.
   - Server lifetime **higher**: some batches were acknowledged before the failures (the old client removed each batch only after its acknowledgement, so the device count reflects only what was never acknowledged). The new client resends the remaining items with the same IDs; the server ignores any already stored, so nothing is counted twice.
4. Open the app on the device after deploying. The queue drains to zero when the server is reachable. Confirm with `prod:check --user` again: server lifetime should equal the device's total.

Do not clear app storage, reinstall the app, or reset the device identity before this reconciliation. Those actions would discard the queue.

## 7. Recovery

### 7a. Roll back the code (no data change)
Stop the new process, check out the previous release, `npm ci && npm run build`, start. The schema is unchanged, so no database rollback is needed.

### 7b. Restore the database from a backup (only if data is damaged)
1. **Stop the server** (`SIGTERM`, and confirm nothing listens on the port). Restore refuses to run while a server is listening, by design.
2. Check the backup on its own, with an integrity check that writes nothing:
   ```bash
   node -e "const {DatabaseSync}=require('node:sqlite');console.log(new DatabaseSync(process.argv[1],{readOnly:true}).prepare('PRAGMA integrity_check').get())" /var/backups/ri/<file>.db   # expect: integrity_check: 'ok'
   ```
   Warning: `npm run restore -- <file>` **without** `--force` is not a dry run. If no live database file exists, it copies the backup into place immediately. Only use `--force` when you intend to replace the live database.
3. Restore. The current database is **moved aside, never deleted**:
   ```bash
   npm run restore -- /var/backups/ri/<file>.db --force
   ```
   The live file becomes `data/royal-istighfar.db.pre-restore-<timestamp>` (with its `-wal`/`-shm` files). Keep it until you have confirmed the restore.
4. Start the server, then run `npm run prod:check`.

### 7c. Forbidden during an incident
- Deleting `data/`, `*.db`, `*.db-wal`, or `*.db-shm`.
- Running `scripts/verify.mjs` against production. It writes test users through direct database access and is for local use only.
- Resetting, truncating, or re-seeding the database.
- Clearing a device's storage, or changing its identity, before its queue is reconciled (§6).

## 8. Record of this release

| Field | Value |
|---|---|
| Release commit | _record_ |
| Pre-deploy backup | _file, checksum, row counts_ |
| Deployed at (UTC) | _record_ |
| `prod:check` result | _record_ |
| Device reconciliation (before / after) | _record_ |
