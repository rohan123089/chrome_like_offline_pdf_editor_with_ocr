# Kula Satchel

Pocket Kula for phone and tablet: get things in, check, read, browse the vault, and sync directly with built-in Syncthing (shared `../tablet/syncthing` module). One app, two layouts. Vault files only — no local database.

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

**Updating (no reinstall):** the app id (`com.rohanw.kulasatchel`) and the signing key (repo secret `KEYSTORE`, the same key every CI build uses) stay the same, and `versionCode` is minutes since 1970 so it only ever goes up. So: push to `main`, wait for **Build Android apps** to finish, then on the phone open Settings → Get the latest version (or the `satchel-latest` release), tap the APK and Install over the old one. Never uninstall first: that erases pairing and settings (vault files are not touched). If Android says the app conflicts with the existing package, the installed copy was signed with a different key; that one time needs an uninstall and re-pair.

**Pair with the laptop (one scan; the same code also pairs tablet Kula):** first-run setup step 3 (or Settings → Scan QR from laptop). On the PC: Settings → Sync & devices → Phone & devices → Pair a device → Show QR code. The code is `kula-phone-v1` (or `v2` when it includes file sync): online copy, live editing and the laptop's Syncthing ID in one. Online copy and live editing pair by themselves; for files Satchel copies the laptop's Syncthing ID and opens the Syncthing app, where you tap Add device, paste, and accept the "organized" folder. Then tap Accept on the laptop (Files). Scanning uses Google's code scanner (needs Google Play services, no camera permission); if it is not available Satchel offers a paste box that takes the same text. The single `kula-cloud-v1` and `kula-live-v1` codes still work.

**Pair online copy:** Settings on PC → Sync & devices → Pair a device → Copy pairing text → paste in Satchel (Keep this phone safe). Format `kula-cloud-v1`.

**Pair for live editing:** Settings on PC → Sync & devices → Pair a device → Copy pairing text → Satchel Settings → Pair for live editing (`kula-live-v1`). Separate from backup.
