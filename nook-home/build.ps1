# Build + optional sideload for Nook Home (API 7)
$ErrorActionPreference = "Stop"
$Project = Split-Path -Parent $MyInvocation.MyCommand.Path
$NookRoot = "C:\Users\Rohan Waghray\Downloads\Nook-Root"
$Sdk = Join-Path $NookRoot "android-sdk-local"
$Bt = Join-Path $Sdk "build-tools\25.0.3"
$AndroidJar = Join-Path $Sdk "platforms\android-7\android.jar"
$Jdk = Join-Path $NookRoot "build-tools\jdk8"
$Java = Join-Path $Jdk "bin\java.exe"
$Adb = Join-Path $NookRoot "platform-tools\adb.exe"
$Keystore = Join-Path $NookRoot "debug.keystore"
$Aapt = Join-Path $Bt "aapt.exe"
$DxJar = Join-Path $Bt "lib\dx.jar"

$env:JAVA_HOME = $Jdk
$env:Path = "$Jdk\bin;$Bt;" + $env:Path

$Bin = Join-Path $Project "bin"
$Classes = Join-Path $Bin "classes"
$Dex = Join-Path $Bin "classes.dex"
$Unsigned = Join-Path $Bin "NookHome-unsigned.apk"
$OutApk = Join-Path $Bin "NookHome-debug.apk"

New-Item -ItemType Directory -Force -Path (Join-Path $Project "gen"), $Bin, $Classes | Out-Null
Get-ChildItem $Classes -Force -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force
Get-ChildItem (Join-Path $Project "gen") -Force -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force
foreach ($f in @($Dex, $Unsigned, $OutApk)) {
  if (Test-Path $f) { Remove-Item $f -Force }
}

Write-Host "== aapt R.java =="
& $Aapt package -f -m -J (Join-Path $Project "gen") -M (Join-Path $Project "AndroidManifest.xml") -S (Join-Path $Project "res") -I $AndroidJar
if ($LASTEXITCODE -ne 0) { throw "aapt package (R) failed" }

Write-Host "== javac =="
$sources = @(Get-ChildItem -Path (Join-Path $Project "src"), (Join-Path $Project "gen") -Recurse -Filter "*.java" | ForEach-Object { $_.FullName })
& javac -source 1.6 -target 1.6 -bootclasspath $AndroidJar -classpath $AndroidJar -d $Classes @sources
if ($LASTEXITCODE -ne 0) { throw "javac failed" }

Write-Host "== dx =="
& $Java -jar $DxJar --dex "--output=$Dex" $Classes
if ($LASTEXITCODE -ne 0 -or -not (Test-Path $Dex)) { throw "dx failed" }

Write-Host "== aapt resources apk =="
& $Aapt package -f -M (Join-Path $Project "AndroidManifest.xml") -S (Join-Path $Project "res") -I $AndroidJar -F $Unsigned
if ($LASTEXITCODE -ne 0) { throw "aapt package (apk) failed" }

Push-Location $Bin
try {
  & $Aapt add NookHome-unsigned.apk classes.dex
  if ($LASTEXITCODE -ne 0) { throw "aapt add dex failed" }
  & jarsigner -sigalg SHA1withRSA -digestalg SHA1 -keystore $Keystore -storepass android -keypass android -signedjar NookHome-debug.apk NookHome-unsigned.apk androiddebugkey
  if ($LASTEXITCODE -ne 0) { throw "jarsigner failed" }
} finally {
  Pop-Location
}

Write-Host "APK: $OutApk"
Get-Item $OutApk | Format-List FullName, Length, LastWriteTime

if ($args -contains "-install") {
  Write-Host "== adb install =="
  & $Adb install -r $OutApk
  if ($LASTEXITCODE -ne 0) { throw "adb install failed" }
  # Bring up home chooser so user can pick Home (always)
  & $Adb shell "am start -a android.intent.action.MAIN -c android.intent.category.HOME"
  Write-Host "Installed. On the Nook: choose Home and tap Always (if asked)."
}
