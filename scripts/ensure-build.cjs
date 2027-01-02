/**
 * Keep dist/win-unpacked/Kula.exe in sync with source.
 *
 * Rebuilds when any packaged input (package.json "build.files") is newer than
 * app.asar, then points the Windows .pdf registration at that exe so
 * double-clicking a PDF always opens the newest build.
 *
 * Usage: node scripts/ensure-build.cjs [--force]
 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync, execFileSync } = require("node:child_process");
const { registerPdfFileAssociation, PROGID, MD_PROGID, TXT_PROGID } = require("../electron/registerPdfAssociation.cjs");

const ROOT = path.resolve(__dirname, "..");
const UNPACKED = path.join(ROOT, "dist", "win-unpacked");
const EXE_NAME = "Kula.exe";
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
  const top = pkg.build.extraResources || [];
  const win = pkg.build.win?.extraResources || [];
  const extra = [...top, ...win].map((r) => (typeof r === "string" ? r : r.from));
  return [...new Set([...pkg.build.files.map((glob) => glob.split("/")[0]), ...extra])].map((p) => path.join(ROOT, p));
}

/** An update can bring new packages: install them when package-lock.json isn't the one node_modules was made from. */
function ensurePackages() {
  const lock = path.join(ROOT, "package-lock.json"), stamp = path.join(ROOT, "node_modules", ".kula-lock");
  const hash = () => crypto.createHash("sha256").update(fs.readFileSync(lock, "utf8").replace(/\r\n/g, "\n")).digest("hex");
  const done = () => fs.writeFileSync(stamp, hash());
  let had = "";
  try { had = fs.readFileSync(stamp, "utf8"); } catch {
    if (newestMtime(path.join(ROOT, "node_modules", ".package-lock.json")) > newestMtime(lock)) return done();
  }
  if (had === hash()) return;
  console.log("Installing what this version needs...");
  if (spawnSync("npm install --no-audit --no-fund", { cwd: ROOT, stdio: "inherit", shell: true }).status !== 0) {
    console.error("npm install failed.");
    process.exit(1);
  }
  done();
}

/** Settings > Updates compares this with the source, to tell "downloaded" from "running". */
function noteBuiltFrom() {
  const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8", windowsHide: true });
  if (head.status === 0) fs.writeFileSync(path.join(ROOT, "dist", "built-from.txt"), head.stdout.trim());
}

/** vendor/ is git-ignored, so fetch its pinned, checksum-verified binaries before packaging. */
function ensureVendor() {
  for (const [script, what] of [["fetch-syncthing.cjs", "Syncthing; the build would ship without sync"], ["sync-whisper.cjs", "whisper.cpp; the build would ship without the recorder"]]) {
    const result = spawnSync(process.execPath, [path.join(__dirname, script)], { cwd: ROOT, stdio: "inherit" });
    if (result.status !== 0) {
      console.error(`Couldn't fetch ${what}.`);
      process.exit(1);
    }
  }
}

function isStale() {
  if (!fs.existsSync(EXE) || !fs.existsSync(ASAR)) return true;
  const built = fs.statSync(ASAR).mtimeMs;
  return buildInputs().some((input) => newestMtime(input) > built);
}

/**
 * Kula.exe is also the Node host for AI Access MCP bridges (`… stdio-bridge.cjs`).
 * Those must not block "close the editor" waits, and may briefly be paused so
 * electron-builder can replace app.asar — Claude Desktop reconnects them.
 */
function listKulaProcesses() {
  const empty = { ui: [], bridges: [] };
  if (process.platform !== "win32") return empty;
  try {
    const ps = [
      `$rows = Get-CimInstance Win32_Process -Filter "Name='${EXE_NAME}'" | Select-Object ProcessId, CommandLine`,
      `if (-not $rows) { '[]' } elseif ($rows -is [Array]) { $rows | ConvertTo-Json -Compress } else { @($rows) | ConvertTo-Json -Compress }`,
    ].join("; ");
    const out = execFileSync("powershell.exe", ["-NoProfile", "-Command", ps], {
      encoding: "utf8",
      windowsHide: true,
    }).trim();
    const raw = JSON.parse(out || "[]");
    const rows = Array.isArray(raw) ? raw : raw ? [raw] : [];
    const ui = [];
    const bridges = [];
    for (const row of rows) {
      const pid = Number(row.ProcessId);
      if (!Number.isFinite(pid) || pid <= 0) continue;
      const cmd = String(row.CommandLine || "");
      if (/stdio-bridge/i.test(cmd)) bridges.push(pid);
      else ui.push(pid);
    }
    return { ui, bridges };
  } catch {
    try {
      const out = execFileSync("tasklist", ["/FI", `IMAGENAME eq ${EXE_NAME}`, "/NH"], {
        encoding: "utf8",
        windowsHide: true,
      });
      if (out.toLowerCase().includes(EXE_NAME.toLowerCase())) return { ui: [0], bridges: [] };
    } catch {
      /* ignore */
    }
    return empty;
  }
}

function isUiAppRunning() {
  return listKulaProcesses().ui.length > 0;
}

function stopBridgeProcesses(pids) {
  if (!pids.length) return;
  console.log(
    `Pausing ${pids.length} AI Access MCP bridge process(es) so the install can update (Claude reconnects them; the bridge itself is unchanged).`,
  );
  for (const pid of pids) {
    try {
      execFileSync("taskkill", ["/PID", String(pid), "/F"], { windowsHide: true, stdio: "ignore" });
    } catch {
      /* already gone */
    }
  }
  sleep(800);
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function regDefault(key) {
  try {
    return execFileSync("reg.exe", ["query", key, "/ve"], {
      encoding: "utf8",
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return "";
  }
}

function registeredCommand(progId) {
  return regDefault(`HKCU\\Software\\Classes\\${progId}\\shell\\open\\command`);
}

function build() {
  if (isUiAppRunning()) {
    console.log("Kula is open with an older build.");
    console.log("Close it and the update will continue automatically...");
    while (isUiAppRunning()) sleep(1000);
  }
  const { bridges } = listKulaProcesses();
  if (bridges.length) stopBridgeProcesses(bridges);
  console.log("Building Kula (about a minute)...");
  const result = spawnSync("npx electron-builder --win --dir", {
    cwd: ROOT,
    stdio: "inherit",
    shell: true,
  });
  return result.status === 0 && fs.existsSync(EXE);
}

function main() {
  const force = process.argv.includes("--force");
  ensurePackages();
  ensureVendor();
  if (force || isStale()) {
    if (!build()) {
      console.error("Build failed.");
      process.exit(1);
    }
  }

  noteBuiltFrom();

  const pointsHere = (progId) => registeredCommand(progId).toLowerCase().includes(EXE.toLowerCase());
  if (process.platform === "win32" && !(pointsHere(PROGID) && pointsHere(MD_PROGID) && pointsHere(TXT_PROGID))) {
    const reg = registerPdfFileAssociation(EXE);
    console.log(reg.ok ? `Registered for .pdf, .md and .txt: ${EXE}` : `PDF registration skipped: ${reg.message}`);
  }
}

main();
