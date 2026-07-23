/**
 * Tiny browser test harness used by all sweep suites.
 * Sets window.__TEST_REPORT__ when finished.
 */

export function createHarness(rootEl) {
  const results = [];
  let passed = 0;
  let failed = 0;

  function assert(condition, message) {
    if (!condition) throw new Error(message || "Assertion failed");
  }

  function assertEq(actual, expected, message) {
    if (actual !== expected) {
      throw new Error(`${message || "assertEq"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
  }

  function assertApprox(actual, expected, tol, message) {
    if (Math.abs(actual - expected) > tol) {
      throw new Error(`${message || "assertApprox"}: expected ~${expected} (±${tol}), got ${actual}`);
    }
  }

  async function test(name, fn) {
    const started = performance.now();
    try {
      await fn({ assert, assertEq, assertApprox });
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
    }
  }

  function logLine(text) {
    if (!rootEl) return;
    rootEl.textContent += `${text}\n`;
  }

  function finish(suiteName) {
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
