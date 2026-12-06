/**
 * S1 / J1: UI writers (note editor, Study, recorder) journal through vaultWrite into
 * `.journal/<device>/<YYYY-MM-DD>.jsonl` — same locked path as the Agent/MCP wedge.
 * Run: node tests/vault-write-tests.mjs
 */

import { createRequire, Module } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createNodeHarness } from "./node-harness.mjs";

const requireCjs = createRequire(import.meta.url);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vault-write-"));
const userData = path.join(tmp, "userData");
fs.mkdirSync(userData, { recursive: true });
const electronStub = { app: { getPath: () => userData }, ipcMain: { handle() {} }, dialog: {} };
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "electron") return electronStub;
  return origLoad.call(this, request, parent, isMain);
};

const { createJournal, deviceName } = requireCjs("../electron/journal.cjs");
const {
  recordWrite,
  journalVaultWrite,
  resetJournalForTests,
  humanActor,
  JOURNAL_DIR,
  sha1,
} = requireCjs("../electron/vaultWrite.cjs");
const tf = requireCjs("../electron/textFiles.cjs");
const sf = requireCjs("../electron/studyFiles.cjs");
const { allowPath } = requireCjs("../electron/fileSave.cjs");
const {
  createTranscript,
  appendTranscript,
  writeTranscript,
  discardTranscript,
  beginPcm,
  appendPcm,
  updatePcmState,
  recoverPcm,
} = requireCjs("../electron/transcriptFiles.cjs");
const { undoBatch } = requireCjs("../electron/journalUndo.cjs");
const { test, finish, assert, assertEq } = createNodeHarness("vault-write");
const write = (p, text = "x") => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
};
const read = (p) => fs.readFileSync(p, "utf8");
const walk = (dir) =>
  fs.existsSync(dir)
    ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]))
    : [];
const journalLines = (vault) =>
  walk(path.join(vault, JOURNAL_DIR))
    .filter((f) => f.endsWith(".jsonl"))
    .flatMap((f) =>
      read(f)
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    );

const vault = path.join(tmp, "Vault");
const course = path.join(vault, "Medical School");
const loose = path.join(tmp, "Loose");
fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
fs.mkdirSync(course, { recursive: true });
fs.mkdirSync(loose, { recursive: true });

let clock = Date.UTC(2026, 10, 14, 12, 0, 0);
const now = () => (clock += 1000);
resetJournalForTests();
const journal = createJournal({ device: "UI Test PC", now });

await test("recordWrite: entry shape + locked path .journal/<device>/<YYYY-MM-DD>.jsonl", async () => {
  const note = path.join(course, "Shape.md");
  write(note, "# old\n");
  const out = await recordWrite({
    vaultRoot: vault,
    absPath: note,
    before: "# old\n",
    after: "# new\n",
    created: false,
    client: "app-ui",
    tool: "note_editor",
    op: "edit",
    journal,
  });
  assert(out?.file, JSON.stringify(out));
  assert(out.file.endsWith(`${path.sep}UI_Test_PC${path.sep}2026-11-14.jsonl`), out.file);
  assertEq(out.device, "UI_Test_PC");
  assertEq(deviceName("UI Test PC"), "UI_Test_PC");

  const lines = journalLines(vault);
  assertEq(lines.length, 1);
  const l = lines[0];
  assertEq(l.v, 1);
  assert(l.id && l.batch_id === l.id, JSON.stringify(l));
  assertEq(l.ts.slice(0, 10), "2026-11-14");
  assertEq(l.device, "UI_Test_PC");
  assertEq(l.path, "Medical School/Shape.md");
  assertEq(l.kind, "note");
  assertEq(l.tool, "note_editor");
  assertEq(l.op, "edit");
  assertEq(l.created, false);
  assertEq(l.task_id, "");
  assertEq(l.rules_version, "");
  assertEq(l.approval?.state, "auto");
  assertEq(l.actor?.kind, "human");
  assertEq(l.actor?.client, "app-ui");
  assertEq(l.before_sha1, sha1("# old\n"));
  assertEq(l.after_sha1, sha1("# new\n"));
  assert(l.before_sha1 !== l.after_sha1);
});

await test("recordWrite: outside a vault journals nothing (no sidecar next to loose notes)", async () => {
  const p = path.join(loose, "Scratch.md");
  write(p, "a");
  const out = await recordWrite({
    vaultRoot: "",
    absPath: p,
    before: "a",
    after: "b",
    client: "app-ui",
    journal,
  });
  assertEq(out, null);
  assert(!fs.existsSync(path.join(loose, JOURNAL_DIR)), "no .journal beside loose notes");
});

await test("note editor (writeTextFile) journals into the vault", async () => {
  const note = path.join(course, "Editor.md");
  write(note, "# hello\n");
  const opened = await tf.readTextFile(note);
  const saved = await tf.writeTextFile(note, "# hello\n\nedited\n", opened.mtimeMs);
  assertEq(saved.conflict, false);
  assertEq(read(note), "# hello\n\nedited\n");
  const forNote = journalLines(vault).filter((l) => l.path === "Medical School/Editor.md");
  assertEq(forNote.length, 1);
  const l = forNote[0];
  assertEq(l.tool, "note_editor");
  assertEq(l.actor?.client, "app-ui");
  assertEq(l.op, "edit");
  assert(String(l.device || "").length > 0);
  const file = walk(path.join(vault, JOURNAL_DIR)).find((f) => f.endsWith(".jsonl") && read(f).includes("Editor.md"));
  assert(file.includes(`${path.sep}.journal${path.sep}`), file);
  assert(/\d{4}-\d{2}-\d{2}\.jsonl$/i.test(path.basename(file)), path.basename(file));
});

await test("Inbox triage edit (writeTextFile) journals human actor and reason", async () => {
  const note = path.join(course, "InboxCap.md");
  write(note, "---\ntype: capture\nstatus: new\n---\n\nbody\n");
  const opened = await tf.readTextFile(note);
  const saved = await tf.writeTextFile(note, "---\ntype: keep-card\nstatus: routed\n---\n\nbody\n", opened.mtimeMs, {
    reason: "inbox triage: keep it",
    client: "inbox",
    tool: "inbox",
  });
  assertEq(saved.conflict, false);
  const forNote = journalLines(vault).filter((l) => l.path === "Medical School/InboxCap.md");
  assertEq(forNote.length, 1);
  const l = forNote[0];
  assertEq(l.actor?.kind, "human");
  assertEq(l.actor?.client, "inbox");
  assertEq(l.tool, "inbox");
  assertEq(l.reason, "inbox triage: keep it");
  assertEq(l.op, "edit");
});

await test("Study writeStudyNote journals create + edit", async () => {
  const pdf = path.join(course, "L01.pdf");
  write(pdf, "%PDF-1.4");
  allowPath(pdf);
  const studyRel = "Medical School/L01 - Study.md";
  const w1 = await sf.writeStudyNote(pdf, "# study one\n", 0);
  assertEq(w1.conflict, false);
  assert(fs.existsSync(sf.studyPathFor(pdf)));
  const afterCreate = journalLines(vault).filter((l) => l.path === studyRel);
  assertEq(afterCreate.length, 1);
  assertEq(afterCreate[0].op, "create");
  assertEq(afterCreate[0].tool, "study");
  assertEq(afterCreate[0].actor?.client, "study");
  assertEq(afterCreate[0].created, true);

  const w2 = await sf.writeStudyNote(pdf, "# study two\n", w1.mtimeMs);
  assertEq(w2.conflict, false);
  const afterEdit = journalLines(vault).filter((l) => l.path === studyRel);
  assertEq(afterEdit.length, 2);
  assertEq(afterEdit[1].op, "edit");
  assertEq(afterEdit[1].created, false);
});

await test("recorder createTranscript + writeTranscript journal", async () => {
  const pdf = path.join(course, "Lecture.pdf");
  write(pdf, "%PDF-1.4");
  allowPath(pdf);
  const created = await createTranscript({ pdfPath: pdf, startedAt: Date.UTC(2026, 10, 14, 15, 30, 0), text: "# Transcript\n\n" });
  assert(created.ok && created.path, JSON.stringify(created));
  const rel = path.relative(vault, created.path).split(path.sep).join("/");
  const afterCreate = journalLines(vault).filter((l) => l.path === rel);
  assertEq(afterCreate.length, 1);
  assertEq(afterCreate[0].op, "create");
  assertEq(afterCreate[0].tool, "recorder");
  assertEq(afterCreate[0].actor?.client, "recorder");
  assertEq(afterCreate[0].created, true);
  assert(afterCreate[0].path.includes("Transcript"), afterCreate[0].path);

  const rewritten = await writeTranscript({ id: created.id, text: "# Transcript\n\nfinal notes\n" });
  assert(rewritten.ok);
  const afterWrite = journalLines(vault).filter((l) => l.path === rel);
  assertEq(afterWrite.length, 2);
  assertEq(afterWrite[1].op, "edit");
  assertEq(afterWrite[1].tool, "recorder");
});

await test("humanActor helper matches plan actor object", () => {
  assertEq(JSON.stringify(humanActor("study")), JSON.stringify({ kind: "human", client: "study", session: "" }));
});

await test("recorder appendTranscript journals coalesced append (first chunk)", async () => {
  const pdf = path.join(course, "Append.pdf");
  write(pdf, "%PDF-1.4");
  allowPath(pdf);
  const created = await createTranscript({ pdfPath: pdf, startedAt: Date.UTC(2026, 10, 14, 16, 0, 0), text: "# live\n\n" });
  const rel = path.relative(vault, created.path).split(path.sep).join("/");
  const before = journalLines(vault).filter((l) => l.path === rel).length;
  await appendTranscript({ id: created.id, text: "**[0:01]** hello\n" });
  await appendTranscript({ id: created.id, text: "**[0:02]** more\n" });
  const lines = journalLines(vault).filter((l) => l.path === rel);
  assertEq(lines.length, before + 1, "second append inside 60s window is not another journal line");
  const appendLine = lines.find((l) => l.op === "append");
  assert(appendLine, JSON.stringify(lines));
  assertEq(appendLine.tool, "recorder");
  assert(appendLine.base_hash && appendLine.new_hash, JSON.stringify(appendLine));
  assert(read(created.path).includes("hello") && read(created.path).includes("more"));
});

await test("recorder discardTranscript journals delete; undo restores content", async () => {
  const pdf = path.join(course, "Discard.pdf");
  write(pdf, "%PDF-1.4");
  allowPath(pdf);
  const created = await createTranscript({ pdfPath: pdf, startedAt: Date.UTC(2026, 10, 14, 16, 5, 0), text: "# keep me\n\n" });
  const rel = path.relative(vault, created.path).split(path.sep).join("/");
  const discarded = await discardTranscript({ id: created.id });
  assert(discarded.ok);
  assert(!fs.existsSync(created.path), "transcript unlinked");
  const drop = journalLines(vault).find((l) => l.path === rel && l.op === "discard");
  assert(drop, JSON.stringify(journalLines(vault)));
  assertEq(drop.actor?.client, "recorder");
  const undone = await undoBatch(vault, drop.batch_id, { journal: createJournal({ device: "UI Test PC", now }) });
  assert(undone.ok, JSON.stringify(undone));
  assertEq(read(created.path), "# keep me\n\n");
});

await test("recorder recoverPcm journals re-bind and recreates a missing transcript in the vault", async () => {
  const pdf = path.join(course, "Recover.pdf");
  write(pdf, "%PDF-1.4");
  allowPath(pdf);
  const created = await createTranscript({ pdfPath: pdf, startedAt: Date.UTC(2026, 10, 14, 16, 10, 0), text: "# prior\n\n" });
  const rel = path.relative(vault, created.path).split(path.sep).join("/");
  const { id: pcmId } = await beginPcm({ transcriptId: created.id, meta: { title: "Recover" } });
  await appendPcm({ id: pcmId, bytes: new Uint8Array(64000) });
  await updatePcmState({ id: pcmId, state: "stopped" });
  fs.unlinkSync(created.path);
  const rec = await recoverPcm({ id: pcmId });
  assert(rec.ok && rec.path === created.path);
  assert(fs.existsSync(created.path), "empty transcript recreated");
  const recovered = journalLines(vault).find((l) => l.path === rel && l.op === "recover" && l.created === true);
  assert(recovered, JSON.stringify(journalLines(vault).filter((l) => l.path === rel)));
  assertEq(recovered.tool, "recorder");
});

await test("journalVaultWrite finds the vault from an absolute note path", async () => {
  resetJournalForTests();
  const note = path.join(course, "FromAbs.md");
  write(note, "a");
  const before = journalLines(vault).length;
  const out = await journalVaultWrite({
    absPath: note,
    before: "a",
    after: "b",
    client: "app-ui",
    tool: "note_editor",
    journal: createJournal({ device: "Abs PC", now }),
  });
  assert(out?.path === "Medical School/FromAbs.md", JSON.stringify(out));
  assertEq(journalLines(vault).length, before + 1);
});

fs.rmSync(tmp, { recursive: true, force: true });
finish();
