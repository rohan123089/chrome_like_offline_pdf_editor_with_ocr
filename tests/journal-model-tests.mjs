/**
 * Journal History model (pure). Run: node tests/journal-model-tests.mjs
 */
import { approvalKindLabel, sortApprovals, pendingCount, entryTs } from "../js/journal/journalModel.js";
import { createNodeHarness } from "./node-harness.mjs";
import { normalizeActor, groupBatches, filterBatches, findCollisions, pathHistory, coalesceVersions, COALESCE_MS, readLastSeen, writeLastSeen, LAST_SEEN_KEY } from "../js/journal/journalModel.js";

const { test, finish, assert, assertEq } = createNodeHarness("journal-model");
const MIN = 60000;
const ai = "Claude Desktop (abc123)";
const ui = { kind: "human", client: "ui", session: "s" };
const E = (o) => ({ v: 1, op: "write", path: "a.md", before_sha1: "x", after_sha1: "y", ...o });

try {
  await test("normalizeActor", () => {
    assertEq(normalizeActor(ai).kind, "ai");
    assertEq(normalizeActor(ai).client, "Claude Desktop");
    assertEq(normalizeActor(ui).kind, "human");
    assertEq(normalizeActor(ui).label, "You");
    assertEq(normalizeActor({ kind: "ai", client: "Cursor" }).label, "Cursor");
    assertEq(normalizeActor(null).kind, "external");
  });
  const entries = [
    E({ id: "1", batch_id: "b1", ts: 1000, actor: ai, tool: "md_write", task_id: "T1", path: "a.md" }),
    E({ id: "2", batch_id: "b1", ts: 2000, actor: ai, tool: "md_write", path: "b.md" }),
    E({ id: "3", batch_id: "b2", ts: 3000, actor: ui, path: "a.md", reason: "typo" }),
    E({ id: "4", batch_id: "b3", ts: 4000, actor: "Cursor (z)", path: "c.md", before_sha1: undefined, after_sha1: undefined }),
    E({ id: "5", batch_id: "b4", ts: 5000, actor: ui, op: "restore", undo_of: "b1", path: "a.md" }),
  ];
  await test("groupBatches groups, sorts newest first, detects undone/undoable", () => {
    const b = groupBatches(entries);
    assertEq(b.map((x) => x.batchId).join(","), "b4,b3,b2,b1");
    const b1 = b.find((x) => x.batchId === "b1");
    assertEq(b1.paths.length, 2);
    assertEq(b1.ts, 2000);
    assertEq(b1.taskId, "T1");
    assert(b1.undone && !b1.undoable);
    assert(b.find((x) => x.batchId === "b2").undoable);
    assert(!b.find((x) => x.batchId === "b3").undoable, "no hashes -> not undoable");
    assert(!b.find((x) => x.batchId === "b4").undoable, "undo batches are not undoable");
  });
  await test("filterBatches", () => {
    const b = groupBatches(entries);
    assertEq(filterBatches(b, { actorKind: "ai" }).length, 2);
    assertEq(filterBatches(b, { client: "Cursor" }).length, 1);
    assertEq(filterBatches(b, { taskId: "T1" }).length, 1);
    assertEq(filterBatches(b, { sinceTs: 3000 }).length, 2);
    assertEq(filterBatches(b, { text: "typo" })[0].batchId, "b2");
    assertEq(filterBatches(b, { text: "c.md" })[0].batchId, "b3");
  });
  await test("findCollisions: different actors same path inside window", () => {
    const c = findCollisions(entries);
    assertEq(c.length, 1);
    assertEq(c[0].path, "a.md");
    assertEq(c[0].actors.length, 2);
    assertEq(findCollisions(entries, { windowMs: 500 }).length, 0);
    assertEq(findCollisions([E({ ts: 0, actor: ai }), E({ ts: 120 * MIN, actor: ui })]).length, 0);
    assertEq(findCollisions([E({ ts: 0, actor: ai }), E({ ts: MIN, actor: ai })]).length, 0);
  });
  await test("pathHistory oldest first with reason", () => {
    const h = pathHistory(entries, "a.md");
    assertEq(h.map((r) => r.id).join(","), "1,3,5");
    assertEq(h[1].reason, "typo");
    assertEq(h[2].undoOf, "b1");
  });
  await test("coalesceVersions merges consecutive human saves within the window", () => {
    const hum = { kind: "human", client: "app-ui", session: "" };
    const t0 = Date.UTC(2026, 10, 27, 12, 0, 0);
    const list = [
      E({ id: "h1", batch_id: "h1", ts: t0, actor: hum, path: "n.md", new_hash: "aaa", base_hash: "000" }),
      E({ id: "h2", batch_id: "h2", ts: t0 + 30_000, actor: hum, path: "n.md", new_hash: "bbb", base_hash: "aaa" }),
      E({ id: "a1", batch_id: "ai1", ts: t0 + 40_000, actor: ai, path: "n.md", new_hash: "ccc", base_hash: "bbb" }),
      E({ id: "h3", batch_id: "h3", ts: t0 + COALESCE_MS + 60_000, actor: hum, path: "n.md", new_hash: "ddd", base_hash: "ccc" }),
    ];
    const rows = coalesceVersions(list, "n.md");
    assertEq(rows.length, 3, JSON.stringify(rows.map((r) => ({ op: r.op, count: r.count, hash: r.hash }))));
    assertEq(rows[0].hash, "ddd");
    assertEq(rows[1].hash, "ccc");
    assert(rows[1].actor.kind === "ai");
    assertEq(rows[2].hash, "bbb");
    assertEq(rows[2].count, 2);
    assertEq(rows[2].op, "write");
  });
  await test("lastSeen helpers are safe", () => {
    const store = new Map();
    const s = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
    assertEq(readLastSeen(s), 0);
    assert(writeLastSeen(s, 1234));
    assertEq(readLastSeen(s), 1234);
    assertEq(store.has(LAST_SEEN_KEY), true);
    const bad = { getItem() { throw new Error("x"); }, setItem() { throw new Error("x"); } };
    assertEq(readLastSeen(bad), 0);
    assertEq(writeLastSeen(bad, 1), false);
    assertEq(readLastSeen(undefined), 0);
  });
  await test("approval helpers", () => {
    assertEq(approvalKindLabel({ kind: "rule" }), "Rule proposal");
    assertEq(sortApprovals([{ id: "a", state: "approved", ts: 9 }, { id: "b", state: "pending", ts: 1 }])[0].id, "b");
    assertEq(pendingCount([{ state: "pending" }, { state: "rejected" }]), 1);
  });
  await test("historyPanel imports in node without touching document", async () => {
    const m = await import("../js/journal/historyPanel.js");
    assertEq(typeof m.createHistoryPanel, "function");
    assertEq(typeof m.openHistoryOverlay, "function");
  });
  await test("ISO-string journal timestamps (journal.cjs format) parse for batches, history and collisions", () => {
    const e = [
      { ts: "2026-11-17T10:00:00.000Z", batch_id: "a", actor: { kind: "human", client: "app-ui" }, op: "edit", path: "N/a.md" },
      { ts: "2026-11-17T10:30:00.000Z", batch_id: "b", actor: "Claude Desktop (c1)", op: "edit", path: "N/a.md" },
    ];
    assertEq(entryTs(e[0]), Date.parse("2026-11-17T10:00:00.000Z"));
    assertEq(entryTs({ ts: 5 }), 5);
    assertEq(groupBatches(e)[0].batchId, "b");
    assertEq(pathHistory(e, "N/a.md").map((r) => r.batchId).join(","), "a,b");
    assertEq(findCollisions(e).length, 1);
    assertEq(findCollisions([e[0], { ...e[1], ts: "2026-11-17T12:00:00.000Z" }]).length, 0);
  });
} finally {
  finish();
}
