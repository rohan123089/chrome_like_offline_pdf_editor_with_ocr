/**
 * Builds the online copy straight through Cloudflare's API: no Node.js, npm or wrangler on the person's computer.
 * Uses the ready-made Worker in relay/kula-mcp/bundle (made by scripts/bundle-online-copy.cjs). Only for a first
 * set-up; updating one that exists stays with deploy.cjs.
 */
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { cloudflare } = require("./account.cjs");

function bundleFile() {
  const c = [path.join(__dirname, "..", "..", "relay", "kula-mcp", "bundle", "worker.mjs")];
  try { if (process.resourcesPath) c.unshift(path.join(process.resourcesPath, "kula-mcp-relay", "bundle", "worker.mjs")); } catch {}
  return c.find((f) => fs.existsSync(f));
}
const R2_OFF = "Turn on R2 storage once in your Cloudflare account (dash.cloudflare.com, then R2). It may ask for a card; the first 10 GB are free. Then press Sign in again.";

async function deployDirect({ apiToken, accountId: acct, secrets, onProgress, fetchImpl }) {
  const cf = cloudflare({ token: apiToken, fetchImpl }), say = (s) => onProgress?.(s);
  const file = bundleFile();
  if (!file) throw new Error("The online-copy files are missing from this install.");
  const name = "kula-mcp-" + crypto.randomBytes(5).toString("hex"), at = `/accounts/${acct}`;

  say("Making your private file storage…"); // first: the one step that can need something from the person
  try { await cf.api("POST", `${at}/r2/buckets`, { name: "kula-files" }); }
  catch (e) { if (e.codes?.includes(10042)) throw new Error(R2_OFF); if (!e.codes?.includes(10004)) throw e; } // 10004: already there

  say("Making sign-in storage for Claude…");
  const kv = (await cf.store(acct, "OAUTH_KV")) || (await cf.api("POST", `${at}/storage/kv/namespaces`, { title: "OAUTH_KV" })).id;

  say("Putting it online…");
  let sub = await cf.api("GET", `${at}/workers/subdomain`).then((r) => r?.subdomain || "", (e) => { if (e.status === 404 || e.codes?.includes(10007)) return ""; throw e; });
  if (!sub) sub = (await cf.api("PUT", `${at}/workers/subdomain`, { subdomain: "kula-" + crypto.randomBytes(4).toString("hex") })).subdomain; // a brand-new Cloudflare account has no address yet
  const form = new FormData();
  form.set("metadata", new Blob([JSON.stringify({
    main_module: "worker.mjs", compatibility_date: "2025-03-10", compatibility_flags: ["nodejs_compat"],
    bindings: [
      { type: "durable_object_namespace", name: "MIRROR", class_name: "KulaMirror" },
      { type: "kv_namespace", name: "OAUTH_KV", namespace_id: kv },
      { type: "r2_bucket", name: "FILES", bucket_name: "kula-files" },
      ...Object.entries(secrets).map(([n, text]) => ({ type: "secret_text", name: n, text })),
    ],
    migrations: { new_tag: "v1", steps: [{ new_sqlite_classes: ["KulaMirror"] }] },
  })], { type: "application/json" }));
  form.set("worker.mjs", new Blob([fs.readFileSync(file)], { type: "application/javascript+module" }), "worker.mjs");
  await cf.api("PUT", `${at}/workers/scripts/${name}`, undefined, { body: form });
  await cf.api("POST", `${at}/workers/scripts/${name}/subdomain`, { enabled: true });
  return { url: `https://${name}.${sub}.workers.dev` };
}
module.exports = { deployDirect };
