import {
  BASE_COMMANDS,
  MODEL_SOURCES,
  STUB_COMMANDS,
  confirmPlan,
  createTranscript,
  describeEvent,
  formatElapsed,
  demoPlanEvent,
  filterSlashCommands,
  parseSlash,
  planToReviseText,
  resolveAgentHost,
} from "./agentModel.js";

export { registerAgentHost } from "./agentModel.js";

export const AI_TABS = ["tools", "agent", "settings"];
const TAB_IDS = { tools: "aiTabTools", agent: "aiTabAgent", settings: "aiTabSettings" };
const TAB_BTN_IDS = { tools: "aiTabBtnTools", agent: "aiTabBtnAgent", settings: "aiTabBtnSettings" };

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const LAST_ENGINE_KEY = "kula.agent.lastEngine";

function readLastEngine() {
  try {
    return globalThis.localStorage?.getItem(LAST_ENGINE_KEY) || "";
  } catch {
    return "";
  }
}

function rememberEngine(value) {
  try {
    globalThis.localStorage?.setItem(LAST_ENGINE_KEY, value);
  } catch {
    /* private mode: fine */
  }
}

const KEEP_CONTEXT_KEY = "kula.agent.keepContext";

function readKeepContext() {
  try {
    return globalThis.localStorage?.getItem(KEEP_CONTEXT_KEY) !== "0";
  } catch {
    return true;
  }
}

function writeKeepContext(on) {
  try {
    globalThis.localStorage?.setItem(KEEP_CONTEXT_KEY, on ? "1" : "0");
  } catch {
    /* fine */
  }
}

const AGENT_ENGINE_OPTIONS = [
  { value: "ollama", label: "Ollama (local)" },
  { value: "claude", label: "Claude Code" },
  { value: "cursor", label: "Cursor Agent" },
  { value: "codex", label: "Codex" },
];

/**
 * Tools | Agent | Settings tabs plus the Agent conversation, all inside #aiMainView.
 * The Tools and Settings panels are the existing AI controls (ids unchanged); this module only
 * switches between them and owns the Agent panel. B2/B3 connect through the host (see agentModel.js).
 *
 * @param {object} deps
 * @param {(id: string) => HTMLElement|null} deps.$
 * @param {(msg: string) => void} deps.status
 * @param {() => object} [deps.getHost] override host lookup (tests / B3)
 * @param {() => ({ openPath?: string, page?: number|null, selection?: string, vaultRoot?: string })} [deps.getContext]
 */
export function createAgentPanel(deps) {
  const { $, status } = deps;
  const getHost = deps.getHost || (() => resolveAgentHost());
  const getContext = typeof deps.getContext === "function" ? deps.getContext : () => ({});
  const transcript = createTranscript();
  const openState = new Map(); // `${msgId}:${kind}` -> boolean
  let tab = "agent";
  let goal = "";
  let brainstorm = false;
  let rules = [];
  let controller = null;
  let palette = { items: [], index: 0 };
  let wired = false;
  let forceNewSession = false;
  let keepContext = readKeepContext();
  let readOnly = false;
  const applying = new Set();

  // ---------- Tabs (side chat: chat vs settings; Tools lives in the quick bar) ----------

  function setTab(next) {
    if (!AI_TABS.includes(next)) next = "agent";
    // Tools actions sit on the chat surface now.
    if (next === "tools") next = "agent";
    tab = next;
    const settingsOn = next === "settings";
    const chat = $("aiChatView");
    if (chat) chat.hidden = settingsOn;
    for (const name of AI_TABS) {
      const on = name === next;
      const btn = $(TAB_BTN_IDS[name]);
      const panel = $(TAB_IDS[name]);
      if (btn) {
        btn.classList.toggle("active", on);
        btn.setAttribute("aria-selected", on ? "true" : "false");
        btn.tabIndex = on ? 0 : -1;
      }
      if (panel) panel.hidden = name === "settings" ? !settingsOn : true;
    }
    const gear = $("aiSettingsToggleBtn");
    if (gear) {
      gear.classList.toggle("active", settingsOn);
      gear.setAttribute("aria-pressed", settingsOn ? "true" : "false");
    }
    if (settingsOn && $("aiSettings")) $("aiSettings").open = true;
    if (!settingsOn) {
      refreshEngineRow();
      refreshRules();
      renderTranscript();
    }
  }

  function wireTabs() {
    const bar = $("aiTabBar");
    if (!bar) return;
    bar.addEventListener("click", (e) => {
      const btn = e.target.closest?.("[data-ai-tab]");
      if (btn) setTab(btn.dataset.aiTab);
    });
    bar.addEventListener("keydown", (e) => {
      const dir = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (!dir) return;
      e.preventDefault();
      const next = AI_TABS[(AI_TABS.indexOf(tab) + dir + AI_TABS.length) % AI_TABS.length];
      setTab(next);
      $(TAB_BTN_IDS[next])?.focus();
    });
  }

  // ---------- Engine + model row (mirrors the Settings controls) ----------

  function currentEngine() {
    const sel = $("agentEngineSelect")?.value;
    if (sel && AGENT_ENGINE_OPTIONS.some((o) => o.value === sel)) return sel;
    const last = readLastEngine();
    if (AGENT_ENGINE_OPTIONS.some((o) => o.value === last)) return last;
    const mirrored = $("aiEngineSelect")?.value || "auto";
    if (mirrored === "claude") return "claude";
    if (mirrored === "ollama" || mirrored === "auto" || mirrored === "builtin") return "ollama";
    return "claude";
  }

  function refreshEngineRow() {
    const sel = $("agentEngineSelect");
    if (!sel) return;
    const engine = currentEngine();
    const prev = sel.value;
    sel.innerHTML = "";
    for (const opt of AGENT_ENGINE_OPTIONS) {
      sel.appendChild(h("option", { value: opt.value }, opt.label));
    }
    sel.value = AGENT_ENGINE_OPTIONS.some((o) => o.value === (prev || engine)) ? prev || engine : "claude";

    const modelSel = $("agentModelSelect");
    if (!modelSel) return;
    modelSel.innerHTML = "";
    const sourceKey = sel.value === "claude" ? "claude" : sel.value === "ollama" ? "ollama" : "";
    const source = sourceKey && MODEL_SOURCES[sourceKey] ? $(MODEL_SOURCES[sourceKey]) : null;
    if (source?.tagName === "SELECT") {
      for (const opt of source.options) modelSel.appendChild(h("option", { value: opt.value }, opt.textContent));
      modelSel.value = source.value;
      modelSel.disabled = false;
    } else {
      modelSel.appendChild(h("option", { value: "" }, "Automatic"));
      modelSel.disabled = true;
      modelSel.title = "Model is chosen by the engine CLI";
    }
  }

  function onEngineChosen() {
    rememberEngine($("agentEngineSelect")?.value || "");
    refreshEngineRow();
    warmUp();
  }

  // ---------- Warm start: Ollama + model load only while the Agent tab is open ----------

  let warmState = "idle"; // idle | warming | ready | failed
  let warmKey = "";

  function paintWarmDot() {
    const dot = $("agentWarmDot");
    if (!dot) return;
    const show = currentEngine() === "ollama" && warmState !== "idle";
    dot.hidden = !show;
    dot.className = `aiWarmDot ${warmState}`;
    dot.title = { warming: "Ollama is starting", ready: "Ollama is ready", failed: "Ollama didn't start" }[warmState] || "";
    dot.setAttribute("aria-label", dot.title || "Agent status");
  }

  function warmUp() {
    const api = typeof window !== "undefined" ? window.electronAPI : null;
    if (!api?.agentWarmOllama || currentEngine() !== "ollama" || controller) return;
    const model = $("agentModelSelect")?.value || "";
    if (warmState === "warming" || (warmState === "ready" && warmKey === model)) return;
    warmState = "warming";
    warmKey = model;
    paintWarmDot();
    setAgentStatus("Starting Ollama…");
    api
      .agentWarmOllama(model, (p) => {
        if (warmState === "warming" && !controller && p?.text) setAgentStatus(p.text);
      })
      .then((res) => {
        warmState = res?.ok ? "ready" : "failed";
        paintWarmDot();
        if (controller) return;
        if (res?.ok && res.model) setAgentStatus(`${res.model} is ready.`);
        else if (res?.ok) setAgentStatus("Ollama is running, but it has no models yet.");
        else setAgentStatus(res?.error || "Ollama didn't start.");
      })
      .catch(() => {
        warmState = "failed";
        paintWarmDot();
      });
  }

  function onModelChosen() {
    const source = MODEL_SOURCES[currentEngine()] ? $(MODEL_SOURCES[currentEngine()]) : null;
    if (!source || source.tagName !== "SELECT") return;
    source.value = $("agentModelSelect").value;
    source.dispatchEvent(new Event("change", { bubbles: true }));
  }

  // ---------- Goal + rules chips ----------

  function goalLabel() {
    if (!goal) return "Goal: none";
    return `Goal: ${goal.length > 48 ? `${goal.slice(0, 47)}…` : goal}`;
  }

  async function refreshRules() {
    const host = getHost();
    if (typeof host.listRules === "function") {
      try {
        const list = await host.listRules();
        if (Array.isArray(list)) {
          const prev = new Map(rules.map((r) => [r.id, r.active]));
          rules = list.map((r) => ({ id: String(r.id), title: String(r.title || r.id), active: prev.has(String(r.id)) ? prev.get(String(r.id)) : r.active !== false }));
        }
      } catch {
        /* rules are optional */
      }
    }
    renderChips();
  }

  function renderChips() {
    const goalChip = $("agentGoalChip");
    if (goalChip) {
      goalChip.textContent = goalLabel();
      goalChip.classList.toggle("on", Boolean(goal));
      goalChip.title = goal || "Set the goal for this session (/goal <text>)";
    }
    const onCount = rules.filter((r) => r.active).length;
    const summary = $("agentRulesSummary");
    if (summary) summary.textContent = rules.length ? `Rules ${onCount} on` : "Rules";
    const holder = $("agentRuleChips");
    if (!holder) return;
    holder.replaceChildren(
      ...(rules.length
        ? rules.map((r) =>
            h(
              "button",
              {
                class: `aiAgentChip${r.active ? " on" : ""}`,
                type: "button",
                "aria-pressed": r.active ? "true" : "false",
                title: "Rule: click to turn on or off for this session",
                onclick: () => {
                  r.active = !r.active;
                  renderChips();
                },
              },
              r.title,
            ),
          )
        : [h("span", { class: "mini" }, "No rules loaded")]),
    );
  }

  // ---------- Brainstorm ----------

  function setAccess(value) {
    const v = ["edit", "read", "talk"].includes(value) ? value : "edit";
    readOnly = v === "read";
    const sel = $("agentAccessSelect");
    if (sel && sel.value !== v) sel.value = v;
    setBrainstorm(v === "talk");
  }

  function setBrainstorm(on) {
    brainstorm = Boolean(on);
    const sel = $("agentAccessSelect");
    if (sel) sel.value = brainstorm ? "talk" : readOnly ? "read" : "edit";
    const box = $("agentBrainstormToggle");
    if (box) box.checked = brainstorm;
    const composer = $("agentComposer");
    if (composer) {
      composer.placeholder = brainstorm ? "Brainstorm — talking only, no file changes" : "Ask anything";
    }
    setAgentStatus(brainstorm ? "Tools off: the agent can only talk and can't read or change files." : "");
  }

  function setKeepContext(on, announce = false) {
    keepContext = Boolean(on);
    writeKeepContext(keepContext);
    const box = $("agentKeepContextToggle");
    if (box) box.checked = keepContext;
    if (announce) {
      systemMessage(keepContext ? "Keeping the conversation: the agent remembers earlier messages." : "One-off mode: every message starts fresh, the agent remembers nothing.");
    }
  }

  function setAgentStatus(text) {
    const el = $("agentStatus");
    if (el) el.textContent = text || "";
  }

  // ---------- Live status line: what the agent is doing right now, with a timer ----------

  let live = null; // { line, started, timer }

  function paintLive() {
    if (!live) return;
    const queued = queue.length ? ` · ${queue.length} message${queue.length > 1 ? "s" : ""} waiting` : "";
    setAgentStatus(`${live.line} · ${formatElapsed(Date.now() - live.started)}${queued}`);
  }

  function startLive(line) {
    stopLive();
    live = { line, started: Date.now(), timer: null, st: { steps: 0 } };
    live.timer = setInterval(paintLive, 1000);
    paintLive();
  }

  function updateLive(ev) {
    if (!live) return;
    const line = describeEvent(ev, live.st);
    if (line && line !== live.line) {
      live.line = line;
      paintLive();
    }
  }

  function stopLive() {
    if (live?.timer) clearInterval(live.timer);
    live = null;
  }

  // ---------- Messages typed while the agent is busy wait their turn ----------

  const queue = [];

  function renderQueue() {
    const el = $("agentQueue");
    if (!el) return;
    el.hidden = !queue.length;
    el.replaceChildren(
      ...queue.map((text, i) =>
        h(
          "span",
          { class: "aiAgentQueued" },
          h("span", { class: "mini" }, `Waiting: ${text.length > 40 ? `${text.slice(0, 40)}…` : text}`),
          h("button", { type: "button", class: "aiAgentChip", title: "Stop the agent now and send this next", onclick: () => sendNow(i) }, "Send now"),
          h("button", { type: "button", class: "aiAgentChip", title: "Remove from the queue", onclick: () => unqueue(i) }, "×"),
        ),
      ),
    );
    paintLive();
  }

  function unqueue(i) {
    queue.splice(i, 1);
    renderQueue();
  }

  function sendNow(i) {
    const [text] = queue.splice(i, 1);
    queue.unshift(text);
    renderQueue();
    stop(); // the finally in send() sends the first queued message
  }

  function drainQueue() {
    const next = queue.shift();
    renderQueue();
    if (next) setTimeout(() => send(next), 0);
  }

  // ---------- Transcript ----------

  function stickToBottom(box) {
    return box.scrollHeight - box.scrollTop - box.clientHeight < 48;
  }

  function detailsBlock(msg, kind, title, body, defaultOpen) {
    const key = `${msg.id}:${kind}`;
    const open = openState.has(key) ? openState.get(key) : defaultOpen;
    const el = h("details", { class: kind === "thinking" ? "aiAgentThinking" : "aiAgentWill" }, h("summary", {}, title), body);
    el.open = open;
    el.addEventListener("toggle", () => openState.set(key, el.open));
    return el;
  }

  function toolCards(msg) {
    const tools = Array.isArray(msg.tools) ? msg.tools : [];
    if (!tools.length) return null;
    return h(
      "div",
      { class: "aiAgentTools" },
      ...tools.map((t, i) => {
        const key = `${msg.id}:tool:${t.id || i}`;
        const open = openState.has(key) ? openState.get(key) : false;
        const label = t.ok === false ? `Tool failed · ${t.name}` : t.ok === true ? `Tool · ${t.name}` : `Calling · ${t.name}`;
        const el = h(
          "details",
          { class: "aiAgentTool" },
          h("summary", {}, label),
          t.input ? h("pre", { class: "aiAgentToolInput" }, t.input) : null,
          t.result ? h("pre", { class: "aiAgentToolResult" }, t.result) : h("span", { class: "mini" }, t.ok == null ? "Running…" : ""),
        );
        el.open = open;
        el.addEventListener("toggle", () => openState.set(key, el.open));
        return el;
      }),
    );
  }

  function planBlock(msg) {
    const plan = msg.plan;
    const n = plan.steps.length;
    const pending = plan.state === "pending";
    const card = h(
      "div",
      { class: "aiPlanCard" },
      h("b", { class: "aiPlanTitle" }, `${n} change${n === 1 ? "" : "s"}`),
      h(
        "ul",
        { class: "aiPlanList" },
        ...plan.steps.map((s) => h("li", {}, s)),
      ),
      plan.diff ? h("pre", { class: "aiAgentDiff" }, plan.diff) : null,
    );
    if (pending) {
      card.append(
        h(
          "div",
          { class: "aiPlanActions" },
          h("button", { class: "primary aiPlanConfirm", type: "button", "data-agent-act": "confirm", onclick: () => onConfirm(msg.id) }, "Confirm changes"),
          h("button", { class: "aiPlanCancel", type: "button", "data-agent-act": "cancel", onclick: () => onCancel(msg.id) }, "Cancel"),
          h("button", { class: "aiPlanEdit", type: "button", "data-agent-act": "edit", onclick: () => onEdit(msg.id) }, "Edit plan"),
        ),
      );
    }
    const label = { applied: "Applied", cancelled: "Cancelled", error: "Couldn't apply", stub: "Not applied yet", pending: "" }[plan.state] || "";
    if (label || plan.message) card.append(h("span", { class: "aiPlanState" }, [label, plan.message].filter(Boolean).join(": ")));
    return card;
  }

  function syncEmptyState() {
    const chat = $("aiChatView");
    const empty = !transcript.messages.length;
    chat?.classList.toggle("is-empty", empty);
    const home = $("aiHomeActions");
    if (home) home.hidden = !empty;
    const composer = $("agentComposer");
    if (composer && !brainstorm) composer.placeholder = empty ? "Ask anything" : "Reply";
  }

  function renderTranscript() {
    const box = $("agentTranscript");
    if (!box) return;
    const stick = stickToBottom(box);
    syncEmptyState();
    if (!transcript.messages.length) {
      box.replaceChildren();
      return;
    }
    box.replaceChildren(
      ...transcript.messages.map((m) => {
        const el = h("div", { class: `aiAgentMsg ${m.role}`, "data-msg-id": m.id });
        if (m.thinking) el.append(detailsBlock(m, "thinking", "Session / status", h("pre", {}, m.thinking), false));
        const toolsEl = toolCards(m);
        if (toolsEl) el.append(toolsEl);
        if (m.activity) el.append(detailsBlock(m, "activity", "Terminal output", h("pre", {}, m.activity), false));
        if (m.text) el.append(h("div", {}, m.text));
        else if (m.role === "agent" && !m.done && !m.plan && !m.thinking && !(m.tools && m.tools.length)) {
          el.append(h("div", { class: "mini" }, "Working…"));
        }
        if (m.plan) el.append(planBlock(m));
        if (m.usage) el.append(h("div", { class: "mini aiAgentUsage", title: "Tokens in and out, cost, time" }, m.usage));
        return el;
      }),
    );
    if (stick) box.scrollTop = box.scrollHeight;
  }

  // ---------- Plan actions ----------

  async function onConfirm(id) {
    const msg = transcript.find(id);
    if (!msg?.plan || msg.plan.state !== "pending" || applying.has(id)) return;
    applying.add(id);
    transcript.setPlanState(id, "pending", "Applying…");
    try {
      const result = await confirmPlan(getHost(), msg.plan);
      // Stub (host not wired yet): keep the plan pending so Confirm works once B3 connects.
      transcript.setPlanState(id, result.state === "stub" ? "pending" : result.state, result.message);
      status(result.state === "applied" ? "Agent change applied." : result.message);
    } finally {
      applying.delete(id);
    }
  }

  function onEdit(id) {
    const msg = transcript.find(id);
    if (!msg?.plan) return;
    const composer = $("agentComposer");
    if (composer) {
      composer.value = planToReviseText(msg.plan);
      composer.focus();
      composer.setSelectionRange(composer.value.length, composer.value.length);
    }
  }

  async function onCancel(id) {
    const msg = transcript.find(id);
    if (!msg?.plan || msg.plan.state !== "pending") return;
    transcript.setPlanState(id, "cancelled", "Nothing was changed.");
    const host = getHost();
    try {
      await host.discardBatch?.({ batchId: msg.plan.batchId });
    } catch {
      /* the pending batch expires on its own */
    }
  }

  // ---------- Slash palette ----------

  function allCommands(query) {
    const host = getHost();
    let extra = [];
    try {
      const r = host.listCommands?.(query);
      if (Array.isArray(r)) extra = r;
    } catch {
      /* optional */
    }
    return [...BASE_COMMANDS, ...(host.available ? [] : STUB_COMMANDS), ...extra];
  }

  function renderPalette() {
    const el = $("agentSlashPalette");
    if (!el) return;
    el.hidden = !palette.items.length;
    el.replaceChildren(
      ...palette.items.map((c, i) =>
        h(
          "button",
          {
            type: "button",
            role: "option",
            class: i === palette.index ? "active" : "",
            "aria-selected": i === palette.index ? "true" : "false",
            // mousedown, so the composer keeps focus
            onmousedown: (e) => {
              e.preventDefault();
              pickCommand(i);
            },
          },
          h("b", {}, `/${c.name}`),
          h("span", { class: "hint" }, c.hint || ""),
        ),
      ),
    );
  }

  function updatePalette() {
    const value = $("agentComposer")?.value || "";
    palette = { items: filterSlashCommands(allCommands(value.slice(1)), value), index: 0 };
    renderPalette();
  }

  function closePalette() {
    palette = { items: [], index: 0 };
    renderPalette();
  }

  function pickCommand(i) {
    const c = palette.items[i];
    const composer = $("agentComposer");
    if (!c || !composer) return;
    composer.value = `/${c.name} `;
    closePalette();
    composer.focus();
  }

  function systemMessage(text) {
    transcript.add("system", text);
  }

  /** @returns {boolean} true when the text was a command and has been handled */
  function handleSlash(slash) {
    switch (slash.name) {
      case "goal":
        if (slash.arg) {
          goal = slash.arg;
          systemMessage(`Goal set: ${goal}`);
        } else {
          systemMessage(goal ? `Current goal: ${goal}` : "No goal yet. Use /goal <what this session is for>.");
        }
        renderChips();
        return true;
      case "brainstorm":
        setBrainstorm(slash.arg ? !/^(off|no|false)$/i.test(slash.arg) : !brainstorm);
        systemMessage(brainstorm ? "Brainstorm on: tools are off." : "Brainstorm off: tools are on.");
        return true;
      case "rules": {
        const on = rules.filter((r) => r.active);
        systemMessage(rules.length ? `Rules on: ${on.map((r) => r.title).join(", ") || "none"}.` : "No rules loaded yet.");
        return true;
      }
      case "clear":
        transcript.clear();
        openState.clear();
        return true;
      case "new-session":
        forceNewSession = true;
        getHost().clearSession?.();
        systemMessage("Next message starts a new recorded session (new task_id).");
        return true;
      case "access": {
        const v = /^(talk|off)/i.test(slash.arg) ? "talk" : /^read/i.test(slash.arg) ? "read" : /^edit/i.test(slash.arg) ? "edit" : "";
        if (!v) {
          systemMessage(`Access is "${brainstorm ? "talk" : readOnly ? "read" : "edit"}". Use /access edit, read or talk.`);
          return true;
        }
        setAccess(v);
        systemMessage(`Access set to ${v}.`);
        return true;
      }
      case "context":
        setKeepContext(slash.arg ? !/^(off|no|false|oneoff|one-off)$/i.test(slash.arg) : !keepContext, true);
        return true;
      case "resume": {
        const host = getHost();
        if (!host.searchSessions || !host.resumeSession) {
          systemMessage("Resuming conversations isn't available in this build.");
          return true;
        }
        const pick = /^\d+$/.test(slash.arg) ? Number(slash.arg) : 0;
        Promise.resolve(host.searchSessions(pick ? "" : slash.arg || ""))
          .then(async (res) => {
            const list = res?.sessions || [];
            const s = pick ? list[pick - 1] : list[0];
            if (!s) return systemMessage("No recorded conversation matches. /sessions lists them.");
            const got = await host.resumeSession({ path: s.path || "" });
            if (!got?.ok) return systemMessage(got?.error || "Couldn't reopen that conversation.");
            transcript.clear();
            openState.clear();
            for (const t of got.turns || []) transcript.add(t.role === "user" ? "user" : "agent", t.content);
            setKeepContext(true);
            systemMessage(`Resumed "${got.title || s.title || "conversation"}". New messages continue it.`);
          })
          .catch((err) => systemMessage(err?.message || String(err)));
        return true;
      }
      case "sessions": {
        const host = getHost();
        if (!host.searchSessions) {
          systemMessage("Session search isn't available in this build.");
          return true;
        }
        Promise.resolve(host.searchSessions(slash.arg || ""))
          .then((res) => {
            const list = res?.sessions || [];
            if (!list.length) systemMessage("No recorded Agent sessions yet.");
            else {
              systemMessage(
                list
                  .slice(0, 12)
                  .map((s) => `• ${s.title || s.session_id} — ${s.path || ""}${s.task_id ? ` (${s.task_id})` : ""}`)
                  .join("\n"),
              );
            }
          })
          .catch((err) => systemMessage(err?.message || String(err)));
        return true;
      }
      case "demo-plan": {
        if (getHost().available) return false;
        const msg = transcript.add("agent", "Here is a sample plan (no agent is connected, so this is only a preview).");
        transcript.applyEvent(msg.id, demoPlanEvent());
        transcript.applyEvent(msg.id, { type: "done" });
        return true;
      }
      default:
        return false;
    }
  }

  // ---------- Sending ----------

  function setBusy(busy) {
    show("agentStopBtn", busy);
    const send = $("agentSendBtn");
    if (send) send.title = busy ? "Queue this message for after the agent finishes" : "Send";
  }

  function show(id, visible) {
    const el = $(id);
    if (el) el.hidden = !visible;
  }

  async function send(raw) {
    const text = String(raw ?? $("agentComposer")?.value ?? "").trim();
    if (!text) return;
    const composer = $("agentComposer");
    if (controller) {
      // Busy: slash commands that only change settings still work; anything else waits its turn.
      if (parseSlash(text)) return systemMessage("Wait for the agent to finish (or press Stop) before using a command.");
      queue.push(text);
      if (composer) composer.value = "";
      renderQueue();
      return;
    }
    const slash = parseSlash(text);
    if (slash) {
      if (handleSlash(slash)) {
        if (composer) composer.value = "";
        closePalette();
        return;
      }
      systemMessage(`Unknown command: /${slash.name}`);
      return;
    }
    if (composer) composer.value = "";
    closePalette();
    transcript.add("user", text);
    const reply = transcript.add("agent", "");
    const host = getHost();
    if (!host.sendTurn) {
      reply.text = "The agent isn't connected yet in this build. You can still use Tools and Settings, or try /demo-plan to preview how plans look.";
      reply.done = true;
      transcript.applyEvent(reply.id, { type: "done" });
      return;
    }
    controller = new AbortController();
    setBusy(true);
    startLive(brainstorm ? "Thinking (tools off)…" : "Sending to the agent…");
    const emit = (ev) => {
      if (brainstorm && ev?.type === "plan") return; // tools off: no changes can be proposed
      updateLive(ev);
      transcript.applyEvent(reply.id, ev);
    };
    try {
      await host.sendTurn({
        text,
        brainstorm,
        engine: currentEngine(),
        model: $("agentModelSelect")?.value || "",
        goal,
        keepContext,
        readOnly,
        rules: rules.filter((r) => r.active).map((r) => r.id),
        context: getContext(),
        forceNewSession,
        signal: controller.signal,
        emit,
      });
      forceNewSession = false;
    } catch (err) {
      if (err?.name === "AbortError" || controller?.signal.aborted) transcript.applyEvent(reply.id, { type: "token", text: reply.text ? "\n\n[Stopped]" : "[Stopped]" });
      else transcript.applyEvent(reply.id, { type: "token", text: `${reply.text ? "\n\n" : ""}${err?.message || String(err)}` });
    } finally {
      transcript.applyEvent(reply.id, { type: "done" });
      const took = live ? formatElapsed(Date.now() - live.started) : "";
      stopLive();
      controller = null;
      setBusy(false);
      setAgentStatus(
        queue.length
          ? ""
          : `${took ? `Done in ${took}. ` : ""}${brainstorm ? "Tools off: the agent can only talk and can't read or change files." : "Turns are recorded to the vault session file."}`,
      );
      drainQueue();
    }
  }

  function stop() {
    controller?.abort();
  }

  // ---------- Wiring ----------

  function wire() {
    if (wired) return;
    wired = true;
    wireTabs();
    transcript.subscribe(renderTranscript);
    $("agentEngineSelect")?.addEventListener("change", onEngineChosen);
    $("agentModelSelect")?.addEventListener("change", onModelChosen);
    $("agentBrainstormToggle")?.addEventListener("change", (e) => setBrainstorm(e.target.checked));
    $("agentAccessSelect")?.addEventListener("change", (e) => {
      setAccess(e.target.value);
      systemMessage(
        e.target.value === "talk"
          ? "Just talk: tools are off."
          : e.target.value === "read"
            ? "Read only: the agent can look things up but can't change anything."
            : "Edit: the agent can propose changes; nothing is applied until you confirm.",
      );
    });
    const keepBox = $("agentKeepContextToggle");
    if (keepBox) {
      keepBox.checked = keepContext;
      keepBox.addEventListener("change", (e) => setKeepContext(e.target.checked));
    }
    $("agentGoalChip")?.addEventListener("click", () => {
      const composer = $("agentComposer");
      if (!composer) return;
      composer.value = goal ? `/goal ${goal}` : "/goal ";
      composer.focus();
      updatePalette();
    });
    $("agentSendBtn")?.addEventListener("click", () => send());
    $("agentStopBtn")?.addEventListener("click", () => {
      queue.length = 0;
      renderQueue();
      stop();
    });
    const composer = $("agentComposer");
    composer?.addEventListener("input", updatePalette);
    composer?.addEventListener("blur", () => setTimeout(closePalette, 120));
    composer?.addEventListener("keydown", (e) => {
      if (palette.items.length) {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          const n = palette.items.length;
          palette.index = (palette.index + (e.key === "ArrowDown" ? 1 : n - 1)) % n;
          renderPalette();
          return;
        }
        if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
          e.preventDefault();
          pickCommand(palette.index);
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          closePalette();
          return;
        }
      }
      if (e.key === "Escape" && controller) {
        e.preventDefault();
        e.stopPropagation();
        stop();
        return;
      }
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        send();
      }
    });
    // Engine/model changes made in Settings (or by aiPanel) show up here.
    for (const id of ["aiEngineSelect", ...Object.values(MODEL_SOURCES)]) {
      $(id)?.addEventListener("change", () => {
        if (tab === "agent") refreshEngineRow();
      });
    }
    renderChips();
    renderTranscript();
  }

  wire();

  return {
    setTab,
    getTab: () => tab,
    /** aiPanel calls this each time the main view (with tabs) is shown. */
    onMainShown(opts = {}) {
      setTab(opts.tab || "agent");
      if ((opts.tab || "agent") === "agent") warmUp();
    },
    toggleSettings() {
      setTab(tab === "settings" ? "agent" : "settings");
    },
    onClose() {
      closePalette(); // a running turn keeps going; reopen the tab to see it
      warmState = "idle"; // the model unloads itself after a quiet spell; warm it again on reopen
      paintWarmDot();
    },
    send,
    stop,
    refresh() {
      refreshEngineRow();
      return refreshRules();
    },
    setBrainstorm,
    isBrainstorm: () => brainstorm,
    setGoal(text) {
      goal = String(text || "").trim();
      renderChips();
    },
    getGoal: () => goal,
    isBusy: () => Boolean(controller),
    transcript,
  };
}
