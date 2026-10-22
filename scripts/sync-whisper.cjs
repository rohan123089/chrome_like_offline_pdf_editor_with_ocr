/**
 * Put the pinned whisper.cpp Windows CPU build in vendor/whisper/ (bundled via build.extraResources).
 * The recorder runs whisper-server.exe from there; models are downloaded at runtime into userData.
 *
 * No-op when vendor/whisper/VERSION already matches. Usage: node scripts/fetch-whisper.cjs [--force]
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");

const VERSION = "b5454";
const ZIP_NAME = "whisper-bin-x64.zip";
const ZIP_SHA256 = "6ba69e3482d7826214f90a6a9c84ca07782aec1e1d0c6a7c30c994fd5d816ccb";
const URL_BASE = `https://github.com/ggml-org/whisper.cpp/releases/download/${VERSION}`;

const ROOT = path.resolve(__dirname, "..");
const OUT_DIR = path.join(ROOT, "vendor", "whisper");
const VERSION_FILE = path.join(OUT_DIR, "VERSION");
/** whisper-cli and the stream/bench tools aren't used; only the server and the DLLs it loads. */
const KEEP = /^(whisper-server\.exe|.*\.dll|LICENSE.*)$/i;

function currentVersion() {
  try {
    return fs.readFileSync(VERSION_FILE, "utf8").trim();
  } catch {
    return "";
  }
}

function isReady() {
  return currentVersion() === VERSION && fs.existsSync(path.join(OUT_DIR, "whisper-server.exe"));
}

async function download(url) {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`Download failed (${res.status}): ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

function findFile(dir, name) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, ent.name);
    if (ent.isFile() && ent.name.toLowerCase() === name.toLowerCase()) return abs;
    if (ent.isDirectory()) {
      const hit = findFile(abs, name);
      if (hit) return hit;
    }
  }
  return null;
}

async function ensureWhisperBinary({ force = false } = {}) {
  if (!force && isReady()) return { changed: false, version: VERSION };
  console.log(`Fetching whisper.cpp ${VERSION}...`);
  const zip = await download(`${URL_BASE}/${ZIP_NAME}`);
  const actual = crypto.createHash("sha256").update(zip).digest("hex");
  if (actual !== ZIP_SHA256) throw new Error(`whisper.cpp checksum mismatch: expected ${ZIP_SHA256}, got ${actual}`);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "whisper-fetch-"));
  try {
    const zipPath = path.join(tmp, ZIP_NAME);
    fs.writeFileSync(zipPath, zip);
    const out = path.join(tmp, "x");
    fs.mkdirSync(out);
    execFileSync("tar", ["-xf", zipPath, "-C", out], { windowsHide: true });
    const server = findFile(out, "whisper-server.exe");
    if (!server) throw new Error("whisper-server.exe isn't in the release zip.");
    const binDir = path.dirname(server);
    fs.rmSync(OUT_DIR, { recursive: true, force: true });
    fs.mkdirSync(OUT_DIR, { recursive: true });
    for (const name of fs.readdirSync(binDir)) {
      if (KEEP.test(name)) fs.copyFileSync(path.join(binDir, name), path.join(OUT_DIR, name));
    }
    const license = findFile(out, "LICENSE") || findFile(out, "LICENSE.txt");
    if (license) fs.copyFileSync(license, path.join(OUT_DIR, "LICENSE.txt"));
    fs.writeFileSync(VERSION_FILE, `${VERSION}\n`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log(`whisper.cpp ${VERSION} ready in vendor/whisper.`);
  return { changed: true, version: VERSION };
}

module.exports = { ensureWhisperBinary, WHISPER_VERSION: VERSION, WHISPER_DIR: OUT_DIR };

if (require.main === module) {
  ensureWhisperBinary({ force: process.argv.includes("--force") }).catch((error) => {
    console.error(error.message || error);
    process.exit(1);
  });
}
