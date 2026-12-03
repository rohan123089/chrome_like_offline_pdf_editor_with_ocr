/**
 * Deploys the person's own kula-mcp Worker from inside Kula (same approach as syncKit/deployCloudflare.cjs):
 * their Cloudflare API token, wrangler, no terminal. Creates the key-value store and the file bucket,
 * deploys, then sets the secrets in one go. The token is used for this run only and never saved.
 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");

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

const friendly = (text) => {
  if (/10042|enable R2|R2 is not enabled|Please enable R2/i.test(text)) return "Turn on R2 storage once in your Cloudflare account (dash.cloudflare.com, then R2). It may ask for a card; the first 10 GB stay free. Then try again.";
  if (/authentication|api token|unauthorized|10000|forbidden/i.test(text)) return "Cloudflare didn't accept that token. Create one with the permissions listed (Workers Scripts, Workers KV Storage, Workers R2 Storage: Edit) and paste it again.";
  return "";
};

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
    const npm = await run("npm", [locked ? "ci" : "install", "--omit=dev", "--no-fund", "--no-audit"], { cwd: work });
    if (npm.code !== 0) throw new Error(`Setup tools didn't install: ${(npm.err || npm.out).slice(-300)}`);
  }
  const env = { CLOUDFLARE_API_TOKEN: token, WRANGLER_SEND_METRICS: "false" };
  if (accountId) env.CLOUDFLARE_ACCOUNT_ID = String(accountId).trim();
  const wr = path.join(work, "node_modules", "wrangler", "bin", "wrangler.js");
  const w = (args, o) => run(process.execPath, [wr, ...args], { cwd: work, env, ...o });
  const fail = (what, r) => { throw new Error(friendly(r.all) || `${what} failed: ${(r.err || r.out).slice(-400)}`); };

  say("Setting up sign-in storage…");
  let kvId = "";
  const list = await w(["kv", "namespace", "list"]);
  if (list.code !== 0) fail("Looking up storage", list);
  try { kvId = JSON.parse(list.out.slice(list.out.indexOf("["))).find((n) => /OAUTH_KV$/.test(n.title))?.id || ""; } catch {}
  if (!kvId) {
    const mk = await w(["kv", "namespace", "create", "OAUTH_KV"]);
    if (mk.code !== 0) fail("Creating sign-in storage", mk);
    kvId = (mk.all.match(/"?id"?\s*[:=]\s*"([a-f0-9]{32})"/i) || [])[1] || "";
    if (!kvId) throw new Error("Cloudflare made the storage but didn't say its id. Run setup again.");
  }
  const toml = path.join(work, "wrangler.toml");
  fs.writeFileSync(toml, fs.readFileSync(toml, "utf8").replace("REPLACE_WITH_KV_ID", kvId).replace(/^name\s*=\s*".*"$/m, `name = "${name}"`));

  say("Setting up your private file storage…");
  const r2 = await w(["r2", "bucket", "create", "kula-files"]);
  if (r2.code !== 0 && !/already exists|10004/i.test(r2.all)) fail("Creating file storage", r2);

  say("Putting it online…");
  const dep = await w(["deploy"], { onLine: (l) => /https:\/\//.test(l) && say(l) });
  if (dep.code !== 0) fail("Putting it online", dep);
  const m = dep.all.match(/https:\/\/[a-z0-9.-]+\.workers\.dev/i);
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
