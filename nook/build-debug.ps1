# Build KulaNook-debug.apk without Ant (API 7 / Nook Simple Touch).
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

# Toolchain root: set NOOK_ROOT, or it falls back to <profile>\Downloads\Nook-Root.
# NOOK_SDK / NOOK_KEYSTORE override the SDK and keystore individually.
$nookRoot = if ($env:NOOK_ROOT) { $env:NOOK_ROOT } else { Join-Path $env:USERPROFILE "Downloads\Nook-Root" }
$sdk = if ($env:NOOK_SDK) { $env:NOOK_SDK } else { Join-Path $nookRoot "android-sdk-local" }
$bt = Join-Path $sdk "build-tools\25.0.3"
$androidJar = Join-Path $sdk "platforms\android-7\android.jar"
# JDK 8 required: dx 25 cannot read class file 52+ from newer javac.
$javaHome = (Get-ChildItem "C:\Program Files\Eclipse Adoptium" -Directory | Where-Object { $_.Name -match '^jdk-?8' -or $_.Name -match '^jdk1\.8' } | Sort-Object Name -Descending | Select-Object -First 1).FullName
if (-not $javaHome) { throw "Install Temurin JDK 8 (dx needs it)." }
$env:JAVA_HOME = $javaHome
$env:Path = "$javaHome\bin;$bt;$env:Path"
Write-Host "JAVA_HOME=$javaHome"

$aapt = Join-Path $bt "aapt.exe"
$dx = Join-Path $bt "dx.bat"
$zipalign = Join-Path $bt "zipalign.exe"
$debugKey = if ($env:NOOK_KEYSTORE) { $env:NOOK_KEYSTORE } else { Join-Path $nookRoot "debug.keystore" }

if (!(Test-Path $androidJar)) { throw "Missing android.jar at $androidJar" }
if (!(Test-Path $debugKey)) { throw "Missing debug.keystore at $debugKey" }

New-Item -ItemType Directory -Force -Path "bin","bin\classes","gen","bin\res" | Out-Null

Write-Host "aapt package resources…"
& $aapt package -f -m -J gen -M AndroidManifest.xml -S res -I $androidJar -F bin\resources.ap_
if ($LASTEXITCODE -ne 0) { throw "aapt failed" }

$sources = @(Get-ChildItem -Recurse src,gen -Filter *.java | ForEach-Object { $_.FullName })
Write-Host ("javac {0} sources…" -f $sources.Count)
# Clean stale class files from a prior JDK 17 compile.
Remove-Item -Recurse -Force -ErrorAction SilentlyContinue "$root\bin\classes"
New-Item -ItemType Directory -Force -Path "$root\bin\classes" | Out-Null
& javac -encoding UTF-8 -source 1.6 -target 1.6 -bootclasspath $androidJar -classpath $androidJar -d "$root\bin\classes" @sources
if ($LASTEXITCODE -ne 0) { throw "javac failed" }

Write-Host "dx…"
Remove-Item -Force -ErrorAction SilentlyContinue "$root\bin\classes.dex"
Push-Location "$root\bin"
& java -jar "$bt\lib\dx.jar" --dex --output=classes.dex classes
$dxCode = $LASTEXITCODE
Pop-Location
if ($dxCode -ne 0) { throw "dx failed ($dxCode)" }
if (!(Test-Path "$root\bin\classes.dex")) { throw "dx did not write classes.dex" }

# Fresh apk from resources, then inject dex (must be stored, not deflated, for old PackageManager).
Remove-Item -Force -ErrorAction SilentlyContinue bin\KulaNook-unsigned.apk, bin\KulaNook-signed.apk, bin\KulaNook-debug.apk
Copy-Item bin\resources.ap_ bin\KulaNook-unsigned.apk -Force
Push-Location bin
& $aapt add -0 dex KulaNook-unsigned.apk classes.dex
if ($LASTEXITCODE -ne 0) { Pop-Location; throw "aapt add classes.dex failed" }
Pop-Location

Write-Host "jarsigner (v1 only)…"
& jarsigner -sigalg SHA1withRSA -digestalg SHA1 -keystore $debugKey -storepass android -keypass android -signedjar bin\KulaNook-signed.apk bin\KulaNook-unsigned.apk androiddebugkey
if ($LASTEXITCODE -ne 0) { throw "jarsigner failed" }

& $zipalign -f 4 bin\KulaNook-signed.apk bin\KulaNook-debug.apk
if ($LASTEXITCODE -ne 0) { throw "zipalign failed" }

Write-Host ("Built {0}" -f (Resolve-Path bin\KulaNook-debug.apk))
