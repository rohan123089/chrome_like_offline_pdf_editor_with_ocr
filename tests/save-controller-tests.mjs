import { createNodeHarness } from "./node-harness.mjs";
import { createSaveController } from "../js/core/saveController.js";

const { test, finish } = createNodeHarness("save-controller");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await test("debounces bursts into one save", async ({ assertEq }) => {
  let saves = 0;
  const c = createSaveController({ save: async () => ((saves += 1), { ok: true }), debounceMs: 30, maxWaitMs: 500 });
  for (let i = 0; i < 5; i++) {
    c.schedule();
    await sleep(5);
  }
  await sleep(80);
  assertEq(saves, 1);
  assertEq(c.status, "saved");
  assertEq(c.dirty, false);
});

await test("max wait forces a save during continuous edits", async ({ assert }) => {
  let saves = 0;
  const c = createSaveController({ save: async () => ((saves += 1), { ok: true }), debounceMs: 50, maxWaitMs: 120 });
  const end = Date.now() + 200;
  while (Date.now() < end) {
    c.schedule();
    await sleep(15);
  }
  assert(saves >= 1, `expected a save before typing stopped, got ${saves}`);
});

await test("edit during an in-flight save triggers exactly one follow-up", async ({ assertEq }) => {
  let saves = 0;
  let release;
  const c = createSaveController({
    save: async () => {
      saves += 1;
      if (saves === 1) await new Promise((r) => (release = r));
      return { ok: true };
    },
    debounceMs: 10,
    maxWaitMs: 100,
  });
  c.schedule();
  await sleep(30);
  assertEq(c.status, "saving");
  c.schedule();
  c.schedule();
  release();
  await sleep(60);
  assertEq(saves, 2);
  assertEq(c.dirty, false);
});

await test("flush saves immediately and waits", async ({ assertEq }) => {
  let saves = 0;
  const c = createSaveController({ save: async () => (await sleep(20), (saves += 1), { ok: true }), debounceMs: 10000 });
  c.schedule();
  await c.flush();
  assertEq(saves, 1);
  assertEq(c.status, "saved");
});

await test("conflict blocks retries until forced", async ({ assertEq }) => {
  let saves = 0;
  let conflict = true;
  const c = createSaveController({
    save: async () => ((saves += 1), conflict ? { ok: false, status: "conflict", message: "changed" } : { ok: true }),
    debounceMs: 10,
  });
  c.schedule();
  await sleep(40);
  assertEq(c.status, "conflict");
  c.schedule();
  await sleep(40);
  assertEq(saves, 1, "no retry while blocked");
  conflict = false;
  await c.flush({ force: true });
  assertEq(saves, 2);
  assertEq(c.status, "saved");
});

await test("no target file -> unlinked, no save attempted", async ({ assertEq }) => {
  let saves = 0;
  const c = createSaveController({ save: async () => ((saves += 1), { ok: true }), canSave: () => false, debounceMs: 10 });
  c.schedule();
  await sleep(30);
  assertEq(saves, 0);
  assertEq(c.status, "unlinked");
  assertEq(c.dirty, true);
});

await test("thrown save error surfaces as error status", async ({ assertEq }) => {
  const c = createSaveController({ save: async () => { throw new Error("disk full"); }, debounceMs: 10 });
  c.schedule();
  await sleep(40);
  assertEq(c.status, "error");
  assertEq(c.message, "disk full");
});

await test("reset mid-save ignores the old document's result", async ({ assertEq }) => {
  let release;
  let saves = 0;
  const statuses = [];
  const c = createSaveController({
    save: async () => {
      saves += 1;
      if (saves === 1) await new Promise((r) => (release = r));
      return { ok: false, status: "conflict", message: "old doc" };
    },
    onStatus: (s) => statuses.push(s.status),
    debounceMs: 10,
  });
  c.schedule();
  await sleep(30);
  assertEq(c.status, "saving");
  c.reset("idle");
  release();
  await sleep(30);
  assertEq(c.status, "idle", "old save must not flip the new document to conflict");
  assertEq(c.dirty, false);
  assertEq(saves, 1, "no follow-up save for the old document");
  assertEq(statuses.includes("conflict"), false);
});

await test("unblock after read-only lets saves resume", async ({ assertEq }) => {
  let readonly = true;
  let saves = 0;
  const c = createSaveController({
    save: async () => ((saves += 1), readonly ? { ok: false, status: "readonly", message: "locked" } : { ok: true }),
    debounceMs: 10,
  });
  c.schedule();
  await sleep(40);
  assertEq(c.status, "readonly");
  readonly = false;
  c.unblock();
  c.schedule();
  await sleep(40);
  assertEq(saves, 2);
  assertEq(c.status, "saved");
});

await test("a save that reports nothing is an error, never 'saved'", async ({ assertEq }) => {
  const c = createSaveController({ save: async () => undefined, debounceMs: 10 });
  c.schedule();
  await sleep(40);
  assertEq(c.status, "error");
  assertEq(c.dirty, true, "edits still pending");
});

await test("Save As finishing during an autosave: the old save's conflict doesn't block the new file", async ({ assertEq }) => {
  let release;
  let saves = 0;
  const c = createSaveController({
    save: async () => {
      saves += 1;
      if (saves === 1) await new Promise((r) => (release = r));
      return saves === 1 ? { ok: false, status: "conflict", message: "old file" } : { ok: true };
    },
    debounceMs: 10,
  });
  c.schedule();
  await sleep(30);
  c.markSaved();
  release();
  await sleep(30);
  assertEq(c.status, "saved");
  c.schedule();
  await sleep(40);
  assertEq(saves, 2, "later edits still autosave (not blocked)");
  assertEq(c.status, "saved");
});

await test("edits during a failing save are kept and retried by flush", async ({ assertEq }) => {
  let fail = true;
  let saves = 0;
  const c = createSaveController({ save: async () => ((saves += 1), fail ? { ok: false, status: "error", message: "EBUSY" } : { ok: true }), debounceMs: 10 });
  c.schedule();
  await sleep(40);
  assertEq(c.status, "error");
  c.schedule();
  fail = false;
  const res = await c.flush();
  assertEq(res.ok, true);
  assertEq(c.dirty, false);
  assertEq(c.status, "saved");
});

finish();
