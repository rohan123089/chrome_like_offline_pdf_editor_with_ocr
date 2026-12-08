# Nook Home

Minimal home launcher for the Nook Simple Touch.

## Layout

**Home**
- Pinned apps (big buttons)
- **Settings** / **Wi‑Fi** (always visible — B&N hides these after Phoenix)
- **Apps** button at the bottom

**Apps drawer**
- **Pinned** section
- **All apps** section  
- Tap = open · Long-press = pin/unpin  
- Long-press a pin on Home = unpin

Default pins: Kula, Pomodoro, TRMNL. Stock B&N Shop is hidden (broken Intent on Phase 4).

## Build

```powershell
cd nook-home
.\build.ps1 -install
```

Then on the Nook, when asked which Home app: pick **Home** → **Always**.

## ADB note

USB mass-storage mode (PC sees a `NOOK` drive) blocks ADB. On the Nook, turn **USB storage** off / eject, then `adb devices` should list it.
