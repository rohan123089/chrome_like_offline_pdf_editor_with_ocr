/**
 * Main-thread entry to the save engine. Uses the module worker when it starts; otherwise runs
 * the same code in-thread with the page's PDFLib/fontkit globals.
 */
import { writeOpeFile, readOpeFile, hasOpeMarkers, isEncryptedPdf } from "./annotPdf.js";
import { rewritePdfPages } from "./pagePlan.js";

let worker = null;
let workerBroken = false;
let seq = 0;
const pending = new Map();
let inThreadFonts = null;
const baseKeys = new WeakMap();
let baseSeq = 0;
let workerBaseKey = 0;

/** Stable id per base-bytes object (the open document's bytes keep their identity between saves). */
function baseKeyFor(bytes) {
  if (!bytes || typeof bytes !== "object") return 0;
  let key = baseKeys.get(bytes);
  if (!key) {
    key = ++baseSeq;
    baseKeys.set(bytes, key);
  }
  return key;
}

function getWorker() {
  if (workerBroken) return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL("../workers/saveWorker.js", import.meta.url), { type: "module" });
    worker.onmessage = (event) => {
      const { id, ok, result, error } = event.data || {};
      const entry = pending.get(id);
      if (!entry) return;
      pending.delete(id);
      if (ok) entry.resolve(result);
      else entry.reject(new Error(error || "save worker failed"));
    };
    worker.onerror = (event) => {
      event.preventDefault?.();
      failWorker(new Error(event.message || "save worker crashed"));
    };
  } catch {
    workerBroken = true;
    worker = null;
  }
  return worker;
}

function failWorker(error) {
  workerBroken = true;
  workerBaseKey = 0;
  try {
    worker?.terminate();
  } catch {
    /* ignore */
  }
  worker = null;
  for (const [, entry] of pending) entry.fallback(error);
  pending.clear();
}

/**
 * @param {(target: "worker"|"thread") => { payload: object, transfer?: Transferable[] }} make
 *   Called again for an in-thread fallback, because transferred buffers are detached once posted.
 */
function run(op, make) {
  const w = getWorker();
  if (!w) {
    const { payload } = make("thread");
    return inThread(op, payload);
  }
  const id = ++seq;
  const { payload, transfer = [] } = make("worker");
  return new Promise((resolve, reject) => {
    const fallback = () => inThread(op, make("thread").payload).then(resolve, reject);
    pending.set(id, {
      resolve,
      reject: (err) => {
        // A load failure inside the worker (e.g. UMD import blocked) means fall back for good.
        if (/failed to load in save worker|dynamically imported module/i.test(err?.message || "")) {
          workerBroken = true;
          fallback();
        } else {
          reject(err);
        }
      },
      fallback,
    });
    w.postMessage({ id, op, payload }, transfer);
  });
}

async function loadInThreadFonts() {
  if (!inThreadFonts) {
    const files = {
      regular: "NotoSans-Regular.ttf",
      bold: "NotoSans-Bold.ttf",
      italic: "NotoSans-Italic.ttf",
      boldItalic: "NotoSans-BoldItalic.ttf",
    };
    inThreadFonts = Promise.all(
      Object.entries(files).map(async ([key, file]) => {
        try {
          const res = await fetch(new URL(`../../libs/fonts/${file}`, import.meta.url).href);
          return [key, res.ok ? await res.arrayBuffer() : null];
        } catch {
          return [key, null];
        }
      }),
    ).then((entries) => Object.fromEntries(entries.filter(([, v]) => v)));
  }
  return inThreadFonts;
}

async function inThread(op, payload) {
  const PDFLib = globalThis.PDFLib;
  if (!PDFLib) throw new Error("pdf-lib is not loaded");
  const fontkit = globalThis.fontkit || null;
  if (op === "build") return writeOpeFile({ PDFLib, fontkit, fonts: await loadInThreadFonts(), ...payload });
  if (op === "open") return readOpeFile({ PDFLib, ...payload });
  if (op === "pagePlan") return rewritePdfPages(PDFLib, payload.baseBytes, payload.plan);
  if (op === "warm") return true;
  throw new Error(`unknown op ${op}`);
}

function copyBytes(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return u8.slice();
}

/**
 * Build the file to write: base bytes (no editor annotations) + annotations as real PDF annots.
 * @returns {Promise<{ bytes: Uint8Array, warnings: { missingGlyphs: number, skipped: string[] } }>}
 */
export async function buildPdfFile({ baseBytes, annotations, docId, studyDeck, links = null, viewRotation = 0, flatten = false, outline = null }) {
  const anns = JSON.parse(JSON.stringify(annotations || []));
  const deck = studyDeck ? JSON.parse(JSON.stringify(studyDeck)) : null;
  const common = { annotations: anns, docId: docId || "", studyDeck: deck, links: links ? JSON.parse(JSON.stringify(links)) : null, viewRotation, flatten };
  if (Array.isArray(outline)) common.outline = JSON.parse(JSON.stringify(outline));
  const key = baseKeyFor(baseBytes);
  return runWithBase("build", key, baseMaker(baseBytes, key, common));
}

function baseMaker(baseBytes, key, common) {
  return (target) => {
    // The worker keeps the last base it was sent: repeat operations on one document post only JSON.
    if (target === "worker" && key && workerBaseKey === key) return { payload: { ...common, baseKey: key } };
    const bytes = copyBytes(baseBytes);
    if (target !== "worker") return { payload: { ...common, baseBytes: bytes } };
    return { payload: { ...common, baseBytes: bytes, baseKey: key }, transfer: [bytes.buffer] };
  };
}

async function runWithBase(op, key, make) {
  try {
    const out = await run(op, make);
    if (key && worker && !workerBroken) workerBaseKey = key;
    return out;
  } catch (error) {
    if (!/base-missing/.test(error?.message || "")) throw error;
    workerBaseKey = 0;
    const out = await run(op, make);
    if (key && worker && !workerBroken) workerBaseKey = key;
    return out;
  }
}

/**
 * Page moves/deletes/rotations/inserts on the base bytes, off the main thread.
 * @param {ArrayBuffer|Uint8Array} baseBytes
 * @param {Array<{ from?: number, blank?: [number, number], rotate?: number }>} plan see pagePlan.js
 * @returns {Promise<Uint8Array>}
 */
export function rewritePages(baseBytes, plan) {
  const key = baseKeyFor(baseBytes);
  return runWithBase("pagePlan", key, baseMaker(baseBytes, key, { plan: JSON.parse(JSON.stringify(plan)) }));
}

/**
 * Read our annotations/doc id/deck out of opened bytes.
 * @returns {Promise<{ docId: string, annotations: object[], studyDeck: object|null, links: object|null, baseBytes: Uint8Array|null, opeCount: number }>}
 */
export function openPdfFile(bytes, { viewRotation = 0 } = {}) {
  if (!hasOpeMarkers(bytes)) {
    return Promise.resolve({ docId: "", annotations: [], studyDeck: null, links: null, baseBytes: null, opeCount: 0 });
  }
  return run("open", () => {
    const payload = { bytes: copyBytes(bytes), viewRotation };
    return { payload, transfer: [payload.bytes.buffer] };
  });
}

/** Start the worker and fetch fonts early so the first save is fast. */
export function warmSaveEngine() {
  if (workerBroken) return;
  run("warm", () => ({ payload: {} })).catch(() => {});
}

export { hasOpeMarkers, isEncryptedPdf };
