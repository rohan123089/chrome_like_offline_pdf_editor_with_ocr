/**
 * Bridges the Agent tab host contract (agentModel.js) to electronAPI.agentRun / agentApplyBatch.
 */

import { registerAgentHost } from "./agentModel.js";

function mapEvent(ev, emit, state) {
  if (!ev || !emit) return;
  if (ev.type === "delta" && ev.text) {
    state.streamed = true;
    emit({ type: "token", text: ev.text });
  } else if (ev.type === "status" && ev.text) emit({ type: "thinking", text: `${ev.text}\n` });
  else if (ev.type === "tool") emit({ type: "thinking", text: `tool ${ev.name || ""}\n` });
  else if (ev.type === "tool-result") emit({ type: "thinking", text: `${ev.ok === false ? "tool error" : "tool ok"}: ${ev.text || ""}\n` });
  else if (ev.type === "plan") emit(ev);
}

/**
 * Register the live Electron host once (idempotent). Safe to call when electronAPI is missing.
 * @returns {boolean} true when wired
 */
export function wireElectronAgentHost() {
  const api = typeof window !== "undefined" ? window.electronAPI : null;
  if (!api?.agentRun) return false;
  const starterRules = [
    { id: "collaborate-ask-user", title: "Collaborate — ask, don't guess", active: true },
    { id: "prefer-patch-over-rewrite", title: "Prefer patch over rewrite", active: true },
    { id: "no-delete-quarantine", title: "No delete / quarantine", active: true },
    { id: "journal-reason-required", title: "Journal reason required", active: true },
    { id: "privacy-zone-refuse", title: "Privacy zone refuse", active: true },
    { id: "study-md-shape", title: "Study note shape", active: true },
  ];

  registerAgentHost({
    available: true,
    listRules: async () => starterRules.map((r) => ({ ...r })),
    async sendTurn(turn) {
      const engine = ["ollama", "claude", "cursor", "codex"].includes(turn.engine) ? turn.engine : "ollama";
      const mode = turn.brainstorm ? "read" : "edit";
      const goalLine = turn.goal ? `Goal: ${turn.goal}\n` : "";
      const active = Array.isArray(turn.rules) ? turn.rules : starterRules.filter((r) => r.active).map((r) => r.id);
      const rulesLine = active.length ? `Active rules: ${active.join(", ")}\n` : "";
      const collab =
        active.includes("collaborate-ask-user")
          ? "If anything is unclear, you are stuck, quality is poor, or you went the wrong way — ask Rohan a short clarifying question instead of finishing weakly.\n"
          : "";
      const prompt = `${goalLine}${rulesLine}${collab}${String(turn.text || "").trim()}`.trim();
      if (engine === "ollama") await api.agentEnsureOllama?.().catch(() => {});
      const requestId = `agent-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const state = { streamed: false };
      const onAbort = () => {
        api.agentCancel?.(requestId);
      };
      if (turn.signal) {
        if (turn.signal.aborted) onAbort();
        else turn.signal.addEventListener("abort", onAbort, { once: true });
      }
      try {
        const res = await api.agentRun(
          { engine, prompt, model: turn.model || "", mode, workspace: turn.workspace || "", requestId },
          (ev) => mapEvent(ev, turn.emit, state),
        );
        if (res?.aborted) {
          const err = new Error("Stopped.");
          err.name = "AbortError";
          throw err;
        }
        if (res?.ok === false) throw new Error(res.error || "The agent stopped without an answer.");
        if (res?.text && !state.streamed) turn.emit?.({ type: "token", text: res.text });
        if (res?.fallback === "cursor-app") {
          turn.emit?.({ type: "token", text: res.message || "Opened Cursor. Paste your question there." });
        }
      } finally {
        turn.signal?.removeEventListener?.("abort", onAbort);
      }
    },
    applyBatch(payload) {
      return api.agentApplyBatch(payload);
    },
  });
  return true;
}
