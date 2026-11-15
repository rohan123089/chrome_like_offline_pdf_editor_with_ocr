#!/usr/bin/env node
/**
 * Debug run: boot Electron, flood the vault index with fat docs, and measure
 * whether the renderer stays responsive (CDP evaluate latency + crash.log).
 *
 *   node tests/electron-ui-responsive-debug.cjs
 */
const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const ELECTRON = require("electron");
const PDFLib = require("pdf-lib");
const PORT = Number(process.env.PDF_EDITOR_E2E_PORT || 9461);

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

async function pageTarget(timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json`);
      const list = await res.json();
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
      const evaluate = async (expression, timeoutMs = 10000) => {
        const out = await Promise.race([
          send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }),
          new Promise((_, rej) => setTimeout(() => rej(new Error(`evaluate timeout after ${timeoutMs}ms`)), timeoutMs)),
        ]);
        if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description || out.exceptionDetails.text);
        return out.result.value;
      };
      resolve({ send, evaluate, close: () => ws.close() });
    };
  });
}

async function waitEval(cdp, expression, label, timeoutMs = 45000) {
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

function fatPages(n = 40) {
  const pages = [""];
  for (let i = 1; i <= n; i += 1) {
    pages.push(
      `Lecture page ${i}. The proximal tubule reabsorbs glucose via SGLT2 and SGLT1. ` +
        `Loop diuretics inhibit NKCC2 in the thick ascending limb. Thiazides act on the ` +
        `distal convoluted tubule and spare calcium. Page marker ${i} repeats: ` +
        `${"mechanism physiology pharmacology ".repeat(80)}`,
    );
  }
  return pages;
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kula-ui-resp-"));
  const docsDir = path.join(tmp, "docs");
  fs.mkdirSync(docsDir);
  const pdfPath = path.join(docsDir, "responsive-debug.pdf");
  const base = await PDFLib.PDFDocument.create();
  base.addPage([600, 800]);
  fs.writeFileSync(pdfPath, await base.save());
  const profileDir = path.join(tmp, "profile");
  fs.mkdirSync(profileDir);

  const child = spawn(ELECTRON, [ROOT, `--remote-debugging-port=${PORT}`, pdfPath], {
    cwd: ROOT,
    env: { ...process.env, OPE_E2E_USER_DATA: profileDir, ELECTRON_ENABLE_LOGGING: "" },
    stdio: "ignore",
    windowsHide: true,
  });

  let failed = 0;
  const check = (ok, name, detail = "") => {
    if (!ok) failed += 1;
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  };

  let cdp = null;
  try {
    cdp = await connect(await pageTarget());
    await waitEval(
      cdp,
      `Boolean(window.__pdfEditorBooted && window.__pdfEditorDebug && !window.__pdfEditorDebug.opening())`,
      "app boot",
    );

    const flood = await cdp.evaluate(`(async () => {
      const { enqueueVaultIngest, vaultIndexStats } = await import("./js/study/librarian/indexBridge.js");
      const pages = ${JSON.stringify(fatPages(50))};
      const jobs = [];
      for (let i = 0; i < 25; i += 1) {
        jobs.push(enqueueVaultIngest(
          { path: "/debug/lectures/L" + i + ".pdf", title: "L" + i, kind: "pdf", sha: "sha-" + i, privacy: "open", page_count: pages.length },
          { pages, force: true },
        ));
      }
      // Kick UI events while ingest is queued (pause path must not break).
      document.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      const firstWave = await Promise.race([
        Promise.allSettled(jobs.slice(0, 3)).then(() => "progress"),
        new Promise((r) => setTimeout(() => r("timeout"), 8000)),
      ]);
      const st = await vaultIndexStats();
      return { firstWave, docs: st.documents, chunks: st.chunks, backend: st.backend };
    })()`);

    check(flood.firstWave === "progress" || flood.docs > 0, "vault ingest makes progress under load", JSON.stringify(flood));

    const samples = [];
    const start = Date.now();
    while (Date.now() - start < 8000) {
      const t0 = Date.now();
      try {
        await cdp.evaluate("document.title", 3000);
        samples.push(Date.now() - t0);
      } catch (err) {
        samples.push(9999);
        console.log("evaluate error:", err.message);
      }
      await sleep(200);
    }

    const maxMs = Math.max(...samples);
    const p95 = samples.slice().sort((a, b) => a - b)[Math.floor(samples.length * 0.95)] || maxMs;
    const avg = Math.round(samples.reduce((a, b) => a + b, 0) / samples.length);
    check(maxMs < 2000, `CDP evaluate max < 2s during ingest (max=${maxMs}ms avg=${avg}ms p95=${p95}ms)`);
    check(p95 < 800, `CDP evaluate p95 < 800ms (p95=${p95}ms)`);

    // Pause-on-input must not deadlock the bridge (resume after quiet).
    const pauseRoundtrip = await cdp.evaluate(`(async () => {
      document.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
      await new Promise((r) => setTimeout(r, 100));
      const btn = document.getElementById("homeBtn") || document.querySelector("[data-tool]") || document.body;
      const t0 = performance.now();
      btn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      return performance.now() - t0;
    })()`, 5000);
    check(typeof pauseRoundtrip === "number" && pauseRoundtrip < 500, `click during pause stays under 500ms (${pauseRoundtrip}ms)`);

    const crashLog = path.join(profileDir, "logs", "crash.log");
    const logText = fs.existsSync(crashLog) ? fs.readFileSync(crashLog, "utf8") : "";
    check(!/unresponsive/.test(logText), "no unresponsive entries in e2e crash.log", logText.slice(-200));

    console.log(JSON.stringify({ flood, samples: { maxMs, p95, avg, n: samples.length } }, null, 2));
  } catch (err) {
    failed += 1;
    console.error("FAIL  debug run crashed:", err.message || err);
  } finally {
    try {
      cdp?.close();
    } catch {
      /* ignore */
    }
    killTree(child);
  }

  if (failed) {
    console.error(`ui-responsive-debug: ${failed} failed`);
    process.exit(1);
  }
  console.log("ui-responsive-debug: all checks passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
