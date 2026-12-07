# Kula Satchel

Pocket Kula for phone and tablet: get things in, check, read. One app, two layouts. Vault files only (Syncthing / online copy) — no local database, no own sync engine.

See `REUSE.md` for what was borrowed from `tablet/` and Shelf. Contracts match desktop Inbox / Keep / to-do.

```bash
cd satchel
./gradlew.bat :app:testDebugUnitTest
./gradlew.bat :app:assembleDebug
```

Application id: `com.rohanw.kulasatchel` · minSdk 29 (same as `tablet/`).
Icon: satchel bag on paper (`icons/satchel-icon.png`) — not the tablet workspace mark.

Fonts (bundled under `app/src/main/res/font/`, OFL): IBM Plex Sans, Newsreader, IBM Plex Mono.

**Install on phone (no local SDK):** push to `main` (or run **Build Android apps**), then open
the GitHub release `satchel-latest` while signed in and install **Kula-Satchel-Android.apk**.
Tablet workspace stays on `tablet-latest`.

**Pair online copy:** Settings on PC → Online copy → Connect → Copy pairing text → paste in Satchel (Keep this phone safe). Format `kula-cloud-v1`.

**Pair for live editing:** Settings on PC → Live editing → Copy pairing text → Satchel Settings → Pair for live editing (`kula-live-v1`). Separate from backup.
