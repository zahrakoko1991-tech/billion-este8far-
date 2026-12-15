# Legacy data recovery: the installed old app → BILLION ESTE8FAR

Status: the import code and its tests are done (`npm run test:legacy`, 48 checks).
The owner's real pending data has NOT been read, exported, or imported. That needs
the owner's explicit approval (see "What requires the owner").

## What the test proves (synthetic data only)

`scripts/legacy-recovery-test.mjs` uses a frozen copy of the legacy app's own backup
code (`scripts/fixtures/legacy-backup-0d92e93.mjs`, from commit `0d92e93`). Its output
must restore with the current code. Checked on 1,488 synthetic pending contributions:

- count (1,488), unique ids (1,488), total amount, per-record fields, `createdAt` timestamps;
- SHA-256 checksum over sorted canonical records;
- add-only restore: local records are never overwritten or removed; a same-id record with
  different content is reported as a conflict and the local copy is kept;
- idempotence: a second restore adds 0;
- interruption at every 3rd batch boundary converges with no duplicates;
- tampering refused: changed amount, deleted or duplicated record, extra field, wrong
  format, wrong version, missing checksum, bad timestamp, inconsistent identity, malformed
  or oversized file;
- export does not change the device data (byte-identical before and after).

The file format is the same between the legacy app and this code. The only difference
in `backup.js` is one error message ("Royal Istighfar" → "BILLION ESTE8FAR").
**This is compatibility evidence, not proof about the installed APK.** The owner's
installed build's version is not known to this repo.

## Procedure (after the owner approves reading the old app)

Do these in order. Stop at any failed step.

1. **Do not uninstall, do not Clear Data, do not update the old app.** Keep the phone as it is.
2. **Export from the old app** with its own Backup feature. It writes a JSON file with
   the `royal-istighfar.local-backup` format. Save the file somewhere the owner controls.
3. **Record the evidence** before anything else:
   - file SHA-256 (`sha256sum <file>` or `certutil -hashfile <file> SHA256`);
   - the record count and total the old app shows, if it shows them.
4. **Dry-run the file in the new app's Backup Center** (or a local copy of this repo):
   verify must pass, and the plan must show `toAdd` = the expected pending count (1,488
   if that is the real number). If verify fails, do not restore. Keep the file and report it.
5. **Restore into the new app** on a device that has no other data. Check the restore
   report: `verified.present` equals the count, `missing` 0, `conflicts` 0, `lostFromBefore` 0.
6. **Sync** when the server is ready. Check the server total against the file total.
   Items leave the local queue only after the server acknowledges them.
7. **Keep the original file** (and its hash). Do not edit it.

## Rollback

- The old app is never changed by this procedure, so its own data is the rollback source.
  Nothing in this repo writes to it.
- The restore only ADDS records to the new app. To undo a restore in the new app before
  sync: export the new app's backup first (so the state is recorded), then clear the NEW app's
  data only. Never clear the old app.
- After sync, a bad import is reversed on the server by an admin, not by deleting rows
  silently. (No server-side bulk delete exists; this is intentional.)
- If an import is interrupted: run the restore again. It is idempotent.

## Hard rules

- Never overwrite or delete the old app's data.
- Never change the application ID for this import.
- Never trust a file that fails verify; never edit a backup file by hand.
- Do not share the backup file: it contains the device identity and every record.
