# Card sync over the online copy (Keep, Inbox, Todo)

Added 2026-12-18. Keeps `Keep/`, `Inbox/` and `Todo/` (notes and small pictures, 3 MB each) the same on every paired device **through the Cloudflare online copy**, next to Syncthing. Both run all the time. They end with the same bytes, so whichever channel is up delivers the card and the other finds nothing left to do. Needs no Worker change and no new pairing: it uses the recovery key and token the phone already has.

- **Desktop:** `electron/cloudVault/cardSync.cjs`, run every minute from `electron/cloudVaultHost.cjs` (`cloud-vault-cards-now` to run it by hand). Test: `tests/card-sync-tests.cjs`.
- **Phone:** `satchel/format/.../cloud/CardSync.kt` (same algorithm), `cloud/CardSyncWorker.kt` (every 15 min on any network, and each time the app opens). Test: `CardSyncTest.kt`. `tests/fixtures/contracts/card-sync.json` is read by both tests, so the two sides stay byte-compatible.
- **How:** each device owns one sealed "ledger" blob (slot 0-7) listing its files; a file is one sealed blob named from its content hash. Only the owner writes its ledger, so devices can't overwrite each other (the older backup manifest can).
- **Both edited:** the newer edit wins, the other copy goes to `_Quarantine/sync-conflicts/`. **Deleted on one side:** the other side's copy moves to `_Quarantine/sync-deleted/` (never erased). An edit beats a delete.
- **Not carried:** PDFs, voice, dot-files, Syncthing `.sync-conflict-` copies.
- Needs the online copy set up and the phone paired (Settings > Online copy > Show pairing).
