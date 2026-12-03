/** node tests/cloud-vault-host-tests.cjs : the Settings-page host, with a fake Cloudflare and a fake OS key store. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createCloudVaultHost } = require("../electron/cloudVaultHost.cjs");

function fakeClient(pendingList) {
  const blobs = new Map(), records = new Map(); let manifest = null; const acks = [];
  return {
    acks, blobs,
    status: async () => ({ keysSet: true, filesBucket: true, total: records.size }),
    usage: async () => ({ files: { objects: blobs.size, bytes: [...blobs.values()].reduce((n, b) => n + b.length, 0) } }),
    manifest: async () => Object.fromEntries([...records].map(([id, r]) => [id, r.hash])),
    pushRecords: async (recs, remove = []) => { for (const r of recs) records.set(r.id, r); for (const id of remove) records.delete(id); return {}; },
    putBlob: async (id, b) => { blobs.set(id, Buffer.from(b)); }, getBlob: async (id) => blobs.get(id),
    deleteBlobs: async (ids) => ids.forEach((i) => blobs.delete(i)),
    getManifestFile: async () => manifest, putManifestFile: async (b) => { manifest = Buffer.from(b); },
    pending: async () => pendingList.filter((p) => !acks.some((a) => a[0] === p.id)),
    ack: async (id, status, msg) => { acks.push([id, status, msg]); return {}; },
  };
}
const safeStorage = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from("X" + s), decryptString: (b) => Buffer.from(b).toString().slice(1) };

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kcvh-"));
  const vault = path.join(tmp, "vault"); fs.mkdirSync(path.join(vault, "Med"), { recursive: true }); fs.mkdirSync(path.join(vault, "Secret"), { recursive: true });
  fs.writeFileSync(path.join(vault, "Secret", ".kula-private"), ""); fs.writeFileSync(path.join(vault, "Secret", "a.md"), "never");
  fs.writeFileSync(path.join(vault, "Med", "kidney.md"), "# Kidney\nPodocyte notes\n");
  const pend = [{ id: "p1", op: "append", path: "Med/kidney.md", content: "Added by Claude" }, { id: "p2", op: "append", path: "Secret/a.md", content: "x" }];
  const cl = fakeClient(pend); let deployed = null;
  const host = createCloudVaultHost({
    userDataDir: path.join(tmp, "ud"), getVaultRoots: () => [vault], safeStorage, makeClient: () => cl,
    deploy: async (o) => { deployed = o; return { url: "https://kula-mcp.example.workers.dev" }; },
  });
  assert.equal((await host.status()).configured, false);
  await assert.rejects(() => host.setup({ apiToken: "t", passphrase: "short" }), /16 characters/);
  const r = await host.setup({ apiToken: "tok", passphrase: "correct horse battery staple" });
  assert.match(r.recoveryKey, /^KULA-/);
  assert.equal(r.passphrase, null, "a passphrase you typed is not echoed back");
  assert.ok(deployed.secrets.INGEST_TOKEN && deployed.secrets.CONTENT_KEY && deployed.secrets.SEARCH_KEY && !deployed.secrets.FILES_KEY, "worker gets only its two keys");
  const r2 = await host.setup({ apiToken: "tok" });
  assert.equal(r2.recoveryKey, null, "second setup keeps the same key");
  assert.match(r2.passphrase, /^([a-z2-9]{4}-){5}[a-z2-9]{4}$/, "blank passphrase: Kula makes a long random one");
  assert.equal(deployed.secrets.OWNER_PASSPHRASE, r2.passphrase, "and that is the one the Worker gets");
  const cfgText = fs.readFileSync(path.join(tmp, "ud", "cloud-vault", "config.json"), "utf8");
  assert.ok(!cfgText.includes("correct horse") && !cfgText.includes(r2.passphrase) && !cfgText.includes("tok\""), "no passphrase or token stored in the clear");
  assert.equal(host.revealRecovery(), r.recoveryKey);

  const fl = await host.folders();
  assert.deepEqual(fl.folders.map((f) => [f.name, f.private]).sort(), [["Med", false], ["Secret", true]]);
  assert.throws(() => host.setFolder({ name: "Secret", store: true, readable: true }), /private/);
  assert.equal(host.fileState(path.join(vault, "Med", "kidney.md")), "off");
  host.setFolder({ name: "Med", store: true, readable: true });
  assert.equal(host.fileState(path.join(vault, "Med", "kidney.md")), "waiting");
  const res = await host.syncNow();
  assert.equal(res.errors.length, 0); assert.equal(res.storedNew, 1);
  assert.equal(host.fileState(path.join(vault, "Med", "kidney.md")), "online");
  const st = await host.status();
  assert.equal(st.online, true); assert.ok(st.usedBytes > 0); assert.equal(st.breakdown[0].folder, "Med");

  fs.appendFileSync(path.join(vault, "Med", "kidney.md"), "edit\n");
  assert.equal(host.fileState(path.join(vault, "Med", "kidney.md")), "waiting", "edited file shows waiting");

  // Claude's suggestions: allowed in a readable folder, refused in a private one
  const ok = await host.decide("p1", true);
  assert.equal(ok.applied, 1);
  assert.match(fs.readFileSync(path.join(vault, "Med", "kidney.md"), "utf8"), /Added by Claude/);
  assert.ok(fs.readdirSync(path.join(vault, "Med")).some((n) => /\.kula-bak-/.test(n)), "backup copy kept");
  const bad = await host.decide("p2", true);
  assert.equal(bad.rejected, 1); assert.equal(fs.readFileSync(path.join(vault, "Secret", "a.md"), "utf8"), "never");

  // switching a folder off removes its online copy at the next backup; local files stay
  await host.syncNow(); // let the backup that applying started finish
  host.setFolder({ name: "Med", store: false, readable: false });
  await host.syncNow();
  assert.equal(cl.blobs.size, 0, "no file chunks left online");
  assert.ok(fs.existsSync(path.join(vault, "Med", "kidney.md")));
  host.stopTimer();
  console.log("cloud vault host: all checks passed");
})().catch((e) => { console.error(e); process.exit(1); });
