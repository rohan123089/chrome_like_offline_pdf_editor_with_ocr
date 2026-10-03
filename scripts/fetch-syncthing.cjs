/**
 * Put the pinned Syncthing build in vendor/syncthing/ (bundled into the exe via build.extraResources).
 *
 * Pinned version and checksum come from the shared contract:
 * Organized/Projects/_Shared/Device-Sync/Shared-Sync-Engine.md. Bump both together, and log it there.
 *
 * No-op when vendor/syncthing/VERSION already matches. Usage: node scripts/fetch-syncthing.cjs [--force]
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");

const VERSION = "v2.1.5";
const ZIP_NAME = `syncthing-windows-amd64-${VERSION}.zip`;
const ZIP_SHA256 = "39571e4d0900c2a2cab14c0b170f49751340a869e49734ccc8079d9b98a7974b";
const URL_BASE = `https://github.com/syncthing/syncthing/releases/download/${VERSION}`;

const ROOT = path.resolve(__dirname, "..");
const OUT_DIR = path.join(ROOT, "vendor", "syncthing");
const VERSION_FILE = path.join(OUT_DIR, "VERSION");

function currentVersion() {
  try {
    return fs.readFileSync(VERSION_FILE, "utf8").trim();
  } catch {
    return "";
  }
}

function isReady() {
  return currentVersion() === VERSION && fs.existsSync(path.join(OUT_DIR, "syncthing.exe"));
}

async function download(url) {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`Download failed (${res.status}): ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

async function ensureSyncthingBinary({ force = false } = {}) {
  if (!force && isReady()) return { changed: false, version: VERSION };
  console.log(`Fetching Syncthing ${VERSION}...`);
  const zip = await download(`${URL_BASE}/${ZIP_NAME}`);
  const actual = crypto.createHash("sha256").update(zip).digest("hex");
  if (actual !== ZIP_SHA256) throw new Error(`Syncthing checksum mismatch: expected ${ZIP_SHA256}, got ${actual}`);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "syncthing-fetch-"));
  try {
    const zipPath = path.join(tmp, ZIP_NAME);
    fs.writeFileSync(zipPath, zip);
    execFileSync("tar", ["-xf", zipPath, "-C", tmp], { windowsHide: true });
    const extracted = path.join(tmp, ZIP_NAME.replace(/\.zip$/, ""));
    fs.rmSync(OUT_DIR, { recursive: true, force: true });
    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.copyFileSync(path.join(extracted, "syncthing.exe"), path.join(OUT_DIR, "syncthing.exe"));
    for (const name of ["LICENSE.txt", "AUTHORS.txt", "README.txt"]) {
      const src = path.join(extracted, name);
      if (fs.existsSync(src)) fs.copyFileSync(src, path.join(OUT_DIR, name));
    }
    fs.writeFileSync(VERSION_FILE, `${VERSION}\n`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log(`Syncthing ${VERSION} ready in vendor/syncthing.`);
  return { changed: true, version: VERSION };
}

module.exports = { ensureSyncthingBinary, SYNCTHING_VERSION: VERSION, SYNCTHING_DIR: OUT_DIR };

if (require.main === module) {
  ensureSyncthingBinary({ force: process.argv.includes("--force") }).catch((error) => {
    console.error(error.message || error);
    process.exit(1);
  });
}
