/**
 * Card sync over the online copy: two devices, one fake online copy, no network.
 * Run: node tests/card-sync-tests.cjs
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const keysLib = require("../electron/cloudVault/keys.cjs");
const CS = require("../electron/cloudVault/cardSync.cjs");

let passed = 0, failed = 0;
const test = async (name, fn) => { try { await fn(); passed++; console.log("ok  ", name); } catch (e) { failed++; console.log("FAIL", name, "\n   ", e.message); } };
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m || "eq"}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };

const keys = keysLib.deriveAll(keysLib.newMaster());
function onlineCopy() {
  const blobs = new Map();
  return { blobs, client: () => ({
    async putBlob(id, buf) { if (!/^[a-f0-9]{16,80}(\.[0-9]{1,6})?$/.test(id)) throw new Error("bad blob id " + id); blobs.set(id, Buffer.from(buf)); },
    async getBlobOrNull(id) { return blobs.get(id) || null; },
  }) };
}
function device(name, online) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `cardsync-${name}-`));
  const state = CS.loadState(path.join(root, "nope.json"));
  let clock = 1_800_000_000_000;
  const d = {
    root, state, up: true,
    tick: (ms = 1000) => { clock += ms; return clock; },
    write(rel, text, mtime) { const abs = path.join(root, rel); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, text); const t = (mtime || d.tick()) / 1000; fs.utimesSync(abs, t, t); },
    read(rel) { try { return fs.readFileSync(path.join(root, rel), "utf8"); } catch { return null; } },
    del(rel) { fs.unlinkSync(path.join(root, rel)); },
    async sync(now) { return CS.runCardSync({ root, client: online.client(), keys, state, now: now || d.tick() }); },
  };
  return d;
}
let shared = 1_800_000_000_000;
const stamp = () => (shared += 1000);

(async () => {
  await test("a new card on the phone reaches the laptop", async () => {
    const o = onlineCopy(), phone = device("p", o), laptop = device("l", o);
    phone.write("Keep/a.md", "---\ntype: keep-card\n---\nhello\n", stamp());
    await phone.sync(stamp());
    const r = await laptop.sync(stamp());
    eq(laptop.read("Keep/a.md"), "---\ntype: keep-card\n---\nhello\n"); eq(r.downloaded, 1);
  });

  await test("an edit goes back the other way, and nothing bounces", async () => {
    const o = onlineCopy(), phone = device("p", o), laptop = device("l", o);
    phone.write("Keep/a.md", "one", stamp()); await phone.sync(stamp()); await laptop.sync(stamp());
    laptop.write("Keep/a.md", "two", stamp()); await laptop.sync(stamp());
    const r = await phone.sync(stamp()); eq(phone.read("Keep/a.md"), "two"); eq(r.downloaded, 1);
    const again = await laptop.sync(stamp()); eq([again.downloaded, again.conflicts, again.uploaded], [0, 0, 0]);
    const again2 = await phone.sync(stamp()); eq([again2.downloaded, again2.conflicts, again2.uploaded], [0, 0, 0]);
  });

  await test("Syncthing delivered it first: same content, no duplicate, no conflict", async () => {
    const o = onlineCopy(), phone = device("p", o), laptop = device("l", o);
    const t = stamp();
    phone.write("Keep/a.md", "same", t); laptop.write("Keep/a.md", "same", t);
    await phone.sync(stamp()); const r = await laptop.sync(stamp());
    eq([r.downloaded, r.conflicts], [0, 0]); eq(fs.readdirSync(path.join(laptop.root, "Keep")), ["a.md"]);
    laptop.write("Keep/a.md", "edited", stamp()); await laptop.sync(stamp()); await phone.sync(stamp());
    eq(phone.read("Keep/a.md"), "edited");
  });

  await test("both edit while offline: the newer wins and the other copy is kept", async () => {
    const o = onlineCopy(), phone = device("p", o), laptop = device("l", o);
    phone.write("Keep/a.md", "base", stamp()); await phone.sync(stamp()); await laptop.sync(stamp());
    phone.write("Keep/a.md", "phone edit", stamp());
    laptop.write("Keep/a.md", "laptop edit later", stamp());
    await phone.sync(stamp());
    const r = await laptop.sync(stamp()); eq(r.conflicts, 1); eq(laptop.read("Keep/a.md"), "laptop edit later");
    await laptop.sync(stamp());
    const r2 = await phone.sync(stamp()); eq(phone.read("Keep/a.md"), "laptop edit later"); eq(r2.downloaded, 1);
    // the losing copy is kept on the device that settled it
    const kept = fs.readdirSync(path.join(laptop.root, "_Quarantine/sync-conflicts"));
    eq(kept.length, 1); eq(fs.readFileSync(path.join(laptop.root, "_Quarantine/sync-conflicts", kept[0]), "utf8"), "phone edit");
  });

  await test("a delete moves the other copy to sync-deleted, not away", async () => {
    const o = onlineCopy(), phone = device("p", o), laptop = device("l", o);
    phone.write("Inbox/x.md", "bye", stamp()); await phone.sync(stamp()); await laptop.sync(stamp());
    laptop.del("Inbox/x.md"); await laptop.sync(stamp());
    const r = await phone.sync(stamp()); eq(r.removed, 1); eq(phone.read("Inbox/x.md"), null);
    eq(fs.readdirSync(path.join(phone.root, "_Quarantine/sync-deleted")).length, 1);
  });

  await test("an edit beats a delete made on the other side", async () => {
    const o = onlineCopy(), phone = device("p", o), laptop = device("l", o);
    phone.write("Keep/a.md", "v1", stamp()); await phone.sync(stamp()); await laptop.sync(stamp());
    laptop.del("Keep/a.md");
    phone.write("Keep/a.md", "v2 edited", stamp()); await phone.sync(stamp());
    await laptop.sync(stamp()); eq(laptop.read("Keep/a.md"), "v2 edited");
  });

  await test("archive (move Keep -> Keep/_archive) arrives as a move", async () => {
    const o = onlineCopy(), phone = device("p", o), laptop = device("l", o);
    phone.write("Keep/a.md", "card", stamp()); await phone.sync(stamp()); await laptop.sync(stamp());
    const t = stamp();
    fs.mkdirSync(path.join(laptop.root, "Keep/_archive")); fs.renameSync(path.join(laptop.root, "Keep/a.md"), path.join(laptop.root, "Keep/_archive/a.md"));
    await laptop.sync(t); await phone.sync(stamp());
    eq(phone.read("Keep/a.md"), null); eq(phone.read("Keep/_archive/a.md"), "card");
  });

  await test("photo attachment travels; PDFs, dot-files and Syncthing conflict copies do not", async () => {
    const o = onlineCopy(), phone = device("p", o), laptop = device("l", o);
    phone.write("Keep/_attachments/x/sketch.png", "PNGDATA", stamp());
    phone.write("Keep/a.sync-conflict-2026.md", "no", stamp()); phone.write("Inbox/doc.pdf", "no", stamp()); phone.write("Keep/.hidden.md", "no", stamp());
    await phone.sync(stamp()); await laptop.sync(stamp());
    eq(laptop.read("Keep/_attachments/x/sketch.png"), "PNGDATA");
    eq([laptop.read("Keep/a.sync-conflict-2026.md"), laptop.read("Inbox/doc.pdf"), laptop.read("Keep/.hidden.md")], [null, null, null]);
  });

  await test("a half-uploaded file is picked up on the next round", async () => {
    const o = onlineCopy(), phone = device("p", o), laptop = device("l", o);
    phone.write("Keep/a.md", "late", stamp()); await phone.sync(stamp());
    const ledgerIds = new Set([0, 1, 2, 3, 4, 5, 6, 7].map((s) => CS.ledgerId(keys, s)));
    const hidden = [...o.blobs.entries()].filter(([k]) => !ledgerIds.has(k)); hidden.forEach(([k]) => o.blobs.delete(k));
    eq((await laptop.sync(stamp())).downloaded, 0);
    hidden.forEach(([k, v]) => o.blobs.set(k, v));
    eq((await laptop.sync(stamp())).downloaded, 1); eq(laptop.read("Keep/a.md"), "late");
  });

  await test("three devices converge, and two devices never take the same slot", async () => {
    const o = onlineCopy(), a = device("a", o), b = device("b", o), c = device("c", o);
    a.write("Keep/1.md", "from a", stamp()); b.write("Keep/2.md", "from b", stamp()); c.write("Keep/3.md", "from c", stamp());
    for (let i = 0; i < 2; i++) for (const d of [a, b, c]) await d.sync(stamp());
    for (const d of [a, b, c]) eq([d.read("Keep/1.md"), d.read("Keep/2.md"), d.read("Keep/3.md")], ["from a", "from b", "from c"]);
    eq(new Set([a.state.slot, b.state.slot, c.state.slot]).size, 3);
  });

  await test("a different recovery key cannot read the ledgers", async () => {
    const o = onlineCopy(), phone = device("p", o); phone.write("Keep/a.md", "secret", stamp()); await phone.sync(stamp());
    const other = keysLib.deriveAll(keysLib.newMaster()), st = CS.loadState("/nonexistent");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "cardsync-x-"));
    await CS.runCardSync({ root, client: o.client(), keys: other, state: st, now: stamp() });
    eq(fs.existsSync(path.join(root, "Keep")), false);
  });

  /** Both devices read the online copy before either writes to it: what happens when two people save at once. */
  async function together(o, a, b) {
    const snap = new Map(o.blobs);
    const one = async (d) => {
      const puts = [];
      await CS.runCardSync({ root: d.root, keys, state: d.state, now: stamp(), client: { putBlob: async (id, buf) => { puts.push([id, Buffer.from(buf)]); }, getBlobOrNull: async (id) => snap.get(id) || null } });
      return puts;
    };
    const w = [...await one(a), ...await one(b)];
    for (const [id, buf] of w) o.blobs.set(id, buf);
  }
  const start = async (text, rel = "Todo/x.md") => {
    const o = onlineCopy(), a = device("a", o), b = device("b", o);
    a.write(rel, text, stamp()); await a.sync(stamp()); await b.sync(stamp()); await a.sync(stamp());
    return { o, a, b, rel };
  };
  const quarantined = (d) => { try { return fs.readdirSync(path.join(d.root, "_Quarantine", "sync-conflicts")).length; } catch { return 0; } };

  await test("saved at the same moment: both edits are kept and the devices settle instead of swapping", async () => {
    const { o, a, b, rel } = await start("- [ ] one\n");
    a.write(rel, "- [ ] one\n- [ ] from laptop\n", stamp()); b.write(rel, "- [ ] one\n- [ ] from phone\n", stamp());
    for (let i = 0; i < 3; i++) await together(o, a, b);
    eq(a.read(rel), b.read(rel)); eq(a.read(rel).split("\n").sort(), ["", "- [ ] from laptop", "- [ ] from phone", "- [ ] one"]);
    eq([quarantined(a), quarantined(b)], [0, 0]);
    await together(o, a, b); const r = await a.sync(stamp()); eq([r.downloaded, r.merged, r.conflicts, r.published], [0, 0, 0, false]);
  });

  await test("offline edits to different lines combine", async () => {
    const { a, b, rel } = await start("- [ ] one\n- [ ] two\n- [ ] three\n");
    a.write(rel, "- [x] one\n- [ ] two\n- [ ] three\n", stamp()); b.write(rel, "- [ ] one\n- [ ] two\n- [x] three\n", stamp());
    await a.sync(stamp()); const r = await b.sync(stamp()); await a.sync(stamp());
    eq(r.merged, 1); eq(a.read(rel), "- [x] one\n- [ ] two\n- [x] three\n"); eq(b.read(rel), a.read(rel));
  });

  await test("same line changed at the same moment: the newer wins once, the other copy is kept, no swapping", async () => {
    const { o, a, b, rel } = await start("title\n");
    a.write(rel, "older\n", stamp()); b.write(rel, "newer\n", stamp());
    for (let i = 0; i < 4; i++) await together(o, a, b);
    eq([a.read(rel), b.read(rel)], ["newer\n", "newer\n"]); eq(quarantined(a) >= 1, true);
  });

  await test("an edit made while the other side deletes at the same moment survives", async () => {
    const { o, a, b, rel } = await start("keep me\n");
    a.write(rel, "keep me, edited\n", stamp()); b.del(rel);
    for (let i = 0; i < 3; i++) await together(o, a, b);
    eq([a.read(rel), b.read(rel)], ["keep me, edited\n", "keep me, edited\n"]);
  });

  await test("an old version put back with its old date still counts as the newest edit", async () => {
    const { a, b, rel } = await start("v1\n");
    a.write(rel, "v2\n", stamp()); await a.sync(stamp()); await b.sync(stamp());
    a.write(rel, "v1\n", 1_700_000_000_000); await a.sync(stamp()); await b.sync(stamp()); await a.sync(stamp());
    eq([a.read(rel), b.read(rel)], ["v1\n", "v1\n"]);
  });

  await test("a card deleted right after it was made stays deleted", async () => {
    const o = onlineCopy(), a = device("a", o), b = device("b", o);
    a.write("Keep/a.md", "oops", stamp()); await a.sync(stamp()); await b.sync(stamp());
    a.del("Keep/a.md"); await a.sync(stamp()); await a.sync(stamp()); await b.sync(stamp()); await a.sync(stamp());
    eq([a.read("Keep/a.md"), b.read("Keep/a.md")], [null, null]);
  });

  await test("a vanished folder never empties the other device", async () => {
    const o = onlineCopy(), a = device("a", o), b = device("b", o);
    for (let i = 0; i < 20; i++) a.write(`Keep/${i}.md`, "card " + i, stamp());
    await a.sync(stamp()); await b.sync(stamp());
    fs.renameSync(path.join(a.root, "Keep"), path.join(a.root, "elsewhere"));
    let stopped = 0;
    for (const t of [stamp(), stamp() + 3600_000]) { try { await a.sync(t); } catch (e) { if (/missing from this device/.test(e.message)) stopped++; } }
    await b.sync(stamp()); eq(stopped, 2); eq(fs.readdirSync(path.join(b.root, "Keep")).length, 20);
  });

  await test("a real clear-out still goes through after ten minutes", async () => {
    const o = onlineCopy(), a = device("a", o), b = device("b", o);
    for (let i = 0; i < 20; i++) a.write(`Keep/${i}.md`, "card " + i, stamp());
    await a.sync(stamp()); await b.sync(stamp());
    for (let i = 0; i < 15; i++) a.del(`Keep/${i}.md`);
    const t = stamp(); await a.sync(t).catch(() => {}); await a.sync(t + 11 * 60_000); await b.sync(t + 12 * 60_000);
    eq(fs.readdirSync(path.join(b.root, "Keep")).length, 5); eq(fs.readdirSync(path.join(b.root, "_Quarantine", "sync-deleted")).length, 15);
  });

  await test("a round cut off anywhere never sets an offline edit aside", async () => {
    for (let cut = 1; cut < 26; cut++) {
      const o = onlineCopy(), phone = device("p", o), laptop = device("l", o), T = "Todo/To-do.md";
      phone.write(T, "Old\n", stamp()); await phone.sync(stamp()); await laptop.sync(stamp());
      laptop.write(T, "Old\nL1\n", stamp()); await laptop.sync(stamp());
      phone.write(T, "Old\nP1\n", stamp());
      let n = 0; const real = o.client; const guard = () => { if (++n >= cut) throw new Error("fetch failed"); };
      o.client = () => { const c = real(); return { putBlob: async (...a) => { guard(); return c.putBlob(...a); }, getBlobOrNull: async (...a) => { guard(); return c.getBlobOrNull(...a); } }; };
      await phone.sync(stamp()).catch(() => {});
      o.client = real;
      laptop.write(T, "Old\nL1\nL2\n", stamp()); await laptop.sync(stamp());
      for (let i = 0; i < 3; i++) { await phone.sync(stamp()); await laptop.sync(stamp()); }
      eq(phone.read(T).trim().split("\n").sort(), ["L1", "L2", "Old", "P1"], `cut at ${cut}`);
      eq(laptop.read(T), phone.read(T), `cut at ${cut}, both the same`);
    }
  });

  await test("random edits on three devices always end the same, and no line is lost without a copy", async () => {
    let seed = 7; const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let run = 0; run < 25; run++) {
      const o = onlineCopy(), ds = [device("a", o), device("b", o), device("c", o)], rel = "Todo/x.md";
      ds[0].write(rel, "l0\nl1\nl2\nl3\n", stamp()); for (const d of ds) await d.sync(stamp());
      const added = [];
      for (let step = 0; step < 25; step++) {
        const d = ds[rnd(3)], what = rnd(4);
        if (what < 2) { const L = d.read(rel).split("\n"); const line = `n${run}-${step}`; added.push(line); L.splice(rnd(L.length), 0, line); d.write(rel, L.join("\n"), stamp()); }
        else if (what === 2) await d.sync(stamp());
        else await together(o, ds[rnd(3)], ds[(rnd(2) + 1 + ds.indexOf(d)) % 3]).catch(() => {});
      }
      for (let i = 0; i < 5; i++) for (const d of ds) await d.sync(stamp());
      eq([ds[1].read(rel), ds[2].read(rel)], [ds[0].read(rel), ds[0].read(rel)], "run " + run);
      const kept = ds.map((d) => { const q = path.join(d.root, "_Quarantine", "sync-conflicts"); return fs.existsSync(q) ? fs.readdirSync(q).map((f) => fs.readFileSync(path.join(q, f), "utf8")).join("\n") : ""; }).join("\n") + ds[0].read(rel);
      for (const line of added) if (!kept.includes(line)) throw new Error(`run ${run}: lost ${line}`);
    }
  });

  await test("the shared fixture (also read by the phone's Kotlin test) opens here", async () => {
    const fx = require("./fixtures/contracts/card-sync.json");
    const { open } = require("../electron/cloudVault/seal.cjs");
    const k = keysLib.deriveAll(keysLib.fromRecovery(fx.recovery));
    eq(CS.ledgerId(k, fx.slot), fx.ledgerId); eq(CS.fileId(k, fx.sha), fx.fileId); eq(CS.fileKey(k, fx.fileId).toString("hex"), fx.fileKeyHex);
    eq(JSON.parse(open(k.files, Buffer.from(fx.ledgerBlobB64, "base64"), "cardsync-ledger:" + fx.slot)).files["Keep/a.md"].sha, fx.sha);
    eq(open(CS.fileKey(k, fx.fileId), Buffer.from(fx.fileBlobB64, "base64"), fx.fileId).toString("utf8"), fx.text);
  });

  console.log(`\ncard-sync: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
