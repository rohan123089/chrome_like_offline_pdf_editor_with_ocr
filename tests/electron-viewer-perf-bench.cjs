#!/usr/bin/env node
/**
 * Viewer smoothness bench against the real Electron app (not part of `npm test`):
 * opens three reference PDFs, flings / scrolls / scroll-and-stops through each, then switches
 * tabs, and reports what js/core/perfTrace.js saw (open stages, time to first paint and to every
 * visible page being sharp, blank / partly-painted frames, long main-thread tasks).
 *
 *   node tests/electron-viewer-perf-bench.cjs [label]
 *
 * Writes tests/.perf-bench-<label>.json so runs can be compared. Runs in its own profile in an
 * unfocused window parked off-screen, so an open copy of the app is never touched.
 */
const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");

const ROOT = path.join(__dirname, "..");
const ELECTRON = require("electron");
const PDFLib = require("pdf-lib");
const PORT = Number(process.env.PDF_EDITOR_E2E_PORT || 9449);
const LABEL = process.argv[2] || "run";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  try {
    if (process.platform === "win32") execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else child.kill("SIGKILL");
  } catch {
    /* already gone */
  }
}

async function pageTarget(timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      const page = list.find((t) => t.type === "page" && /chrome_like_offline_pdf_editor\.html/.test(t.url));
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {
      /* not up yet */
    }
    await sleep(250);
  }
  throw new Error("Electron debug target never appeared");
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    let seq = 0;
    const pending = new Map();
    ws.onmessage = (msg) => {
      const data = JSON.parse(msg.data);
      const entry = data.id && pending.get(data.id);
      if (!entry) return;
      pending.delete(data.id);
      if (data.error) entry.reject(new Error(data.error.message));
      else entry.resolve(data.result);
    };
    ws.onerror = () => reject(new Error("CDP socket error"));
    ws.onopen = () => {
      const send = (method, params = {}) =>
        new Promise((res, rej) => {
          seq += 1;
          pending.set(seq, { resolve: res, reject: rej });
          ws.send(JSON.stringify({ id: seq, method, params }));
        });
      const evaluate = async (expression) => {
        const out = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
        if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description || out.exceptionDetails.text);
        return out.result.value;
      };
      resolve({ evaluate, close: () => ws.close() });
    };
  });
}

async function waitEval(cdp, expression, label, timeoutMs = 60000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeoutMs) {
    try {
      last = await cdp.evaluate(expression);
      if (last) return last;
    } catch (error) {
      last = error.message;
    }
    await sleep(150);
  }
  throw new Error(`Timeout waiting for ${label} (last: ${JSON.stringify(last)})`);
}

// ─── Reference PDFs ──────────────────────────────────────────────────────────

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** A grey "scanned page": paper grain plus dark text-like bars. */
function scanPng(w, h, seed) {
  let s = seed * 2654435761 >>> 0;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const raw = Buffer.alloc((w + 1) * h);
  for (let y = 0; y < h; y += 1) {
    raw[y * (w + 1)] = 0;
    const line = Math.floor(y / 26);
    const inText = y % 26 > 6 && y % 26 < 20 && line > 3 && line < Math.floor(h / 26) - 3;
    const lineEnd = 80 + Math.floor(((line * 7919 + seed * 31) % 100) / 100 * (w - 160));
    for (let x = 0; x < w; x += 1) {
      let v = 236 + Math.floor(rnd() * 18) - 9;
      if (inText && x > 80 && x < lineEnd && (x >> 3) % 9 !== 0) v = 40 + Math.floor(rnd() * 50);
      raw[y * (w + 1) + 1 + x] = v;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // greyscale
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw, { level: 3 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

const LOREM =
  "Glomerular filtration depends on the balance of hydrostatic and oncotic pressures across the capillary wall, and autoregulation keeps it steady over a wide range of arterial pressure.";

async function smallTextPdf() {
  const doc = await PDFLib.PDFDocument.create();
  const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
  for (let p = 0; p < 8; p += 1) {
    const page = doc.addPage([612, 792]);
    for (let i = 0; i < 46; i += 1) page.drawText(`${p + 1}.${i + 1} ${LOREM}`.slice(0, 110), { x: 40, y: 750 - i * 15.5, size: 9.5, font });
  }
  return doc.save();
}

async function lectureDeckPdf() {
  const doc = await PDFLib.PDFDocument.create();
  const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
  const bold = await doc.embedFont(PDFLib.StandardFonts.HelveticaBold);
  for (let p = 0; p < 300; p += 1) {
    const page = doc.addPage([720, 540]);
    page.drawRectangle({ x: 0, y: 470, width: 720, height: 70, color: PDFLib.rgb(0.12, 0.25, 0.45) });
    page.drawText(`Lecture slide ${p + 1}: Renal physiology`, { x: 30, y: 492, size: 26, font: bold, color: PDFLib.rgb(1, 1, 1) });
    for (let b = 0; b < 7; b += 1) page.drawText(`• ${LOREM.slice(b * 12, b * 12 + 70)}`, { x: 36, y: 430 - b * 30, size: 15, font });
    // A dense vector diagram on the right, like an exported chart.
    for (let k = 0; k < 120; k += 1) {
      const x = 470 + ((k * 37) % 220);
      const y = 60 + ((k * 53) % 200);
      if (k % 3 === 0) page.drawCircle({ x, y, size: 4 + (k % 7), borderColor: PDFLib.rgb(0.8, 0.3, 0.2), borderWidth: 1 });
      else if (k % 3 === 1) page.drawLine({ start: { x, y }, end: { x: x + 30, y: y + ((k % 5) - 2) * 9 }, thickness: 1.2, color: PDFLib.rgb(0.2, 0.5, 0.3) });
      else page.drawRectangle({ x, y, width: 12, height: 6 + (k % 9), color: PDFLib.rgb(0.3, 0.3, 0.7), opacity: 0.6 });
    }
  }
  return doc.save();
}

async function scannedPdf() {
  const doc = await PDFLib.PDFDocument.create();
  for (let p = 0; p < 20; p += 1) {
    const img = await doc.embedPng(scanPng(1020, 1320, p + 1));
    const page = doc.addPage([612, 792]);
    page.drawImage(img, { x: 0, y: 0, width: 612, height: 792 });
  }
  return doc.save();
}

// ─── Scenarios (run inside the page) ────────────────────────────────────────

const HELPERS = `
  const frames = (n = 1) => new Promise((res) => { const s = (k) => (k <= 0 ? res() : requestAnimationFrame(() => s(k - 1))); s(n); });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const viewer = document.getElementById("viewer");
  async function glide(pxPerFrame, nFrames) {
    for (let i = 0; i < nFrames; i += 1) { viewer.scrollTop += pxPerFrame; await frames(1); }
  }
`;

const SCENARIOS = {
  // A hard flick: ~3.6 px/ms for a second, then stop.
  fling: `await glide(60, 60); await wait(1600);`,
  // Reading pace.
  slow: `await glide(8, 90); await wait(1600);`,
  // Short scrolls with stops: where a page filling in piece by piece shows up.
  scrollAndStop: `for (let i = 0; i < 4; i += 1) { await glide(25, 20); await wait(1300); }`,
};

function pickReport(r) {
  const t = (name) => (r.timings[name] ? r.timings[name].p50 : null);
  const tmax = (name) => (r.timings[name] ? r.timings[name].max : null);
  const c = (name) => r.counters[name] || 0;
  return {
    timings: Object.fromEntries(Object.entries(r.timings).map(([k, v]) => [k, v.n > 1 ? v : v.p50])),
    frames: c("scroll.frames"),
    blankFrames: c("scroll.blankFrames"),
    partialFrames: c("scroll.partialFrames"),
    previewFrames: c("scroll.previewFrames"),
    settleToSharpP50: t("scroll.settleToSharp"),
    settleToSharpMax: tmax("scroll.settleToSharp"),
    neverSharp: c("scroll.neverSharp"),
    longTasks: r.longTasks,
  };
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ope-perf-bench-"));
  const docsDir = path.join(tmp, "docs");
  fs.mkdirSync(docsDir);
  const files = {
    small: path.join(docsDir, "small-text.pdf"),
    deck: path.join(docsDir, "lecture-deck-300.pdf"),
    scan: path.join(docsDir, "scanned-20.pdf"),
  };
  process.stdout.write("Building reference PDFs… ");
  fs.writeFileSync(files.small, await smallTextPdf());
  fs.writeFileSync(files.deck, await lectureDeckPdf());
  fs.writeFileSync(files.scan, await scannedPdf());
  const sizes = Object.fromEntries(Object.entries(files).map(([k, f]) => [k, `${(fs.statSync(f).size / 1048576).toFixed(1)} MB`]));
  console.log(JSON.stringify(sizes));

  const child = spawn(ELECTRON, [ROOT, `--remote-debugging-port=${PORT}`], {
    cwd: ROOT,
    env: { ...process.env, OPE_E2E_USER_DATA: path.join(tmp, "profile"), OPE_E2E_OFFSCREEN: "1", ELECTRON_ENABLE_LOGGING: "" },
    stdio: "ignore",
    windowsHide: true,
  });
  const results = { label: LABEL, at: new Date().toISOString(), sizes, docs: {}, tabSwitch: null };
  let cdp = null;
  try {
    cdp = await connect(await pageTarget());
    await waitEval(cdp, `Boolean(window.__pdfEditorBooted && window.__pdfEditorDebug && window.__pdfPerf)`, "app boot", 60000);
    await cdp.evaluate(`(window.__pdfPerf.enable(), true)`);

    for (const [name, file] of Object.entries(files)) {
      const doc = {};
      await cdp.evaluate(`(window.__pdfPerf.reset(), true)`);
      await cdp.evaluate(`(window.__pdfEditorDebug.openPath(${JSON.stringify(file)}), true)`);
      await waitEval(
        cdp,
        `(() => { const r = window.__pdfPerf.report({ log: false }); return Boolean(r.timings["open.total"] && (r.timings["open.allVisibleSharp"] || 0)); })()`,
        `${name} open`,
        90000,
      ).catch(() => null);
      await sleep(800);
      doc.open = pickReport(await cdp.evaluate(`window.__pdfPerf.report({ log: false })`));
      for (const [scenario, body] of Object.entries(SCENARIOS)) {
        await cdp.evaluate(`(window.__pdfPerf.reset(), true)`);
        await cdp.evaluate(`(async () => { ${HELPERS} ${body} return true; })()`);
        doc[scenario] = pickReport(await cdp.evaluate(`window.__pdfPerf.report({ log: false })`));
      }
      // Leave each document part-way down so a tab switch has a page to come back to.
      doc.leftOnPage = await cdp.evaluate(`window.__pdfEditorDebug.visiblePage()`);
      results.docs[name] = doc;
      console.log(`${name}: open ${JSON.stringify(doc.open.timings["open.total"])} ms, first paint ${JSON.stringify(doc.open.timings["open.firstPaint"])} ms, all sharp ${JSON.stringify(doc.open.timings["open.allVisibleSharp"])} ms`);
    }

    // Tabs are small, deck, scan (scan active). Switch back to the deck.
    const target = results.docs.deck.leftOnPage;
    await cdp.evaluate(`(window.__pdfPerf.reset(), true)`);
    const sw = await cdp.evaluate(`(async () => {
      ${HELPERS}
      // Open tabs live in the bottom Documents sheet ("Open" view); the old #tabBar strip is a fallback.
      const isDeck = (t) => /lecture-deck/.test(t.textContent) || /lecture-deck/.test(t.title || "");
      let tab = [...document.querySelectorAll(".docTab")].find(isDeck);
      if (!tab) {
        const trigger = document.getElementById("docChromeNavTrigger");
        if (trigger && trigger.getAttribute("aria-expanded") !== "true") trigger.click();
        await wait(400);
        const openBtn = document.querySelector('.docChromeNavSheet .dcnRailBtn[data-group="show"][data-id="open"]');
        if (openBtn && openBtn.getAttribute("aria-pressed") !== "true") {
          openBtn.click();
          await wait(200);
        }
        tab = [...document.querySelectorAll(".docChromeNavSheet .dcnItem--tab")].find(isDeck);
      }
      if (!tab) return { error: "no deck tab" };
      // The pointer rests on the tab before the click, as it does for a person.
      tab.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
      await wait(250);
      const t0 = performance.now();
      const seen = [];
      tab.click();
      let landedAt = null;
      for (let i = 0; i < 1200; i += 1) {
        await frames(1);
        const dbg = window.__pdfEditorDebug;
        const page = dbg.visiblePage();
        const isDeck = /lecture-deck/.test(dbg.docFile().name || "");
        if (isDeck && !dbg.opening()) seen.push(page);
        if (isDeck && page === ${target} && landedAt == null) landedAt = performance.now() - t0;
        const r = window.__pdfPerf.report({ log: false });
        if (landedAt != null && r.timings["open.total"] && r.timings["open.allVisibleSharp"]) break;
      }
      return { landedOnSavedPageMs: landedAt == null ? null : Math.round(landedAt), framesOnOtherPagesFirst: seen.filter((p) => p !== ${target}).length };
    })()`);
    await sleep(500);
    results.tabSwitch = { target, ...sw, ...pickReport(await cdp.evaluate(`window.__pdfPerf.report({ log: false })`)) };
    console.log(`tab switch: ${JSON.stringify({ landed: sw.landedOnSavedPageMs, otherPageFrames: sw.framesOnOtherPagesFirst, total: results.tabSwitch.timings["open.total"] })}`);
  } finally {
    cdp?.close();
    killTree(child);
    await sleep(600);
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      /* profile files may still be locked for a moment */
    }
  }
  const out = path.join(__dirname, `.perf-bench-${LABEL}.json`);
  fs.writeFileSync(out, JSON.stringify(results, null, 2));
  console.log(`\nWrote ${path.relative(ROOT, out)}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
