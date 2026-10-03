import { aiJson, aiStreamLines, desktopAiApi } from "./transport.js";

export const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434";
/** Ollama's own default for cards with under 24 GB; 8192 on a 4 GB card spills onto the processor. */
export const DEFAULT_OLLAMA_CONTEXT = 4096;
export const OLLAMA_KEEP_ALIVE = "15m";

const PREFERRED_MODELS = ["llama3.2", "llama3.1", "qwen3", "qwen2.5", "gemma3", "mistral", "phi4", "phi3"];

export function normalizeOllamaUrl(url) {
  const raw = String(url || "").trim() || DEFAULT_OLLAMA_URL;
  return raw.replace(/\/+$/, "");
}

export function isLoopbackUrl(url) {
  try {
    const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
    return host === "127.0.0.1" || host === "localhost" || host === "::1";
  } catch {
    return false;
  }
}

function isChatModel(name) {
  return !/embed|minilm|bge-|nomic/i.test(name);
}

export function isThinkingModel(name) {
  return /^(qwen3|deepseek-r1|qwq|magistral|gpt-oss)/i.test(String(name || ""));
}

/**
 * Is Ollama reachable, and which models does it have?
 * @returns {Promise<{ reachable: boolean, models: Array<{ name: string, size: number }>, error?: string }>}
 */
export async function detectOllama({ baseUrl, timeoutMs = 1500 } = {}) {
  try {
    const data = await aiJson({
      target: "ollama",
      url: `${normalizeOllamaUrl(baseUrl)}/api/tags`,
      timeoutMs,
      label: "Ollama not reachable",
    });
    const models = (data?.models || [])
      .map((m) => ({ name: String(m.name || m.model || ""), size: Number(m.size) || 0 }))
      .filter((m) => m.name && isChatModel(m.name));
    return { reachable: true, models };
  } catch (err) {
    return { reachable: false, models: [], error: err?.message || String(err) };
  }
}

/** The saved model if Ollama still has it, otherwise the best-known chat model. */
export function pickOllamaModel(models, preferred) {
  const names = models.map((m) => m.name);
  if (preferred && names.includes(preferred)) return preferred;
  if (preferred && names.includes(`${preferred}:latest`)) return `${preferred}:latest`;
  for (const family of PREFERRED_MODELS) {
    const hit = names.find((n) => n === family || n.startsWith(`${family}:`));
    if (hit) return hit;
  }
  return names[0] || "";
}

/**
 * Desktop only: start Ollama hidden when it is installed but not running.
 * @returns {Promise<{ running: boolean, started?: boolean, installed?: boolean, error?: string }>}
 */
export async function ensureOllamaRunning({ baseUrl, autoStart = true } = {}) {
  const api = typeof window !== "undefined" ? window.electronAPI : null;
  if (!autoStart || !api?.ollamaEnsureRunning || !isLoopbackUrl(normalizeOllamaUrl(baseUrl))) {
    return { running: false, started: false, installed: undefined };
  }
  try {
    return await api.ollamaEnsureRunning();
  } catch (err) {
    return { running: false, error: err?.message || String(err) };
  }
}

/** Desktop only: is the Ollama app installed on this PC (even if not running)? */
export async function isOllamaInstalled() {
  const api = typeof window !== "undefined" ? window.electronAPI : null;
  if (!api?.ollamaInstalled) return false;
  try {
    return Boolean(await api.ollamaInstalled());
  } catch {
    return false;
  }
}

/**
 * After a model loads, report whether part of it spilled onto the processor (much slower).
 * @returns {Promise<{ offloaded: boolean, gpuPercent: number } | null>}
 */
export async function checkOllamaOffload({ baseUrl, model }) {
  try {
    const data = await aiJson({ target: "ollama", url: `${normalizeOllamaUrl(baseUrl)}/api/ps`, timeoutMs: 3000 });
    const entry = (data?.models || []).find((m) => m.name === model || m.model === model);
    if (!entry || !entry.size) return null;
    const gpuPercent = Math.round((100 * (entry.size_vram || 0)) / entry.size);
    return { offloaded: gpuPercent < 98, gpuPercent };
  } catch {
    return null;
  }
}

/**
 * Download a model through Ollama (`/api/pull`), reporting progress.
 * @param {(p: { status: string, completed?: number, total?: number }) => void} onProgress
 */
export async function pullOllamaModel({ baseUrl, model, onProgress, signal }) {
  let lastError = "";
  await aiStreamLines(
    {
      target: "ollama",
      url: `${normalizeOllamaUrl(baseUrl)}/api/pull`,
      body: { model, stream: true },
      signal,
      label: "Ollama download failed",
    },
    (line) => {
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (msg.error) lastError = msg.error;
      else onProgress?.({ status: msg.status || "", completed: msg.completed, total: msg.total });
    },
  );
  if (lastError) throw new Error(`Ollama download failed: ${lastError}`);
}

/** Language-model engine backed by a local (or LAN) Ollama server. */
export function makeOllamaEngine({ baseUrl, model, contextTokens = DEFAULT_OLLAMA_CONTEXT }) {
  const url = normalizeOllamaUrl(baseUrl);
  return {
    id: "ollama",
    label: "Ollama",
    model,
    contextTokens,
    local: true,
    async chat({ system, user, onToken, signal, schema, json, temperature = 0.2, maxTokens }) {
      let full = "";
      let serverError = "";
      let sawJunk = false;
      const options = { num_ctx: contextTokens, temperature, ...(maxTokens ? { num_predict: maxTokens } : {}) };
      await aiStreamLines(
        {
          target: "ollama",
          url: `${url}/api/chat`,
          signal,
          label: "Ollama failed",
          body: {
            model,
            stream: true,
            keep_alive: OLLAMA_KEEP_ALIVE,
            messages: [
              ...(system ? [{ role: "system", content: system }] : []),
              { role: "user", content: user },
            ],
            options,
            // Thinking models spend the token budget on hidden reasoning and can swallow the JSON.
            ...(isThinkingModel(model) ? { think: false } : {}),
            ...(schema ? { format: schema } : json ? { format: "json" } : {}),
          },
        },
        (line) => {
          let msg;
          try {
            msg = JSON.parse(line);
          } catch {
            sawJunk = true;
            return;
          }
          if (msg.error) {
            serverError = msg.error;
            return;
          }
          const delta = msg.message?.content || "";
          if (delta) {
            full += delta;
            onToken?.(delta, full);
          }
        },
      );
      if (serverError) throw new Error(`Ollama: ${serverError}`);
      // A 200 that wasn't a chat stream (proxy page, wrong port) must fail so Auto can fall back.
      if (!full.trim()) throw new Error(sawJunk ? "Ollama: the reply wasn't a chat stream" : "Ollama: empty reply");
      return full;
    },
  };
}

export function ollamaUsesDesktopBridge() {
  return Boolean(desktopAiApi());
}
