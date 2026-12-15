import { getRuntimeConfig, setRuntimeConfig } from "./core/runtimeConfig.js";
import { isAbortError, legacyAiMigration, preferredEngine, requireConsent, runAiAction, sendsTextOnline } from "./core/ai.js";
import { claudeAvailability, claudeUnavailableText, makeClaudeEngine } from "./core/aiEngines/claude.js";
import {
  DEFAULT_OLLAMA_URL,
  detectOllama,
  isOllamaInstalled,
  normalizeOllamaUrl,
  pickOllamaModel,
  pullOllamaModel,
} from "./core/aiEngines/ollama.js";
import { ONLINE_PROVIDERS, getOnlineProvider, hasOnlineKey, testOnlineKey } from "./core/aiEngines/online.js";
import { desktopAiApi } from "./core/aiEngines/transport.js";
import { createAgentPanel } from "./agent/agentPanel.js";
import { wireElectronAgentHost } from "./agent/electronAgentHost.js";
import { getDeviceProfile, isTabletLike, recommendEngine, recommendOllamaModel } from "./core/aiRecommend.js";
import { mountAskProgress } from "./core/askProgress.js";

const FALLBACK_OLLAMA_MODEL = "qwen3:4b";

/**
 * AI Tools panel: first-use setup, engine settings, and running actions with live output.
 * @param {object} deps
 * @param {(id: string) => HTMLElement|null} deps.$
 * @param {(kind: string, run: Function) => Promise<any>} deps.runTask
 * @param {(msg: string) => void} deps.status
 * @param {(scope: string) => { text: string, pages: Array<{page:number,text:string}>|null }} deps.getScopeContent
 * @param {() => string} deps.getLiveSelection
 * @param {() => string} deps.getDocumentKey
 * @param {(url: string) => void} deps.openExternal
 * @param {() => void} [deps.closeStudy] close Study when AI opens (mutual exclusion)
 * @param {(open: boolean) => void} [deps.onToggle]
 * @param {object|null} [deps.builtin] downloadable model provider (Phase 2)
 */
export function createAiPanel(deps) {
  const { $, runTask, status, getScopeContent, getLiveSelection, getDocumentKey, openExternal } = deps;
  const builtin = deps.builtin || null;
  let selectionStash = "";
  let controller = null;
  let ollamaInfo = null;
  let lastRecommendation = null;
  let lastQuestions = null;
  let isOpen = false;
  const confirmedOnlineDocs = new Set();
  wireElectronAgentHost({
    getContext: () => (typeof deps.getAgentContext === "function" ? deps.getAgentContext() : {}),
  });
  const agent = createAgentPanel({
    $,
    status,
    getHost: deps.getAgentHost,
    getContext: () => (typeof deps.getAgentContext === "function" ? deps.getAgentContext() : {}),
  });

  const cfg = () => getRuntimeConfig();
  const save = (patch) => setRuntimeConfig(patch);
  const show = (id, visible) => {
    const el = $(id);
    if (el) el.hidden = !visible;
  };
  const setText = (id, text) => {
    const el = $(id);
    if (el) el.textContent = text;
  };

  function migrateLegacy() {
    const patch = legacyAiMigration(cfg());
    if (patch) save(patch);
  }

  function engineSummary(c = cfg()) {
    const engine = preferredEngine({ engine: c.aiEngine, config: c });
    if (engine === "online") {
      const provider = getOnlineProvider(c.aiOnlineProvider || (c.aiApiUrl ? "custom" : "gemini"));
      return { engine, text: `Online AI: ${provider.label}`, online: true, company: provider.company };
    }
    if (engine === "claude") {
      return { engine, text: `Claude${c.aiClaudeModel ? ` · ${c.aiClaudeModel}` : ""} (Claude Code)`, online: true, company: "Anthropic" };
    }
    if (engine === "ollama") {
      const model = c.aiOllamaModel || ollamaInfo?.model || "";
      return { engine, text: `Ollama (on this computer)${model ? ` · ${model}` : ""}` };
    }
    if (engine === "builtin") {
      const label = builtin?.modelLabel?.(c.aiBuiltinModel) || "Built-in model";
      return { engine, text: `${label} (on this device)` };
    }
    if (engine === "auto") return { engine, text: "Auto (best private option on this device)" };
    return { engine, text: "Quick (no download)" };
  }

  function renderUsing() {
    const c = cfg();
    const summary = engineSummary(c);
    setText("aiUsingLine", `Using: ${summary.text}`);
    const badge = $("aiSendsBadge");
    if (badge) {
      badge.hidden = !summary.online;
      badge.textContent = summary.online ? `Sends text to ${summary.company}` : "";
    }
    const tag = $("aiEngineTag");
    if (tag) {
      tag.className = `aiStatusLabel ${summary.online ? "online" : "local"}`;
      tag.textContent = summary.online ? "Online" : "On this device";
    }
    const dot = $("aiPanel")?.querySelector(".aiStatusDot");
    if (dot) {
      dot.classList.toggle("is-online", summary.online);
      dot.classList.toggle("is-local", !summary.online);
    }
    show("aiConsentRow", !c.aiConsent);
    if (!controller && !$("aiOutput")?.value) setText("aiEngineMsg", "Ready.");
    if ($("aiEngineSelect")) $("aiEngineSelect").value = summary.engine;
    renderSettingsVisibility(summary.engine);
  }

  function renderSettingsVisibility(engine) {
    show("aiOllamaFields", engine === "auto" || engine === "ollama");
    show("aiBuiltinFields", Boolean(builtin) && (engine === "auto" || engine === "builtin"));
    show("aiClaudeFields", engine === "claude");
    const onlineFields = $("aiOnlineFields");
    if (onlineFields && onlineFields.parentElement?.id === "aiSettingsOnlineSlot") {
      onlineFields.hidden = engine !== "online";
    }
  }

  function placeOnlineFields(where) {
    const fields = $("aiOnlineFields");
    const slot = $(where === "setup" ? "aiSetupOnlineSlot" : "aiSettingsOnlineSlot");
    if (fields && slot && fields.parentElement !== slot) slot.appendChild(fields);
  }

  // ---------- Ollama ----------

  let deviceProfile = null;
  const loadDeviceProfile = () => (deviceProfile ||= getDeviceProfile().catch(() => ({ tablet: isTabletLike() })));

  async function refreshOllama({ quiet = false } = {}) {
    const c = cfg();
    const baseUrl = normalizeOllamaUrl(c.aiOllamaUrl);
    if (!quiet) setText("aiOllamaStatus", "Checking for Ollama…");
    const [found, installed, profile] = await Promise.all([detectOllama({ baseUrl }), isOllamaInstalled(), loadDeviceProfile()]);
    const model = found.reachable ? pickOllamaModel(found.models, c.aiOllamaModel) : "";
    ollamaInfo = { ...found, installed: installed || found.reachable, model, recommended: recommendOllamaModel(profile) };
    renderOllama();
    return ollamaInfo;
  }

  const hasModel = (models, name) => (models || []).some((m) => m.name === name || m.name === `${name}:latest`);

  function renderOllama() {
    const c = cfg();
    const info = ollamaInfo;
    const select = $("aiOllamaModelSelect");
    if (select) {
      const current = c.aiOllamaModel || "";
      select.innerHTML = "";
      const auto = document.createElement("option");
      auto.value = "";
      auto.textContent = info?.model ? `Best available (${info.model})` : "Best available";
      select.appendChild(auto);
      for (const m of info?.models || []) {
        const opt = document.createElement("option");
        opt.value = m.name;
        opt.textContent = m.size ? `${m.name} (${(m.size / 2 ** 30).toFixed(1)} GB)` : m.name;
        select.appendChild(opt);
      }
      select.value = [...select.options].some((o) => o.value === current) ? current : "";
    }
    if ($("aiOllamaContextSelect")) $("aiOllamaContextSelect").value = String(c.aiOllamaContext || 4096);
    if ($("aiOllamaAutoStart")) $("aiOllamaAutoStart").checked = c.aiOllamaAutoStart !== false;
    if ($("aiOllamaUrlInput")) $("aiOllamaUrlInput").value = c.aiOllamaUrl || "";
    let line = "Not checked yet.";
    if (info?.reachable) {
      line = info.models.length
        ? `Ollama is running with ${info.models.length} model${info.models.length === 1 ? "" : "s"}.`
        : "Ollama is running but has no models yet.";
    } else if (info?.installed) {
      line = c.aiOllamaAutoStart !== false
        ? "Ollama is installed. It starts automatically when you use AI."
        : "Ollama is installed but not running.";
    } else if (info) {
      line = "Ollama isn't installed on this computer.";
    }
    setText("aiOllamaStatus", line);
    const rec = info?.recommended;
    const offerPull = Boolean(info?.reachable && rec && !hasModel(info.models, rec.model));
    if (offerPull) {
      setText("aiOllamaRecText", `Recommended for this PC: ${rec.model} (about ${rec.sizeGB} GB download, ${rec.reason}).`);
      const btn = $("aiOllamaPullBtn");
      if (btn && !btn.disabled) btn.textContent = `Install ${rec.model}`;
    }
    show("aiOllamaPullRow", offerPull || Boolean($("aiOllamaPullBtn")?.disabled));
    show("aiOllamaHelp", !info?.installed);
    agent.refresh?.();
  }

  async function pullSuggestedModel() {
    const c = cfg();
    const model = ollamaInfo?.recommended?.model || FALLBACK_OLLAMA_MODEL;
    const bar = $("aiOllamaPullProgress");
    const btn = $("aiOllamaPullBtn");
    if (btn) btn.disabled = true;
    if (bar) {
      bar.hidden = false;
      bar.value = 0;
    }
    try {
      await pullOllamaModel({
        baseUrl: normalizeOllamaUrl(c.aiOllamaUrl),
        model,
        onProgress: (p) => {
          if (p.total && bar) bar.value = Math.round((100 * (p.completed || 0)) / p.total);
          setText("aiOllamaPullMsg", p.total ? `${p.status} ${bar?.value ?? 0}%` : p.status);
        },
      });
      save({ aiOllamaModel: model });
      setText("aiOllamaPullMsg", `${model} is ready and selected.`);
      await refreshOllama({ quiet: true });
      renderUsing();
    } catch (err) {
      setText("aiOllamaPullMsg", err?.message || String(err));
    } finally {
      if (btn) btn.disabled = false;
      if (bar) bar.hidden = true;
    }
  }

  async function testOllamaAddress() {
    const raw = ($("aiOllamaUrlInput")?.value || "").trim();
    const url = raw ? normalizeOllamaUrl(raw) : "";
    setText("aiOllamaTestMsg", "Connecting…");
    const found = await detectOllama({ baseUrl: url || DEFAULT_OLLAMA_URL, timeoutMs: 4000 });
    if (!found.reachable) {
      setText("aiOllamaTestMsg", `Couldn't reach Ollama at ${url || DEFAULT_OLLAMA_URL}. ${found.error || ""}`.trim());
      return;
    }
    save({ aiOllamaUrl: url });
    setText("aiOllamaTestMsg", `Connected: ${found.models.length} model${found.models.length === 1 ? "" : "s"} available.`);
    await refreshOllama({ quiet: true });
  }

  // ---------- Online ----------

  async function renderOnline() {
    const c = cfg();
    const providerId = $("aiOnlineProviderSelect")?.value || c.aiOnlineProvider || "gemini";
    const provider = getOnlineProvider(providerId);
    if ($("aiOnlineProviderSelect")) $("aiOnlineProviderSelect").value = provider.id;
    const getKey = $("aiGetKeyBtn");
    if (getKey) {
      getKey.hidden = !provider.keyUrl;
      getKey.textContent = provider.id === "gemini" ? "Get a free key" : "Get a key";
    }
    setText("aiOnlineWarning", provider.freeTierWarning || `Your document's text is sent to ${provider.company}.`);
    show("aiOnlineUrlRow", provider.id === "custom");
    if ($("aiOnlineUrlInput")) $("aiOnlineUrlInput").value = c.aiApiUrl || "";
    const modelInput = $("aiOnlineModelInput");
    if (modelInput) {
      modelInput.placeholder = provider.defaultModel;
      modelInput.value = c.aiOnlineProvider === provider.id ? c.aiOnlineModel || "" : "";
    }
    if ($("aiOnlineKeyInput")) {
      $("aiOnlineKeyInput").value = "";
      $("aiOnlineKeyInput").placeholder = provider.keyHint || "Paste your key";
    }
    const has = await hasOnlineKey(provider.id, { ...c, aiApiUrl: provider.id === "custom" ? c.aiApiUrl : "" });
    setText("aiOnlineKeyState", has ? "Key saved." : "No key saved.");
  }

  async function saveOnline({ quiet = false } = {}) {
    const providerId = $("aiOnlineProviderSelect")?.value || "gemini";
    const key = ($("aiOnlineKeyInput")?.value || "").trim();
    const patch = {
      aiOnlineProvider: providerId,
      aiOnlineModel: ($("aiOnlineModelInput")?.value || "").trim(),
    };
    if (providerId === "custom") {
      patch.aiApiUrl = ($("aiOnlineUrlInput")?.value || "").trim();
      if ($("cfgAiApiUrl")) $("cfgAiApiUrl").value = patch.aiApiUrl;
    }
    if (key) {
      const api = desktopAiApi();
      if (api?.aiKeySet) {
        await api.aiKeySet(providerId, key);
      } else {
        patch.aiApiKeys = { ...cfg().aiApiKeys, [providerId]: key };
      }
    }
    save(patch);
    await renderOnline();
    if (!quiet) setText("aiOnlineTestMsg", "Saved.");
    return providerId;
  }

  async function clearOnlineKey() {
    const providerId = $("aiOnlineProviderSelect")?.value || "gemini";
    const api = desktopAiApi();
    if (api?.aiKeyClear) await api.aiKeyClear(providerId);
    const keys = { ...cfg().aiApiKeys };
    delete keys[providerId];
    save({ aiApiKeys: keys });
    await renderOnline();
    setText("aiOnlineTestMsg", "Key removed.");
  }

  async function testKey() {
    const btn = $("aiTestKeyBtn");
    if (btn) btn.disabled = true;
    setText("aiOnlineTestMsg", "Testing…");
    try {
      const providerId = await saveOnline({ quiet: true });
      const c = cfg();
      const result = await testOnlineKey({ providerId, model: c.aiOnlineModel, config: c });
      setText("aiOnlineTestMsg", result.message);
      return result.ok;
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // ---------- Built-in model (Phase 2) ----------

  async function renderBuiltin() {
    if (!builtin) return;
    const c = cfg();
    const select = $("aiBuiltinModelSelect");
    if (select) select.value = c.aiBuiltinModel || "smart";
    const modelId = select?.value || "smart";
    const st = await builtin.status({ ...c, aiBuiltinModel: modelId }).catch(() => ({}));
    const busy = builtin.isDownloading?.(modelId);
    show("aiBuiltinDownloadBtn", !st.downloaded && !busy);
    show("aiBuiltinCancelBtn", Boolean(busy));
    show("aiBuiltinDeleteBtn", Boolean(st.downloaded));
    if (!busy) {
      show("aiBuiltinProgress", false);
      setText("aiBuiltinStatus", st.downloaded ? "Downloaded. Works offline." : st.message || "Not downloaded.");
    }
  }

  async function downloadBuiltin(modelId) {
    if (!builtin) return;
    save({ aiBuiltinModel: modelId });
    const bar = $("aiBuiltinProgress");
    show("aiBuiltinDownloadBtn", false);
    show("aiBuiltinCancelBtn", true);
    if (bar) {
      bar.hidden = false;
      bar.value = 0;
    }
    setText("aiBuiltinStatus", "Checking free space…");
    try {
      await builtin.download(modelId, {
        onProgress: (p) => {
          if (bar && p.total) bar.value = Math.round((100 * p.loaded) / p.total);
          const mb = (n) => Math.round((n || 0) / 2 ** 20);
          setText("aiBuiltinStatus", p.total ? `Downloading… ${mb(p.loaded)} of ${mb(p.total)} MB` : "Downloading…");
        },
      });
      setText("aiBuiltinStatus", "Downloaded. Works offline.");
      status("Built-in AI model downloaded.");
    } catch (err) {
      setText("aiBuiltinStatus", isAbortError(err) ? "Download cancelled." : err?.message || String(err));
    } finally {
      await renderBuiltin();
    }
  }

  // ---------- Claude (Claude Code) ----------

  async function renderClaude({ refresh = false } = {}) {
    const select = $("aiClaudeModelSelect");
    if (select) select.value = cfg().aiClaudeModel || "";
    const state = await claudeAvailability({ refresh });
    const opt = $("aiEngineSelect")?.querySelector('option[value="claude"]');
    if (opt) {
      opt.hidden = !state.available;
      opt.disabled = !state.available;
    }
    show("aiChoiceClaude", state.available);
    if (!state.available && cfg().aiEngine === "claude" && state.reason !== "unknown") {
      save({ aiEngine: "auto" });
      renderUsing();
      setText("aiEngineMsg", `${claudeUnavailableText(state.reason)} AI Tools is back on Auto; connect Claude Desktop in AI Access to use Claude again.`);
    }
    setText(
      "aiClaudeStatus",
      state.available
        ? `Claude Desktop is connected and Claude Code ${state.version || ""} is installed. If answers fail, open a terminal, run claude, and sign in.`.replace(/\s+/g, " ")
        : claudeUnavailableText(state.reason),
    );
    return state;
  }

  async function signInClaude() {
    const api = window.electronAPI;
    if (!api?.agentClaudeSignIn) return setText("aiClaudeStatus", "Open a terminal and run: claude auth login");
    const btn = $("aiClaudeSignInBtn");
    if (btn) btn.disabled = true;
    const res = await api.agentClaudeSignIn().catch((e) => ({ ok: false, error: e?.message || String(e) }));
    setText("aiClaudeStatus", res?.ok ? `${res.message} Then press Test.` : res?.error || "Couldn't open the sign-in window.");
    if (btn) btn.disabled = false;
  }

  async function testClaude() {
    const btn = $("aiClaudeTestBtn");
    if (btn) btn.disabled = true;
    setText("aiClaudeStatus", "Asking Claude…");
    try {
      const reply = await makeClaudeEngine({ model: cfg().aiClaudeModel || "" }).chat({ system: "Answer in one word.", user: "Reply with the single word OK." });
      setText("aiClaudeStatus", `Claude answered: ${String(reply).trim().slice(0, 60)}`);
    } catch (e) {
      setText("aiClaudeStatus", `${e?.message || String(e)}`);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // ---------- Setup screen ----------

  async function showSetup({ fromChange = false } = {}) {
    show("aiSetupView", true);
    show("aiMainView", false);
    show("aiSetupCancelBtn", fromChange || cfg().aiSetupDone);
    setText("aiSetupHint", "Checking what this device can run…");
    const tablet = isTabletLike();
    const list = $("aiSetupChoices");
    const onlineChoice = $("aiChoiceOnline");
    if (list && onlineChoice) {
      if (tablet) list.prepend(onlineChoice);
      else list.appendChild(onlineChoice);
    }
    setText("aiChoiceOnlineTitle", tablet ? "Best answers (sends text online)" : "Online AI");
    placeOnlineFields("setup");
    show("aiOnlineFields", false);
    await renderOnline();

    const [info, profile, claude] = await Promise.all([
      refreshOllama({ quiet: true }).catch(() => null),
      loadDeviceProfile(),
      renderClaude().catch(() => ({ available: false })),
    ]);
    const ollamaAvailable = Boolean(info?.installed || info?.reachable);
    show("aiChoiceOllama", ollamaAvailable);
    show("aiChoiceClaude", Boolean(claude?.available));
    if (info?.reachable && !info.models.length) {
      const rec = info.recommended;
      setText(
        "aiChoiceOllamaHint",
        rec
          ? `Installed, but no models yet. You can download ${rec.model} (about ${rec.sizeGB} GB, ${rec.reason}) from AI settings.`
          : "Installed, but no models yet. This PC has under 8 GB of memory, so the built-in AI is the better fit.",
      );
    }
    const rec = recommendEngine({ ollamaAvailable, builtinAvailable: Boolean(builtin), profile });
    lastRecommendation = rec;
    show("aiChoiceSmart", rec.showSmart);
    show("aiChoiceSmarter", rec.showSmarter);
    for (const label of list?.querySelectorAll(".aiChoice") || []) {
      label.querySelector(".recommended")?.remove();
      const input = label.querySelector("input");
      if (input?.value === rec.recommended) {
        const tag = document.createElement("span");
        tag.className = "recommended";
        tag.textContent = rec.recommended === "online" ? "Recommended for this tablet" : "Recommended";
        label.querySelector("b")?.after(tag);
      }
    }
    const current = cfg();
    const wanted = current.aiSetupDone ? setupValueFor(current) : rec.preselect;
    const radio = list?.querySelector(`input[value="${wanted}"]`) || list?.querySelector(`input[value="${rec.preselect}"]`);
    if (radio && !radio.closest(".aiChoice")?.hidden) radio.checked = true;
    onSetupChoiceChanged();
    setText(
      "aiSetupHint",
      ollamaAvailable
        ? "Ollama gives the best private answers on this computer."
        : rec.weakTablet
          ? "This tablet is too slow for a built-in model. Online AI gives the best answers, but sends text to a company."
          : "",
    );
  }

  function setupValueFor(c) {
    const engine = preferredEngine({ engine: c.aiEngine, config: c });
    if (engine === "builtin") return `builtin-${c.aiBuiltinModel || "smart"}`;
    if (engine === "auto") return "ollama";
    return engine;
  }

  function selectedSetupValue() {
    return $("aiSetupChoices")?.querySelector("input:checked")?.value || "basic";
  }

  function onSetupChoiceChanged() {
    const value = selectedSetupValue();
    show("aiOnlineFields", value === "online");
  }

  async function finishSetup() {
    const value = selectedSetupValue();
    const btn = $("aiSetupContinueBtn");
    if (value === "online") {
      const provider = getOnlineProvider($("aiOnlineProviderSelect")?.value || "gemini");
      await saveOnline({ quiet: true });
      const c = cfg();
      if (!(await hasOnlineKey(provider.id, c))) {
        setText("aiOnlineTestMsg", provider.id === "custom" ? "Enter the endpoint URL first." : "Paste your key first.");
        return;
      }
      if (btn) btn.disabled = true;
      const test = await testOnlineKey({ providerId: provider.id, model: c.aiOnlineModel, config: c }).finally(() => {
        if (btn) btn.disabled = false;
      });
      setText("aiOnlineTestMsg", test.message);
      if (!test.ok) return;
      save({ aiEngine: "online", aiOnlineAllowed: true, aiSetupDone: true, aiConsent: true });
    } else if (value.startsWith("builtin-")) {
      const modelId = value.slice("builtin-".length);
      save({ aiEngine: "builtin", aiBuiltinModel: modelId, aiSetupDone: true, aiConsent: true });
      const st = await builtin?.status(cfg()).catch(() => ({}));
      if (builtin && !st?.downloaded) {
        downloadBuiltin(modelId);
        status("Downloading the built-in AI model in the background. Quick answers are used until it finishes.");
      }
    } else if (value === "ollama") {
      save({ aiEngine: "ollama", aiSetupDone: true, aiConsent: true });
    } else if (value === "claude") {
      save({ aiEngine: "claude", aiSetupDone: true, aiConsent: true });
    } else {
      save({ aiEngine: "basic", aiSetupDone: true, aiConsent: true });
    }
    showMain();
  }

  function showMain({ tab } = {}) {
    placeOnlineFields("settings");
    show("aiSetupView", false);
    show("aiMainView", true);
    agent.onMainShown({ tab });
    renderUsing();
    renderOnline().catch(() => {});
    renderBuiltin().catch(() => {});
    renderClaude().catch(() => {});
    if (!ollamaInfo) refreshOllama({ quiet: true }).then(renderUsing).catch(() => {});
    else renderOllama();
  }

  // ---------- Running actions ----------

  function setBusy(busy) {
    for (const btn of document.querySelectorAll("#aiPanel .aiActionBtn")) btn.disabled = busy;
    show("aiStopBtn", busy);
  }

  function writeOutput(text) {
    const out = $("aiOutput");
    if (!out) return;
    out.value = text;
    out.scrollTop = out.scrollHeight;
    show("aiResultPane", Boolean(text) || Boolean(controller));
  }

  function openSide() {
    deps.closeStudy?.();
    const panel = $("aiPanel");
    if (!panel) return;
    isOpen = true;
    panel.hidden = false;
    document.body.classList.add("ai-open");
    deps.onToggle?.(true);
    panel.focus({ preventScroll: true });
  }

  function closeSide() {
    if (!isOpen) return;
    isOpen = false;
    const panel = $("aiPanel");
    if (panel) panel.hidden = true;
    document.body.classList.remove("ai-open");
    deps.onToggle?.(false);
    selectionStash = "";
    agent.onClose();
  }

  function engineLine(result) {
    const parts = [`Engine: ${result.engineLabel || "Quick (offline)"}`];
    if (result.empty) parts.push("no usable text");
    let line = parts.join(" · ");
    if (result.note) line += `. ${result.note}`;
    return line;
  }

  /** `what` names the text being sent; `docKey` remembers the answer (default: the open document). */
  async function confirmOnlineSend(c, { what = "this document's text", docKey = "" } = {}) {
    const doc = docKey || getDocumentKey() || "untitled";
    if (preferredEngine({ engine: c.aiEngine, config: c }) === "claude") {
      const key = `claude:${doc}`;
      if (confirmedOnlineDocs.has(key)) return true;
      const ok = window.confirm(`Send ${what} to Anthropic through your Claude account (Claude Code)?`);
      if (ok) confirmedOnlineDocs.add(key);
      return ok;
    }
    const provider = getOnlineProvider(c.aiOnlineProvider || (c.aiApiUrl ? "custom" : "gemini"));
    const key = `${provider.id}:${doc}`;
    if (confirmedOnlineDocs.has(key)) return true;
    const ok = window.confirm(`Send ${what} to ${provider.company}?${provider.freeTierWarning ? `\n\n${provider.freeTierWarning}` : ""}`);
    if (ok) confirmedOnlineDocs.add(key);
    return ok;
  }

  async function run(action) {
    if (controller) return;
    const c = cfg();
    const consentBox = $("aiConsent");
    requireConsent(c.aiConsent || consentBox?.checked);
    if (!c.aiConsent && consentBox?.checked) save({ aiConsent: true });

    const scope = $("aiScope")?.value || "document";
    let { text, pages } = getScopeContent(scope === "selection" ? "selection" : scope, selectionStash);
    if (action === "explain" || action === "translate") {
      const selected = getLiveSelection() || selectionStash;
      if (selected) {
        text = selected;
        pages = null;
      }
    }
    if (["summarize", "ask", "explain", "questions"].includes(action) && !text) {
      writeOutput("No text available for this scope. Open a text PDF, run OCR, or select text.");
      setText("aiEngineMsg", "Engine: none · no usable text");
      return;
    }
    const question = ($("aiQuestionInput")?.value || "").trim();
    if (action === "ask" && !question) {
      writeOutput("Type a question, then click Ask.");
      return;
    }
    const pref = preferredEngine({ engine: c.aiEngine, config: c });
    if (sendsTextOnline(pref) && !(await confirmOnlineSend(c))) {
      setText("aiEngineMsg", "Cancelled: nothing was sent.");
      return;
    }

    controller = new AbortController();
    setBusy(true);
    lastQuestions = null;
    show("aiStudyTheseBtn", false);
    show("aiResultPane", true);
    writeOutput("");
    setText("aiEngineMsg", "Starting…");
    status("Running AI…");
    if (action === "questions") $("aiQuestionsDetails")?.setAttribute("open", "");
    if (action === "ask") $("aiAskDetails")?.setAttribute("open", "");
    const askProgHost = $("aiAskProgress");
    const askProg = action === "ask" ? mountAskProgress(askProgHost) : null;
    if (askProgHost) askProgHost.hidden = action !== "ask";
    askProg?.reset();
    askProg?.setCancel(() => controller?.abort());
    let streamed = "";
    let dismissed = false;
    const onDismiss = () => {
      dismissed = true;
    };
    const backBtn = $("aiResultBackBtn");
    backBtn?.addEventListener("click", onDismiss, { once: true });
    try {
      const questionCtx = action === "questions" && deps.questionContext ? await deps.questionContext(text).catch(() => null) : null;
      const result = await runTask(`ai-${action}`, async (update, taskSignal) => {
        if (taskSignal) {
          const onAbort = () => controller?.abort();
          if (taskSignal.aborted) controller?.abort();
          else taskSignal.addEventListener("abort", onAbort, { once: true });
        }
        update({ progress: 10, message: "Starting AI…" });
        // S5 context-aware Ask: vault retrieve + quote-checked citations when possible.
        if (action === "ask") {
          try {
            const { askWithSearch } = await import("./core/askSearch.js");
            const { vaultRetrieve } = await import("./study/librarian/indexBridge.js");
            const { resolveEngine, describeEngine } = await import("./core/ai.js");
            const resolved = await resolveEngine(pref, c, undefined, (p) => setText("aiEngineMsg", p.message));
            if (resolved.engine) {
              const askResult = await askWithSearch({
                question,
                engine: resolved.engine,
                pages,
                signal: controller.signal,
                onStep: (s) => {
                  const msg = s.detail ? `${s.step}: ${s.detail}` : s.step;
                  setText("aiEngineMsg", msg);
                  askProg?.step(s);
                  update({ message: msg });
                },
                onToken: (_delta, full) => {
                  if (!streamed) setText("aiEngineMsg", "Writing…");
                  streamed = full;
                  writeOutput(full);
                },
                search: async (q) => {
                  const pack = await vaultRetrieve(q, { mode: "evidence", limit: 8, aiFacing: true });
                  return pack.blocks || [];
                },
              });
              const cites = (askResult.citations || [])
                .map((c) => (c.page ? `p. ${c.page}` : c.id))
                .filter(Boolean);
              const suffix = cites.length ? `\n\nSources: ${cites.join(", ")}` : "";
              return {
                text: `${askResult.answer || ""}${suffix}`.trim(),
                engine: resolved.engine.id,
                engineLabel: describeEngine(resolved.engine),
                empty: !askResult.answer,
                ask: askResult,
              };
            }
          } catch {
            /* fall through to classic ask */
          }
        }
        return runAiAction({
          action,
          text,
          pages,
          question,
          engine: pref,
          targetLang: $("aiTargetLang")?.value || "es",
          order: Number($("aiQuestionOrder")?.value || 1),
          count: Number($("aiQuestionCount")?.value || 5),
          types: $("aiQuestionTypes")?.value || "mixed",
          relatedNotes: questionCtx?.relatedNotes || [],
          config: c,
          signal: controller.signal,
          onProgress: (p) => {
            setText("aiEngineMsg", p.message);
            const pct = p.total ? 10 + Math.round((80 * (p.step || 0)) / p.total) : undefined;
            update({ message: p.message, ...(pct != null ? { progress: pct } : {}) });
          },
          onToken: (_delta, full) => {
            if (!streamed) setText("aiEngineMsg", "Writing…");
            streamed = full;
            writeOutput(full);
          },
        });
      });
      writeOutput(result.text || "");
      setText("aiEngineMsg", engineLine(result));
      if (action === "questions" && result.questions?.length) {
        lastQuestions = result;
        show("aiStudyTheseBtn", true);
        await deps.onQuestions?.(result, questionCtx);
      }
      status(result.empty ? "AI finished (no usable text)." : "AI finished.");
    } catch (err) {
      if (isAbortError(err)) {
        if (!dismissed) {
          setText("aiEngineMsg", "Stopped.");
          status("AI stopped.");
          if (streamed) writeOutput(`${streamed}\n\n[Stopped]`);
        }
      } else {
        throw err;
      }
    } finally {
      backBtn?.removeEventListener("click", onDismiss);
      askProg?.setCancel(null);
      controller = null;
      setBusy(false);
    }
  }

  function stop() {
    controller?.abort();
  }

  // ---------- Wiring ----------

  let settingsRerunHandler = null;

  function mountSettings(host, { onRerunSetup } = {}) {
    migrateLegacy();
    placeOnlineFields("settings");
    const el = $("aiSettings");
    if (el && host) {
      el.open = true;
      el.classList.add("stEmbeddedAi");
      host.replaceChildren(el);
      settingsRerunHandler = onRerunSetup || null;
    }
    renderUsing();
    renderOnline().catch(() => {});
    renderBuiltin().catch(() => {});
    renderClaude().catch(() => {});
    if (!ollamaInfo) refreshOllama({ quiet: true }).then(renderUsing).catch(() => {});
  }

  function unmountSettings() {
    settingsRerunHandler = null;
    const el = $("aiSettings");
    const tab = $("aiTabSettings");
    if (el && tab && el.parentElement !== tab) {
      el.classList.remove("stEmbeddedAi");
      tab.replaceChildren(el);
    }
  }

  function wire() {
    $("aiStopBtn")?.addEventListener("click", stop);
    $("aiResultBackBtn")?.addEventListener("click", () => {
      stop();
      writeOutput("");
      setText("aiEngineMsg", "Ready.");
      show("aiStudyTheseBtn", false);
      show("aiResultPane", false);
    });
    $("aiChangeEngineBtn")?.addEventListener("click", () => showSetup({ fromChange: true }));
    $("aiRerunSetupBtn")?.addEventListener("click", () => {
      if (settingsRerunHandler) settingsRerunHandler();
      else showSetup({ fromChange: true });
    });
    $("aiSetupContinueBtn")?.addEventListener("click", () => finishSetup().catch((e) => status(e?.message || String(e))));
    $("aiSetupCancelBtn")?.addEventListener("click", () => showMain());
    $("aiSetupChoices")?.addEventListener("change", onSetupChoiceChanged);

    $("aiEngineSelect")?.addEventListener("change", (e) => {
      const engine = e.target.value;
      save({ aiEngine: engine, ...(engine === "online" ? { aiOnlineAllowed: true } : {}) });
      renderUsing();
      if (engine === "builtin") renderBuiltin();
      if (engine === "claude") renderClaude({ refresh: true });
    });
    $("aiClaudeModelSelect")?.addEventListener("change", (e) => {
      save({ aiClaudeModel: e.target.value });
      renderUsing();
    });
    $("aiClaudeTestBtn")?.addEventListener("click", testClaude);
    $("aiClaudeSignInBtn")?.addEventListener("click", signInClaude);

    $("aiOllamaRefreshBtn")?.addEventListener("click", () => refreshOllama().then(renderUsing));
    $("aiOllamaModelSelect")?.addEventListener("change", (e) => {
      save({ aiOllamaModel: e.target.value });
      renderUsing();
    });
    $("aiOllamaContextSelect")?.addEventListener("change", (e) => save({ aiOllamaContext: Number(e.target.value) || 4096 }));
    $("aiOllamaAutoStart")?.addEventListener("change", (e) => {
      save({ aiOllamaAutoStart: e.target.checked });
      renderOllama();
    });
    $("aiOllamaPullBtn")?.addEventListener("click", pullSuggestedModel);
    $("aiOllamaTestBtn")?.addEventListener("click", testOllamaAddress);

    $("aiOnlineProviderSelect")?.addEventListener("change", () => {
      setText("aiOnlineTestMsg", "");
      renderOnline();
    });
    $("aiGetKeyBtn")?.addEventListener("click", () => {
      const provider = ONLINE_PROVIDERS[$("aiOnlineProviderSelect")?.value || "gemini"];
      if (provider?.keyUrl) openExternal(provider.keyUrl);
    });
    $("aiSaveOnlineBtn")?.addEventListener("click", () => saveOnline().then(renderUsing));
    $("aiTestKeyBtn")?.addEventListener("click", () => testKey());
    $("aiClearKeyBtn")?.addEventListener("click", clearOnlineKey);

    $("aiBuiltinModelSelect")?.addEventListener("change", (e) => {
      save({ aiBuiltinModel: e.target.value });
      renderBuiltin();
      renderUsing();
    });
    $("aiBuiltinDownloadBtn")?.addEventListener("click", () => downloadBuiltin($("aiBuiltinModelSelect")?.value || "smart"));
    $("aiBuiltinCancelBtn")?.addEventListener("click", () => builtin?.cancel?.($("aiBuiltinModelSelect")?.value || "smart"));
    $("aiBuiltinDeleteBtn")?.addEventListener("click", async () => {
      const modelId = $("aiBuiltinModelSelect")?.value || "smart";
      if (!window.confirm("Delete the downloaded AI model? You can download it again later.")) return;
      await builtin?.remove?.(modelId);
      renderBuiltin();
    });

    for (const link of document.querySelectorAll("#aiPanel a[data-external]")) {
      link.addEventListener("click", (e) => {
        e.preventDefault();
        openExternal(link.href);
      });
    }
    $("aiSettingsToggleBtn")?.addEventListener("click", () => {
      if (!cfg().aiSetupDone) return;
      showMain({ tab: agent.getTab() === "settings" ? "agent" : "settings" });
    });
    $("aiCloseBtn")?.addEventListener("click", () => closeSide());
    $("aiPanel")?.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (e.target !== $("aiPanel") && e.target?.closest?.("input, textarea, select, [contenteditable]")) return;
      e.preventDefault();
      e.stopPropagation();
      closeSide();
    });
    if (!builtin) {
      show("aiBuiltinFields", false);
      const opt = $("aiEngineSelect")?.querySelector('option[value="builtin"]');
      if (opt) opt.hidden = true;
    }
  }

  wire();
  renderClaude().catch(() => {});

  return {
    /** `opts.tab`: "agent" | "settings" (default: chat). */
    open(selection, opts = {}) {
      selectionStash = selection || "";
      migrateLegacy();
      openSide();
      if (!cfg().aiSetupDone) showSetup();
      else showMain({ tab: opts.tab === "tools" ? "agent" : opts.tab });
    },
    close: closeSide,
    toggle(selection, opts = {}) {
      if (isOpen) closeSide();
      else this.open(selection, opts);
    },
    isOpen: () => isOpen,
    onClose() {
      closeSide();
    },
    /** Agent chat (Wave B1+). Electron host is wired when preload exposes agentRun. */
    agent,
    run,
    stop,
    isBusy: () => Boolean(controller),
    config: cfg,
    saveConsent: () => save({ aiConsent: true }),
    engineText: () => engineSummary().text,
    mountSettings,
    unmountSettings,
    showSetup,
    confirmOnlineSend,
    get lastQuestions() {
      return lastQuestions;
    },
    get recommendation() {
      return lastRecommendation;
    },
  };
}
