import { abortError } from "../aiPrompts.js";

/**
 * Downloadable built-in models, run by js/workers/aiWorker.js.
 * Desktop: the main process downloads into %APPDATA%/Offline PDF Editor/ai-models and serves
 * them over aimodel://. Browser / Android: files go into the Cache API under the same URLs
 * transformers.js looks for, so it finds them offline.
 */

const HF = "https://huggingface.co";
const BROWSER_CACHE = "transformers-cache";
const COMMON = ["config.json", "generation_config.json", "tokenizer.json", "tokenizer_config.json", "special_tokens_map.json"];

/** `webgpu` needs shader-f16 for the q4f16 weights; everything else runs 8-bit weights on the processor. */
export const BUILTIN_MODELS = {
  smart: {
    id: "smart",
    label: "Smart built-in model",
    repo: "onnx-community/Qwen2.5-0.5B-Instruct",
    extraFiles: [],
    variants: {
      webgpu: { dtype: "q4f16", files: [{ path: "onnx/model_q4f16.onnx", size: 483003582 }], contextTokens: 4096 },
      wasm: { dtype: "q8", files: [{ path: "onnx/model_quantized.onnx", size: 512096557 }], contextTokens: 2048 },
    },
  },
  smarter: {
    id: "smarter",
    label: "Smarter built-in model",
    repo: "onnx-community/Llama-3.2-1B-Instruct",
    extraFiles: ["chat_template.jinja"],
    variants: {
      webgpu: {
        dtype: "q4f16",
        files: [
          { path: "onnx/model_q4f16.onnx", size: 149790 },
          { path: "onnx/model_q4f16.onnx_data", size: 1089605632 },
        ],
        contextTokens: 4096,
      },
      wasm: { dtype: "q8", files: [{ path: "onnx/model_quantized.onnx", size: 1236653951 }], contextTokens: 2048 },
    },
  },
};

export function getBuiltinModel(id) {
  return BUILTIN_MODELS[id] || BUILTIN_MODELS.smart;
}

function electronModels() {
  const api = typeof window !== "undefined" ? window.electronAPI : null;
  return api?.aiModelDownload && api?.aiModelStatus ? api : null;
}

export function builtinSupported() {
  if (typeof window === "undefined" || typeof Worker === "undefined") return false;
  return Boolean(electronModels() || (typeof caches !== "undefined" && window.isSecureContext));
}

let variantPromise = null;
/** Which weights this device should use. */
export function detectVariant() {
  if (!variantPromise) {
    variantPromise = (async () => {
      try {
        const adapter = await navigator.gpu?.requestAdapter?.();
        if (adapter?.features?.has?.("shader-f16")) return "webgpu";
      } catch {
        /* no WebGPU */
      }
      return "wasm";
    })();
  }
  return variantPromise;
}

export function manifest(model, variant) {
  const v = model.variants[variant];
  const files = [...COMMON, ...model.extraFiles].map((path) => ({ path, size: 0, optional: path === "chat_template.jinja" || path === "special_tokens_map.json" }));
  return { files: [...files, ...v.files], totalBytes: v.files.reduce((n, f) => n + f.size, 0) };
}

function formatBytes(bytes) {
  if (bytes >= 2 ** 30) return `${(bytes / 2 ** 30).toFixed(1)} GB`;
  return `${Math.round(bytes / 2 ** 20)} MB`;
}

const remoteUrl = (repo, path) => `${HF}/${repo}/resolve/main/${path}`;

async function browserHas(repo, files) {
  const cache = await caches.open(BROWSER_CACHE);
  for (const f of files) {
    if (f.optional) continue;
    if (!(await cache.match(remoteUrl(repo, f.path)))) return false;
  }
  return true;
}

async function variantDownloaded(model, variant) {
  const { files } = manifest(model, variant);
  const api = electronModels();
  if (api) {
    const st = await api.aiModelStatus({ repo: model.repo, files });
    return Boolean(st?.complete);
  }
  return browserHas(model.repo, files);
}

/** @returns {Promise<{ downloaded: boolean, variant?: string, message?: string }>} */
async function status(config = {}) {
  if (!builtinSupported()) return { downloaded: false, message: "Not available in this browser." };
  const model = getBuiltinModel(config.aiBuiltinModel);
  const preferred = await detectVariant();
  const order = preferred === "webgpu" ? ["webgpu", "wasm"] : ["wasm"];
  for (const variant of order) {
    if (await variantDownloaded(model, variant).catch(() => false)) return { downloaded: true, variant };
  }
  const size = formatBytes(manifest(model, preferred).totalBytes);
  return { downloaded: false, variant: preferred, message: `Not downloaded (${size}).` };
}

const downloads = new Map();

async function downloadBrowser(model, files, totalBytes, onProgress, signal) {
  if (navigator.storage?.estimate) {
    const { quota = 0, usage = 0 } = await navigator.storage.estimate();
    const free = quota - usage;
    if (quota && free < totalBytes * 1.1) {
      throw new Error(`Not enough storage: needs ${formatBytes(totalBytes)}, ${formatBytes(Math.max(0, free))} available.`);
    }
  }
  await navigator.storage?.persist?.().catch?.(() => {});
  const cache = await caches.open(BROWSER_CACHE);
  let done = 0;
  for (const f of files) {
    const url = remoteUrl(model.repo, f.path);
    if (await cache.match(url)) {
      done += f.size;
      continue;
    }
    const res = await fetch(url, { signal });
    if (!res.ok) {
      if (f.optional && res.status === 404) continue;
      throw new Error(`Download failed (HTTP ${res.status}) for ${f.path}`);
    }
    let fileDone = 0;
    const counter = new TransformStream({
      transform(chunk, controller) {
        fileDone += chunk.byteLength;
        onProgress?.({ loaded: done + fileDone, total: totalBytes, file: f.path });
        controller.enqueue(chunk);
      },
    });
    const headers = new Headers(res.headers);
    await cache.put(url, new Response(res.body.pipeThrough(counter), { status: 200, headers }));
    done += f.size || fileDone;
  }
}

async function download(modelId, { onProgress } = {}) {
  const model = getBuiltinModel(modelId);
  if (downloads.has(model.id)) throw new Error("Already downloading.");
  const variant = await detectVariant();
  const { files, totalBytes } = manifest(model, variant);
  const controller = new AbortController();
  const api = electronModels();
  const requestId = `${model.id}-${Date.now()}`;
  downloads.set(model.id, { controller, requestId });
  try {
    if (api) {
      const res = await api.aiModelDownload({ requestId, repo: model.repo, files }, (p) => onProgress?.({ ...p, total: p.total || totalBytes }));
      if (res?.cancelled) throw abortError();
      if (!res?.ok) throw new Error(res?.error || "Download failed.");
    } else {
      await downloadBrowser(model, files, totalBytes, onProgress, controller.signal).catch((err) => {
        if (controller.signal.aborted) throw abortError();
        throw err;
      });
    }
    return { variant };
  } finally {
    downloads.delete(model.id);
  }
}

function cancel(modelId) {
  const entry = downloads.get(getBuiltinModel(modelId).id);
  if (!entry) return;
  entry.controller.abort();
  electronModels()?.aiModelCancel?.(entry.requestId);
}

async function remove(modelId) {
  const model = getBuiltinModel(modelId);
  disposeWorker();
  const api = electronModels();
  if (api?.aiModelDelete) {
    await api.aiModelDelete({ repo: model.repo });
    return;
  }
  const cache = await caches.open(BROWSER_CACHE);
  for (const variant of Object.keys(model.variants)) {
    for (const f of manifest(model, variant).files) await cache.delete(remoteUrl(model.repo, f.path));
  }
}

// ---------- Worker-backed engine ----------

const GPU_FAILURE = /WebGPU|OrtRun|device (?:lost|removed)|CreateBuffer|CreateCommittedResource/i;
const GPU_FAILURE_MESSAGE =
  "the graphics card ran out of memory (another program such as Ollama or a game may be using it). Close it and try again";

let worker = null;
let nextId = 1;
const pending = new Map();

/** Desktop: the worker lives in a separate hidden window (electron/aiHost.cjs) so a crash can't take the editor with it. */
function hostWorker(api) {
  const shim = {
    onmessage: null,
    onerror: null,
    postMessage(msg) {
      api.aiBuiltinPost(msg).catch((err) => {
        shim.onmessage?.({ data: { type: "error", id: msg.id, message: err?.message || String(err) } });
      });
    },
    terminate() {
      unsubscribe();
      api.aiBuiltinDispose().catch(() => {});
    },
  };
  const unsubscribe = api.onAiBuiltinMessage((msg) => shim.onmessage?.({ data: msg }));
  return shim;
}

function getWorker() {
  if (worker) return worker;
  const api = typeof window !== "undefined" ? window.electronAPI : null;
  worker = api?.aiBuiltinPost && api?.onAiBuiltinMessage
    ? hostWorker(api)
    : new Worker(new URL("../../workers/aiWorker.js", import.meta.url), { type: "module" });
  worker.onmessage = (event) => {
    const msg = event.data || {};
    const job = pending.get(msg.id);
    if (!job) return;
    if (msg.type === "token") job.onToken(msg.text);
    else if (msg.type === "status") job.onStatus?.(msg.message);
    else if (msg.type === "done") {
      pending.delete(msg.id);
      job.resolve(msg.text);
    } else if (msg.type === "error") {
      pending.delete(msg.id);
      const gpuLost = GPU_FAILURE.test(msg.message || "");
      // A lost WebGPU device poisons the loaded session, so the next run needs a fresh worker.
      if (gpuLost) disposeWorker();
      job.reject(new Error(gpuLost ? GPU_FAILURE_MESSAGE : msg.message));
    }
  };
  worker.onerror = (event) => {
    const err = new Error(event?.message || "The built-in model crashed.");
    for (const job of pending.values()) job.reject(err);
    pending.clear();
    disposeWorker();
  };
  return worker;
}

function disposeWorker() {
  worker?.terminate();
  worker = null;
}

async function makeEngine(config = {}) {
  const model = getBuiltinModel(config.aiBuiltinModel);
  const st = await status(config);
  const variant = st.variant || "wasm";
  const v = model.variants[variant];
  const setup = {
    repo: model.repo,
    dtype: v.dtype,
    device: variant === "webgpu" ? "webgpu" : "wasm",
    localModelPath: electronModels() ? "aimodel://models/" : "",
  };
  return {
    id: "builtin",
    label: model.label,
    model: variant === "webgpu" ? "graphics card" : "processor",
    contextTokens: v.contextTokens,
    local: true,
    chat({ system, user, onToken, signal, json, maxTokens }) {
      if (signal?.aborted) return Promise.reject(abortError());
      const id = nextId++;
      const w = getWorker();
      let full = "";
      return new Promise((resolve, reject) => {
        const onAbort = () => w.postMessage({ type: "interrupt", id });
        signal?.addEventListener?.("abort", onAbort, { once: true });
        pending.set(id, {
          onToken: (text) => {
            full += text;
            onToken?.(text, full);
          },
          resolve: (text) => {
            signal?.removeEventListener?.("abort", onAbort);
            if (signal?.aborted) reject(abortError());
            else resolve(text || full);
          },
          reject: (err) => {
            signal?.removeEventListener?.("abort", onAbort);
            reject(signal?.aborted ? abortError() : err);
          },
        });
        w.postMessage({ type: "generate", id, setup, system, user, maxNewTokens: maxTokens || (json ? 1024 : 640) });
      });
    },
  };
}

export const builtinProvider = {
  status,
  makeEngine,
  download,
  cancel,
  remove,
  isDownloading: (modelId) => downloads.has(getBuiltinModel(modelId).id),
  modelLabel: (modelId) => getBuiltinModel(modelId).label,
  sizeLabel: async (modelId) => formatBytes(manifest(getBuiltinModel(modelId), await detectVariant()).totalBytes),
};
