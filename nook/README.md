# Kula Nook Reader (Phase 1b — real-Nook UX)

Plain Java app for the **Nook Simple Touch** (Android 2.1 / API 7). Reads simplified note bundles that Kula desktop copies over USB to `My Files/Kula/`.

Vault plan: `Projects/Kula-Nook-Reader-Spec.md`.

## What it does

- **Library** (launcher) — Continue hero, Recent / A–Z sort, **Get new things**, Note/Book type on each row
- **Reader** — page-aligned reading: hardware next/prev buttons, swipe (left/up = next), tap left/right edge = prev/next page, **center tap or MENU** opens options (A−/A+, font, margins, line spacing, Library, Go to, Jump, Back). Footer shows note · section · page. Pages flow on into the next section / linked note; following a link pushes a Back history.
- **Text** — font size + margins (saved in `prefs.json`)
- **Jump** — last ~8 recent items so you can hop between notes
- **Get new things** — re-scan the USB Library folder after a desktop copy
- **Sleep face** — handled by the TRMNL app, not this app (the old in-app SleepActivity was removed as dead code)

No Wi-Fi, encryption, or highlights sync in this phase. Desktop can send DRM-free EPUBs (and .md) as HTML bundles; the Nook app still only reads those bundles.

## USB path

On the Nook: `/media/My Files/Kula/`  
On Windows (when mounted): `<drive>:\My Files\Kula\`

```
Kula/
  index.json
  prefs.json          # font/margins (written by the app)
  sleep.png           # optional sleep picture (from Kula)
  sleep-info.json     # optional info-board sleep face (from Kula)
  <id>/
    meta.json
    ch-001.html
    …
    state.json        # written by this app
```

Kula Home → right-click a `.md` / `.epub` → **Send to** → **Nook** (queues until USB is connected).  
Kula Settings → **Nook…** → Library folder, what’s on the Nook, waiting sends, sleep face.

## Build (Phase 0 toolchain)

Modern Android Gradle Plugin **cannot** target API 7. Build with the classic SDK:

1. Install **Android SDK Platform 7** (Android 2.1) and Ant, or use an older ADT/Eclipse setup.
2. From this `nook/` folder (with `ANDROID_HOME` set):

```bash
android update project -p . -t android-7
ant debug
```

3. Sideload `bin/KulaNook-debug.apk` after rooting with NookManager (one-time).

Hello-world / WebView check is **Phase 0** on device — do that before expecting Reader HTML to look right on e-ink.
