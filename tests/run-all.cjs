/**
 * Headless Electron test runner.
 * Serves the project over localhost, loads each suite, prints a summary.
 *
 * Usage: node tests/run-all.cjs
 *    or: npm test
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const PORT = Number(process.env.PDF_EDITOR_TEST_PORT) || 8765;

const SUITES = [
  { name: "full-sweep", path: "/tests/full-sweep-tests.html", timeoutMs: 180000 },
  { name: "ui-button-sweep", path: "/tests/ui-button-sweep-tests.html", timeoutMs: 120000 },
  { name: "reliability", path: "/tests/reliability-tests.html", timeoutMs: 30000 },
  { name: "core-modules", path: "/tests/core-modules-tests.html", timeoutMs: 30000 },
  { name: "viewer-ux", path: "/tests/viewer-ux-tests.html", timeoutMs: 30000 },
  { name: "sticker-redact", path: "/tests/sticker-redact-tests.html", timeoutMs: 30000 },
];

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
  ".map": "application/json",
};

function contentType(filePath) {
  return MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream";
}

function startServer() {
  const server = http.createServer((req, res) => {
    try {
      const urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
      let rel = urlPath === "/" ? "/tests/index.html" : urlPath;
      const filePath = path.normalize(path.join(ROOT, rel));
      if (!filePath.startsWith(ROOT)) {
        res.writeHead(403);
        res.end("Forbidden");
        return;
      }
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      res.writeHead(200, { "Content-Type": contentType(filePath) });
      fs.createReadStream(filePath).pipe(res);
    } catch (error) {
      res.writeHead(500);
      res.end(String(error?.message || error));
    }
  });
  return new Promise((resolve) => {
    server.listen(PORT, "127.0.0.1", () => resolve(server));
  });
}

async function loadElectron() {
  try {
    const electronPath = require("electron");
    if (typeof electronPath === "string") {
      return await new Promise((resolve) => {
        const child = spawn(electronPath, [__filename, "--under-electron"], {
          stdio: "inherit",
          env: { ...process.env, PDF_EDITOR_TEST_PORT: String(PORT) },
        });
        child.on("exit", (code) => resolve({ relaunched: true, code: code ?? 1 }));
      });
    }
    return { relaunched: false };
  } catch (error) {
    throw new Error(`Electron is required to run browser tests: ${error.message}`);
  }
}

async function runUnderElectron(server) {
  const { app, BrowserWindow } = require("electron");
  await app.whenReady();

  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 900,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  const reports = [];
  let failed = 0;

  for (const suite of SUITES) {
    process.stdout.write(`\n▶ Running ${suite.name}…\n`);
    const url = `http://127.0.0.1:${PORT}${suite.path}`;
    await win.loadURL(url);
    let report;
    try {
      report = await win.webContents.executeJavaScript(`
        new Promise((resolve, reject) => {
          const start = Date.now();
          const timeout = ${suite.timeoutMs};
          const tick = () => {
            if (window.__TEST_REPORT__) return resolve(window.__TEST_REPORT__);
            if (Date.now() - start > timeout) {
              const out = document.getElementById("out");
              const text = out ? (out.textContent || "").slice(0, 800) : "";
              return reject(new Error("Timed out waiting for __TEST_REPORT__. Output: " + text));
            }
            setTimeout(tick, 120);
          };
          tick();
        })
      `);
    } catch (error) {
      report = {
        suite: suite.name,
        ok: false,
        passed: 0,
        failed: 1,
        total: 1,
        message: error.message,
        results: [],
      };
    }
    reports.push(report);
    if (!report.ok) failed += 1;
    const line = report.ok
      ? `✔ ${suite.name}: ${report.passed}/${report.total} passed`
      : `✖ ${suite.name}: ${report.passed || 0} passed, ${report.failed || 1} failed${report.message ? ` — ${report.message}` : ""}`;
    process.stdout.write(`${line}\n`);
    if (!report.ok && report.results?.length) {
      for (const r of report.results.filter((x) => !x.ok)) {
        process.stdout.write(`    • ${r.name}: ${r.message}\n`);
      }
    }
  }

  const totalPassed = reports.reduce((n, r) => n + (r.passed || 0), 0);
  const totalFailed = reports.reduce((n, r) => n + (r.failed || (r.ok ? 0 : 1)), 0);
  process.stdout.write(`\n═══ Summary: ${totalPassed} passed, ${totalFailed} failed across ${reports.length} suites ═══\n`);

  server.close();
  // Give the server a moment, then quit.
  setTimeout(() => {
    app.exit(failed ? 1 : 0);
  }, 200);
}

async function main() {
  const underElectron = process.argv.includes("--under-electron");
  if (!underElectron) {
    const launched = await loadElectron();
    if (launched.relaunched) {
      process.exit(launched.code);
      return;
    }
  }

  const server = await startServer();
  process.stdout.write(`Test server on http://127.0.0.1:${PORT}\n`);
  try {
    await runUnderElectron(server);
  } catch (error) {
    console.error(error);
    server.close();
    process.exit(1);
  }
}

main();
