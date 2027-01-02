/**
 * Live card sync in the host: agent edits without asking, the searchable copy, the watcher, and the merge/record
 * fixture shared with the phone's Kotlin tests. Run: node tests/live-sync-tests.cjs  (UPDATE=1 rewrites the fixture)
 */
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { createCloudVaultHost, agentMayApply } = require("../electron/cloudVaultHost.cjs");
const { merge3 } = require("../electron/cloudVault/merge3.cjs");
const { buildRecord } = require("../electron/cloudVault/readable.cjs");
const { open } = require("../electron/cloudVault/seal.cjs");
const K = require("../electron/cloudVault/keys.cjs");
const safeStorage = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from("X" + s), decryptString: (b) => Buffer.from(b).toString().slice(1) };
const until = async (fn, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await new Promise((r) => setTimeout(r, 25)); } return false; };

(async () => {
  // 1. merge cases, and the fixture
  const cases = [
    ["a\nb\nc\n", "a\nX\nb\nc\n", "a\nb\nc\nY\n"], ["a\n", "a\nx\n", "a\ny\n"], ["a\nb\nc", "A\nb\nc", "a\nb\nC"],
    ["a\nb", "a\nB1", "a\nB2"], ["a\nb\nc\n", "a\nc\n", "a\nb\nc\nd\n"], ["", "x", "y"], ["x\r\ny\r\n", "x\r\nz\r\ny\r\n", "x\r\ny\r\nw\r\n"],
    ["---\nrank: a\ncolor: sky\n---\nT\n", "---\nrank: b\ncolor: sky\n---\nT\n", "---\nrank: a\ncolor: sky\n---\nT\nmore\n"],
  ].map(([base, a, b]) => ({ base, a, b, out: merge3(base, a, b) }));
  assert.equal(cases[0].out, "a\nX\nb\nc\nY\n"); assert.equal(cases[1].out, "a\nx\ny\n"); assert.equal(cases[2].out, "A\nb\nC"); assert.equal(cases[3].out, null);
  const master = Buffer.alloc(32, 9), keys = K.deriveAll(master);
  const note = { rel: "Inbox/Séminaire & Boxes.md", text: "Kidneys déjà vu\nRunning boxes 📅 2026-12-27 ＦＵＬＬ x\n", mtime: 1798400000123 };
  const rec = await buildRecord(keys, note.rel, note.text, { kind: "md", mtime: note.mtime, size: Buffer.byteLength(note.text) });
  const { encPath, encBody, ...plain } = rec;
  const fx = JSON.stringify({ recovery: K.toRecovery(master), merges: cases, note, record: plain }, null, 1) + "\n";
  const files = ["tests/fixtures/contracts/live-sync.json", "satchel/format/src/test/resources/contracts/live-sync.json"].map((f) => path.join(__dirname, "..", f));
  if (process.env.UPDATE) for (const f of files) fs.writeFileSync(f, fx);
  for (const f of files) assert.equal(fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n"), fx, "fixture is current: " + f);

  // 2. what an agent may do without asking
  const may = (op, p) => agentMayApply({ op, path: p });
  assert.ok(may("create", "Inbox/a.md") && may("append", "Todo/x.md") && may("replace_section", "Keep/sub/x.md"));
  for (const [op, p] of [["delete", "Keep/a.md"], ["move", "Keep/a.md"], ["create", "Projects/a.md"], ["append", "Todo/_lists.md"], ["create", "Keep/../Projects/a.md"], ["create", "Keep/.kula/a.md"], ["create", "Inbox.md"], ["create", "keep\\..\\x.md"]]) assert.ok(!may(op, p), `${op} ${p} asks first`);

  // 3. the host
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "klive-")), vault = path.join(tmp, "vault");
  for (const d of ["Inbox", "Keep", "Todo", "Read", "Projects"]) fs.mkdirSync(path.join(vault, d), { recursive: true });
  fs.writeFileSync(path.join(vault, "Todo", "Short.md"), "- [ ] one\n"); fs.writeFileSync(path.join(vault, "Read", "secret.md"), "closed folder\n");
  const blobs = new Map(), live = [], removed = [], acks = []; const status = { partialPush: true, keysSet: true, filesBucket: true };
  let pend = [
    { id: 1, op: "append", path: "Todo/Short.md", content: "- [ ] from Claude" }, { id: 2, op: "append", path: "Projects/p.md", content: "x" },
    { id: 3, op: "delete", path: "Todo/Short.md" }, { id: 5, op: "append", path: "Keep/g.md", content: "second", group: "g" }, { id: 4, op: "create", path: "Keep/g.md", content: "first", group: "g" },
    { id: 6, op: "create", path: "Keep/h.md", content: "h", group: "mixed" }, { id: 7, op: "create", path: "Projects/h.md", content: "h", group: "mixed" },
  ];
  const cl = {
    status: async () => status, pending: async () => pend, ack: async (id, st) => { acks.push([id, st]); pend = pend.filter((p) => p.id !== id); },
    putBlob: async (id, b) => { blobs.set(id, Buffer.from(b)); }, getBlobOrNull: async (id) => blobs.get(id) || null,
    pushSome: async (r, rm) => { live.push(...r); removed.push(...rm); return {}; }, setExcluded: async () => ({}),
    manifest: async () => ({}), getManifestFile: async () => null, putManifestFile: async () => {}, pushRecords: async () => ({}), usage: async () => ({ files: { bytes: 0 } }), deleteBlobs: async () => {},
  };
  const host = createCloudVaultHost({ userDataDir: path.join(tmp, "ud"), getVaultRoots: () => [vault], safeStorage, makeClient: () => cl, deploy: async () => ({ url: "https://x.example" }) });
  const r = await host.setup({ apiToken: "t", passphrase: "correct horse battery staple" });
  for (const n of ["Inbox", "Keep", "Todo", "Projects"]) host.setFolder({ name: n, store: false, readable: true });
  let nudges = 0; host.onCardsPublished(() => nudges++);
  await host.cardsNow();
  assert.equal(fs.readFileSync(path.join(vault, "Todo", "Short.md"), "utf8"), "- [ ] one\n- [ ] from Claude\n");
  assert.equal(fs.readFileSync(path.join(vault, "Keep", "g.md"), "utf8"), "first\nsecond\n", "a group lands in order");
  assert.deepEqual(acks.map((a) => a[0]).sort(), [1, 4, 5]); assert.deepEqual(pend.map((p) => p.id).sort(), [2, 3, 6, 7], "the rest still wait for him");
  const k = K.deriveAll(K.fromRecovery(r.recoveryKey));
  const paths = live.map((x) => open(k.content, Buffer.from(x.encPath, "base64"), `p:${x.id}`).toString()).sort();
  assert.deepEqual(paths, ["Keep/g.md", "Todo/Short.md"], "only folders Claude may read become searchable"); assert.equal(nudges, 1);
  await host.cardsNow(); assert.equal(nudges, 1, "nothing changed, nothing sent"); assert.equal(live.length, 2);
  fs.unlinkSync(path.join(vault, "Keep", "g.md")); await host.cardsNow(); assert.equal(removed.length, 1);

  // 4. a saved file goes out by itself
  host.startTimer();
  await new Promise((r2) => setTimeout(r2, 200)); const n0 = nudges, t0 = Date.now();
  fs.writeFileSync(path.join(vault, "Inbox", "memo.md"), "memo\n");
  assert.ok(await until(() => nudges > n0), "sent"); const took = Date.now() - t0; assert.ok(took < 2000, `took ${took} ms`);
  host.stopTimer();

  // 5. two devices, one online copy, one relay: a tick on one shows on the other
  const { createLocalRelay } = require("../electron/syncKit/localRelay.cjs");
  const { createClipChannel, createRing } = require("../electron/clipChannel.cjs");
  const ck = require("../electron/syncKit/crypto.cjs");
  const relay = createLocalRelay({ rootDir: path.join(tmp, "relay"), host: "127.0.0.1", token: "t" }); const info = await relay.start();
  const keyB64 = ck.keyToB64url(ck.randomKey()), shared = new Map(); let recovery = "";
  const dev = async (name) => {
    const root = path.join(tmp, name); for (const d of ["Inbox", "Keep", "Todo", "Read"]) fs.mkdirSync(path.join(root, d), { recursive: true });
    const c = { ...cl, pending: async () => [], putBlob: async (id, b) => { shared.set(id, Buffer.from(b)); }, getBlobOrNull: async (id) => shared.get(id) || null };
    const h = createCloudVaultHost({ userDataDir: path.join(tmp, name + "-ud"), getVaultRoots: () => [root], safeStorage, makeClient: () => c, deploy: async () => ({ url: "https://x.example" }) });
    if (recovery) h.useRecoveryKey({ recoveryKey: recovery, url: "https://x.example", ingestToken: "token-token-token" });
    else recovery = (await h.setup({ apiToken: "t", passphrase: "correct horse battery staple" })).recoveryKey;
    const ch = createClipChannel({ ring: createRing(path.join(tmp, name + "-clip")), device: name, onCards: () => h.cardsSoon(50), getCreds: async () => ({ workspaceId: "w", keyB64, relayUrl: info.urls[0], relayToken: "t" }) });
    h.onCardsPublished(() => ch.nudgeCards()); ch.start(); h.startTimer();
    return { root, h, ch, file: (rel) => path.join(root, rel) };
  };
  const A = await dev("laptop2"), B = await dev("phone2");
  await until(() => A.ch.status() === "live" && B.ch.status() === "live");
  const read = (f) => { try { return fs.readFileSync(f, "utf8"); } catch { return ""; } };
  const times = [];
  for (const [from, to, text] of [[A, B, "- [ ] call\n"], [B, A, "- [x] call\n"], [A, B, "- [x] call\n- [ ] email\n"]]) {
    await new Promise((r2) => setTimeout(r2, 1200)); const t1 = Date.now();
    fs.writeFileSync(from.file("Todo/Short.md"), text);
    assert.ok(await until(() => read(to.file("Todo/Short.md")) === text), "arrived"); times.push(Date.now() - t1);
  }
  assert.ok(Math.max(...times) < 5000, `times ${times}`);
  for (const d of [A, B]) { d.h.stopTimer(); d.ch.stop(); }
  await relay.stop();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`device to device: ${times.join(", ")} ms`);
  console.log(`live sync: all checks passed (a saved memo was sent after ${took} ms)`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
