/**
 * Save engine worker: builds the on-disk PDF (base bytes + our real annotations) and reads
 * our annotations back out, off the main thread so typing/drawing never stalls on a save.
 */
import { writeOpeFile, readOpeFile } from "../core/annotPdf.js";
import { rewritePdfPages } from "../core/pagePlan.js";

let libsReady = null;
let fontsReady = null;
/** Last base the page sent; later saves of that document send only `baseKey`. */
let cachedBase = { key: 0, bytes: null };

function libUrl(rel) {
  return new URL(`../../libs/${rel}`, import.meta.url).href;
}

function loadLibs() {
  if (!libsReady) {
    libsReady = (async () => {
      // UMD bundles: with no module/define they attach to `self`.
      await import(libUrl("pdf-lib.min.js"));
      await import(libUrl("fontkit.umd.min.js"));
      if (!self.PDFLib) throw new Error("pdf-lib failed to load in save worker");
      return { PDFLib: self.PDFLib, fontkit: self.fontkit || null };
    })();
  }
  return libsReady;
}

function loadFonts() {
  if (!fontsReady) {
    const files = {
      regular: "NotoSans-Regular.ttf",
      bold: "NotoSans-Bold.ttf",
      italic: "NotoSans-Italic.ttf",
      boldItalic: "NotoSans-BoldItalic.ttf",
    };
    fontsReady = Promise.all(
      Object.entries(files).map(async ([key, file]) => {
        try {
          const res = await fetch(libUrl(`fonts/${file}`));
          if (!res.ok) return [key, null];
          return [key, await res.arrayBuffer()];
        } catch {
          return [key, null];
        }
      }),
    ).then((entries) => Object.fromEntries(entries.filter(([, v]) => v)));
  }
  return fontsReady;
}

self.onmessage = async (event) => {
  const { id, op, payload } = event.data || {};
  try {
    const { PDFLib, fontkit } = await loadLibs();
    if (op === "build") {
      const { baseKey = 0, ...rest } = payload || {};
      if (rest.baseBytes) {
        if (baseKey) cachedBase = { key: baseKey, bytes: rest.baseBytes };
      } else if (baseKey && cachedBase.key === baseKey) {
        rest.baseBytes = cachedBase.bytes;
      } else {
        throw new Error("base-missing");
      }
      const fonts = await loadFonts();
      const out = await writeOpeFile({ PDFLib, fontkit, fonts, ...rest, fast: true });
      self.postMessage({ id, ok: true, result: out }, [out.bytes.buffer]);
    } else if (op === "pagePlan") {
      const { baseKey = 0, plan } = payload || {};
      let bytes = payload?.baseBytes;
      if (bytes) {
        if (baseKey) cachedBase = { key: baseKey, bytes };
      } else if (baseKey && cachedBase.key === baseKey) {
        bytes = cachedBase.bytes;
      } else {
        throw new Error("base-missing");
      }
      const out = await rewritePdfPages(PDFLib, bytes, plan, { fast: true });
      self.postMessage({ id, ok: true, result: out }, [out.buffer]);
    } else if (op === "open") {
      const out = await readOpeFile({ PDFLib, ...payload, fast: true });
      const transfer = out.baseBytes ? [out.baseBytes.buffer] : [];
      self.postMessage({ id, ok: true, result: out }, transfer);
    } else if (op === "warm") {
      await loadFonts();
      self.postMessage({ id, ok: true, result: true });
    } else {
      throw new Error(`unknown op ${op}`);
    }
  } catch (error) {
    self.postMessage({ id, ok: false, error: error?.message || String(error) });
  }
};
