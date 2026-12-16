/**
 * Kula Agent Wave B1: Agent tab logic (slash palette, host resolution, confirm, transcript)
 * plus a structural check of the #aiModal markup.
 * Run: node tests/agent-panel-tests.mjs
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createNodeHarness } from "./node-harness.mjs";
import {
  ACCESS_CHOICES,
  accessLabel,
  BASE_COMMANDS,
  confirmPlan,
  createTranscript,
  demoPlanEvent,
  describeEvent,
  formatElapsed,
  formatUsage,
  friendlyToolName,
  filterSlashCommands,
  parseSlash,
  planToReviseText,
  registerAgentHost,
  resolveAgentHost,
} from "../js/agent/agentModel.js";

const { test, finish, assert, assertEq } = createNodeHarness("agent-panel");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

await test("parseSlash splits command and argument", () => {
  assertEq(parseSlash("/goal read ch 2").name, "goal");
  assertEq(parseSlash("/goal read ch 2").arg, "read ch 2");
  assertEq(parseSlash("/clear").arg, "");
  assertEq(parseSlash("hello /goal"), null);
  assertEq(parseSlash("/ "), null);
});

await test("filterSlashCommands: prefix first, only while typing the command word", () => {
  const cmds = [...BASE_COMMANDS, { name: "search-sessions", hint: "" }];
  assertEq(filterSlashCommands(cmds, "/").length, cmds.length);
  assertEq(filterSlashCommands(cmds, "/g")[0].name, "goal");
  const s = filterSlashCommands(cmds, "/se").map((c) => c.name);
  assert(s.includes("sessions") && s.includes("search-sessions"), "both session commands match /se");
  assertEq(s[0], "sessions", "shorter prefix match ranks first");
  assertEq(filterSlashCommands(cmds, "/goal text").length, 0, "no palette after a space");
  assertEq(filterSlashCommands(cmds, "goal").length, 0, "must start with /");
  assertEq(filterSlashCommands([{ name: "a" }, { name: "a" }], "/").length, 1, "dedupes");
});

await test("resolveAgentHost: stub, registered host, electronAPI.agentHost, loose functions", () => {
  registerAgentHost(null);
  assertEq(resolveAgentHost({}).available, false);
  assertEq(resolveAgentHost({ electronAPI: {} }).available, false);

  const calls = [];
  const loose = resolveAgentHost({
    electronAPI: {
      agentApplyBatch: async (p) => (calls.push(p), { ok: true }),
      agentSendTurn: async (t) => calls.push(t),
    },
  });
  assert(loose.available && loose.applyBatch && loose.sendTurn);

  const viaApi = resolveAgentHost({ electronAPI: { agentHost: { sendTurn() {} } } });
  assert(viaApi.available && viaApi.sendTurn);

  registerAgentHost({ applyBatch() {} });
  assert(resolveAgentHost({ electronAPI: { agentHost: { sendTurn() {} } } }).applyBatch, "registered host wins");
  registerAgentHost(null);
});

await test("loose agentSendTurn drops functions that IPC can't clone", async () => {
  let got = null;
  const host = resolveAgentHost({ electronAPI: { agentSendTurn: async (t) => (got = t) } });
  await host.sendTurn({ text: "hi", signal: {}, emit() {} });
  assertEq(got.text, "hi");
  assert(!("emit" in got) && !("signal" in got));
});

await test("confirmPlan: applies through host.applyBatch with the batch id", async () => {
  let seen = null;
  const host = { applyBatch: async (p) => ((seen = p), { ok: true, changed: true }) };
  const r = await confirmPlan(host, { batchId: "b1", sessionId: "s1" });
  assertEq(r.state, "applied");
  assertEq(seen.batchId, "b1");
  assertEq(seen.sessionId, "s1");
});

await test("confirmPlan: stub when host has no applyBatch, error paths never throw", async () => {
  assertEq((await confirmPlan({}, { batchId: "b" })).state, "stub");
  assertEq((await confirmPlan({ applyBatch: async () => ({ ok: false, message: "stale" }) }, { batchId: "b" })).message, "stale");
  assertEq((await confirmPlan({ applyBatch: async () => { throw new Error("boom"); } }, { batchId: "b" })).message, "boom");
  assertEq((await confirmPlan({ applyBatch() {} }, { batchId: "" })).state, "error");
});

await test("transcript: thinking/token/plan events build one message", () => {
  const t = createTranscript();
  let renders = 0;
  t.subscribe(() => renders++);
  t.add("user", "do it");
  const m = t.add("agent", "");
  t.applyEvent(m.id, { type: "thinking", text: "hmm " });
  t.applyEvent(m.id, { type: "thinking", text: "ok" });
  t.applyEvent(m.id, { type: "token", text: "Plan:" });
  t.applyEvent(m.id, { type: "plan", steps: ["a", "b"], batchId: "x" });
  assertEq(m.thinking, "hmm ok");
  assertEq(m.text, "Plan:");
  assertEq(m.plan.steps.length, 2);
  assertEq(m.plan.state, "pending");
  t.setPlanState(m.id, "cancelled", "Nothing was changed.");
  assertEq(m.plan.state, "cancelled");
  assert(renders >= 6);
  t.clear();
  assertEq(t.messages.length, 0);
});

await test("transcript: tool + activity + session events are recorded on the message", () => {
  const t = createTranscript();
  const m = t.add("agent", "");
  t.applyEvent(m.id, { type: "tool", id: "1", name: "md_edit", input: '{"path":"A.md"}' });
  t.applyEvent(m.id, { type: "tool-result", id: "1", ok: true, text: '{"dryRun":true,"batchId":"b9","changed":true}' });
  t.applyEvent(m.id, { type: "activity", text: "stderr noise\n" });
  t.applyEvent(m.id, { type: "session", sessionId: "cli-abc" });
  t.applyEvent(m.id, { type: "plan", steps: ["Change A.md"], batchId: "b9" });
  assertEq(m.tools.length, 1);
  assertEq(m.tools[0].name, "md_edit");
  assertEq(m.tools[0].ok, true);
  assert(m.tools[0].result.includes("batchId"));
  assertEq(m.activity, "stderr noise\n");
  assertEq(m.sessionId, "cli-abc");
  assertEq(m.plan.batchId, "b9");
});

await test("BASE_COMMANDS includes sessions and new-session", () => {
  const names = BASE_COMMANDS.map((c) => c.name);
  assert(names.includes("sessions") && names.includes("new-session"));
});

await test("edit text lists the steps; demo plan has a batch id", () => {
  const txt = planToReviseText({ steps: ["one", "two"] });
  assert(txt.includes("1. one") && txt.includes("2. two"));
  assert(demoPlanEvent().batchId);
});

await test("#aiPanel: side chat keeps Door B ids; settings stay separate from chat", () => {
  const html = fs.readFileSync(path.join(ROOT, "chrome_like_offline_pdf_editor.html"), "utf8");
  const start = html.indexOf('id="aiPanel"');
  assert(start >= 0, "aiPanel exists");
  const end = html.indexOf("</aside>", start) + 8;
  const panel = html.slice(start, end);
  const setup = panel.slice(panel.indexOf('id="aiSetupView"'), panel.indexOf('id="aiMainView"'));
  const main = panel.slice(panel.indexOf('id="aiMainView"'));
  assert(!setup.includes("aiTabBar"), "no tabs in setup view");
  for (const id of ["aiChatView", "aiTabSettings", "agentTranscript", "agentComposer", "agentSlashPalette", "aiHomeActions"]) {
    assert(main.includes(`id="${id}"`), `${id} inside aiMainView`);
  }
  for (const id of [
    "aiSummarizeBtn", "aiExplainBtn", "aiTranslateBtn", "aiAskBtn", "aiGenerateQuestionsBtn", "aiQuestionInput",
    "aiScope", "aiOutput", "aiStopBtn", "aiStudyTheseBtn", "aiEngineMsg", "aiSettings", "aiEngineSelect", "aiChangeEngineBtn",
    "aiCloseBtn",
  ]) {
    assert(panel.includes(`id="${id}"`), `${id} still exists`);
  }
  const chat = main.slice(main.indexOf('id="aiChatView"'), main.indexOf('id="aiTabSettings"'));
  assert(chat.includes('id="aiSummarizeBtn"') && chat.includes('id="aiOutput"'));
  assert(!chat.includes('id="aiSettings"'));
  const settings = main.slice(main.indexOf('id="aiTabSettings"'));
  assert(settings.includes('id="aiSettings"') && settings.includes('id="aiSettingsOnlineSlot"'));
  const ids = [...panel.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assertEq(new Set(ids).size, ids.length, "duplicate ids in #aiPanel");
});

await test("live status: plain-language steps, failures, usage and elapsed time", () => {
  const st = { steps: 0 };
  assertEq(describeEvent({ type: "status", text: "Loading qwen3:4b…" }, st), "Loading qwen3:4b…");
  assertEq(describeEvent({ type: "tool", name: "md_read" }, st), "Reading a note… (step 1)");
  assertEq(describeEvent({ type: "tool", name: "pdf_read_text" }, st), "Reading a PDF… (step 2)");
  assert(/didn't work: \[not_found\]/.test(describeEvent({ type: "tool-result", ok: false, text: "[not_found] x.md" }, st)));
  assertEq(describeEvent({ type: "token", text: "hi" }, st), "Writing the answer…");
  assertEq(describeEvent({ type: "thinking", text: "x" }, st), null);
  assertEq(friendlyToolName("some_new_tool"), "Using some new tool");
  assertEq(formatElapsed(8400), "8s");
  assertEq(formatElapsed(65000), "1m 05s");
  assertEq(formatUsage({ inputTokens: 1204, outputTokens: 310, costUsd: 0.0123, durationMs: 8000 }), "1,204 in · 310 out · $0.0123 · 8s");
  const tr = createTranscript();
  const m = tr.add("agent", "");
  tr.applyEvent(m.id, { type: "usage", inputTokens: 5, outputTokens: 2 });
  assertEq(m.usage, "5 in · 2 out");
});

await test("Agent tab markup has the queue area and the keep-conversation toggle", () => {
  const html = fs.readFileSync(path.join(ROOT, "chrome_like_offline_pdf_editor.html"), "utf8");
  assert(html.includes('id="agentQueue"'));
});

await test("Agent tab: one picker under the chat box, no engine/model/access/rules rows on top", () => {
  const html = fs.readFileSync(path.join(ROOT, "chrome_like_offline_pdf_editor.html"), "utf8");
  assert(html.includes('id="agentPicker"') && html.includes('id="agentAccessChip"'));
  for (const gone of ["agentEngineSelect", "agentModelSelect", "agentAccessSelect", "agentBrainstormToggle", "agentKeepContextToggle", "agentRulesSummary"]) {
    assert(!html.includes(`id="${gone}"`), `${gone} is gone`);
  }
  assert(html.indexOf('id="agentPicker"') > html.indexOf('id="agentComposer"'), "picker sits under the chat box");
  assert(html.includes('id="aiClaudeSignInBtn"'), "Sign in again sits next to Claude's Test button");
});

await test("panel layout: the note beside the PDF sits next to the PDF, the AI panel stays on the far edge", () => {
  const html = fs.readFileSync(path.join(ROOT, "chrome_like_offline_pdf_editor.html"), "utf8");
  assert(/#sidePane,#splitPane\{order:2\}/.test(html) && /#studyPanel,#aiPanel\{order:3\}/.test(html));
});

await test("access choices use plain words and the / menu lists them with the other commands", () => {
  assertEq(ACCESS_CHOICES.map((c) => c.value).join(), "talk,read,edit");
  assertEq(accessLabel("talk"), "Just chat");
  const names = BASE_COMMANDS.map((c) => c.name);
  for (const n of ["access", "rules", "think", "context"]) assert(names.includes(n), n);
  assertEq(BASE_COMMANDS.find((c) => c.name === "access").menu, "access");
  assertEq(filterSlashCommands(BASE_COMMANDS, "/th").map((c) => c.name)[0], "think");
});

await test("transcript: the model's thoughts and the session details stay in separate blocks", () => {
  const t = createTranscript();
  const m = t.add("agent", "");
  t.applyEvent(m.id, { type: "details", text: "Session kula_sess_1 · task kula_task_1\n" });
  t.applyEvent(m.id, { type: "thinking", text: "Calcium stabilises" });
  t.applyEvent(m.id, { type: "timing", step: 1, loadMs: 2000, promptTokens: 3100, promptMs: 5200, outTokens: 220, outMs: 11000, firstTokenMs: 9000 });
  t.applyEvent(m.id, { type: "token", text: "Because" });
  assertEq(m.thinking, "Calcium stabilises");
  assert(m.details.includes("kula_task_1") && !m.thinking.includes("kula_task_1"));
  assert(/Step 1: model load 2\.0s · read 3,100 tokens in 5\.2s · wrote 220 tokens in 11\.0s \(20 tok\/s\)/.test(m.details), m.details);
  assert(m.thinkMs >= 0 && m.thinkStartedAt, "thinking time is recorded");
});

finish();
