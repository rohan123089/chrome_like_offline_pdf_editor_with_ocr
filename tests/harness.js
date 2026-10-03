/**
 * Tiny browser test harness used by all sweep suites.
 * Sets window.__TEST_REPORT__ when finished.
 */

const BENIGN_ERRORS = /ResizeObserver loop|AbortError|The user aborted a request/i;

/**
 * Uncaught errors inside the editor frame don't fail the step that caused them,
 * so collect them and report them as their own failure at finish().
 */
function watchUncaughtErrors() {
  const seen = [];
  const attached = new WeakSet();
  const record = (where, error) => {
    const message = String(error?.message || error?.reason?.message || error?.reason || error || "unknown error");
    if (BENIGN_ERRORS.test(message)) return;
    const line = `${where}: ${message.slice(0, 300)}`;
    if (seen.length < 10 && !seen.includes(line)) seen.push(line);
  };
  // Keyed by document: the frame's first about:blank window can be reused for the real page.
  const attach = (win, where) => {
    const doc = win?.document;
    if (!doc || attached.has(doc)) return;
    attached.add(doc);
    win.addEventListener("error", (event) => {
      // Resource load failures (img/script 404) arrive here too, with no error object.
      if (!event.error && !event.message) return;
      record(where, event.error || event.message);
    });
    win.addEventListener("unhandledrejection", (event) => record(`${where} (promise)`, event.reason));
  };
  const scan = () => {
    for (const frame of document.querySelectorAll("iframe")) {
      try {
        attach(frame.contentWindow, `frame ${frame.id || frame.src}`);
      } catch {
        /* cross-origin */
      }
    }
  };
  scan();
  const timer = setInterval(scan, 50);
  document.addEventListener("load", scan, true);
  return {
    errors: seen,
    stop() {
      clearInterval(timer);
    },
  };
}

export function createHarness(rootEl) {
  const results = [];
  let passed = 0;
  let failed = 0;
  const uncaught = watchUncaughtErrors();

  function assert(condition, message) {
    if (!condition) throw new Error(message || "Assertion failed");
  }

  function assertEq(actual, expected, message) {
    if (actual !== expected) {
      throw new Error(`${message || "assertEq"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
  }

  function assertApprox(actual, expected, tol, message) {
    if (!Number.isFinite(actual) || Math.abs(actual - expected) > tol) {
      throw new Error(`${message || "assertApprox"}: expected ~${expected} (±${tol}), got ${actual}`);
    }
  }

  /** A hung step fails on its own (and the suite moves on) instead of stalling the whole run. */
  async function test(name, fn, { timeoutMs = 60000 } = {}) {
    const started = performance.now();
    let timer = 0;
    try {
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs} ms`)), timeoutMs);
      });
      await Promise.race([Promise.resolve().then(() => fn({ assert, assertEq, assertApprox })), timeout]);
      const ms = Math.round(performance.now() - started);
      results.push({ name, ok: true, ms });
      passed += 1;
      logLine(`PASS  ${name} (${ms}ms)`);
    } catch (error) {
      const ms = Math.round(performance.now() - started);
      const message = error?.message || String(error);
      results.push({ name, ok: false, ms, message });
      failed += 1;
      logLine(`FAIL  ${name} — ${message}`);
    } finally {
      clearTimeout(timer);
    }
  }

  function logLine(text) {
    if (!rootEl) return;
    rootEl.textContent += `${text}\n`;
  }

  function finish(suiteName) {
    uncaught.stop();
    if (uncaught.errors.length) {
      const message = uncaught.errors.join(" | ");
      results.push({ name: "no uncaught errors in the editor", ok: false, ms: 0, message });
      failed += 1;
      logLine(`FAIL  no uncaught errors in the editor — ${message}`);
    }
    const report = {
      suite: suiteName,
      passed,
      failed,
      total: passed + failed,
      ok: failed === 0,
      results,
      finishedAt: new Date().toISOString(),
    };
    window.__TEST_REPORT__ = report;
    if (rootEl) {
      rootEl.textContent += `\n——\n${suiteName}: ${passed} passed, ${failed} failed of ${report.total}\n`;
      rootEl.dataset.status = report.ok ? "pass" : "fail";
    }
    document.title = report.ok ? `PASS ${suiteName}` : `FAIL ${suiteName}`;
    return report;
  }

  return { assert, assertEq, assertApprox, test, finish, results };
}

export async function loadScript(src) {
  await new Promise((resolve, reject) => {
    const el = document.createElement("script");
    el.src = src;
    el.onload = () => resolve();
    el.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.head.appendChild(el);
  });
}

export async function ensurePdfLibs() {
  if (!window.PDFLib) await loadScript("../libs/pdf-lib.min.js");
  if (!window.pdfjsLib) {
    await loadScript("../libs/pdf.min.js");
    if (window.pdfjsLib?.GlobalWorkerOptions) {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = "../libs/pdf.worker.min.js";
    }
  }
}
