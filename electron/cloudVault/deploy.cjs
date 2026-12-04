/**
 * Deploys the person's own kula-mcp Worker from inside Kula (same approach as syncKit/deployCloudflare.cjs):
 * their Cloudflare API token, wrangler, no terminal. Creates the key-value store and the file bucket,
 * deploys, then sets the secrets in one go. The token is used for this run only and never saved.
 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn, spawnSync } = require("node:child_process");
const { checkToken } = require("./preflight.cjs");
const { idFromList, idFromCreate, alreadyExists } = require("./wranglerOutput.cjs");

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
  if (/authentication|api token|unauthorized|10000|forbidden|9109|invalid.*token/i.test(text)) return "Cloudflare didn't accept the saved token (it was probably deleted, expired or lacks permission). Make a new one: dash.cloudflare.com, My Profile, API Tokens, Create Token, \"Edit Cloudflare Workers\" template, add Account, Workers R2 Storage, Edit, set Account Resources to your account, then paste it into Kula again.";
  if (/ENOTFOUND|ECONNRESET|ETIMEDOUT|fetch failed|network|getaddrinfo/i.test(text)) return "Couldn't reach Cloudflare. Check your internet connection (or VPN/firewall) and try again.";
  if (/A request to the Cloudflare API failed/i.test(text)) return "Cloudflare refused the request. Most often the token is wrong, expired or missing a permission: make a fresh one from the \"Edit Cloudflare Workers\" template and paste it again.";
  return "";
};

/** Wrangler's output minus colour codes, its "open an issue" boilerplate and its log-file line, so the real reason survives trimming. */
const cleanWrangler = (t) => String(t || "")
  .replace(/\x1b\[[0-9;]*m/g, "").replace(/\[\d+(?:;\d+)*m/g, "")
  .split(/\r?\n/)
  .filter((l) => l.trim() && !/If you think this is a bug|Logs were written|workers-sdk\/issues|update available/i.test(l))
  .map((l) => l.replace(/^X\s*\[ERROR\]\s*/i, "").trim())
  .join(" ").replace(/\s+/g, " ").trim();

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

/**
 * Find the sign-in storage, or make it. A retry (after a half-finished first run) reuses what is already
 * there instead of making a second one. `w` runs wrangler and returns { code, out, err, all }.
 */
async function ensureKvNamespace(w, { title, viaApi, fail }) {
  const list = await w(["kv", "namespace", "list"]);
  if (list.code !== 0) fail("Looking up storage", list);
  let id = idFromList(list.out, title);
  if (id) return id;
  const mk = await w(["kv", "namespace", "create", title]);
  if (mk.code !== 0 && !alreadyExists(mk.all)) fail("Creating sign-in storage", mk);
  id = idFromCreate(mk.all);
  if (!id) id = idFromList((await w(["kv", "namespace", "list"])).out, title);
  if (!id && viaApi) id = await viaApi();
  if (!id) throw new Error(`Cloudflare made the storage but didn't say its id. What it said: ${mk.all.replace(/\s+/g, " ").slice(-300)}`);
  return id;
}

/** Make the file bucket; "already exists" is fine (a retry). */
async function ensureBucket(w, name, fail) {
  const r2 = await w(["r2", "bucket", "create", name]);
  if (r2.code !== 0 && !/already exists|10004/i.test(r2.all)) fail("Creating file storage", r2);
}

/** @returns {Promise<{url:string}>} */
async function deployKulaMcp({ userDataDir, apiToken, accountId, secrets, onProgress }) {
  const token = String(apiToken || "").trim();
  if (!token) throw new Error("Paste a Cloudflare token first.");
  // Check the token first: seconds, no downloads, and the message says exactly what to fix.
  onProgress?.("Checking your Cloudflare token…");
  const pre = await checkToken({ apiToken: token, accountId });
  if (!pre.ok) throw new Error(pre.message);
  accountId = pre.accountId;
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
    const raw = cleanWrangler(r.err || r.out).slice(0, 300);
    const hint = friendly(r.all);
    throw new Error(hint ? `${hint} (${what}: ${raw})` : `${what} failed: ${raw}`);
  };

  say("Setting up sign-in storage…");
  const kvId = await ensureKvNamespace(w, { title: "OAUTH_KV", viaApi: () => kvIdViaApi(token, accountId), fail });
  const toml = path.join(work, "wrangler.toml");
  fs.writeFileSync(toml, fs.readFileSync(toml, "utf8").replace("REPLACE_WITH_KV_ID", kvId).replace(/^name\s*=\s*".*"$/m, `name = "${name}"`));

  say("Setting up your private file storage…");
  await ensureBucket(w, "kula-files", fail);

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

module.exports = { deployKulaMcp, friendly, ensureKvNamespace, ensureBucket };
