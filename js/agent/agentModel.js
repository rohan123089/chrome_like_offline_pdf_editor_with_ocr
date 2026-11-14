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
 *   { type: "thinking", text }                         appended to the collapsible Thinking block
 *   { type: "token", text }                            appended to the reply text
 *   { type: "plan", steps: string[], batchId?, diff?, sessionId? }   shows Will do + Confirm / Edit / Cancel
 *   { type: "done" }
 */

export const AGENT_EVENTS = ["thinking", "token", "plan", "done"];

/** Which existing AI-settings control holds the model for each engine (kept in sync both ways). */
export const MODEL_SOURCES = {
  claude: "aiClaudeModelSelect",
  ollama: "aiOllamaModelSelect",
  builtin: "aiBuiltinModelSelect",
  online: "aiOnlineModelInput",
};

export const BASE_COMMANDS = [
  { name: "goal", hint: "Set what this session is for: /goal <text>" },
  { name: "brainstorm", hint: "Turn tools off (talk only), or back on" },
  { name: "rules", hint: "Show which rules apply" },
  { name: "clear", hint: "Clear this conversation" },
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
      const msg = { id: `m${nextId++}`, role, text, thinking: "", plan: null, ...extra };
      messages.push(msg);
      emit();
      return msg;
    },
    /** Apply a host event to an agent message. */
    applyEvent(id, ev) {
      const m = find(id);
      if (!m || !ev) return;
      if (ev.type === "thinking") m.thinking += String(ev.text || "");
      else if (ev.type === "token") m.text += String(ev.text || "");
      else if (ev.type === "plan") {
        m.plan = {
          steps: (ev.steps || []).map(String),
          batchId: ev.batchId || "",
          sessionId: ev.sessionId || "",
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
