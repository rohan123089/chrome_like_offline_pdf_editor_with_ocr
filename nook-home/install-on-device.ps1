# Sideload Nook Home + lock stock B&N home/shop. Requires ADB (USB storage OFF on Nook).
$ErrorActionPreference = 'Stop'
$NookRoot = 'C:\Users\Rohan Waghray\Downloads\Nook-Root'
$Adb = Join-Path $NookRoot 'platform-tools\adb.exe'
$Apk = Join-Path $PSScriptRoot 'bin\NookHome-debug.apk'
$FixTimeout = 'C:\Users\Rohan Waghray\Organized\Projects\trmnl-inker\fix-screen-timeout.sh'

if (-not (Test-Path $Adb)) { throw "adb not found: $Adb" }
if (-not (Test-Path $Apk)) {
  Write-Host 'Building APK…'
  & (Join-Path $PSScriptRoot 'build.ps1')
}

$devices = & $Adb devices | Select-String -Pattern "`tdevice$"
if (-not $devices) {
  throw "No ADB device. On the Nook: Turn off USB storage / eject, then replug. PC must not hold the NOOK drive."
}

Write-Host '== install Home =='
& $Adb install -r $Apk
if ($LASTEXITCODE -ne 0) { throw 'adb install failed' }

Write-Host '== open Home chooser — pick Home → Always on device =='
& $Adb shell 'am start -a android.intent.action.MAIN -c android.intent.category.HOME'

Write-Host '== disable stock B&N home / shop =='
& $Adb shell 'su -c "pm disable com.bn.nook.home"'
& $Adb shell 'su -c "pm list packages"' | Select-String -Pattern 'bn.*shop|shop'
& $Adb shell 'su -c "pm disable com.bn.nook.shop"' 2>$null
& $Adb shell 'su -c "pm disable com.bn.shop"' 2>$null

Write-Host '== screen_off_timeout (fix 1000ms flash loop) =='
& $Adb shell 'settings get system screen_off_timeout'
& $Adb shell 'settings put system screen_off_timeout 300000'
if (Test-Path $FixTimeout) {
  & $Adb push $FixTimeout /data/local/tmp/fix-screen-timeout.sh
  & $Adb shell 'su -c "sh /data/local/tmp/fix-screen-timeout.sh"'
}

Write-Host '== TRMNL prefs check =='
& $Adb shell 'su -c "grep -E ''api_base_url|allow_http|allow_sleep|super_sleep|refresh'' /data/data/com.bpmct.trmnl_nook_simple_touch/shared_prefs/trmnl_prefs.xml"' 2>$null
& $Adb shell 'su -c "ls /media/screensavers/TRMNL"' 2>$null

Write-Host @"

Done installing. On the Nook still do:
1. Home chooser → Home → Always (if shown).
2. Nook Touch Mod: Home short-press NOT TRMNL; hide screensaver banner; disable drag-to-unlock.
3. Settings → Display → Screensaver → TRMNL, 2 min.
4. Join Wi‑Fi. Unplug USB when testing sleep.
"@
