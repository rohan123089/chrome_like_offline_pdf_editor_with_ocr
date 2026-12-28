/**
 * Bridges the Agent tab host contract (agentModel.js) to electronAPI.agentRun / agentApplyBatch
 * plus session recording (agent-session-*) and CLI --resume.
 */

import { registerAgentHost } from "./agentModel.js";

const AGENT_ENGINES = ["ollama", "claude", "cursor", "codex"];

function formatToolInput(input) {
  if (input == null) return "";
  if (typeof input === "string") return input.slice(0, 2000);
  try {
    return JSON.stringify(input, null, 2).slice(0, 2000);
  } catch {
    return String(input).slice(0, 400);
  }
}

function mapEvent(ev, emit, state) {
  if (!ev || !emit) return;
  if (ev.type === "delta" && ev.text) {
    state.streamed = true;
    emit({ type: "token", text: ev.text });
  } else if (ev.type === "reasoning" && ev.text) {
    emit({ type: "thinking", text: ev.text });
  } else if (ev.type === "status" && ev.text) {
    emit({ type: "details", text: `${ev.text}\n` });
    emit({ type: "status", text: ev.text });
  } else if (ev.type === "timing") emit(ev);
  else if (ev.type === "usage") emit(ev);
  else if (ev.type === "stderr" && ev.text) emit({ type: "activity", text: ev.text });
  else if (ev.type === "tool") {
    emit({
      type: "tool",
      id: ev.id || "",
      name: ev.name || "tool",
      input: formatToolInput(ev.input),
    });
  } else if (ev.type === "tool-result") {
    emit({
      type: "tool-result",
      id: ev.id || "",
      ok: ev.ok !== false,
      text: String(ev.text || "").slice(0, 4000),
    });
  } else if (ev.type === "plan") emit(ev);
  else if (ev.type === "session" && ev.sessionId) {
    state.cliSessionId = String(ev.sessionId);
    emit({ type: "session", sessionId: state.cliSessionId });
  }
}

function resolveEngine(raw) {
  const e = String(raw || "").toLowerCase();
  if (AGENT_ENGINES.includes(e)) return e;
  if (e === "auto" || e === "builtin" || e === "online" || e === "basic") return "ollama";
  return "ollama";
}

/**
 * Register the live Electron host once (idempotent). Safe to call when electronAPI is missing.
 * @param {{ getContext?: () => ({ openPath?: string, page?: number|null, selection?: string, vaultRoot?: string }) }} [opts]
 * @returns {boolean} true when wired
 */
export function wireElectronAgentHost(opts = {}) {
  const api = typeof window !== "undefined" ? window.electronAPI : null;
  if (!api?.agentRun) return false;
  const getContext = typeof opts.getContext === "function" ? opts.getContext : () => ({});
  const starterRules = [
    { id: "collaborate-ask-user", title: "Collaborate — ask, don't guess", active: true },
    { id: "prefer-patch-over-rewrite", title: "Prefer patch over rewrite", active: true },
    { id: "no-delete-quarantine", title: "No delete / quarantine", active: true },
    { id: "journal-reason-required", title: "Journal reason required", active: true },
    { id: "privacy-zone-refuse", title: "Privacy zone refuse", active: true },
    { id: "study-md-shape", title: "Study note shape", active: true },
  ];

  /** CLI session id for --resume (Claude / Cursor). */
  let cliSessionId = "";
  let lastSessionMeta = null;
  /** Plain-text chat so far, for engines that have no session of their own (Ollama). */
  let history = [];
  const HISTORY_MAX_CHARS = 12000;
  const trimHistory = () => {
    let total = history.reduce((n, m) => n + m.content.length, 0);
    while (history.length > 2 && total > HISTORY_MAX_CHARS) total -= history.shift().content.length;
  };

  registerAgentHost({
    available: true,
    listRules: async () => starterRules.map((r) => ({ ...r })),
    listCommands: () => [
      { name: "sessions", hint: "List recent recorded Agent sessions" },
      { name: "new-session", hint: "Start a fresh recorded session (new task_id)" },
    ],
    async sendTurn(turn) {
      const engine = resolveEngine(turn.engine);
      const keep = turn.keepContext !== false;
      if (!keep) {
        cliSessionId = "";
        history = [];
      }
      const mode = turn.brainstorm ? "talk" : turn.readOnly ? "read" : "edit";
      const ctx = { ...(getContext() || {}), ...(turn.context || {}) };
      const goalLine = turn.goal ? `Goal: ${turn.goal}\n` : "";
      const active = Array.isArray(turn.rules) ? turn.rules : starterRules.filter((r) => r.active).map((r) => r.id);
      const rulesLine = active.length ? `Active rules: ${active.join(", ")}\n` : "";
      const collab =
        active.includes("collaborate-ask-user")
          ? "If anything is unclear, you are stuck, quality is poor, or you went the wrong way — ask Rohan a short clarifying question instead of finishing weakly.\n"
          : "";

      let session = null;
      if (api.agentSessionEnsure) {
        try {
          session = await api.agentSessionEnsure({
            openPath: ctx.openPath || "",
            page: ctx.page,
            selection: ctx.selection || "",
            goal: turn.goal || "",
            vaultRoot: ctx.vaultRoot || "",
            forceNewTask: Boolean(turn.forceNewSession),
          });
          if (session?.ok) {
            lastSessionMeta = session;
            if (session.cliSessionId) cliSessionId = session.cliSessionId;
            turn.emit?.({
              type: "details",
              text: `Session ${session.kulaSessionId || ""} · task ${session.task_id || ""}\nRecording to ${session.vaultRel || session.absPath || ""}\n`,
            });
          } else if (session?.error) {
            turn.emit?.({ type: "details", text: `Session not recorded: ${session.error}\n` });
          }
        } catch (err) {
          turn.emit?.({ type: "details", text: `Session not recorded: ${err?.message || err}\n` });
        }
      }

      const pack = session?.pack || {};
      const packLines = [
        pack.open_path ? `Open file: ${pack.open_path}` : "",
        pack.page != null ? `Page: ${pack.page}` : "",
        pack.selection ? `Selection: ${String(pack.selection).slice(0, 500)}` : "",
        session?.task_id ? `task_id: ${session.task_id}` : "",
        session?.rules_version ? `rules_version: ${session.rules_version.slice(0, 16)}…` : "",
        session?.pointer?.session_path ? `Session file: ${session.pointer.session_path}` : "",
      ]
        .filter(Boolean)
        .join("\n");
      const packBlock = packLines ? `Context pack (on disk; durable):\n${packLines}\n\n` : "";
      const prompt = `${goalLine}${rulesLine}${collab}${packBlock}${String(turn.text || "").trim()}`.trim();

      if (api.agentSessionAppend && session?.ok) {
        await api.agentSessionAppend({ role: "user", content: turn.text || "" }).catch(() => {});
      }

      if (engine === "ollama") await api.agentEnsureOllama?.().catch(() => {});
      const requestId = `agent-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const state = { streamed: false, cliSessionId };
      const onAbort = () => {
        api.agentCancel?.(requestId);
      };
      if (turn.signal) {
        if (turn.signal.aborted) onAbort();
        else turn.signal.addEventListener("abort", onAbort, { once: true });
      }
      let replyText = "";
      const activityLog = [];
      const emit = (ev) => {
        if (ev?.type === "token") replyText += ev.text || "";
        if (ev?.type === "tool") {
          activityLog.push(`→ ${ev.name || "tool"}${ev.input ? `\n${String(ev.input).slice(0, 800)}` : ""}`);
        } else if (ev?.type === "tool-result") {
          activityLog.push(`${ev.ok === false ? "✗" : "✓"} ${String(ev.text || "").slice(0, 800)}`);
        } else if (ev?.type === "activity" && ev.text) {
          activityLog.push(String(ev.text).trim().slice(0, 400));
        }
        turn.emit?.(ev);
      };
      try {
        const res = await api.agentRun(
          {
            engine,
            prompt,
            model: turn.model || "",
            mode,
            workspace: turn.workspace || ctx.vaultRoot || "",
            sessionId: keep ? cliSessionId || "" : "",
            history: keep && engine === "ollama" ? history.slice() : [],
            numCtx: turn.numCtx || 0,
            think: Boolean(turn.think),
            layers: turn.layers !== false,
            requestId,
          },
          (ev) => mapEvent(ev, emit, state),
        );
        if (keep && state.cliSessionId) cliSessionId = state.cliSessionId;
        if (keep && res?.sessionId) cliSessionId = String(res.sessionId);
        if (res?.aborted) {
          const err = new Error("Stopped.");
          err.name = "AbortError";
          throw err;
        }
        if (res?.ok === false) {
          const err = new Error(res.error || "The agent stopped without an answer.");
          if (res.code) err.code = res.code;
          throw err;
        }
        if (res?.text && !state.streamed) {
          replyText += res.text;
          emit({ type: "token", text: res.text });
        }
        if (res?.fallback === "cursor-app") {
          emit({ type: "token", text: res.message || "Opened Cursor. Paste your question there." });
        }
        if (keep && replyText.trim()) {
          history.push({ role: "user", content: String(turn.text || "") }, { role: "assistant", content: replyText.trim() });
          trimHistory();
        }
      } finally {
        turn.signal?.removeEventListener?.("abort", onAbort);
        if (api.agentSessionAppend && session?.ok) {
          if (activityLog.length) {
            await api
              .agentSessionAppend({ role: "system", content: `Activity\n\n${activityLog.join("\n\n")}` })
              .catch(() => {});
          }
          if (replyText.trim()) {
            await api.agentSessionAppend({ role: "assistant", content: replyText.trim() }).catch(() => {});
          }
        }
      }
    },
    applyBatch(payload) {
      return api.agentApplyBatch(payload);
    },
    async discardBatch() {
      /* pending dryRun batches expire on their own */
    },
    getSessionMeta: () => lastSessionMeta,
    /** Continue a recorded conversation: restores the agent's own session id and the chat history. */
    resumeSession: async (payload) => {
      const res = await api.agentSessionResume?.(payload);
      if (res?.ok) {
        cliSessionId = res.cliSessionId || "";
        history = (res.turns || []).map((t) => ({ role: t.role, content: t.content }));
        trimHistory();
      }
      return res;
    },
    clearSession: async () => {
      cliSessionId = "";
      history = [];
      lastSessionMeta = null;
      return api.agentSessionClear?.();
    },
    searchSessions: (query) => api.agentSessionSearch?.({ query }),
  });
  return true;
}

export { AGENT_ENGINES, mapEvent, planFromToolResultTextShim as planFromToolResultText };

/** Test helper mirror — real parser lives in agentHost.cjs. */
function planFromToolResultTextShim(text) {
  const raw = String(text || "").trim();
  if (!raw) return null;
  try {
    const j = JSON.parse(raw);
    if (j?.dryRun && j?.batchId && j.changed !== false) {
      return { type: "plan", batchId: j.batchId, steps: [j.path ? `Change ${j.path}` : "Apply pending vault change"], diff: String(j.diff || "") };
    }
  } catch {
    /* ignore */
  }
  return null;
}
