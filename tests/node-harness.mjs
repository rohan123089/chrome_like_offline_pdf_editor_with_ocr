/**
 * Shared Node test harness — counts per-test pass/fail for workflow suites.
 */
export function createNodeHarness(suiteName) {
  let passed = 0;
  let failed = 0;
  const results = [];

  function assert(cond, msg) {
    if (!cond) throw new Error(msg || "assertion failed");
  }

  function assertEq(a, b, msg) {
    if (a !== b) {
      throw new Error(`${msg || "assertEq"}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
    }
  }

  function assertApprox(a, b, tol = 1e-6, msg) {
    if (!Number.isFinite(a) || Math.abs(a - b) > tol) {
      throw new Error(`${msg || "assertApprox"}: expected ~${b} (±${tol}), got ${a}`);
    }
  }

  function assertThrows(fn, msg) {
    let threw = false;
    try {
      fn();
    } catch {
      threw = true;
    }
    assert(threw, msg || "expected throw");
  }

  async function test(name, fn, { timeoutMs = Number(process.env.PDF_EDITOR_TEST_TIMEOUT_MS) || 30000 } = {}) {
    let timer = null;
    try {
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs} ms`)), timeoutMs);
      });
      await Promise.race([Promise.resolve().then(() => fn({ assert, assertEq, assertApprox, assertThrows })), timeout]);
      passed += 1;
      results.push({ name, ok: true });
      console.log(`  ✔ ${name}`);
    } catch (err) {
      failed += 1;
      const message = err?.message || String(err);
      results.push({ name, ok: false, message });
      console.error(`  ✖ ${name}: ${message}`);
    } finally {
      clearTimeout(timer);
    }
  }

  function finish() {
    const ok = failed === 0;
    console.log(
      `\n═══ ${suiteName}: ${passed} passed, ${failed} failed of ${passed + failed} ═══\n`,
    );
    if (!ok) process.exitCode = 1;
    return { suite: suiteName, ok, passed, failed, total: passed + failed, results };
  }

  return { assert, assertEq, assertApprox, assertThrows, test, finish };
}
