/**
 * Deploys the person's own kula-mcp Worker from inside Kula (same approach as syncKit/deployCloudflare.cjs):
 * their Cloudflare API token, wrangler, no terminal. Creates the key-value store and the file bucket,
 * deploys, then sets the secrets in one go. The token is used for this run only and never saved.
 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn, spawnSync } = require("node:child_process");

function sourceDir() {
  const c = [path.join(__dirname, "..", "..", "relay", "kula-mcp")];
  try { if (process.resourcesPath) c.unshift(path.join(process.resourcesPath, "kula-mcp-relay")); } catch {}
  return c.find((d) => fs.existsSync(path.join(d, "wrangler.toml")));
}

/** A hard-to-guess Worker name, made once and then kept so the address stays the same on later deploys. */
function workerName(work) {
  try { const m = /^name\s*=\s*"(kula-mcp-[a-f0-9]{10})"/m.exec(fs.readFileSync(path.join(work, "wrangler.toml"), "utf8")); if (m) return m[1]; } catch {}
  return "kula-mcp-" + crypto.randomBytes(5).toString("hex");
}

function copyProject(src, dest) {
  fs.mkdirSync(path.join(dest, "src"), { recursive: true });
  for (const n of ["package.json", "package-lock.json", "wrangler.toml"]) if (fs.existsSync(path.join(src, n))) fs.copyFileSync(path.join(src, n), path.join(dest, n));
  for (const n of fs.readdirSync(path.join(src, "src"))) fs.copyFileSync(path.join(src, "src", n), path.join(dest, "src", n));
}

function run(cmd, args, { cwd, env, onLine } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, env: { ...process.env, ...(env || {}), FORCE_COLOR: "0", CI: "1" }, shell: process.platform === "win32" && cmd === "npm", windowsHide: true });
    let out = "", err = "";
    const take = (b, w) => { const t = b.toString("utf8"); if (w) err += t; else out += t; for (const l of t.split(/\r?\n/)) if (l.trim()) onLine?.(l.trim()); };
    child.stdout?.on("data", (b) => take(b, false)); child.stderr?.on("data", (b) => take(b, true));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? 1, out, err, all: `${out}\n${err}` }));
  });
}

/** A real Node for running wrangler. Electron-as-node makes yargs treat the script path as a command ("Unknown arguments: cli.js, kv, ..."), so prefer Node from PATH. */
function nodeCommand() {
  try { if (spawnSync("node", ["--version"], { windowsHide: true, shell: process.platform === "win32" }).status === 0) return { cmd: "node", electron: false }; } catch {}
  return { cmd: process.execPath, electron: true };
}

const friendly = (text) => {
  if (/Unknown arguments?/i.test(text)) return "";
  if (/10042|enable R2|R2 is not enabled|Please enable R2/i.test(text)) return "Turn on R2 storage once in your Cloudflare account (dash.cloudflare.com, then R2). It may ask for a card; the first 10 GB stay free. Then try again.";
  if (/authentication|api token|unauthorized|10000|forbidden/i.test(text)) return "Cloudflare didn't accept that token. Make a new one from the \"Edit Cloudflare Workers\" template, add Account, Workers R2 Storage, Edit, set Account Resources to your account, and paste it again.";
  return "";
};

/** Look up (or create) the OAUTH_KV namespace through Cloudflare's REST API, bypassing wrangler's console output. */
async function kvIdViaApi(token, accountId) {
  const api = async (p, init) => {
    const r = await fetch(`https://api.cloudflare.com/client/v4${p}`, { ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } });
    const j = await r.json().catch(() => ({}));
    return j.success ? j.result : null;
  };
  try {
    let acct = String(accountId || "").trim();
    if (!acct) { const a = await api("/accounts"); acct = Array.isArray(a) && a.length === 1 ? a[0].id : ""; }
    if (!acct) return "";
    const list = (await api(`/accounts/${acct}/storage/kv/namespaces?per_page=100`)) || [];
    const hit = list.find((n) => /OAUTH_KV$/.test(n.title));
    if (hit) return hit.id;
    const made = await api(`/accounts/${acct}/storage/kv/namespaces`, { method: "POST", body: JSON.stringify({ title: "OAUTH_KV" }) });
    return made?.id || "";
  } catch { return ""; }
}

/** @returns {Promise<{url:string}>} */
async function deployKulaMcp({ userDataDir, apiToken, accountId, secrets, onProgress }) {
  const token = String(apiToken || "").trim();
  if (!token) throw new Error("Paste a Cloudflare token first.");
  const src = sourceDir();
  if (!src) throw new Error("The online-copy files are missing from this install.");
  const work = path.join(userDataDir, "kula-mcp-worker");
  const name = workerName(work);
  copyProject(src, work);
  const say = (s) => onProgress?.(s);

  if (!fs.existsSync(path.join(work, "node_modules", "wrangler"))) {
    say("Getting ready (one time, a minute or two)…");
    // `npm ci` installs exactly the versions in the lockfile, so a newer (or tampered) release can't slip in.
    const locked = fs.existsSync(path.join(work, "package-lock.json"));
    const npm = await run("npm", [locked ? "ci" : "install", "--omit=dev", "--no-fund", "--no-audit"], { cwd: work })
      .catch(() => { throw new Error("Setup needs Node.js installed (nodejs.org), then try again."); });
    if (npm.code !== 0) throw new Error(`Setup tools didn't install: ${(npm.err || npm.out).slice(-300)}`);
  }
  // process.execPath is Kula.exe inside Electron: without ELECTRON_RUN_AS_NODE it launches another Kula
  // (which exits silently, code 0, no output) instead of running wrangler.
  const nodeRun = nodeCommand();
  const env = { CLOUDFLARE_API_TOKEN: token, WRANGLER_SEND_METRICS: "false" };
  if (nodeRun.electron) env.ELECTRON_RUN_AS_NODE = "1";
  if (accountId) env.CLOUDFLARE_ACCOUNT_ID = String(accountId).trim();
  const wr = path.join(work, "node_modules", "wrangler", "bin", "wrangler.js");
  const w = (args, o) => run(nodeRun.cmd, [wr, ...args], { cwd: work, env, ...o });
  // Keep Cloudflare's own words next to the friendly hint so a wrong guess about the cause is visible.
  const fail = (what, r) => {
    const raw = (r.err || r.out).replace(/\s+/g, " ").trim().slice(-300);
    const hint = friendly(r.all);
    throw new Error(hint ? `${hint} (${what}: ${raw})` : `${what} failed: ${raw}`);
  };

  say("Setting up sign-in storage…");
  let kvId = "";
  const list = await w(["kv", "namespace", "list"]);
  if (list.code !== 0) fail("Looking up storage", list);
  const findKv = (text) => {
    // Banner/warning lines can contain "[", so scan every flat {...} block instead of parsing from the first bracket.
    for (const m of text.match(/\{[^{}]*\}/g) || []) {
      try { const n = JSON.parse(m); if (/OAUTH_KV$/.test(n.title || "") && n.id) return String(n.id); } catch {}
    }
    return "";
  };
  kvId = findKv(list.out);
  if (!kvId) {
    const mk = await w(["kv", "namespace", "create", "OAUTH_KV"]);
    if (mk.code !== 0) fail("Creating sign-in storage", mk);
    // Newer wrangler prints the id in varying layouts (JSON, TOML snippet, "id: ..."), so accept any quoting
    // and fall back to a bare 32-hex id; if still nothing, look the namespace up by name.
    kvId = (mk.all.match(/["']?\bid["']?\s*[:=]\s*["']?([a-f0-9]{32})\b/i) || mk.all.match(/\b([a-f0-9]{32})\b/i) || [])[1] || "";
    if (!kvId) {
      const again = await w(["kv", "namespace", "list"]);
      kvId = findKv(again.out);
    }
    if (!kvId) kvId = await kvIdViaApi(token, accountId);
    if (!kvId) throw new Error(`Cloudflare made the storage but didn't say its id. What it said: ${mk.all.replace(/\s+/g, " ").slice(-300)}`);
  }
  const toml = path.join(work, "wrangler.toml");
  fs.writeFileSync(toml, fs.readFileSync(toml, "utf8").replace("REPLACE_WITH_KV_ID", kvId).replace(/^name\s*=\s*".*"$/m, `name = "${name}"`));

  say("Setting up your private file storage…");
  const r2 = await w(["r2", "bucket", "create", "kula-files"]);
  if (r2.code !== 0 && !/already exists|10004/i.test(r2.all)) fail("Creating file storage", r2);

  say("Putting it online…");
  const dep = await w(["deploy"], { onLine: (l) => /https:\/\//.test(l) && say(l) });
  if (dep.code !== 0) fail("Putting it online", dep);
  let m = dep.all.match(/https:\/\/[a-z0-9.-]+\.workers\.dev/i);
  if (!m) {
    // Fallback: build the address from the account's workers.dev subdomain.
    try {
      let acct = String(accountId || "").trim();
      const hdr = { Authorization: `Bearer ${token}` };
      const get = async (p) => { const j = await (await fetch(`https://api.cloudflare.com/client/v4${p}`, { headers: hdr })).json(); return j.success ? j.result : null; };
      if (!acct) { const a = await get("/accounts"); acct = Array.isArray(a) && a.length === 1 ? a[0].id : ""; }
      const sub = acct && (await get(`/accounts/${acct}/workers/subdomain`))?.subdomain;
      if (sub) m = [`https://${name}.${sub}.workers.dev`];
    } catch {}
  }
  if (!m) throw new Error("It went online but I couldn't read its address. Open Cloudflare, Workers, kula-mcp, and paste the address in Kula.");

  say("Locking it with your keys…");
  const file = path.join(work, ".secrets.json");
  try {
    fs.writeFileSync(file, JSON.stringify(secrets), { mode: 0o600 });
    const sec = await w(["secret", "bulk", file]);
    if (sec.code !== 0) fail("Saving keys", sec);
  } finally { try { fs.unlinkSync(file); } catch {} }
  say("Done.");
  return { url: m[0] };
}

module.exports = { deployKulaMcp, friendly };
