/**
 * Builds the online copy straight through Cloudflare's API: no Node.js, npm or wrangler on the person's computer.
 * Uses the ready-made Worker in relay/kula-mcp/bundle (made by scripts/bundle-online-copy.cjs). Only for a first
 * set-up, and to bring an older online part up to date without touching its secrets.
 */
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { cloudflare } = require("./account.cjs");

const DATE = "2025-03-10", FLAGS = ["nodejs_compat"]; // same as relay/kula-mcp/wrangler.toml

function bundleFile() {
  const c = [path.join(__dirname, "..", "..", "relay", "kula-mcp", "bundle", "worker.mjs")];
  try { if (process.resourcesPath) c.unshift(path.join(process.resourcesPath, "kula-mcp-relay", "bundle", "worker.mjs")); } catch {}
  return c.find((f) => fs.existsSync(f));
}
/** The live relay has no other parts, so its source is uploaded as it is. */
function relayFile() {
  const c = [path.join(__dirname, "..", "..", "relay", "cloudflare", "src", "index.js")];
  try { if (process.resourcesPath) c.unshift(path.join(process.resourcesPath, "sync-kit-cf-relay", "src", "index.js")); } catch {}
  return c.find((f) => fs.existsSync(f));
}
const R2_OFF = "Turn on R2 storage once in your Cloudflare account (dash.cloudflare.com, then R2). It may ask for a card; the first 10 GB are free. Then press Sign in again.";

/** Uploads one Worker. `fresh`: the storage it needs the first time; skipped when it is already there. */
async function putWorker(cf, at, { name, file, date, flags = [], bindings, fresh }) {
  const has = ((await cf.api("GET", `${at}/workers/scripts`)) || []).find((s) => s.id === name);
  const form = new FormData();
  form.set("metadata", new Blob([JSON.stringify({ main_module: "worker.mjs", compatibility_date: date, compatibility_flags: flags, bindings,
    ...(fresh && !has ? { migrations: { new_tag: "v1", steps: [{ new_sqlite_classes: [fresh] }] } } : {}) })], { type: "application/json" }));
  form.set("worker.mjs", new Blob([fs.readFileSync(file)], { type: "application/javascript+module" }), "worker.mjs");
  await cf.api("PUT", `${at}/workers/scripts/${name}`, undefined, { body: form });
}
/** This account's web address ending, made now if the account is brand new. */
async function address(cf, at) {
  const sub = await cf.api("GET", `${at}/workers/subdomain`).then((r) => r?.subdomain || "", (e) => { if (e.status === 404 || e.codes?.includes(10007)) return ""; throw e; });
  return sub || (await cf.api("PUT", `${at}/workers/subdomain`, { subdomain: "kula-" + crypto.randomBytes(4).toString("hex") })).subdomain;
}

async function deployDirect({ apiToken, accountId: acct, secrets, onProgress, fetchImpl, name = "kula-mcp-" + crypto.randomBytes(5).toString("hex") }) {
  const cf = cloudflare({ token: apiToken, fetchImpl }), say = (s) => onProgress?.(s);
  const file = bundleFile();
  if (!file) throw new Error("The online-copy files are missing from this install.");
  const at = `/accounts/${acct}`;

  say("Making your private file storage…"); // first: the one step that can need something from the person
  try { await cf.api("POST", `${at}/r2/buckets`, { name: "kula-files" }); }
  catch (e) { if (e.codes?.includes(10042)) throw Object.assign(new Error(R2_OFF), { needs: "storage" }); if (!e.codes?.includes(10004)) throw e; } // 10004: already there

  say("Making sign-in storage for Claude…");
  const kv = (await cf.store(acct, "OAUTH_KV")) || (await cf.api("POST", `${at}/storage/kv/namespaces`, { title: "OAUTH_KV" })).id;

  say("Putting it online…");
  const sub = await address(cf, at);
  await putWorker(cf, at, { name, file, date: DATE, flags: FLAGS, fresh: "KulaMirror", bindings: [
    { type: "durable_object_namespace", name: "MIRROR", class_name: "KulaMirror" },
    { type: "kv_namespace", name: "OAUTH_KV", namespace_id: kv },
    { type: "r2_bucket", name: "FILES", bucket_name: "kula-files" },
    ...Object.entries(secrets).map(([n, text]) => ({ type: "secret_text", name: n, text })),
  ] });
  await cf.api("POST", `${at}/workers/scripts/${name}/subdomain`, { enabled: true });
  return { url: `https://${name}.${sub}.workers.dev` };
}

/** Newer code for an online copy that exists. Everything it is connected to, and every secret, stays as it is. */
async function updateDirect({ apiToken, accountId: acct, name, fetchImpl }) {
  const cf = cloudflare({ token: apiToken, fetchImpl }), at = `/accounts/${acct}`, file = bundleFile();
  if (!file) throw new Error("the online-copy files are missing from this install");
  await putWorker(cf, at, { name, file, date: DATE, flags: FLAGS, bindings: ["MIRROR", "OAUTH_KV", "FILES", "INGEST_TOKEN", "OWNER_PASSPHRASE", "CONTENT_KEY", "SEARCH_KEY"].map((n) => ({ type: "inherit", name: n })) });
}

/** The live-editing relay, locked with a password of its own. Never writes over one that is already there. */
async function deployRelayDirect({ apiToken, accountId: acct, fetchImpl }) {
  const cf = cloudflare({ token: apiToken, fetchImpl }), at = `/accounts/${acct}`, file = relayFile();
  if (!file) throw new Error("the relay files are missing from this install");
  const name = "kula-live-" + crypto.randomBytes(5).toString("hex"), token = crypto.randomBytes(24).toString("base64url"), sub = await address(cf, at);
  await putWorker(cf, at, { name, file, date: "2024-11-01", fresh: "WorkspaceRelay", bindings: [
    { type: "durable_object_namespace", name: "RELAY", class_name: "WorkspaceRelay" }, { type: "secret_text", name: "RELAY_TOKEN", text: token }] });
  await cf.api("POST", `${at}/workers/scripts/${name}/subdomain`, { enabled: true });
  return { url: `https://${name}.${sub}.workers.dev`, token };
}
module.exports = { deployDirect, updateDirect, deployRelayDirect };
