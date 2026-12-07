/** node tests/cloud-vault-host-tests.cjs : the Settings-page host, with a fake Cloudflare and a fake OS key store. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createCloudVaultHost } = require("../electron/cloudVaultHost.cjs");

function fakeClient(pendingList) {
  const blobs = new Map(), records = new Map(); let manifest = null; const acks = []; const excludedPushed = [];
  return {
    acks, blobs, records, excludedPushed,
    setExcluded: async (h) => { excludedPushed.push(h); return { excludedFolders: h.length, removed: 0 }; },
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
  {
    const payload = host.pairingPayload();
    const lines = payload.split("\n");
    assert.equal(lines[0], "kula-cloud-v1");
    assert.equal(lines[1], r.recoveryKey);
    assert.match(lines[2], /^https:\/\//);
    assert.ok(lines[3] && lines[3].length > 8, "ingest token present");
    assert.ok(!payload.includes(r2.passphrase), "Claude passphrase stays out of pairing QR");
    const again = createCloudVaultHost({
      userDataDir: path.join(tmp, "ud2"), getVaultRoots: () => [vault], safeStorage, makeClient: () => cl,
      deploy: async () => ({ url: "https://kula-mcp.example.workers.dev" }),
    });
    again.useRecoveryKey({ recoveryKey: lines[1], url: lines[2], ingestToken: lines[3] });
    assert.equal(again.revealRecovery(), r.recoveryKey);
  }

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
  { // the cloud edit is in History as claude-cloud with the proposal id, and Undo puts the note back
    const { readMerged } = require("../electron/journal.cjs"); const { undoBatch } = require("../electron/journalUndo.cjs");
    const { entries } = await readMerged(vault, { limit: 0, order: "asc" });
    const e = entries.find((x) => x.actor === "claude-cloud"); assert.ok(e, "journal entry for the cloud edit");
    assert.equal(e.path, "Med/kidney.md"); assert.equal(e.task_id, "cloud-proposal-p1"); assert.equal(e.reason, "cloud-proposal-p1");
    assert.equal((await undoBatch(vault, e.batch_id)).ok, true);
    assert.ok(!/Added by Claude/.test(fs.readFileSync(path.join(vault, "Med", "kidney.md"), "utf8")), "Undo put the note back");
  }
  const bad = await host.decide("p2", true);
  assert.equal(bad.rejected, 1); assert.equal(fs.readFileSync(path.join(vault, "Secret", "a.md"), "utf8"), "never");

  // switching a folder off removes its online copy at the next backup; local files stay
  await host.syncNow(); // let the backup that applying started finish
  host.setFolder({ name: "Med", store: false, readable: false });
  await host.syncNow();
  assert.equal(cl.blobs.size, 0, "no file chunks left online");
  assert.ok(fs.existsSync(path.join(vault, "Med", "kidney.md")));

  // ---- folders kept off the online copy ----
  assert.deepEqual((await host.status()).excluded, ["Personal Documents", "Records"], "defaults until he changes them");
  for (const f of ["Records", "Personal Documents", "Notes"]) fs.mkdirSync(path.join(vault, f), { recursive: true });
  fs.writeFileSync(path.join(vault, "Records", "grades.md"), "grades secret"); fs.writeFileSync(path.join(vault, "Notes", "n.md"), "plain note");
  let list = (await host.folders()).folders; const rec = list.find((f) => f.name === "Records");
  assert.equal(rec.excluded, true); assert.equal(rec.store, false);
  assert.throws(() => host.setFolder({ name: "Records", store: true, readable: true }), /kept off the online copy/);
  host.setFolder({ name: "Notes", store: true, readable: true });
  await host.syncNow();
  assert.ok(cl.excludedPushed.length > 0, "the Worker is told which folders are off limits");
  assert.equal(host.fileState(path.join(vault, "Records", "grades.md")), "off");
  // he turns Notes on the list: the page shows the count first (mirrored), then the purge removes it all
  list = (await host.folders()).folders; assert.equal(list.find((f) => f.name === "Notes").mirrored, 1);
  const before = cl.records.size; assert.ok(before >= 1);
  const out = await host.setExcluded({ name: "Notes", on: true });
  assert.equal(out.excluded, true); assert.equal(out.removed, 1);
  assert.equal(cl.records.size, before - 1, "the readable copy is gone"); assert.equal(cl.blobs.size, 0, "and the stored chunks");
  assert.ok(fs.existsSync(path.join(vault, "Notes", "n.md")), "the file on this computer is untouched");
  assert.equal((await host.status()).excluded.includes("Notes"), true);
  assert.equal((await host.folders()).folders.find((f) => f.name === "Notes").store, false, "its switches go off");
  await host.syncNow(); assert.equal(cl.records.size, before - 1, "a later backup doesn't bring it back");
  // a cloud edit under an excluded folder is refused
  pend.push({ id: "p4", op: "append", path: "Notes/n.md", content: "should not land" }, { id: "p5", op: "append", path: "Records/grades.md", content: "nor this" });
  for (const id of ["p4", "p5"]) { const x = await host.decide(id, true); assert.equal(x.rejected, 1); assert.equal(x.applied, 0); }
  assert.match(cl.acks.find((a) => a[0] === "p4")[2], /kept off the online copy/);
  assert.equal(fs.readFileSync(path.join(vault, "Notes", "n.md"), "utf8"), "plain note"); assert.equal(fs.readFileSync(path.join(vault, "Records", "grades.md"), "utf8"), "grades secret");
  // he turns it back off the list: it can be backed up again
  assert.deepEqual(await host.setExcluded({ name: "Notes", on: false }), { excluded: false, removed: 0 });
  host.setFolder({ name: "Notes", store: true, readable: true });
  host.stopTimer();
  console.log("cloud vault host: all checks passed");
})().catch((e) => { console.error(e); process.exit(1); });
