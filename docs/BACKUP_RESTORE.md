# Local backup & restore (device queue)

Where: **Profile → Backup & restore** (`#/backup`).

## What a backup contains
- Every queued contribution on this device that the server has not yet confirmed: ID, amount, source, dhikr, group, time created.
- The device identity (`ri_user_id`), so the backup can only be restored on the same device.
- Metadata: format, format version, export time, app version, record count, total amount, SHA-256 checksum.

## Export
1. Open **Backup & restore → Export backup**.
2. The app reads every record, builds the file, and checks the record count, total amount, per-record shape, unique IDs and checksum. The file is downloaded only if all checks pass.
3. Keep at least two copies, on different drives.

Export never changes local data.

## Verify and restore
1. Choose a backup file. It is fully verified before anything is shown. A file that fails any check is refused.
2. The screen shows what would happen: records already here, records to add, and conflicts.
3. Restore is enabled only when the file verified, the device identity matches (or the device has none), and you tick the confirmation box.
4. Restore **only adds records whose ID is missing**. Existing records are never overwritten, changed or removed. A record with a known ID but different content is reported as a conflict, and the local copy is kept.
5. Afterwards the app re-reads the queue and reports how many backup records are present and whether any existing record went missing.

## Safety properties
- Duplicate-proof: records are keyed by their original unique ID, and a record already present is skipped.
- Interruption-proof: each batch of 100 is one atomic transaction. If restore stops, re-running it adds only what is missing. Tested at every batch boundary.
- Restored records are sent to the server with their original IDs. The server ignores IDs it already stored, so a restore cannot double-count server totals.
- A backup from a different device identity is refused, so taps cannot be attributed to the wrong person.
- Nothing is deleted or cleared. A static test guards the restore path against delete and clear calls.

## Known limits
- After a reinstall the app creates a new device identity at startup, so a backup from the old install is refused. Restoring across identities needs a separate, reviewed decision.
- The backup covers the device queue, not the server database. Use `npm run backup` on the server for that.

## Tests
`npm run test:backup` — 54 checks: export, verification and tampering, duplicate prevention, identity rules, interrupted recovery at every batch boundary, localStorage fallback, and a static guard. It uses the real queue code on fake-indexeddb.

## Sync after restore

After a successful restore the screen refreshes the queue and, if the device is online,
starts a sync immediately (`flush`). Otherwise the sync engine's normal triggers send the
restored records: when the connection returns, when the app regains focus, or on the next
scheduled retry. A restore that fails part-way does not start a sync; the records already
added wait in the queue and are sent by the normal triggers.

Tested in `npm run test:backup`, section G, against the real sync engine and queue with a
fake server that acknowledges batches the way the real server does:
- restored records are sent once each, and leave the queue only after the acknowledgement;
- records the server already holds are cleared as duplicates, and are not counted twice;
- offline: nothing is sent, the records stay queued, and they sync exactly once when the
  connection returns;
- server failure (503): records are not removed; after recovery they are sent exactly once.
