/**
 * Kula Agent tab (Wave B1): DOM-free logic so it can be tested in Node.
 *
 * The UI in agentPanel.js talks to a "host". The host is the seam B2 (context pack, sessions,
 * rules) and B3 (agent runner + md_apply IPC) plug into:
 *
 *   host = {
 *     available?: boolean,                       // false/omitted = stub
 *     sendTurn?(turn) -> Promise<void>,          // turn: { text, brainstorm, engine, model, goal, rules, signal, emit }
 *                                                //   call turn.emit(event) for each event (see AGENT_EVENTS)
 *     applyBatch?({ batchId, sessionId }) -> Promise<{ ok, message?, changed? }>   // md_apply
 *     discardBatch?({ batchId }) -> Promise<void>
 *     listCommands?(query) -> Array<{ name, hint }>        // extra "/" commands (B2 slash search)
 *     listRules?() -> Promise<Array<{ id, title, active }>>
 *   }
 *
 * Events a host may emit during sendTurn:
 *   { type: "thinking", text }                         the model's own thoughts (streamed live into the Thinking block)
 *   { type: "details", text }                          session / timing lines, kept in a collapsed Details block
 *   { type: "token", text }                            appended to the reply text
 *   { type: "tool", id?, name, input? }                tool call card (terminal-visible activity)
 *   { type: "tool-result", id?, ok?, text? }           tool result under that card
 *   { type: "activity", text }                         stderr / raw CLI noise (recorded in Activity)
 *   { type: "session", sessionId }                     CLI session for --resume
 *   { type: "plan", steps: string[], batchId?, diff?, sessionId? }   shows Will do + Confirm / Edit / Cancel
 *   { type: "done" }
 */

export const AGENT_EVENTS = ["thinking", "details", "timing", "token", "tool", "tool-result", "activity", "session", "plan", "status", "usage", "done"];

/** Which existing AI-settings control holds the model for each engine (kept in sync both ways). */
export const MODEL_SOURCES = {
  claude: "aiClaudeModelSelect",
  ollama: "aiOllamaModelSelect",
  builtin: "aiBuiltinModelSelect",
  online: "aiOnlineModelInput",
};

/** What the agent may do with the notes. Plain words; the same three values the host uses (talk | read | edit). */
export const ACCESS_CHOICES = [
  { value: "talk", label: "Just chat", hint: "Doesn't open your notes or files" },
  { value: "read", label: "Look things up", hint: "Can read your notes and PDFs, never changes them" },
  { value: "edit", label: "Edit notes", hint: "Can read, and suggest changes. Nothing changes until you press Confirm" },
];

export function accessLabel(value) {
  return (ACCESS_CHOICES.find((c) => c.value === value) || ACCESS_CHOICES[2]).label;
}

/** The "/" menu. `menu` marks an entry that opens a list of choices instead of being typed. */
export const BASE_COMMANDS = [
  { name: "access", hint: "What the agent may do with your notes", menu: "access" },
  { name: "rules", hint: "Turn rules on or off for this chat", menu: "rules" },
  { name: "lookups", hint: "Find files and answer “what is…” from your notes first, then let the AI write it up (faster)", toggle: true },
  { name: "think", hint: "Show the model's thinking (slower, but it can reason longer)", toggle: true },
  { name: "context", hint: "Remember earlier messages in this chat", toggle: true },
  { name: "goal", hint: "Say what this chat is for: /goal <text>" },
  { name: "sessions", hint: "List recent recorded Agent sessions" },
  { name: "resume", hint: "Continue a past conversation: /resume <number or words from its title>" },
  { name: "new-session", hint: "Start a fresh recorded session (new task_id)" },
  { name: "clear", hint: "Clear this conversation (keeps the on-disk transcript)" },
];

/** Only offered while no real host is connected, so Confirm / Edit / Cancel can be tried. */
export const STUB_COMMANDS = [{ name: "demo-plan", hint: "Show a sample plan (no host connected)" }];

/** "/goal read chapter 2" -> { name: "goal", arg: "read chapter 2" }; null if not a slash command. */
export function parseSlash(text) {
  const m = /^\/([a-z][\w-]*)(?:\s+([\s\S]*))?$/i.exec(String(text || "").trim());
  return m ? { name: m[1].toLowerCase(), arg: (m[2] || "").trim() } : null;
}

/**
 * Commands for the "/" palette. Only shows while the user is still typing the command word
 * (no space yet), prefix matches first, then substring matches.
 */
export function filterSlashCommands(commands, text) {
  const t = String(text || "");
  if (!t.startsWith("/") || /\s/.test(t)) return [];
  const q = t.slice(1).toLowerCase();
  const seen = new Set();
  const all = (commands || []).filter((c) => c?.name && !seen.has(c.name) && seen.add(c.name));
  if (!q) return all;
  const starts = all.filter((c) => c.name.toLowerCase().startsWith(q));
  const contains = all.filter((c) => !c.name.toLowerCase().startsWith(q) && c.name.toLowerCase().includes(q));
  return [...starts, ...contains];
}

/** Pick the host: explicit registration, then electronAPI.agentHost, then loose electronAPI.agent* functions, else a stub. */
let registeredHost = null;
export function registerAgentHost(host) {
  registeredHost = host || null;
}

export function resolveAgentHost(win = typeof window !== "undefined" ? window : null) {
  if (registeredHost) return { ...registeredHost, available: registeredHost.available !== false };
  const api = win?.electronAPI;
  if (api?.agentHost && typeof api.agentHost === "object") return { ...api.agentHost, available: api.agentHost.available !== false };
  const loose = {};
  if (typeof api?.agentSendTurn === "function") loose.sendTurn = (t) => api.agentSendTurn(stripForIpc(t));
  if (typeof api?.agentApplyBatch === "function") loose.applyBatch = (p) => api.agentApplyBatch(p);
  if (typeof api?.agentDiscardBatch === "function") loose.discardBatch = (p) => api.agentDiscardBatch(p);
  if (Object.keys(loose).length) return { ...loose, available: true };
  return { available: false };
}

/** IPC can't carry functions/signals. */
function stripForIpc(turn) {
  const { emit, signal, ...rest } = turn || {};
  return rest;
}

/** Confirm: apply the dry-run batch through the host. Never throws; returns what to show. */
export async function confirmPlan(host, plan) {
  if (!plan?.batchId) return { state: "error", message: "This plan has no pending change to apply." };
  if (!host?.applyBatch) {
    return { state: "stub", message: "Agent connection isn't ready yet, so nothing was applied. The change is still pending." };
  }
  try {
    const res = (await host.applyBatch({ batchId: plan.batchId, sessionId: plan.sessionId || "" })) || {};
    if (res.ok === false) return { state: "error", message: res.message || res.error || "Couldn't apply the change." };
    return { state: "applied", message: res.message || (res.changed === false ? "Nothing needed to change." : "Applied. Use Undo in the toast to revert."), changed: res.changed };
  } catch (err) {
    return { state: "error", message: err?.message || String(err) };
  }
}

let nextId = 1;

/** Transcript store: messages with optional thinking text and a plan. Pure state + subscribe. */
export function createTranscript() {
  const messages = [];
  const listeners = new Set();
  const emit = () => {
    for (const fn of listeners) fn(messages);
  };
  const find = (id) => messages.find((m) => m.id === id);
  return {
    messages,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    add(role, text = "", extra = {}) {
      const msg = { id: `m${nextId++}`, role, text, thinking: "", details: "", activity: "", tools: [], plan: null, sessionId: "", ...extra };
      messages.push(msg);
      emit();
      return msg;
    },
    /** Apply a host event to an agent message. */
    applyEvent(id, ev) {
      const m = find(id);
      if (!m || !ev) return;
      if (ev.type === "thinking") {
        m.thinkStartedAt ||= Date.now();
        m.thinking += String(ev.text || "");
      } else if (ev.type === "details") m.details += String(ev.text || "");
      else if (ev.type === "timing") m.details += `${formatTiming(ev)}\n`;
      else if (ev.type === "token") {
        if (m.thinkStartedAt && !m.thinkMs) m.thinkMs = Date.now() - m.thinkStartedAt;
        m.text += String(ev.text || "");
      }
      else if (ev.type === "usage") m.usage = formatUsage(ev);
      else if (ev.type === "activity") m.activity += String(ev.text || "");
      else if (ev.type === "tool") {
        if (m.thinkStartedAt && !m.thinkMs) m.thinkMs = Date.now() - m.thinkStartedAt;
        if (!Array.isArray(m.tools)) m.tools = [];
        m.tools.push({
          id: String(ev.id || `t${m.tools.length + 1}`),
          name: String(ev.name || "tool"),
          input: String(ev.input || ""),
          result: "",
          ok: null,
        });
      } else if (ev.type === "tool-result") {
        if (!Array.isArray(m.tools)) m.tools = [];
        const idKey = String(ev.id || "");
        let tool = idKey ? m.tools.find((t) => t.id === idKey) : null;
        if (!tool) {
          tool = { id: idKey || `t${m.tools.length + 1}`, name: "tool", input: "", result: "", ok: null };
          m.tools.push(tool);
        }
        tool.result = String(ev.text || "");
        tool.ok = ev.ok !== false;
      } else if (ev.type === "session") m.sessionId = String(ev.sessionId || "");
      else if (ev.type === "plan") {
        m.plan = {
          steps: (ev.steps || []).map(String),
          batchId: ev.batchId || "",
          sessionId: ev.sessionId || m.sessionId || "",
          diff: ev.diff || "",
          state: "pending",
          message: "",
        };
      } else if (ev.type === "done") m.done = true;
      emit();
    },
    setPlanState(id, state, message = "") {
      const m = find(id);
      if (!m?.plan) return;
      m.plan.state = state;
      m.plan.message = message;
      emit();
    },
    clear() {
      messages.length = 0;
      emit();
    },
    find,
  };
}

/** Text for Edit: the plan as a revise request the user can adjust before sending. */
export function planToReviseText(plan) {
  const steps = (plan?.steps || []).map((s, i) => `${i + 1}. ${s}`).join("\n");
  return `Revise the plan:\n${steps}\n\nChange: `;
}

/** Sample plan for `/demo-plan`. batchId is fake: confirming it shows the stub message. */
export function demoPlanEvent() {
  return {
    type: "plan",
    steps: ["Read the outline of the open note", "Add a “Key points” section", "Write the changes as one batch (dry run first)"],
    batchId: "demo-batch",
    diff: "+ ## Key points\n+ - (sample)\n",
  };
}

// ---------- Live status: what the agent is doing, in plain words ----------

const TOOL_WORDS = [
  [/^begin_task$/, "Starting a guided task"],
  [/^task_step$/, "Working through the guide"],
  [/^end_task$/, "Wrapping up the task"],
  [/^(md_read|md_outline|md_read_attachment)$/, "Reading a note"],
  [/^(md_search|md_grep|md_find_files|search_pdfs|pdf_search|kula_search|kula_grep)$/, "Searching your vault"],
  [/^(pdf_read_text|pdf_render_page|pdf_list_images)$/, "Reading a PDF"],
  [/^(md_write|md_write_many|md_edit|md_append|md_batch|md_replace_section|md_set_property)$/, "Preparing a change to your notes"],
  [/^md_apply$/, "Applying a change"],
  [/^(list_folders|md_links|md_backlinks|vault_check|list_tags|md_notes_by_tag)$/, "Looking around your vault"],
  [/^rules_/, "Checking the rules"],
];

/** "md_read" -> "Reading a note"; unknown tools get their own name made readable. */
export function friendlyToolName(name) {
  const n = String(name || "tool");
  for (const [re, words] of TOOL_WORDS) if (re.test(n)) return words;
  return `Using ${n.replace(/_/g, " ")}`;
}

/** "1m 05s" / "8s". */
export function formatElapsed(ms) {
  const s = Math.max(0, Math.floor(Number(ms || 0) / 1000));
  return s >= 60 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s` : `${s}s`;
}

/** One short line for the usage under a reply: "1,204 in · 310 out · 21 tok/s · 8s". */
export function formatUsage(u = {}) {
  const n = (v) => Math.round(Number(v) || 0).toLocaleString("en-US");
  const parts = [];
  if (u.inputTokens) parts.push(`${n(u.inputTokens)} in`);
  if (u.outputTokens) parts.push(`${n(u.outputTokens)} out`);
  if (u.outTokens === undefined && u.outputTokens && u.outMs > 500) parts.push(`${(u.outputTokens / (u.outMs / 1000)).toFixed(0)} tok/s`);
  if (u.loadMs > 1000) parts.push(`model load ${formatElapsed(u.loadMs)}`);
  if (u.promptMs > 1000) parts.push(`reading ${formatElapsed(u.promptMs)}`);
  if (u.costUsd) parts.push(`$${Number(u.costUsd).toFixed(4)}`);
  if (u.durationMs) parts.push(formatElapsed(u.durationMs));
  return parts.join(" · ");
}

/** One Ollama step for the Details block: "Step 1: model load 3s · read 3,100 tokens in 5s · wrote 220 tokens in 11s (20 tok/s) · first word after 9s". */
export function formatTiming(t = {}) {
  const n = (v) => Math.round(Number(v) || 0).toLocaleString("en-US");
  const sec = (ms) => `${(Number(ms || 0) / 1000).toFixed(1)}s`;
  const parts = [];
  if (t.loadMs > 300) parts.push(`model load ${sec(t.loadMs)}`);
  parts.push(`read ${n(t.promptTokens)} tokens in ${sec(t.promptMs)}`);
  parts.push(`wrote ${n(t.outTokens)} tokens in ${sec(t.outMs)}${t.outMs > 500 && t.outTokens ? ` (${(t.outTokens / (t.outMs / 1000)).toFixed(0)} tok/s)` : ""}`);
  if (t.firstTokenMs) parts.push(`first word after ${sec(t.firstTokenMs)}`);
  return `Step ${t.step || 1}: ${parts.join(" · ")}`;
}

/**
 * Turns host events into the status line. `st` is per turn: { steps }.
 * Returns the new line, or null to leave it as it is.
 */
export function describeEvent(ev, st = { steps: 0 }) {
  if (!ev) return null;
  if (ev.type === "status" && ev.text) return String(ev.text).replace(/\s+/g, " ").trim();
  if (ev.type === "tool") {
    st.steps = (st.steps || 0) + 1;
    return `${friendlyToolName(ev.name)}… (step ${st.steps})`;
  }
  if (ev.type === "tool-result") {
    if (ev.ok === false) return `A tool didn't work: ${String(ev.text || "").replace(/\s+/g, " ").slice(0, 120) || "no details"}. The agent will try another way.`;
    return "Thinking about what it found…";
  }
  if (ev.type === "token") return "Writing the answer…";
  if (ev.type === "plan") return "Waiting for you: confirm the change below.";
  return null;
}
