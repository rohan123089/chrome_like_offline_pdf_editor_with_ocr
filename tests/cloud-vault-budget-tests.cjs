/** node tests/cloud-vault-budget-tests.cjs : the daily write cap. A fake Worker (old and new kind) stands in for Cloudflare. */
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const K = require("../electron/cloudVault/keys.cjs");
const { runSync } = require("../electron/cloudVault/sync.cjs");
const { recordId } = require("../electron/cloudVault/readable.cjs");
const { createBudget, isMachineText, DAILY_ROWS } = require("../electron/cloudVault/writeBudget.cjs");

(async () => {
  const B = await import("../relay/kula-mcp/src/budget.js");
  assert.equal(B.DAILY_ROWS, DAILY_ROWS, "Kula and the Worker agree on the cap");
  { // a new day starts from zero
    let t = Date.parse("2026-12-21T23:59:00Z"); const b = createBudget(null, () => t);
    b.spend(DAILY_ROWS); assert.equal(b.fits(1), false); t += 120_000; assert.equal(b.fits(1), true);
  }
  assert.ok(isMachineText("P/tablet/app/build/intermediates/x/R.txt") && isMachineText("Code/e/a.js.LICENSE.txt") && isMachineText("Code/c/extensions/openai.chatgpt-26.1/readme.md"));
  assert.ok(!isMachineText("Med/build/plan.md") && !isMachineText("Projects/extensions/idea.md") && !isMachineText("Notes/license.txt"));

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kcvb-")), med = path.join(tmp, "v", "Med"); fs.mkdirSync(med, { recursive: true });
  const keys = K.deriveAll(K.newMaster()), records = new Map(); let manifest = null, mode = "ok", calls = 0;
  const client = {
    manifest: async () => Object.fromEntries([...records].map(([i, r]) => [i, r.hash])),
    pushRecords: async (recs, remove = []) => {
      if (!recs.length && !remove.length) return {};
      calls++;
      if (mode === "down") throw new Error("POST files -> 500");
      if (mode === "defer") return { deferred: recs.map((r) => r.id), deferredRemove: remove, writes: { day: new Date().toISOString().slice(0, 10), used: 70000, budget: 70000 } };
      for (const r of recs) records.set(r.id, r); for (const i of remove) records.delete(i); return {};
    },
    putBlob: async () => {}, deleteBlobs: async () => {}, getManifestFile: async () => manifest, putManifestFile: async (b) => { manifest = Buffer.from(b); },
  };
  const stateDir = path.join(tmp, "s"), sf = path.join(stateDir, "state.json");
  const run = () => runSync({ vaultRoot: path.join(tmp, "v"), stateDir, client, keys, folders: { Med: { store: true, readable: true } } });
  const setUsed = (used) => { const s = JSON.parse(fs.readFileSync(sf, "utf8")); s.writes = { day: new Date().toISOString().slice(0, 10), used }; fs.writeFileSync(sf, JSON.stringify(s)); };
  const w = (n, text, age = 0) => { const p = path.join(med, n); fs.writeFileSync(p, text); const t = Date.now() / 1000 - age; fs.utimesSync(p, t, t); };
  for (let i = 0; i < 30; i++) w(`n${i}.md`, `note ${i}`, 1000 + i);
  let r = await run(); assert.equal(records.size, 30); assert.equal(r.readableWaiting, 0);

  // cap reached: nothing pushed, files still backed up, and the edit isn't forgotten
  setUsed(DAILY_ROWS); w("n5.md", "edited five"); calls = 0;
  r = await run(); assert.equal(calls, 0); assert.equal(r.readableWaiting, 1); assert.equal(r.storedNew, 1); assert.equal(r.errors.length, 0);
  r = await run(); assert.equal(calls, 0); assert.equal(r.readableWaiting, 1, "still waiting on the next run");
  setUsed(0); r = await run(); assert.equal(r.readableSent, 1); assert.equal((await run()).readableSent, 0, "then settled");

  // nearly at the cap: the newest note gets the last of it
  w("old.md", "old one", 5000); w("new.md", "new one"); setUsed(DAILY_ROWS - 15);
  r = await run(); assert.equal(r.readableSent, 1); assert.equal(r.readableWaiting, 1); assert.ok(records.has(await recordId(keys, "Med/new.md")));
  setUsed(0); await run(); assert.equal(records.size, 32);

  // a refused push: one try, not one per file, and everything goes next time
  mode = "down"; for (let i = 0; i < 30; i++) w(`n${i}.md`, `second ${i}`); calls = 0;
  r = await run(); assert.equal(calls, 1, "stops at the first refusal"); assert.equal(r.readableWaiting, 30); assert.equal(r.storedNew, 30);
  mode = "ok"; r = await run(); assert.equal(r.readableSent, 30);

  // the Worker says "that's all for today", for edits and removals
  mode = "defer"; w("n1.md", "third"); r = await run(); assert.equal(r.readableSent, 0); assert.equal(r.readableWaiting, 1);
  mode = "ok"; setUsed(0); assert.equal((await run()).readableSent, 1);
  mode = "defer"; fs.unlinkSync(path.join(med, "n2.md")); await run(); const id2 = await recordId(keys, "Med/n2.md"); assert.ok(records.has(id2));
  mode = "ok"; setUsed(0); await run(); assert.ok(!records.has(id2), "a deferred removal happens later");
  setUsed(DAILY_ROWS); fs.unlinkSync(path.join(med, "n3.md")); await run(); const id3 = await recordId(keys, "Med/n3.md"); assert.ok(records.has(id3));
  setUsed(0); await run(); assert.ok(!records.has(id3), "so does one Kula held back itself");
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log("cloud vault budget: all checks passed");
})().catch((e) => { console.error(e); process.exit(1); });
