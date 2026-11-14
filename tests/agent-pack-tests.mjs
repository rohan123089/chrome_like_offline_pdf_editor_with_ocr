/**
 * Kula Agent Wave B2: context pack, session .md I/O, slash search.
 * Run: node tests/agent-pack-tests.mjs
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createNodeHarness } from "./node-harness.mjs";
import { defaultStarterRulesDir } from "../js/core/agentTask.js";
import {
  AGENT_SESSION_TYPE,
  BESIDE_AGENT_SUFFIX,
  SESSION_ID_RE,
  appendTranscriptTurn,
  buildContextPack,
  createAgentSession,
  loadSessionModelContext,
  mergePackIntoSession,
  parseSession,
  readSessionIndex,
  rebuildSessionIndex,
  resolveSessionWritePath,
  searchAgentSessions,
  sessionBesidePath,
  startAgentSessionWithTask,
  updateAgentSessionPack,
} from "../js/core/agentPack.js";

const { test, finish, assert, assertEq } = createNodeHarness("agent-pack");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agent-pack-"));
const vault = path.join(tmp, "Vault");
const course = path.join(vault, "Medical School");
fs.mkdirSync(course, { recursive: true });
const adrenalPdf = path.join(course, "Adrenal.pdf");
fs.writeFileSync(adrenalPdf, "%PDF");

const fixedSess = "kula_sess_20261113_abcxyz12";
const fixedTask = "kula_task_20261113_abcdefgh";

await test("buildContextPack always carries open_path, page, selection; task_id only when set", () => {
  const bare = buildContextPack({ openPath: "Med/Lecture.pdf", page: 2, selection: "GFR" });
  assertEq(bare.open_path, "Med/Lecture.pdf");
  assertEq(bare.page, 2);
  assertEq(bare.selection, "GFR");
  assertEq("task_id" in bare, false);
  const withTask = buildContextPack({ openPath: "x.pdf", selection: "", taskId: fixedTask });
  assertEq(withTask.task_id, fixedTask);
});

await test("beside-doc path vs Agent/Sessions fallback", () => {
  assertEq(sessionBesidePath(adrenalPdf), path.join(course, `Adrenal${BESIDE_AGENT_SUFFIX}`));
  assertEq(
    resolveSessionWritePath(vault, adrenalPdf, fixedSess),
    path.join(course, `Adrenal${BESIDE_AGENT_SUFFIX}`),
  );
  assertEq(
    resolveSessionWritePath(vault, "", fixedSess),
    path.join(vault, "Agent", "Sessions", `${fixedSess}.md`),
  );
});

await test("createAgentSession writes beside open PDF and indexes it", () => {
  const out = createAgentSession({
    vaultRoot: vault,
    openPath: adrenalPdf,
    page: 5,
    selection: "zona glomerulosa",
    taskId: fixedTask,
    title: "Adrenal markup",
    makeSessionId: () => fixedSess,
    now: () => Date.UTC(2026, 10, 13, 20, 0, 0),
  });
  assert(fs.existsSync(out.absPath), out.absPath);
  assert(out.absPath.endsWith(`Adrenal${BESIDE_AGENT_SUFFIX}`));
  assertEq(out.sessionId, fixedSess);
  const parsed = parseSession(fs.readFileSync(out.absPath, "utf8"), { path: out.absPath });
  assertEq(parsed.meta.type, AGENT_SESSION_TYPE);
  assertEq(parsed.meta.task_id, fixedTask);
  assertEq(parsed.pack.page, 5);
  assertEq(parsed.pack.selection, "zona glomerulosa");
  const idx = readSessionIndex(vault);
  assert(idx.sessions.some((s) => s.session_id === fixedSess));
});

await test("mergePackIntoSession updates locked fields without dropping transcript", () => {
  const beside = sessionBesidePath(adrenalPdf);
  let text = fs.readFileSync(beside, "utf8");
  text = appendTranscriptTurn(text, "user", "Summarize page 5", { now: () => Date.UTC(2026, 10, 13, 20, 1, 0) });
  text = mergePackIntoSession(text, buildContextPack({ page: 6, selection: "fasciculata" }), {
    now: () => Date.UTC(2026, 10, 13, 20, 2, 0),
  });
  fs.writeFileSync(beside, text);
  const parsed = parseSession(text);
  assertEq(parsed.pack.page, 6);
  assertEq(parsed.pack.selection, "fasciculata");
  assert(parsed.transcript.includes("Summarize page 5"), "transcript kept");
});

await test("loadSessionModelContext exposes pack + pointer only, not full transcript", () => {
  const beside = sessionBesidePath(adrenalPdf);
  const text = fs.readFileSync(beside, "utf8");
  const ctx = loadSessionModelContext(text, { path: beside });
  assertEq(ctx.pack.page, 6);
  assert(ctx.pointer.transcript_chars > 20, "pointer knows transcript size");
  assert(ctx.pointer.transcript_turns >= 1);
  const blob = JSON.stringify(ctx);
  assert(!blob.includes("Summarize page 5"), "no transcript text in default model context");
  assertEq("transcript" in ctx, false);
  const sliced = loadSessionModelContext(text, { path: beside, sliceChars: 12 });
  assert(sliced.pointer.transcript_tail_slice.length <= 12);
});

await test("loose session lands in Agent/Sessions", () => {
  const looseId = "kula_sess_20261113_loose0001";
  const out = createAgentSession({
    vaultRoot: vault,
    openPath: "",
    selection: "scratch",
    makeSessionId: () => looseId,
    now: () => Date.UTC(2026, 10, 13, 21, 0, 0),
  });
  assert(out.absPath.includes(`${path.sep}Agent${path.sep}Sessions${path.sep}`));
  assertEq(path.basename(out.absPath), `${looseId}.md`);
});

await test("rebuildSessionIndex + fuzzy slash search by title and path", () => {
  const index = rebuildSessionIndex(vault);
  assert(index.sessions.length >= 2, "indexed sessions");
  const hits = searchAgentSessions(index.sessions, "adrenal");
  assert(hits.some((h) => /adrenal/i.test(h.title) || /adrenal/i.test(h.path)), JSON.stringify(hits));
  const openHits = searchAgentSessions(index.sessions, "medical adrenal");
  assert(openHits.length >= 1);
  assertEq(searchAgentSessions(index.sessions, "zzz_no_match_xyz").length, 0);
});

await test("startAgentSessionWithTask uses beginTask for task_id + rules_version", () => {
  const studyMd = path.join(course, "Endocrine-Study.md");
  fs.writeFileSync(studyMd, "# Study\n");
  const starterDir = defaultStarterRulesDir(ROOT);
  const out = startAgentSessionWithTask({
    vaultRoot: vault,
    openPath: studyMd,
    page: 1,
    selection: "insulin",
    goal: "Tighten summary",
    rulesDir: starterDir,
    makeId: () => fixedTask,
    makeSessionId: () => "kula_sess_20261113_study01",
    now: () => Date.UTC(2026, 10, 13, 22, 0, 0),
  });
  assert(SESSION_ID_RE.test(out.sessionId));
  assertEq(out.pack.task_id, fixedTask);
  assert(out.rules_version && out.rules_version.length === 64);
  assert(out.absPath.endsWith(`Endocrine-Study${BESIDE_AGENT_SUFFIX}`));
});

await test("updateAgentSessionPack refreshes index entry", () => {
  const beside = sessionBesidePath(adrenalPdf);
  updateAgentSessionPack(
    beside,
    { openPath: "Medical School/Adrenal.pdf", page: 7, selection: "reticularis" },
    { vaultRoot: vault, now: () => Date.UTC(2026, 10, 13, 23, 0, 0) },
  );
  const idx = readSessionIndex(vault);
  const row = idx.sessions.find((s) => s.session_id === fixedSess);
  assert(row, "index row");
  assertEq(row.open_path, "Medical School/Adrenal.pdf");
});

finish();
