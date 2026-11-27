/**
 * Door C session host: ensure session + append transcript + active task stamp.
 * Run: node tests/agent-session-host-tests.mjs
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { createNodeHarness } from "./node-harness.mjs";

const requireCjs = createRequire(import.meta.url);
const {
  ensureSession,
  appendTurn,
  getActiveAgentTask,
  clearSession,
  setCliSessionId,
  getCliSessionId,
} = requireCjs("../electron/agentSessionHost.cjs");

const { test, finish, assert, assertEq } = createNodeHarness("agent-session-host");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agent-sess-"));
const vault = path.join(tmp, "Vault");
fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
const pdf = path.join(vault, "Lecture.pdf");
fs.writeFileSync(pdf, "%PDF");

clearSession();

await test("ensureSession creates beside-doc Agent.md with task_id and rules_version", async () => {
  const res = await ensureSession({ vaultRoot: vault, openPath: pdf, page: 3, selection: "GFR", goal: "Annotate lecture" });
  assert(res.ok, res.error || "ok");
  assert(res.task_id && /^kula_task_/.test(res.task_id));
  assert(res.rules_version && res.rules_version.length === 64);
  assert(fs.existsSync(res.absPath));
  assert(res.absPath.includes(" - Agent.md"));
  assertEq(res.pack.page, 3);
  assertEq(getActiveAgentTask().task_id, res.task_id);
});

await test("appendTurn records user and assistant into the session transcript", async () => {
  const a = await appendTurn({ role: "user", content: "Add a highlight" });
  assert(a.ok);
  const b = await appendTurn({ role: "assistant", content: "Calling md_edit…" });
  assert(b.ok);
  const text = fs.readFileSync(getActiveAgentTask().absPath, "utf8");
  assert(text.includes("### user") && text.includes("Add a highlight"));
  assert(text.includes("### assistant") && text.includes("Calling md_edit"));
});

await test("cli session id is sticky for --resume and saved on the session file", async () => {
  const { saveCliSessionId } = requireCjs("../electron/agentSessionHost.cjs");
  setCliSessionId("cli-xyz");
  assertEq(getCliSessionId(), "cli-xyz");
  const saved = await saveCliSessionId("cli-xyz");
  assert(saved.ok);
  const text = fs.readFileSync(getActiveAgentTask().absPath, "utf8");
  assert(text.includes("cli_session_id:") && text.includes("cli-xyz"));
});

await test("reuse session keeps task_id unless forceNewTask", async () => {
  const first = getActiveAgentTask().task_id;
  const again = await ensureSession({ vaultRoot: vault, openPath: pdf, page: 4, selection: "" });
  assert(again.ok);
  assertEq(again.task_id, first);
  assertEq(again.pack.page, 4);
  const fresh = await ensureSession({ vaultRoot: vault, openPath: pdf, forceNewTask: true });
  assert(fresh.ok);
  assert(fresh.task_id !== first);
});

clearSession();
finish();
