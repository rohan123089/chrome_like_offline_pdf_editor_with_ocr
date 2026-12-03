#!/usr/bin/env node
/**
 * Command-line front end for the cloud vault (Kula's Settings page uses the same electron/cloudVault code).
 *   node scripts/cloud-vault.cjs init                 make your key (shown once) and print the Worker secrets
 *   node scripts/cloud-vault.cjs set --url U --token T --vault "C:\\Users\\me\\Organized"
 *   node scripts/cloud-vault.cjs folder "Medical School" --store --readable     (or --off)
 *   node scripts/cloud-vault.cjs sync [--force]        upload what changed; apply Claude's proposed edits with --apply
 *   node scripts/cloud-vault.cjs status | summary | restore <vault path> <out file>
 * Settings live in ~/.kula-cloud (override with KULA_CLOUD_DIR). Folders are off until you switch them on.
 */
"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const keysLib = require("../electron/cloudVault/keys.cjs");
const { createClient } = require("../electron/cloudVault/client.cjs");
const { runSync } = require("../electron/cloudVault/sync.cjs");
const F = require("../electron/cloudVault/files.cjs");
const { applyPending, diskApplier } = require("../electron/cloudVault/apply.cjs");

const dir = process.env.KULA_CLOUD_DIR || path.join(os.homedir(), ".kula-cloud");
const cfgFile = path.join(dir, "config.json"), keyFile = path.join(dir, "master.key");
const argv = process.argv.slice(2), cmd = argv[0];
const opt = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const has = (n) => argv.includes(n);
const readCfg = () => { try { return JSON.parse(fs.readFileSync(cfgFile, "utf8")); } catch { return { folders: {} }; } };
const writeCfg = (c) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(cfgFile, JSON.stringify(c, null, 2), { mode: 0o600 }); };
const loadKeys = () => {
  if (!fs.existsSync(keyFile)) throw new Error("No key yet. Run: init");
  return keysLib.deriveAll(Buffer.from(fs.readFileSync(keyFile, "utf8").trim(), "base64"));
};
const mb = (b) => (b / 1e6).toFixed(1) + " MB";

(async () => {
  if (cmd === "init") {
    if (fs.existsSync(keyFile) && !has("--recovery")) { console.log("A key already exists in", keyFile); }
    let master;
    if (opt("--recovery")) master = keysLib.fromRecovery(opt("--recovery"));
    else if (!fs.existsSync(keyFile)) master = keysLib.newMaster();
    if (master) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(keyFile, master.toString("base64"), { mode: 0o600 });
      console.log("\nYOUR RECOVERY KEY (write it down; it is shown only now):\n\n  " + keysLib.toRecovery(master) + "\n");
    }
    const s = keysLib.workerSecrets(loadKeys());
    console.log("Give your Worker these two secrets (Kula does this for you in Settings):");
    for (const [k, v] of Object.entries(s)) console.log(`  echo ${v} | npx wrangler secret put ${k}`);
    return;
  }
  if (cmd === "set") {
    const c = readCfg();
    if (opt("--url")) c.url = opt("--url");
    if (opt("--token")) c.token = opt("--token");
    if (opt("--vault")) c.vaultRoot = opt("--vault");
    writeCfg(c); return console.log("Saved.");
  }
  if (cmd === "folder") {
    const c = readCfg(); const name = argv[1];
    if (!name) throw new Error('Usage: folder "<name>" [--store] [--readable] | --off');
    if (has("--off")) delete c.folders[name]; else c.folders[name] = { store: has("--store"), readable: has("--readable") };
    writeCfg(c); return console.log(name, "->", c.folders[name] || "off");
  }
  const c = readCfg(); const keys = loadKeys();
  const client = createClient({ url: c.url, token: c.token });
  if (cmd === "status") { console.log(JSON.stringify({ readable: await client.status(), files: await client.usage() }, null, 1)); return; }
  if (cmd === "summary") {
    const m = await F.loadManifest(client, keys);
    for (const g of F.breakdown(m)) console.log(`${g.folder.padEnd(28)} ${String(g.files).padStart(6)} files  ${mb(g.bytes).padStart(10)}`);
    return;
  }
  if (cmd === "restore") {
    const m = await F.loadManifest(client, keys); const e = m.entries[argv[1]];
    if (!e) throw new Error("Not in the cloud: " + argv[1]);
    await F.downloadFile(client, keys, e, argv[2]); return console.log("Restored", argv[1], "->", argv[2]);
  }
  if (cmd === "sync") {
    if (!c.vaultRoot) throw new Error("Set the vault first: set --vault <folder>");
    let last = 0;
    const res = await runSync({ vaultRoot: c.vaultRoot, stateDir: dir, client, keys, folders: c.folders, force: has("--force"), log: console.log,
      onProgress: (p) => { if (Date.now() - last > 2000) { last = Date.now(); console.log(`  ${p.done}/${p.total}  ${mb(p.bytesUp)} uploaded  ${p.current || ""}`); } } });
    console.log(JSON.stringify(res, null, 1));
    if (has("--apply")) {
      const readable = Object.entries(c.folders).filter(([, v]) => v.readable).map(([k]) => k);
      const ap = await applyPending(client, diskApplier(c.vaultRoot, readable), console.log);
      console.log("Claude's proposed edits:", JSON.stringify(ap));
      if (ap.applied) await runSync({ vaultRoot: c.vaultRoot, stateDir: dir, client, keys, folders: c.folders, log: console.log }); // index what changed
    }
    return;
  }
  console.log("Commands: init | set | folder | sync | status | summary | restore. See the top of this file.");
})().catch((e) => { console.error(e.message || e); process.exit(1); });
