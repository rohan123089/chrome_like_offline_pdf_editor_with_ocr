/**
 * Approvals enforcement (policy "risky" default / "edits"), resolving inbox items, the
 * journal-* approvals IPC, and the undo live-refresh fix (liveNote on IPC undo and journal_undo).
 * Temp vault (.obsidian), real createMcpFiles, a fake liveNote (Map of open notes).
 * Run: node tests/approvals-enforce-tests.mjs
 */

import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createNodeHarness } from "./node-harness.mjs";

const requireCjs = createRequire(import.meta.url);
const { createMcpFiles } = requireCjs("../electron/mcpFiles.cjs");
const { createConnectionStore } = requireCjs("../electron/mcpConnections.cjs");
const { registerTools } = requireCjs("../electron/mcpTools.cjs");
const inbox = requireCjs("../electron/approvalInbox.cjs");
const rulesStore = requireCjs("../electron/rulesStore.cjs");
const { readMerged } = requireCjs("../electron/journal.cjs");
const { createJournalApi, preloadApi } = requireCjs("../electron/journalHost.cjs");
const { recordWrite } = requireCjs("../electron/vaultWrite.cjs");
const { test, finish, assert, assertEq } = createNodeHarness("approvals-enforce");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "approvals-enforce-"));
const vault = path.join(tmp, "Vault");
fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
fs.mkdirSync(path.join(vault, "Notes"), { recursive: true });
const note = (rel) => path.join(vault, ...rel.split("/"));
const write = (rel, text) => {
  fs.mkdirSync(path.dirname(note(rel)), { recursive: true });
  fs.writeFileSync(note(rel), text);
};
const read = (rel) => (fs.existsSync(note(rel)) ? fs.readFileSync(note(rel), "utf8") : null);

/** Fake editor: notes in `open` are "open in the app"; set() records and updates them. */
const open = new Map();
const sets = [];
const liveNote = {
  async get(abs) {
    return open.has(path.resolve(abs)) ? open.get(path.resolve(abs)) : null;
  },
  async set(abs, text) {
    sets.push({ path: path.resolve(abs), text });
    open.set(path.resolve(abs), text);
    return true;
  },
};

let policy = "risky";
const files = createMcpFiles({ getRoots: () => [vault], backupDir: path.join(tmp, "backups"), device: "TEST PC", liveNote, getApprovalPolicy: () => policy });
const AI = "Claude (conn1)";
const human = { kind: "human", client: "app-ui", session: "" };
const api = createJournalApi({ getVaultRoots: () => [vault], getLiveNote: () => liveNote, getApprovalPolicy: () => policy, setApprovalPolicy: (p) => (policy = p) });

const allEntries = async () => (await readMerged(vault, { limit: 0, order: "asc" })).entries;

// MCP tools on a fake server, sharing the same file layer.
const handlers = new Map();
const server = { registerTool: (name, _c, h) => handlers.set(name, h) };
const store = createConnectionStore({ file: path.join(tmp, "connections.json"), now: () => Date.now() });
const conn = store.create({ name: "Test client", permissions: { read: true, write: true, annotate: true, images: true }, folders: [] });
registerTools(server, { connectionId: conn.id, store, files, renderer: async () => ({}), isPaused: () => false, notify: () => {}, clientName: () => "test" });
async function call(name, args = {}) {
  const res = await handlers.get(name)(args);
  const txt = res?.content?.[0]?.text ?? "";
  let json = null;
  try {
    json = JSON.parse(txt);
  } catch {
    json = null;
  }
  return { isError: Boolean(res?.isError), text: txt, json };
}

try {
  await test("risky: an AI edit to a normal note applies immediately", async () => {
    write("Notes/A.md", "# A\n\nold line\n");
    const res = await files.mdEdit(note("Notes/A.md"), "old line", "new line", conn, { actor: AI });
    assert(res.changed && !res.pendingApproval, JSON.stringify(res));
    assertEq(read("Notes/A.md"), "# A\n\nnew line\n");
    assertEq(inbox.listItems(vault, { state: "pending" }).length, 0);
    const e = (await allEntries()).find((x) => x.path === "Notes/A.md" && x.kind === "note");
    assertEq(e.approval?.state, "auto");
  });

  await test("risky: an AI create applies immediately", async () => {
    const res = await files.mdWrite(note("Notes/New.md"), "# New\n", conn, { actor: AI });
    assert(res.changed && res.created && !res.pendingApproval);
    assertEq(read("Notes/New.md"), "# New\n");
  });

  let ruleItem;
  await test("risky: AI md_write into Rules/ writes nothing and creates a pending batch item", async () => {
    const res = await files.mdWrite(note("Rules/x.md"), "---\nid: x\nstatus: approved\n---\n\nAlways cite.\n", conn, { actor: AI });
    assertEq(res.pendingApproval, true);
    assertEq(res.changed, false);
    assert(res.inboxId && res.batchId, "inboxId + batchId");
    assertEq(read("Rules/x.md"), null, "nothing on disk");
    const items = inbox.listItems(vault, { state: "pending", kind: "batch" });
    assertEq(items.length, 1);
    ruleItem = items[0];
    assertEq(ruleItem.id, res.inboxId);
    assertEq(ruleItem.tier, 3);
    assertEq(ruleItem.batch_id, res.batchId);
    assertEq(ruleItem.actor, AI);
    assertEq(ruleItem.paths[0], "Rules/x.md");
    const p = ruleItem.payload.plans[0];
    assertEq(p.path, "Rules/x.md");
    assertEq(p.created, true);
    assertEq(p.base_hash, "");
    assert(p.text.includes("Always cite."), "proposed text inline");
    assert(/^[0-9a-f]{64}$/.test(p.text_hash), "proposed text also stored as a blob");
    assert(fs.existsSync(path.join(vault, ".journal", "blobs", p.text_hash)), "blob on disk");
    assert(!(await allEntries()).some((e) => e.batch_id === res.batchId && e.kind === "note"), "no journaled write yet");
  });

  await test("md_write tool surfaces pendingApproval with the next message", async () => {
    const r = await call("md_write", { path: note("Rules/tool.md"), content: "x\n" });
    assert(!r.isError, r.text);
    assertEq(r.json.pendingApproval, true);
    assertEq(r.json.changed, false);
    assertEq(r.json.next, "Waiting for the user's approval in Kula (History & changes → Approvals). Nothing was written.");
    assertEq(read("Rules/tool.md"), null);
  });

  await test("dryRun into Rules/ is unchanged; md_apply then waits for approval", async () => {
    const dry = await call("md_write", { path: note("Rules/dry.md"), content: "dry\n", dryRun: true });
    assertEq(dry.json.dryRun, true);
    assert(dry.json.batchId, "batch id");
    const ap = await call("md_apply", { batchId: dry.json.batchId });
    assert(!ap.isError, ap.text);
    assertEq(ap.json.pendingApproval, true);
    assertEq(ap.json.next, "Waiting for the user's approval in Kula (History & changes → Approvals). Nothing was written.");
    assertEq(read("Rules/dry.md"), null);
  });

  await test("IPC approvals returns batch items with a diff and the vaultRoot", async () => {
    const { items } = await api.approvals({ state: "pending" });
    const it = items.find((x) => x.id === ruleItem.id);
    assert(it, "item listed");
    assertEq(it.payload, undefined, "payload left out");
    assertEq(path.resolve(it.vaultRoot), path.resolve(vault));
    assertEq(it.diffs.length, 1);
    assertEq(it.diffs[0].path, "Rules/x.md");
    assert(it.diffs[0].diff.includes("+Always cite."), it.diffs[0].diff);
    assertEq(it.diffs[0].conflict, false);
  });

  await test("approve applies the batch with the original batchId, AI actor and approval state", async () => {
    const res = await api.resolveApproval({ id: ruleItem.id, vaultRoot: vault, state: "approved" });
    assert(res.ok, JSON.stringify(res));
    assertEq(res.applied.join(), "Rules/x.md");
    assert(read("Rules/x.md").includes("Always cite."));
    const e = (await allEntries()).find((x) => x.kind === "note" && x.path === "Rules/x.md");
    assertEq(e.batch_id, ruleItem.batch_id);
    assertEq(e.actor, AI);
    assertEq(e.approval.state, "approved");
    assertEq(e.approval.by, "human");
    assert(e.new_hash && e.created === true, "after blob + created");
    assertEq(inbox.getItem(vault, ruleItem.id).state, "approved");
    const again = await api.resolveApproval({ id: ruleItem.id, vaultRoot: vault, state: "approved" });
    assertEq(again.ok, false);
    assertEq(again.error, "already_resolved");
  });

  await test("an approved batch can be undone through the journal", async () => {
    const res = await api.undoBatch({ batchId: ruleItem.batch_id, vaultRoot: vault });
    assert(res.ok, JSON.stringify(res));
    assertEq(read("Rules/x.md"), null, "created file quarantined");
  });

  await test("approve after the file changed is a conflict: nothing written, item stays pending", async () => {
    write("Rules/y.md", "rule y v1\n");
    const res = await files.mdEdit(note("Rules/y.md"), "v1", "v2", conn, { actor: AI });
    assertEq(res.pendingApproval, true);
    write("Rules/y.md", "rule y edited by hand\n");
    const r = await api.resolveApproval({ id: res.inboxId, vaultRoot: vault, state: "approved" });
    assertEq(r.ok, false);
    assertEq(r.conflicts.join(), "Rules/y.md");
    assertEq(r.applied.length, 0);
    assertEq(read("Rules/y.md"), "rule y edited by hand\n");
    assertEq(inbox.getItem(vault, res.inboxId).state, "pending");
    const { items } = await api.approvals({});
    assertEq(items.find((x) => x.id === res.inboxId).diffs[0].conflict, true);
    // The user rejects it instead.
    const rej = await api.resolveApproval({ id: res.inboxId, vaultRoot: vault, state: "rejected" });
    assert(rej.ok);
  });

  await test("approve after an unrelated hand edit rebases the AI edit instead of blocking", async () => {
    write("Rules/r.md", "top\nl1\nl2\nl3\nl4\nl5\nl6\nl7\nl8\nTARGET old\nm1\nm2\nm3\nm4\nm5\nm6\n");
    const res = await files.mdEdit(note("Rules/r.md"), "TARGET old", "TARGET new", conn, { actor: AI });
    assertEq(res.pendingApproval, true);
    write("Rules/r.md", "top EDITED\nl1\nl2\nl3\nl4\nl5\nl6\nl7\nl8\nTARGET old\nm1\nm2\nm3\nm4\nm5\nm6\n");
    const r = await api.resolveApproval({ id: res.inboxId, vaultRoot: vault, state: "approved" });
    assert(r.ok, JSON.stringify(r));
    assert(read("Rules/r.md").startsWith("top EDITED\n") && read("Rules/r.md").includes("TARGET new"), read("Rules/r.md"));
  });

  await test("a conflicting edit reports why, and force applies the AI version", async () => {
    write("Rules/f.md", "f v1\n");
    const res = await files.mdEdit(note("Rules/f.md"), "v1", "v2", conn, { actor: AI });
    write("Rules/f.md", "f by hand\n");
    const r = await api.resolveApproval({ id: res.inboxId, vaultRoot: vault, state: "approved" });
    assertEq(r.ok, false);
    assertEq(r.reasons[0].reason, "changed");
    const forced = await api.resolveApproval({ id: res.inboxId, vaultRoot: vault, state: "approved", force: true });
    assert(forced.ok, JSON.stringify(forced));
    assertEq(read("Rules/f.md"), "f v2\n");
  });

  await test("a created plan conflicts when the file now exists", async () => {
    const res = await files.mdWrite(note("Rules/z.md"), "ai z\n", conn, { actor: AI });
    write("Rules/z.md", "human z\n");
    const r = await files.resolveApproval(vault, res.inboxId, { state: "approved" });
    assertEq(r.ok, false);
    assertEq(r.conflicts.join(), "Rules/z.md");
    assertEq(read("Rules/z.md"), "human z\n");
  });

  await test("reject leaves disk unchanged and journals a reject line", async () => {
    write("Rules/r.md", "keep me\n");
    const res = await files.mdEdit(note("Rules/r.md"), "keep", "drop", conn, { actor: AI });
    assertEq(res.pendingApproval, true);
    const r = await api.resolveApproval({ id: res.inboxId, state: "rejected" });
    assert(r.ok, JSON.stringify(r));
    assertEq(read("Rules/r.md"), "keep me\n");
    assertEq(inbox.getItem(vault, res.inboxId).state, "rejected");
    const rej = (await allEntries()).find((e) => e.kind === "approval" && e.op === "reject" && e.inbox_id === res.inboxId);
    assert(rej, "reject journaled");
    assertEq(rej.actor.kind, "human");
  });

  await test("rule items: approvals returns the rule body; approve sets status via rulesStore", async () => {
    const prop = await rulesStore.proposeRule(vault, { slug: "be-brief", title: "Be brief", body: "Keep it short.", reason: "test", actor: AI });
    const { items } = await api.approvals({ state: "pending" });
    const it = items.find((x) => x.id === prop.inboxId);
    assert(it.body.includes("Keep it short."), "rule body");
    const r = await api.resolveApproval({ id: prop.inboxId, state: "approved" });
    assert(r.ok, JSON.stringify(r));
    assert(read("Rules/be-brief.md").includes("status: approved"));
    assertEq(inbox.getItem(vault, prop.inboxId).state, "approved");
  });

  await test("edits policy: an AI edit of an existing note waits; creates still apply", async () => {
    policy = "edits";
    write("Notes/B.md", "# B\n\nbody\n");
    const res = await files.mdAppend(note("Notes/B.md"), "more", conn, { actor: AI });
    assertEq(res.pendingApproval, true);
    assertEq(res.tier, 2);
    assertEq(read("Notes/B.md"), "# B\n\nbody\n");
    const created = await files.mdWrite(note("Notes/C.md"), "# C\n", conn, { actor: AI });
    assert(created.changed && !created.pendingApproval, "create applies");
    // Batches: one edit in the batch holds the whole batch.
    const batch = await files.mdBatch([{ op: "write", path: note("Notes/D.md"), content: "d\n" }, { op: "edit", path: note("Notes/C.md"), find: "# C", replace: "# C2" }], conn, { actor: AI });
    assertEq(batch.pendingApproval, true);
    assertEq(read("Notes/D.md"), null);
    assertEq(read("Notes/C.md"), "# C\n");
    policy = "risky";
    const b2 = await files.mdAppend(note("Notes/B.md"), "more", conn, { actor: AI });
    assert(b2.changed && !b2.pendingApproval, "risky: applies");
  });

  await test("approve goes through liveNote for a note open in the editor", async () => {
    policy = "edits";
    write("Notes/E.md", "# E\n\nline\n");
    open.set(path.resolve(note("Notes/E.md")), "# E\n\nline\n");
    const res = await files.mdEdit(note("Notes/E.md"), "line", "LINE", conn, { actor: AI });
    assertEq(res.pendingApproval, true);
    sets.length = 0;
    const r = await api.resolveApproval({ id: res.inboxId, state: "approved" });
    assert(r.ok, JSON.stringify(r));
    assertEq(sets.length, 1);
    assertEq(sets[0].text, "# E\n\nLINE\n");
    assertEq(read("Notes/E.md"), "# E\n\nline\n", "disk left to the editor's save");
    open.delete(path.resolve(note("Notes/E.md")));
    policy = "risky";
  });

  await test("risky: AI quarantine waits; approve moves to _Quarantine", async () => {
    write("Notes/Q.md", "# Q\n");
    const res = await files.quarantine(note("Notes/Q.md"), conn, { actor: AI });
    assert(res.pendingApproval && !res.changed, JSON.stringify(res));
    assertEq(read("Notes/Q.md"), "# Q\n");
    const items = inbox.listItems(vault, { state: "pending", kind: "vault_op" });
    assert(items.some((it) => it.id === res.inboxId), JSON.stringify(items));
    const r = await api.resolveApproval({ id: res.inboxId, state: "approved" });
    assert(r.ok, JSON.stringify(r));
    assertEq(read("Notes/Q.md"), null);
    assert(fs.existsSync(note("_Quarantine/Notes/Q.md")), "quarantined");
  });

  await test("approve a pending move (results is an object), into a new folder; gone source is explained", async () => {
    write("Notes/Mv.md", "# Mv\n");
    fs.mkdirSync(note("Notes/Sub/Deep"), { recursive: true });
    fs.mkdirSync(note("Notes/Sub"), { recursive: true });
    const res = await files.mdMove(note("Notes/Mv.md"), note("Notes/Sub/Deep"), conn, { actor: AI });
    assert(res.pendingApproval, JSON.stringify(res));
    const listed = (await api.approvals({})).items.find((x) => x.id === res.inboxId);
    assertEq(listed.opStatus, "ready");
    fs.rmSync(note("Notes/Sub"), { recursive: true }); // destination folder vanished before approval
    const r = await api.resolveApproval({ id: res.inboxId, state: "approved" });
    assert(r.ok, JSON.stringify(r));
    assertEq(read("Notes/Mv.md"), null);
    assertEq(read("Notes/Sub/Deep/Mv.md"), "# Mv\n");

    write("Notes/Gone.md", "# G\n");
    fs.mkdirSync(note("Notes/Sub"), { recursive: true });
    const res2 = await files.mdMove(note("Notes/Gone.md"), note("Notes/Sub"), conn, { actor: AI });
    fs.rmSync(note("Notes/Gone.md"));
    const r2 = await api.resolveApproval({ id: res2.inboxId, state: "approved" });
    assertEq(r2.ok, false);
    assertEq(r2.reasons[0].reason, "missing");
    // Moved by hand to where the AI wanted it: nothing left to do, so approving just clears it.
    write("Notes/Hand.md", "# H\n");
    const res3 = await files.mdMove(note("Notes/Hand.md"), note("Notes/Sub"), conn, { actor: AI });
    fs.renameSync(note("Notes/Hand.md"), note("Notes/Sub/Hand.md"));
    const r3 = await api.resolveApproval({ id: res3.inboxId, state: "approved" });
    assert(r3.ok && r3.alreadyDone, JSON.stringify(r3));
  });

  await test("human writes never wait (Rules/ via the file layer, and vaultWrite)", async () => {
    policy = "edits";
    const res = await files.mdWrite(note("Rules/human.md"), "mine\n", conn, { actor: human });
    assert(res.changed && !res.pendingApproval, JSON.stringify(res));
    assertEq(read("Rules/human.md"), "mine\n");
    write("Notes/H.md", "after\n");
    const rec = await recordWrite({ vaultRoot: vault, absPath: note("Notes/H.md"), before: "before\n", after: "after\n", client: "app-ui" });
    assert(rec && rec.batchId, "vaultWrite journals without any approval");
    policy = "risky";
  });

  await test("IPC undo changes an open note through liveNote.set", async () => {
    write("Notes/F.md", "# F\n\noriginal\n");
    const res = await files.mdEdit(note("Notes/F.md"), "original", "changed", conn, { actor: AI });
    assert(res.changed);
    open.set(path.resolve(note("Notes/F.md")), "# F\n\nchanged\n");
    sets.length = 0;
    const u = await api.undoBatch({ batchId: res.batchId, vaultRoot: vault });
    assert(u.ok, JSON.stringify(u));
    assertEq(sets.length, 1);
    assertEq(sets[0].path, path.resolve(note("Notes/F.md")));
    assertEq(sets[0].text, "# F\n\noriginal\n");
    open.delete(path.resolve(note("Notes/F.md")));
  });

  await test("journal_undo resolve: 'restore' goes through liveNote", async () => {
    write("Notes/G.md", "# G\n\nfirst\n");
    const res = await files.mdEdit(note("Notes/G.md"), "first", "second", conn, { actor: AI });
    // The user kept typing in the editor: the note now differs from what the AI wrote (a conflict).
    write("Notes/G.md", "# G\n\nsecond, then mine\n");
    open.set(path.resolve(note("Notes/G.md")), "# G\n\nsecond, then mine\n");
    sets.length = 0;
    const r = await call("journal_undo", { batchId: res.batchId, resolve: "restore" });
    assert(!r.isError, r.text);
    assertEq(r.json.restored.length, 1);
    assertEq(sets.length, 1);
    assertEq(sets[0].text, "# G\n\nfirst\n");
    open.delete(path.resolve(note("Notes/G.md")));
  });

  await test("policy get/set via the journal API, and preloadApi exposes the new calls", async () => {
    assertEq(api.getPolicy(), "risky");
    assertEq(await api.setPolicy("edits"), "edits");
    assertEq(policy, "edits");
    let threw = false;
    try {
      await api.setPolicy("everything");
    } catch {
      threw = true;
    }
    assert(threw, "bad policy rejected");
    policy = "risky";
    const calls = [];
    const pre = preloadApi({ invoke: (ch, a) => calls.push([ch, a]) });
    pre.approvals({ state: "all" });
    pre.resolveApproval({ id: "x", state: "rejected" });
    pre.getPolicy();
    pre.setPolicy("edits");
    assertEq(calls.map((c) => c[0]).join(), "journal-approvals,journal-resolve-approval,journal-get-policy,journal-set-policy");
  });
} finally {
  store.flush();
  fs.rmSync(tmp, { recursive: true, force: true });
  finish();
}
