# Nook Home

Minimal home launcher for the Nook Simple Touch.

## Layout

**Home**
- Pinned strip (default: Pomodoro only)
- Bottom bar: **Library** | **Apps** | **Settings**
- Long-press **Settings** → Wi‑Fi

**Apps**
- Allowlist only: Kula, Pomodoro, TRMNL
- Large e-ink buttons; missing apps show “Not installed”

Stock B&N Shop / home are not listed (broken after Phoenix).

## Build

```powershell
cd nook-home
.\build.ps1
```

APK: `bin/NookHome-debug.apk`

## Install on device (ADB)

USB **storage must be off** (eject / Turn off USB storage). Mass-storage mode blocks ADB and blocks TRMNL writing `/media/screensavers/TRMNL`.

```powershell
.\install-on-device.ps1
```

Or manually:

```powershell
.\build.ps1 -install
```

On the Nook when prompted: **Home → Always**.

Then (script also tries these):

```text
adb shell su -c "pm disable com.bn.nook.home"
adb shell su -c "pm disable com.bn.nook.shop"
```

### Nook Touch Mod (required)

Apps → **Nook Touch Mod**:
- Home short-press: **not** TRMNL (default / our Home)
- Hide screensaver banner: on
- Disable drag to unlock: on

### Screensaver

Settings → Display → Screensaver → **TRMNL**, ~2 min timeout.  
Join Wi‑Fi. Unplug USB when testing sleep.
