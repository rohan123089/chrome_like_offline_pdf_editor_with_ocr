import { normalizeLines, normalizePages, normalizeWhitespace, pagesToText } from "./aiText.js";
import { runBasicAction } from "./aiEngines/basic.js";
import { isAbortError, runLlmAction } from "./aiPrompts.js";
import {
  DEFAULT_OLLAMA_CONTEXT,
  checkOllamaOffload,
  detectOllama,
  ensureOllamaRunning,
  makeOllamaEngine,
  normalizeOllamaUrl,
  pickOllamaModel,
} from "./aiEngines/ollama.js";
import { getOnlineProvider, hasOnlineKey, makeOnlineEngine, resolveOnlineUrl } from "./aiEngines/online.js";
import { claudeAvailability, claudeUnavailableText, makeClaudeEngine } from "./aiEngines/claude.js";

export { splitSentences } from "./aiText.js";
export {
  summarizeText,
  explainSelection,
  translateSelection,
  generateQuestions,
  answerQuestionLocal,
} from "./aiEngines/basic.js";
export { isAbortError } from "./aiPrompts.js";

export const AI_ENGINES = ["auto", "ollama", "builtin", "online", "claude", "basic"];

/** Engines that send the document's text off this PC (ask first). */
export function sendsTextOnline(engine) {
  return engine === "online" || engine === "claude";
}

export function requireConsent(consentGiven) {
  if (!consentGiven) throw new Error("AI action requires explicit consent before processing document text.");
}

/** Engine the user picked; older configs with a cloud URL and "Prefer cloud" map to Online (Custom). */
export function preferredEngine({ engine, preferCloud, config = {} }) {
  if (AI_ENGINES.includes(engine)) return engine;
  if (preferCloud && config.aiApiUrl) return "online";
  return "basic";
}

/**
 * Settings patch for people coming from builds with "Prefer cloud" + `aiApiUrl`, or null.
 * They keep their endpoint as Online (Custom), allowed only if online modules were already on.
 */
export function legacyAiMigration(config = {}) {
  if (config.aiEngine || !String(config.aiApiUrl || "").trim()) return null;
  return {
    aiEngine: "online",
    aiOnlineProvider: "custom",
    aiOnlineAllowed: Boolean(config.enableOnlineModules),
    aiSetupDone: true,
  };
}

function onlineAllowed(config, providerId) {
  if (config.aiOnlineAllowed) return true;
  // Before AI had its own switch, the custom endpoint ran under the global online-modules toggle.
  return providerId === "custom" && Boolean(config.enableOnlineModules || config.onlineModulesEnabled);
}

const defaultDeps = {
  detectOllama,
  ensureOllamaRunning,
  makeOllamaEngine,
  checkOllamaOffload,
  makeOnlineEngine,
  hasOnlineKey,
  claudeAvailability,
  makeClaudeEngine,
  isOnline: () => (typeof navigator === "undefined" ? true : navigator.onLine !== false),
  builtin: null,
};

/** Register the downloadable built-in model: `{ status(config) → { downloaded }, makeEngine(config) }`. */
export function setBuiltinProvider(provider) {
  defaultDeps.builtin = provider || null;
}

async function resolveOllama(config, deps, onProgress) {
  const baseUrl = normalizeOllamaUrl(config.aiOllamaUrl);
  let found = await deps.detectOllama({ baseUrl });
  if (!found.reachable && config.aiOllamaAutoStart !== false) {
    onProgress?.({ phase: "starting", message: "Starting Ollama…" });
    const started = await deps.ensureOllamaRunning({ baseUrl, autoStart: true });
    if (started?.running) found = await deps.detectOllama({ baseUrl, timeoutMs: 4000 });
    else if (started?.installed === false) return { error: "Ollama isn't installed on this computer." };
  }
  if (!found.reachable) return { error: "Ollama isn't running." };
  const model = pickOllamaModel(found.models, config.aiOllamaModel);
  if (!model) return { error: "Ollama has no models downloaded yet." };
  const contextTokens = Number(config.aiOllamaContext) || DEFAULT_OLLAMA_CONTEXT;
  return { engine: deps.makeOllamaEngine({ baseUrl, model, contextTokens }) };
}

async function resolveOnline(config, deps) {
  const provider = getOnlineProvider(config.aiOnlineProvider || (config.aiApiUrl ? "custom" : "gemini"));
  if (!onlineAllowed(config, provider.id)) return { error: "Online AI isn't turned on." };
  if (!deps.isOnline()) return { error: "You're offline." };
  if (!resolveOnlineUrl(provider, config)) return { error: "Online AI has no endpoint URL." };
  if (!(await deps.hasOnlineKey(provider.id, config))) return { error: `No ${provider.label} key saved.` };
  return { engine: deps.makeOnlineEngine({ providerId: provider.id, model: config.aiOnlineModel, config }) };
}

async function resolveClaude(config, deps) {
  const state = await deps.claudeAvailability().catch(() => null);
  if (!state?.available) return { error: claudeUnavailableText(state?.reason || "unknown") };
  if (!deps.isOnline()) return { error: "You're offline." };
  return { engine: deps.makeClaudeEngine({ model: config.aiClaudeModel || "" }) };
}

async function resolveBuiltin(config, deps) {
  if (!deps.builtin) return { error: "The built-in model isn't available here." };
  const status = await deps.builtin.status(config);
  if (!status?.downloaded) return { error: "The built-in model hasn't been downloaded yet." };
  return { engine: await deps.builtin.makeEngine(config) };
}

/**
 * Pick a language-model engine for `pref`, or return `{ engine: null, note }` for Basic.
 * Online and Claude are never chosen automatically; Auto means Ollama, then a downloaded built-in model.
 */
export async function resolveEngine(pref, config = {}, deps = defaultDeps, onProgress, _task) {
  void _task; // Study Phase 0: optional task id; same engines until AI window Phase 6
  if (pref === "basic") return { engine: null, note: "" };
  if (pref === "online" || pref === "claude") {
    const r = pref === "claude" ? await resolveClaude(config, deps) : await resolveOnline(config, deps);
    if (r.engine) return r;
    const fb = await resolveBuiltin(config, deps);
    return fb.engine ? { engine: fb.engine, note: `${r.error} Used the built-in model instead.` } : { engine: null, note: `${r.error} Used Quick instead.` };
  }
  if (pref === "builtin") {
    const r = await resolveBuiltin(config, deps);
    return r.engine ? r : { engine: null, note: `${r.error} Used Quick instead.` };
  }
  const ollama = await resolveOllama(config, deps, onProgress);
  if (ollama.engine) return ollama;
  const fb = await resolveBuiltin(config, deps);
  if (fb.engine) return { engine: fb.engine, note: pref === "ollama" ? `${ollama.error} Used the built-in model instead.` : "" };
  return { engine: null, note: pref === "ollama" ? `${ollama.error} Used Quick instead.` : "" };
}

/** Human-readable engine name for the "Engine:" line. */
export function describeEngine(engine) {
  if (!engine) return "Quick (offline)";
  return engine.model ? `${engine.label} · ${engine.model}` : engine.label;
}

let offloadCheckedFor = "";
const warmModels = new Set();

/**
 * Run an AI action.
 * @param {object} opts
 * @param {"summarize"|"explain"|"translate"|"ask"|"questions"} opts.action
 * @param {string} [opts.text] scoped text (joined pages or selection)
 * @param {Array<{page:number,text:string}>} [opts.pages] scoped pages, for chunking and page citations
 * @param {string[]} [opts.relatedNotes] note titles questions may cite in `related` (others are dropped)
 * @param {string} [opts.instructions] the student's own wishes for questions ("clinical vignettes", "focus on drugs")
 * @param {"auto"|"ollama"|"builtin"|"online"|"claude"|"basic"} [opts.engine] defaults to Basic
 * @param {(delta: string|null, fullText: string) => void} [opts.onToken] live text
 * @param {(p: { phase?: string, message: string, step?: number, total?: number }) => void} [opts.onProgress]
 * @param {AbortSignal} [opts.signal]
 */
export async function runAiAction(opts) {
  const {
    action,
    question,
    targetLang,
    order,
    count,
    types,
    relatedNotes,
    instructions = "",
    config = {},
    onToken,
    onProgress,
    signal,
    deps: depsOverride,
    task: _task,
  } = opts;
  // `task` is accepted for Study Phase 0 routing (quiz/label/ask); ignored until per-task engines land.
  void _task;
  const deps = { ...defaultDeps, ...(depsOverride || {}) };
  const pages = normalizePages(opts.pages, opts.text);
  const text = normalizeLines(opts.text) || pagesToText(pages);
  const pref = preferredEngine({ engine: opts.engine, preferCloud: opts.preferCloud, config });

  const basic = async (note) => {
    const result = await runBasicAction({ action, text, pages, question, targetLang, order, count, types });
    const ignored = action === "questions" && String(instructions || "").trim() ? "Quick can't follow written instructions; pick an AI model in AI settings for that." : "";
    return { ...result, engine: "basic", engineLabel: describeEngine(null), note: [note, ignored].filter(Boolean).join(" ") };
  };

  if (!text && action !== "ask") return basic("");
  if (action === "ask" && (!normalizeWhitespace(question) || !text)) return basic("");

  const { engine, note: resolveNote } = await resolveEngine(pref, config, deps, onProgress);
  if (!engine) return basic(resolveNote);

  const runWith = async (eng) => {
    const warmKey = `${eng.id}:${eng.model || ""}`;
    const cold = eng.local && !warmModels.has(warmKey);
    if (eng.id === "ollama") onProgress?.({ phase: "loading", message: `Loading ${eng.model}…` });
    else if (eng.id === "builtin") onProgress?.({ phase: "loading", message: "Loading the built-in model…" });
    else onProgress?.({ phase: "loading", message: `Contacting ${eng.label}…` });
    let answered = false;
    const progress = (p) => {
      if (cold && !answered && p?.phase === "generating" && (!p.step || p.step === 1)) {
        onProgress?.({ ...p, message: `${p.message} The first answer can take a minute while the model loads.` });
      } else {
        onProgress?.(p);
      }
    };
    const token = (delta, full) => {
      answered = true;
      onToken?.(delta, full);
    };
    const result = await runLlmAction({ action, engine: eng, text, pages, question, targetLang, order, count, types, relatedNotes, instructions, onToken: token, onProgress: progress, signal });
    warmModels.add(warmKey);
    return result;
  };

  try {
    const result = await runWith(engine);
    const notes = [resolveNote, result.note].filter(Boolean);
    if (engine.id === "ollama" && offloadCheckedFor !== engine.model && deps.checkOllamaOffload) {
      offloadCheckedFor = engine.model;
      const offload = await deps.checkOllamaOffload({ baseUrl: normalizeOllamaUrl(config.aiOllamaUrl), model: engine.model });
      if (offload?.offloaded) {
        notes.push(
          `Only ${offload.gpuPercent}% of ${engine.model} fits in graphics memory, so answers are slower. A smaller model or context size in AI settings would help.`,
        );
      }
    }
    return {
      mode: engine.id,
      engine: engine.id,
      engineLabel: describeEngine(engine),
      model: engine.model,
      provider: engine.provider,
      empty: !String(result.text || "").trim(),
      text: String(result.text || "").trim(),
      ...(result.questions ? { questions: result.questions, order: result.order } : {}),
      note: notes.join(" "),
    };
  } catch (err) {
    if (isAbortError(err) || signal?.aborted) throw err;
    const failed = `${describeEngine(engine)} failed: ${err?.message || err}.`;
    if (engine.id !== "builtin") {
      const fb = await resolveBuiltin(config, deps).catch(() => ({}));
      if (fb.engine) {
        try {
          const result = await runWith(fb.engine);
          return {
            mode: fb.engine.id,
            engine: fb.engine.id,
            engineLabel: describeEngine(fb.engine),
            model: fb.engine.model,
            empty: !String(result.text || "").trim(),
            text: String(result.text || "").trim(),
            ...(result.questions ? { questions: result.questions, order: result.order } : {}),
            note: [`${failed} Used the built-in model instead.`, result.note].filter(Boolean).join(" "),
          };
        } catch (fbErr) {
          if (isAbortError(fbErr) || signal?.aborted) throw fbErr;
        }
      }
    }
    return basic(`${failed} Used Quick instead.`);
  }
}
