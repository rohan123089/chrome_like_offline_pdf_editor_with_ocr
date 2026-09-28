/**
 * Runs the built-in language model off the main thread with transformers.js:
 * WebGPU when the device supports it, otherwise WebAssembly on the processor.
 *
 * Messages in:  { type: "generate", id, setup, system, user, maxNewTokens }
 *               { type: "interrupt", id }
 * Messages out: { type: "status", id, message } | { type: "token", id, text }
 *               { type: "done", id, text } | { type: "error", id, message }
 */
import {
  AutoModelForCausalLM,
  AutoTokenizer,
  InterruptableStoppingCriteria,
  TextStreamer,
  env,
} from "../../libs/transformers/transformers.min.js";

const libUrl = (name) => new URL(`../../libs/transformers/${name}`, import.meta.url).href;

env.useWasmCache = false;
if (env.backends?.onnx?.wasm) {
  env.backends.onnx.wasm.wasmPaths = {
    mjs: libUrl("ort-wasm-simd-threaded.asyncify.mjs"),
    wasm: libUrl("ort-wasm-simd-threaded.asyncify.wasm"),
  };
}

let loaded = null;
let loading = null;
let stopping = null;

function configure(setup) {
  if (setup.localModelPath) {
    env.allowLocalModels = true;
    env.allowRemoteModels = false;
    env.localModelPath = setup.localModelPath;
    env.useBrowserCache = false;
  } else {
    env.allowLocalModels = false;
    env.allowRemoteModels = true;
    env.useBrowserCache = true;
  }
}

async function ensureModel(setup, id) {
  const key = `${setup.repo}|${setup.dtype}|${setup.device}|${setup.localModelPath || ""}`;
  if (loaded?.key === key) return loaded;
  if (loading?.key === key) return loading.promise;
  configure(setup);
  const promise = (async () => {
    if (loaded) {
      await loaded.model.dispose?.().catch?.(() => {});
      loaded = null;
    }
    self.postMessage({ type: "status", id, message: "Loading the built-in model…" });
    const tokenizer = await AutoTokenizer.from_pretrained(setup.repo);
    const model = await AutoModelForCausalLM.from_pretrained(setup.repo, {
      dtype: setup.dtype,
      device: setup.device,
    });
    loaded = { key, tokenizer, model };
    return loaded;
  })();
  loading = { key, promise };
  try {
    return await promise;
  } finally {
    loading = null;
  }
}

async function generate({ id, setup, system, user, maxNewTokens }) {
  const { tokenizer, model } = await ensureModel(setup, id);
  const messages = [...(system ? [{ role: "system", content: system }] : []), { role: "user", content: user }];
  const inputs = tokenizer.apply_chat_template(messages, { add_generation_prompt: true, return_dict: true });
  let text = "";
  const streamer = new TextStreamer(tokenizer, {
    skip_prompt: true,
    skip_special_tokens: true,
    callback_function: (chunk) => {
      if (!chunk) return;
      text += chunk;
      self.postMessage({ type: "token", id, text: chunk });
    },
  });
  stopping = new InterruptableStoppingCriteria();
  self.postMessage({ type: "status", id, message: "Writing…" });
  await model.generate({
    ...inputs,
    max_new_tokens: maxNewTokens || 640,
    do_sample: false,
    repetition_penalty: 1.1,
    streamer,
    stopping_criteria: stopping,
  });
  stopping = null;
  return text;
}

self.onmessage = async (event) => {
  const msg = event.data || {};
  if (msg.type === "interrupt") {
    stopping?.interrupt();
    return;
  }
  if (msg.type !== "generate") return;
  try {
    const text = await generate(msg);
    self.postMessage({ type: "done", id: msg.id, text });
  } catch (err) {
    self.postMessage({ type: "error", id: msg.id, message: err?.message || String(err) });
  }
};
