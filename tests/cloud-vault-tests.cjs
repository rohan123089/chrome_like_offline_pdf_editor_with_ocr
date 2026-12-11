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
  assert.match((await ap({ id: 1, op: "append", path: "Med/a.md", content: "ok" })).message, /Applied/);
  await assert.rejects(() => ap({ op: "append", path: "agent/r.md", content: "evil" }), /own settings/);
  assert.equal(fs.readFileSync(path.join(vroot, "agent", "r.md"), "utf8"), "rule", "protected note untouched");

  // ---- P0.3: setup finds its ids (every wrangler output shape), and a retry reuses what exists ----
  const WO = require("../electron/cloudVault/wranglerOutput.cjs");
  const { ensureKvNamespace, ensureBucket } = require("../electron/cloudVault/deploy.cjs");
  const fx = (n) => fs.readFileSync(path.join(__dirname, "fixtures", "wrangler-output", n), "utf8");
  const KV = "0123456789abcdef0123456789abcdef";
  for (const n of ["create-json.txt", "create-config-json.txt", "create-toml-snippet.txt", "create-plain.txt"]) assert.equal(WO.idFromCreate(fx(n)), KV, `create output ${n}`);
  assert.equal(WO.idFromCreate(fx("create-no-id.txt")), "", "no id in the output means look it up by title");
  assert.equal(WO.idFromList(fx("list-json.txt"), "OAUTH_KV"), KV);
  assert.equal(WO.idFromList(fx("list-with-banner.txt"), "OAUTH_KV"), KV, "banner lines and a Worker-name prefix on the title are fine");
  assert.equal(WO.idFromList(fx("list-empty.txt"), "OAUTH_KV"), "");
  assert.equal(WO.alreadyExists(fx("create-already-exists.txt")), true);
  const run = (script) => { const calls = []; const w = async (args) => { calls.push(args.join(" ")); const r = script(args.join(" ")); return { code: r.code ?? 0, out: r.out || "", err: r.err || "", all: `${r.out || ""}\n${r.err || ""}` }; }; return { w, calls }; };
  const failFn = (what, r) => { throw new Error(`${what}: ${r.all}`); };
  { // output has no id: found by title in the next list
    let listed = 0; const { w, calls } = run((c) => c === "kv namespace list" ? (++listed === 1 ? { out: fx("list-empty.txt") } : { out: fx("list-with-banner.txt") }) : { out: fx("create-no-id.txt") });
    assert.equal(await ensureKvNamespace(w, { title: "OAUTH_KV", fail: failFn }), KV); assert.equal(calls.filter((c) => /create/.test(c)).length, 1);
  }
  { // a namespace from an earlier half-finished run is reused: nothing is created
    const { w, calls } = run(() => ({ out: fx("list-json.txt") }));
    assert.equal(await ensureKvNamespace(w, { title: "OAUTH_KV", fail: failFn }), KV); assert.deepEqual(calls, ["kv namespace list"]);
  }
  { // list says nothing, create says "already exists", then the lookup finds it
    let listed = 0; const { w } = run((c) => c === "kv namespace list" ? { out: ++listed === 1 ? "[]" : fx("list-json.txt") } : { code: 1, err: fx("create-already-exists.txt") });
    assert.equal(await ensureKvNamespace(w, { title: "OAUTH_KV", fail: failFn }), KV);
  }
  { // last resort: Cloudflare's web API
    const { w } = run((c) => c === "kv namespace list" ? { out: "[]" } : { out: fx("create-no-id.txt") });
    assert.equal(await ensureKvNamespace(w, { title: "OAUTH_KV", viaApi: async () => KV, fail: failFn }), KV);
    await assert.rejects(() => ensureKvNamespace(w, { title: "OAUTH_KV", fail: failFn }), /didn't say its id/);
  }
  { // the bucket: "already exists" is fine on a retry, other errors are not
    const { w } = run(() => ({ code: 1, err: "The bucket you tried to create already exists [code: 10004]" }));
    await ensureBucket(w, "kula-files", failFn);
    await assert.rejects(() => ensureBucket(run(() => ({ code: 1, err: "boom" })).w, "kula-files", failFn), /boom/);
  }

  // ---- P0.3: Claude's cloud edits go through the journal, and Undo puts the note back ----
  {
    const { diskApplier: dApply } = require("../electron/cloudVault/apply.cjs");
    const { createJournal, readMerged } = require("../electron/journal.cjs");
    const { undoBatch } = require("../electron/journalUndo.cjs");
    const root = path.join(tmp, "jv"); fs.mkdirSync(path.join(root, "Med"), { recursive: true });
    const note = path.join(root, "Med", "a.md"); fs.writeFileSync(note, "# A\noriginal\n");
    const journal = createJournal({ device: "testdev" });
    const apply = dApply(root, ["Med"], { journal });
    const res = await apply({ id: 42, op: "append", path: "Med/a.md", content: "from claude" });
    assert.match(fs.readFileSync(note, "utf8"), /from claude/);
    const { entries } = await readMerged(root, { limit: 0, order: "asc" });
    const e = entries.find((x) => x.batch_id === res.batchId);
    assert.ok(e, "a journal entry exists for the cloud edit");
    assert.equal(e.actor, "claude-cloud"); assert.equal(e.path, "Med/a.md"); assert.equal(e.op, "edit"); assert.equal(e.task_id, "cloud-proposal-42"); assert.equal(e.reason, "cloud-proposal-42", "proposal id is the reason"); assert.match(e.tool, /cloud_apply/);
    const un = await undoBatch(root, res.batchId, { journal });
    assert.equal(un.ok, true, JSON.stringify(un));
    assert.equal(fs.readFileSync(note, "utf8"), "# A\noriginal\n", "Undo put the note back");
    { // additive: a write with no reason has no reason key, and History + Undo work the same
      const { recordWrite } = require("../electron/vaultWrite.cjs"); const { historyFor } = require("../electron/journalUndo.cjs");
      const V0 = "# A\noriginal\n", V1 = "# A\nhuman v1\n";
      fs.writeFileSync(note, V1);
      const rw = await recordWrite({ vaultRoot: root, absPath: note, before: V0, after: V1, client: "app-ui", journal });
      const { entries: all2 } = await readMerged(root, { limit: 0, order: "asc" });
      const plain = all2.find((x) => x.batch_id === rw.batchId); assert.ok(plain); assert.equal("reason" in plain, false, "old-style entries are unchanged");
      assert.ok((await historyFor(root, "Med/a.md")).length >= 2, "History lists both the human and the cloud entry");
      assert.equal((await undoBatch(root, rw.batchId, { journal })).ok, true); assert.equal(fs.readFileSync(note, "utf8"), V0);
    }
    // a new note is journaled too, and Undo moves it to _Quarantine instead of deleting it
    const made = await apply({ id: 43, op: "create", path: "Med/new.md", content: "# New\n" });
    assert.ok(fs.existsSync(path.join(root, "Med", "new.md")));
    assert.equal((await undoBatch(root, made.batchId, { journal })).ok, true);
    assert.ok(!fs.existsSync(path.join(root, "Med", "new.md")) && fs.existsSync(path.join(root, "_Quarantine", "Med", "new.md")));
    { // delete = quarantine (never erased, Undo restores); move = rename + [[links]] fixed, Undo of each works
      const hub = path.join(root, "Med", "Hub.md"); fs.writeFileSync(hub, "See [[Old Name]], [[Old Name|label]], [[Old Name#Part]] and [[Old Names]].\n");
      fs.writeFileSync(path.join(root, "Med", "Old Name.md"), "# Old\n");
      const mv = await apply({ id: 50, op: "move", path: "Med/Old Name.md", to: "Med/Sub/New Name.md" });
      assert.ok(fs.existsSync(path.join(root, "Med", "Sub", "New Name.md")) && !fs.existsSync(path.join(root, "Med", "Old Name.md")));
      assert.equal(fs.readFileSync(hub, "utf8"), "See [[New Name]], [[New Name|label]], [[New Name#Part]] and [[Old Names]].\n", "links to the old name follow it; look-alikes are left alone");
      assert.match(mv.message, /updated links in 1 note/);
      await assert.rejects(() => apply({ id: 51, op: "move", path: "Med/Sub/New Name.md", to: "Med/Hub.md" }), /already exists/);
      await assert.rejects(() => apply({ id: 52, op: "move", path: "Med/Sub/New Name.md", to: "Other/x.md" }), /isn't open/);
      assert.equal((await undoBatch(root, mv.batchId, { journal })).ok, true);
      assert.ok(fs.existsSync(path.join(root, "Med", "Old Name.md")), "Undo moved the note back");
      const del = await apply({ id: 53, op: "delete", path: "Med/Old Name.md" });
      assert.ok(!fs.existsSync(path.join(root, "Med", "Old Name.md")) && fs.existsSync(path.join(root, "_Quarantine", "Med", "Old Name.md")), "delete only moves to _Quarantine");
      assert.equal((await undoBatch(root, del.batchId, { journal })).ok, true);
      assert.ok(fs.existsSync(path.join(root, "Med", "Old Name.md")), "Undo brought the deleted note back");
      await assert.rejects(() => apply({ id: 54, op: "delete", path: "Med/missing.md" }), /doesn't exist/);
      assert.deepEqual(require("../electron/cloudVault/apply.cjs").rewriteWikilinks("[[a b]] [[A B|x]] [[a bc]]", "a b", "z"), "[[z]] [[z|x]] [[a bc]]");
    }
    { // a group (kula_propose_batch) applies all-or-nothing: a failure undoes what already went in
      const { applyGroup } = require("../electron/cloudVault/apply.cjs");
      const acks = []; const ack = async (i, st, m) => acks.push([i, st, m]);
      const undo = (batchId) => undoBatch(root, batchId, { journal });
      const g1 = [{ id: 60, op: "create", path: "Med/G1.md", content: "# G1\n" }, { id: 61, op: "create", path: "Med/G2.md", content: "# G2\n" }];
      const ok = await applyGroup(g1, apply, undo, ack);
      assert.equal(ok.applied, 2); assert.ok(fs.existsSync(path.join(root, "Med", "G1.md")) && fs.existsSync(path.join(root, "Med", "G2.md")));
      assert.deepEqual(acks.map((a) => a[1]), ["applied", "applied"]); assert.match(acks[0][2], /group of 2/);
      acks.length = 0;
      const g2 = [{ id: 62, op: "create", path: "Med/G3.md", content: "# G3\n" }, { id: 63, op: "append", path: "Med/a.md", content: "added by group" }, { id: 64, op: "create", path: "Med/G1.md", content: "exists already" }];
      const before = fs.readFileSync(note, "utf8");
      const bad = await applyGroup(g2, apply, undo, ack);
      assert.equal(bad.applied, 0); assert.equal(bad.rejected, 3); assert.match(bad.error, /already exists/);
      assert.ok(!fs.existsSync(path.join(root, "Med", "G3.md")), "the first change was undone");
      assert.equal(fs.readFileSync(note, "utf8"), before, "the second change was undone");
      assert.deepEqual(acks.map((a) => a[1]), ["rejected", "rejected", "rejected"]); assert.match(acks[0][2], /2 earlier changes undone/);
    }
    // no history entry, no edit: if the journal can't write, the note is untouched
    const broken = dApply(root, ["Med"], { journal: { device: "x", append: async () => null } });
    await assert.rejects(() => broken({ id: 44, op: "append", path: "Med/a.md", content: "lost" }), /History/);
    assert.equal(fs.readFileSync(note, "utf8"), "# A\noriginal\n", "a failed journal write leaves the note as it was");
  }

  // ---- P0.3: folders kept off the online copy ----
  {
    const { effectiveExcluded, isExcludedPath, DEFAULT_EXCLUDED } = require("../electron/cloudVault/excluded.cjs");
    assert.deepEqual(effectiveExcluded({}), ["Personal Documents", "Records"], "defaults until he changes them");
    assert.deepEqual(effectiveExcluded({ excluded: [] }), [], "an empty saved list means he turned both off");
    assert.equal(isExcludedPath("personal documents/tax/a.md", DEFAULT_EXCLUDED), true); assert.equal(isExcludedPath("Records", DEFAULT_EXCLUDED), true);
    assert.equal(isExcludedPath("Medicine/Records.md", DEFAULT_EXCLUDED), false); assert.equal(isExcludedPath("Records2/a.md", DEFAULT_EXCLUDED), false);
    const ev = path.join(tmp, "ex"); for (const f of ["Med", "Records", "Personal Documents"]) fs.mkdirSync(path.join(ev, f), { recursive: true });
    fs.writeFileSync(path.join(ev, "Med", "ok.md"), "fine"); fs.writeFileSync(path.join(ev, "Records", "grades.md"), "secret grades"); fs.writeFileSync(path.join(ev, "Personal Documents", "id.md"), "passport");
    const cx = fakeClient(); const all = { store: true, readable: true };
    const o = { vaultRoot: ev, stateDir: path.join(tmp, "exstate"), client: cx, keys, folders: { Med: all, Records: all, "Personal Documents": all } };
    r = await runSync({ ...o, excluded: ["Records", "Personal Documents"] });
    assert.equal(r.scanned, 1); assert.equal(r.readableSent, 1);
    const sentPaths = (await Promise.all([...cx.records.values()].map(async (x) => (await W.open(s.CONTENT_KEY, Buffer.from(x.encPath, "base64"), `p:${x.id}`))))); assert.deepEqual(sentPaths, ["Med/ok.md"], "only the allowed note was uploaded");
    assert.deepEqual(Object.keys((await F.loadManifest(cx, keys)).entries), ["Med/ok.md"], "no excluded file stored");
    assert.ok(![...cx.blobs.values()].some((b) => b.includes(Buffer.from("passport"))), "plaintext never uploaded");
    // already online from before the folder was excluded: the next backup removes it, records and chunks
    r = await runSync({ ...o, stateDir: path.join(tmp, "exstate2"), excluded: [] });
    assert.equal(cx.records.size, 3); const full = cx.blobs.size; assert.equal(full, 3);
    r = await runSync({ ...o, stateDir: path.join(tmp, "exstate2"), excluded: ["Records", "Personal Documents"] });
    assert.equal(r.removed, 2); assert.equal(cx.records.size, 1); assert.equal(cx.blobs.size, 1);
    assert.deepEqual(Object.keys((await F.loadManifest(cx, keys)).entries), ["Med/ok.md"]);
    assert.ok(fs.existsSync(path.join(ev, "Records", "grades.md")), "files on this computer are never touched");
    // a proposal under an excluded folder is refused
    const dx = diskApplier(ev, ["Med", "Records"], { excluded: ["Records"] });
    await assert.rejects(() => dx({ id: 9, op: "append", path: "Records/grades.md", content: "x" }), /kept off the online copy/);
    assert.equal(fs.readFileSync(path.join(ev, "Records", "grades.md"), "utf8"), "secret grades");
    // the Worker's side: records under an excluded folder are refused, proposals too, and the hashes match Kula's
    const WX = await import("../relay/kula-mcp/src/excluded.js");
    const { dirHash, buildRecord } = require("../electron/cloudVault/readable.cjs");
    const rec = await buildRecord(keys, "Records/grades.md", "secret", { kind: "md", mtime: 1, size: 6 });
    const rec2 = await buildRecord(keys, "Med/ok.md", "fine", { kind: "md", mtime: 1, size: 4 });
    const hashes = WX.cleanHashes(["Records", "Personal Documents"].map((n) => dirHash(keys, n)));
    assert.equal(hashes.length, 2); assert.equal(WX.cleanHashes(["nope", 5, null]).length, 0);
    const sp = WX.splitRecords([rec, rec2], hashes); assert.deepEqual([sp.keep.length, sp.refused.length], [1, 1]); assert.equal(sp.refused[0].id, rec.id);
    assert.equal(WX.proposalBlocked(await W.hmacHex(s.SEARCH_KEY, "d:records"), hashes), true);
    assert.equal(WX.proposalBlocked(await W.hmacHex(s.SEARCH_KEY, "d:med"), hashes), false);
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log("cloud vault: all checks passed");
})().catch((e) => { console.error(e); process.exit(1); });
