/** Approvals model + panel smoke. Run: node tests/approvals-ui-tests.mjs */
import { createNodeHarness } from "./node-harness.mjs";
import { approvalKindLabel, sortApprovals, pendingCount, groupApprovals, splitPath, shortDir, conflictHelp } from "../js/journal/journalModel.js";

const { test, finish, assert, assertEq } = createNodeHarness("approvals-ui");
try {
  await test("approvalKindLabel", () => {
    assertEq(approvalKindLabel({ kind: "rule" }), "Rule proposal");
    assertEq(approvalKindLabel({ kind: "batch", title: "Rename Notes/a.md" }), "Rename/move");
    assertEq(approvalKindLabel({ kind: "batch", reason: "moved folder" }), "Rename/move");
    assertEq(approvalKindLabel({ kind: "vault_op", title: "AI wants to quarantine Notes/a.md", payload: { op: "quarantine" } }), "Quarantine");
    assertEq(approvalKindLabel({ kind: "vault_op", title: "AI wants to rename Notes/a.md", payload: { op: "rename" } }), "Rename/move");
    assertEq(approvalKindLabel({ kind: "batch", title: "Edit rules" }), "AI change to rules");
    assertEq(approvalKindLabel({ kind: "batch", title: "AI wants to change Notes/a.md", paths: ["Notes/a.md"] }), "AI note edit");
    assertEq(approvalKindLabel({ kind: "batch", title: "AI wants to change 2 notes", paths: ["Rules/x.md", "Rules/y.md"] }), "AI change to rules");
    assertEq(approvalKindLabel(null), "Change");
  });
  await test("sortApprovals: pending first, newest first, no mutation, ISO ok", () => {
    const items = [
      { id: "a", state: "approved", ts: 9000 },
      { id: "b", state: "pending", ts: 1000 },
      { id: "c", state: "pending", created_ts: new Date(5000).toISOString() },
      { id: "d", state: "rejected", ts: 8000 },
    ];
    const copy = JSON.stringify(items);
    assertEq(sortApprovals(items).map((i) => i.id).join(","), "c,b,a,d");
    assertEq(JSON.stringify(items), copy);
    assertEq(sortApprovals(null).length, 0);
  });
  await test("pendingCount", () => {
    assertEq(pendingCount([{ state: "pending" }, { state: "approved" }, {}, null]), 2);
    assertEq(pendingCount(undefined), 0);
  });
  await test("groupApprovals: moves group by destination folder", () => {
    const mv = (id, to) => ({ id, kind: "vault_op", payload: { op: "move" }, op: "move", from: "Inbox/a.md", to });
    const g = groupApprovals([mv("1", "Notes/Cardio/a.md"), mv("2", "Notes/Cardio/b.md"), mv("3", "Notes/Renal/c.md"), { id: "4", kind: "rule" }]);
    assertEq(g.map((x) => x.items.length).join(","), "2,1,1");
    assertEq(splitPath("A/B/c.md").name, "c.md");
    assertEq(shortDir("a/b/c/d", 2), "…/c/d");
  });
  await test("conflictHelp explains in plain words", () => {
    assertEq(conflictHelp({ reasons: [{ path: "N/a.md", reason: "changed" }] }, {}).fix, "force");
    assertEq(conflictHelp({ reasons: [{ path: "N/a.md", reason: "missing" }] }, {}).fix, "reject");
  });
} finally {
  finish();
}
