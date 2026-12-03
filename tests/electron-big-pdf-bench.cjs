#!/usr/bin/env node
/**
 * Big-PDF bench against the real Electron app (not part of `npm test`): opens one large PDF
 * (First Aid by default), reports open timings, then times Ctrl+F for a few terms, cold and warm.
 *
 *   node tests/electron-big-pdf-bench.cjs [path-to.pdf] [label]
 *
 * Runs in its own temp profile in an off-screen window, so an open copy of the app is untouched.
 * Pass KEEP_PROFILE=<dir> to reuse a profile between runs (to time a reopen with a warm cache).
 */
const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const ELECTRON = require("electron");
const PORT = Number(process.env.PDF_EDITOR_E2E_PORT || 9451);
const PDF = process.argv[2] || path.join(ROOT, "..", "..", "..", "Medical School", "Course Materials", "Reference", "First Aid for the USMLE Step 1 2025 (35th Edition).pdf");
const LABEL = process.argv[3] || "run";
const TERMS = (process.env.BENCH_TERMS || "pheochromocytoma,warfarin,Kawasaki").split(",");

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


const FIND = (term) => `(async () => {
  const input = document.getElementById("findInput");
  const count = document.getElementById("findCount");
  document.getElementById("viewer").focus();
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "f", code: "KeyF", ctrlKey: true, bubbles: true }));
  await new Promise((r) => setTimeout(r, 50));
  input.value = "";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  for (let i = 0; i < 100 && count.textContent; i += 1) await new Promise((r) => setTimeout(r, 20));
  const t0 = performance.now();
  input.value = ${JSON.stringify(term)};
  input.dispatchEvent(new Event("input", { bubbles: true }));
  let firstHit = null;
  for (;;) {
    await new Promise((r) => setTimeout(r, 20));
    const txt = count.textContent || "";
    const m = new RegExp("^([0-9]+)/([0-9]+)(…?)$").exec(txt);
    if (m && Number(m[2]) > 0 && firstHit == null) firstHit = performance.now() - t0;
    if (m && !m[3] && (Number(m[2]) > 0 || performance.now() - t0 > 400)) {
      const doneMs = Math.round(performance.now() - t0);
      // Where the view landed, and whether the current match is boxed on screen.
      let boxed = null;
      for (let i = 0; i < 100 && !boxed; i += 1) {
        await new Promise((r) => setTimeout(r, 20));
        const hit = document.querySelector(".findHit.current");
        const vr = document.getElementById("viewer").getBoundingClientRect();
        const hr = hit?.getBoundingClientRect();
        if (hr && hr.top >= vr.top && hr.bottom <= vr.bottom) boxed = { page: Number(hit.closest(".pageShell")?.dataset.page), afterMs: Math.round(performance.now() - t0) };
      }
      return { firstHitMs: firstHit == null ? null : Math.round(firstHit), doneMs, count: txt, boxedOnScreen: boxed };
    }
    if (performance.now() - t0 > 180000) return { timeout: true, count: txt };
  }
})()`;

async function main() {
  if (!fs.existsSync(PDF)) throw new Error(`No such PDF: ${PDF}`);
  const tmp = process.env.KEEP_PROFILE || fs.mkdtempSync(path.join(os.tmpdir(), "ope-bigpdf-bench-"));
  const child = spawn(ELECTRON, [ROOT, `--remote-debugging-port=${PORT}`], {
    cwd: ROOT,
    env: { ...process.env, OPE_E2E_USER_DATA: path.join(tmp, "profile"), OPE_E2E_OFFSCREEN: "1", ELECTRON_ENABLE_LOGGING: "" },
    stdio: "ignore",
    windowsHide: true,
  });
  const out = { label: LABEL, pdf: path.basename(PDF), mb: +(fs.statSync(PDF).size / 1048576).toFixed(1), find: {} };
  let cdp = null;
  try {
    cdp = await connect(await pageTarget());
    await waitEval(cdp, `Boolean(window.__pdfEditorBooted && window.__pdfEditorDebug && window.__pdfPerf)`, "app boot", 60000);
    await cdp.evaluate(`(window.__pdfPerf.enable(), true)`);
    const t0 = Date.now();
    await cdp.evaluate(`(window.__pdfEditorDebug.openPath(${JSON.stringify(PDF)}), true)`);
    await waitEval(cdp, `(() => { const r = window.__pdfPerf.report({ log: false }); return Boolean(r.timings["open.total"]); })()`, "open", 180000).catch(() => null);
    out.openWallMs = Date.now() - t0;
    out.pages = await cdp.evaluate(`window.__pdfEditorDebug.pageCount()`);
    const r = await cdp.evaluate(`window.__pdfPerf.report({ log: false })`);
    out.openTimings = Object.fromEntries(Object.entries(r.timings).map(([k, v]) => [k, v.p50]));
    out.longTasks = r.longTasks;
    console.log(`opened ${out.pages} pages in ${out.openWallMs} ms wall`, JSON.stringify(out.openTimings));
    // Immediately Ctrl+F, the way a person would.
    for (const pass of ["cold", "warm"]) {
      for (const term of TERMS) {
        const res = await cdp.evaluate(FIND(term));
        out.find[`${pass}:${term}`] = res;
        console.log(`${pass} find "${term}":`, JSON.stringify(res));
      }
    }
    const text = await cdp.evaluate(`(() => { const t = window.__pdfEditorDebug.pageTexts(); return { pages: t.length, withText: t.filter(Boolean).length }; })()`);
    out.pageText = text;
    console.log("page text cache:", JSON.stringify(text));
  } finally {
    cdp?.close();
    killTree(child);
    await sleep(600);
    if (!process.env.KEEP_PROFILE) try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* locked */ }
  }
  const file = path.join(__dirname, `.bigpdf-bench-${LABEL}.json`);
  fs.writeFileSync(file, JSON.stringify(out, null, 2));
  console.log(`Wrote ${path.relative(ROOT, file)}`);
}

main().catch((error) => { console.error(error); process.exit(1); });
