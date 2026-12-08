# Install Nook Home while the device is in ClockworkMod recovery (ADB works there).
$ErrorActionPreference = 'Stop'
$Adb = 'C:\Users\Rohan Waghray\Downloads\Nook-Root\platform-tools\adb.exe'
$Apk = Join-Path $PSScriptRoot 'bin\NookHome-debug.apk'

if (-not (Test-Path $Apk)) { throw "Missing APK: $Apk — run .\build.ps1 first" }

Write-Host 'Waiting for ADB device (boot Nook into CWM recovery, USB plugged)...'
$deadline = (Get-Date).AddMinutes(5)
$serial = $null
while ((Get-Date) -lt $deadline) {
  & $Adb start-server | Out-Null
  $lines = & $Adb devices
  foreach ($line in $lines) {
    if ($line -match '^(\S+)\s+(device|recovery)\s*$') {
      $serial = $Matches[1]
      Write-Host "Found: $line"
      break
    }
  }
  if ($serial) { break }
  Start-Sleep 2
}
if (-not $serial) { throw 'No ADB device in 5 minutes. Is the Nook in CWM with USB plugged?' }

Write-Host '== push APK =='
& $Adb push $Apk /cache/NookHome-debug.apk
if ($LASTEXITCODE -ne 0) { throw 'adb push failed' }

Write-Host '== mount data (best-effort) =='
& $Adb shell 'mount /data' 2>$null
& $Adb shell 'mount /system' 2>$null

Write-Host '== pm install =='
$installOut = & $Adb shell 'pm install -r /cache/NookHome-debug.apk' 2>&1 | Out-String
if ($installOut -notmatch 'Success') {
  # Some recoveries need a cwd under /cache:
  $installOut = & $Adb shell 'cd /cache && pm install -r NookHome-debug.apk' 2>&1 | Out-String
}
if ($installOut -notmatch 'Success') {
  throw "pm install failed — stock Home left enabled. Output: $installOut"
}
Write-Host 'pm install: Success'

Write-Host '== disable stock B&N home/shop =='
& $Adb shell 'pm disable com.bn.nook.home'
& $Adb shell 'pm disable com.bn.nook.shop' 2>$null
& $Adb shell 'pm disable com.bn.shop' 2>$null

Write-Host '== screen_off_timeout =='
& $Adb shell 'settings put system screen_off_timeout 300000' 2>$null

Write-Host @"

If install succeeded: in CWM choose Reboot system now.
After boot, if Home chooser appears → Home → Always.
Then: Touch Mod (Home ≠ TRMNL), Screensaver → TRMNL, Wi‑Fi.
"@
