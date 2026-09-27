/**
 * Keep dist/win-unpacked/Offline PDF Editor.exe in sync with source.
 *
 * Rebuilds when any packaged input (package.json "build.files") is newer than
 * app.asar, then points the Windows .pdf registration at that exe so
 * double-clicking a PDF always opens the newest build.
 *
 * Usage: node scripts/ensure-build.cjs [--force]
 */
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync, execFileSync } = require("node:child_process");
const { registerPdfFileAssociation, PROGID } = require("../electron/registerPdfAssociation.cjs");

const ROOT = path.resolve(__dirname, "..");
const UNPACKED = path.join(ROOT, "dist", "win-unpacked");
const EXE_NAME = "Offline PDF Editor.exe";
const EXE = path.join(UNPACKED, EXE_NAME);
const ASAR = path.join(UNPACKED, "resources", "app.asar");

function newestMtime(target) {
  let stat;
  try {
    stat = fs.statSync(target);
  } catch {
    return 0;
  }
  if (!stat.isDirectory()) return stat.mtimeMs;
  let newest = 0;
  for (const name of fs.readdirSync(target)) {
    newest = Math.max(newest, newestMtime(path.join(target, name)));
  }
  return newest;
}

function buildInputs() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  return [...new Set(pkg.build.files.map((glob) => glob.split("/")[0]))].map((p) => path.join(ROOT, p));
}

function isStale() {
  if (!fs.existsSync(EXE) || !fs.existsSync(ASAR)) return true;
  const built = fs.statSync(ASAR).mtimeMs;
  return buildInputs().some((input) => newestMtime(input) > built);
}

function isAppRunning() {
  if (process.platform !== "win32") return false;
  try {
    const out = execFileSync("tasklist", ["/FI", `IMAGENAME eq ${EXE_NAME}`, "/NH"], {
      encoding: "utf8",
      windowsHide: true,
    });
    return out.toLowerCase().includes(EXE_NAME.toLowerCase());
  } catch {
    return false;
  }
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function registeredCommand() {
  try {
    return execFileSync("reg.exe", ["query", `HKCU\\Software\\Classes\\${PROGID}\\shell\\open\\command`, "/ve"], {
      encoding: "utf8",
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return "";
  }
}

function build() {
  if (isAppRunning()) {
    console.log("Offline PDF Editor is open with an older build.");
    console.log("Close it and the update will continue automatically...");
    while (isAppRunning()) sleep(1000);
  }
  console.log("Building Offline PDF Editor (about a minute)...");
  const result = spawnSync("npx electron-builder --win --dir", {
    cwd: ROOT,
    stdio: "inherit",
    shell: true,
  });
  return result.status === 0 && fs.existsSync(EXE);
}

function main() {
  const force = process.argv.includes("--force");
  if (force || isStale()) {
    if (!build()) {
      console.error("Build failed.");
      process.exit(1);
    }
  }

  if (process.platform === "win32" && !registeredCommand().toLowerCase().includes(EXE.toLowerCase())) {
    const reg = registerPdfFileAssociation(EXE);
    console.log(reg.ok ? `Registered for .pdf: ${EXE}` : `PDF registration skipped: ${reg.message}`);
  }
}

main();
