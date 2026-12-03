/** node tests/cloud-vault-tests.cjs : no network, no Cloudflare. A fake in-memory Worker stands in. */
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const K = require("../electron/cloudVault/keys.cjs");
const { seal, open } = require("../electron/cloudVault/seal.cjs");
const F = require("../electron/cloudVault/files.cjs");
const { runSync } = require("../electron/cloudVault/sync.cjs");
const { nextText } = require("../electron/cloudVault/apply.cjs");
const { makePdf } = require("../electron/cloudVault/fixture-pdf.cjs");

function fakeClient() {
  const blobs = new Map(); const records = new Map(); let manifest = null;
  return {
    blobs, records,
    manifest: async () => Object.fromEntries([...records].map(([id, r]) => [id, r.hash])),
    pushRecords: async (recs, remove = []) => { for (const r of recs) records.set(r.id, r); for (const id of remove) records.delete(id); return {}; },
    putBlob: async (id, b) => { blobs.set(id, Buffer.from(b)); }, getBlob: async (id) => blobs.get(id),
    deleteBlobs: async (ids) => { ids.forEach((i) => blobs.delete(i)); },
    getManifestFile: async () => manifest, putManifestFile: async (b) => { manifest = Buffer.from(b); },
  };
}

(async () => {
  // keys
  const master = K.newMaster(); const keys = K.deriveAll(master);
  assert.ok(K.fromRecovery(K.toRecovery(master)).equals(master));
  assert.throws(() => K.fromRecovery(K.toRecovery(master).replace(/^(KULA-)(.)/, (m, a, c) => a + (c === "A" ? "B" : "A"))));
  const s = K.workerSecrets(keys); assert.ok(!Object.values(s).includes(keys.files.toString("base64")), "Worker must never get the files key");

  // Worker-side crypto agrees with Kula-side crypto
  const W = await import("../relay/kula-mcp/src/crypto.js");
  const sealed = seal(keys.content, Buffer.from("Podocyte effacement"), "b:abc");
  assert.equal(await W.open(s.CONTENT_KEY, sealed, "b:abc"), "Podocyte effacement");
  await assert.rejects(() => W.open(s.CONTENT_KEY, sealed, "b:other"), "wrong context must not open");
  const mine = crypto.createHmac("sha256", keys.search).update("w:kidney").digest().subarray(0, 8).toString("hex");
  assert.equal(await W.hmacHex(s.SEARCH_KEY, "w:kidney"), mine);
  const T = await import("../relay/kula-mcp/src/tokenize.js");
  for (const [a, b] of [["podocytes", "Podocyte"], ["kidneys", "kidney"], ["antibodies", "antibody"], ["churches", "church"], ["boxes", "box"]]) assert.deepEqual(T.tokenize(a), T.tokenize(b), `${a}/${b}`);

  // chunked file round trip (3 chunks)
  const c0 = fakeClient(); const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kcv-"));
  const big = path.join(tmp, "big.bin"); fs.writeFileSync(big, crypto.randomBytes(F.CHUNK * 2 + 123));
  const sha = await F.sha256File(big); const id = F.fileIdFor(keys, sha);
  await F.uploadFile(c0, keys, big, id, fs.statSync(big).size);
  assert.equal(c0.blobs.size, 3);
  assert.ok(![...c0.blobs.values()].some((b) => b.includes(fs.readFileSync(big).subarray(1000, 1064))), "ciphertext must not contain plaintext");
  await F.downloadFile(c0, keys, { id, chunks: 3, sha }, path.join(tmp, "out.bin"));
  assert.ok(fs.readFileSync(big).equals(fs.readFileSync(path.join(tmp, "out.bin"))));

  // sync behaviour
  const vault = path.join(tmp, "vault"); const med = path.join(vault, "Med"); fs.mkdirSync(path.join(med, "x"), { recursive: true });
  fs.mkdirSync(path.join(vault, "Priv")); fs.writeFileSync(path.join(vault, "Priv", ".kula-private"), ""); fs.writeFileSync(path.join(vault, "Priv", "s.md"), "secret zebra");
  fs.writeFileSync(path.join(med, "x", "n.md"), "# Nephritic\nhematuria"); fs.writeFileSync(path.join(med, "x", "n.md.kula-bak-123"), "old");
  fs.writeFileSync(path.join(med, "x", "l.pdf"), makePdf(["Podocyte effacement causes nephrotic syndrome with proteinuria"]));
  const c = fakeClient(); const base = { vaultRoot: vault, stateDir: path.join(tmp, "state"), client: c, keys, folders: { Med: { store: true, readable: true }, Priv: { store: true, readable: true } } };
  let r = await runSync(base);
  assert.equal(r.readableSent, 2); assert.equal(r.errors.length, 0); assert.equal(r.scanned, 2, "bak + private files are skipped");
  r = await runSync(base); assert.equal(r.storedNew, 0); assert.equal(r.readableSent, 0, "second run is a no-op");
  const man = await F.loadManifest(c, keys); assert.deepEqual(Object.keys(man.entries).sort(), ["Med/x/l.pdf", "Med/x/n.md"]);
  // editing a file replaces its chunks instead of piling up old ones
  const nb = c.blobs.size; fs.writeFileSync(path.join(med, "x", "l.pdf"), makePdf(["Podocyte effacement, edited later"])); r = await runSync(base);
  assert.equal(r.storedNew, 1); assert.equal(c.blobs.size, nb, "old version's chunks were dropped");
  // unplugged drive on a small vault must not wipe the cloud copy
  fs.renameSync(med, med + "_away"); r = await runSync(base); assert.equal(r.removed, 0); assert.equal(c.records.size, 2); fs.renameSync(med + "_away", med);
  // a real deletion propagates, chunks included
  fs.unlinkSync(path.join(med, "x", "n.md")); const before = c.blobs.size; r = await runSync(base);
  assert.equal(r.removed, 1); assert.equal(c.records.size, 1); assert.equal(c.blobs.size, before - 1);

  // edits Claude proposes
  assert.equal(nextText({ op: "append", content: "x" }, "a", true), "a\nx\n");
  assert.equal(nextText({ op: "replace_section", heading: "B", content: "new" }, "# A\n1\n## B\nold\n## C\n3", true), "# A\n1\n## B\nnew\n## C\n3");
  assert.throws(() => nextText({ op: "create", content: "x" }, "", true));
  // Claude may not change Kula's own settings or hidden folders, and the Worker and Kula agree on which those are
  const { isProtectedPath } = require("../electron/cloudVault/apply.cjs");
  const { isProtectedPath: workerProtected } = await import("../relay/kula-mcp/src/tokenize.js");
  for (const p of [".kulaignore", ".journal/x.md", "Med/.git/a.md", "agent/rules/r.md", "Med/Rules/r.md", "_quarantine/a.md", "/.obsidian/a.md"]) { assert.equal(isProtectedPath(p), true, p); assert.equal(workerProtected(p), true, "worker: " + p); }
  for (const p of ["Med/kidney.md", "Keep/card.md", "Notes/agenda.md", "Med/my.rules.md"]) { assert.equal(isProtectedPath(p), false, p); assert.equal(workerProtected(p), false, "worker: " + p); }
  const vroot = path.join(tmp, "pv"); fs.mkdirSync(path.join(vroot, "Med"), { recursive: true }); fs.mkdirSync(path.join(vroot, "agent"), { recursive: true });
  fs.writeFileSync(path.join(vroot, "Med", "a.md"), "a"); fs.writeFileSync(path.join(vroot, "agent", "r.md"), "rule");
  const { diskApplier } = require("../electron/cloudVault/apply.cjs");
  const ap = diskApplier(vroot, ["Med", "agent"]);
  assert.match(await ap({ op: "append", path: "Med/a.md", content: "ok" }), /Applied/);
  await assert.rejects(() => ap({ op: "append", path: "agent/r.md", content: "evil" }), /own settings/);
  assert.equal(fs.readFileSync(path.join(vroot, "agent", "r.md"), "utf8"), "rule", "protected note untouched");
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log("cloud vault: all checks passed");
})().catch((e) => { console.error(e); process.exit(1); });
