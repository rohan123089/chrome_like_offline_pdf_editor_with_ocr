/**
 * Headless Electron test runner.
 * Serves the project over localhost, loads each suite, prints a summary.
 *
 * Usage: node tests/run-all.cjs
 *    or: npm test
 *
 * Node-only suites (no Electron) run first so CI stays fast when Electron hangs
 * or is unavailable for a subset of checks.
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const PORT = Number(process.env.PDF_EDITOR_TEST_PORT) || 8765;

/** Fast Node/ESM suites — no browser, no WASM render. */
const NODE_SUITES = [
  { name: "pdfium-tile-math", file: "tests/pdfium-tile-math-tests.mjs" },
  { name: "pdfium-render", file: "tests/pdfium-render-tests.mjs" },
  { name: "viewer-core-sanity", file: "tests/viewer-core-sanity.mjs" },
  { name: "viewer-backend-workflow", file: "tests/viewer-backend-workflow-tests.mjs" },
  { name: "document-space", file: "tests/document-space-tests.mjs" },
  { name: "workflow-bug-hunt", file: "tests/workflow-bug-hunt-tests.mjs" },
  { name: "zoom-tile-regression", file: "tests/zoom-tile-regression-tests.mjs" },
  { name: "virtualizer", file: "tests/virtualizer-tests.mjs" },
  { name: "home-model", file: "tests/home-model-tests.mjs" },
  { name: "phone-pairing", file: "tests/phone-pairing-tests.mjs" },
  { name: "clip-channel", file: "tests/clip-channel-tests.mjs" },
  { name: "live-sync", file: "tests/live-sync-tests.cjs" },
  { name: "memo-rules", file: "tests/memo-rules-tests.mjs" },
  { name: "mcp-temp-images", file: "tests/mcp-temp-images-tests.cjs" },
  { name: "note-validate", file: "tests/note-validate-tests.cjs" },
  { name: "drive-files", file: "tests/drive-files-tests.cjs" },
  { name: "terminal-host", file: "tests/terminal-host-tests.cjs" },
  { name: "todo", file: "tests/todo-model-tests.mjs" },
  { name: "keep-model", file: "tests/keep-model-tests.mjs" },
  { name: "keep-host", file: "tests/keep-host-tests.mjs" },
  { name: "html-preview", file: "tests/html-preview-tests.mjs" },
  { name: "note-export", file: "tests/note-export-tests.mjs" },
  { name: "new-note", file: "tests/new-note-tests.mjs" },
  { name: "ai-engines", file: "tests/ai-engines-tests.mjs" },
  { name: "model-registry", file: "tests/model-registry-tests.mjs" },
  { name: "study-deck", file: "tests/study-deck-tests.mjs" },
  { name: "question-set", file: "tests/question-set-tests.mjs" },
  { name: "md-quiz", file: "tests/md-quiz-tests.mjs" },
  { name: "quiz-sources", file: "tests/quiz-sources-tests.mjs" },
  { name: "vault-links", file: "tests/vault-links-tests.mjs" },
  { name: "obsidian-markdown", file: "tests/obsidian-markdown-tests.mjs" },
  { name: "md-tidy", file: "tests/md-tidy-tests.mjs" },
  { name: "md-editor", file: "tests/md-editor-tests.mjs" },
  { name: "note-slash", file: "tests/note-slash-tests.mjs" },
  { name: "wikilink-complete", file: "tests/wikilink-complete-tests.mjs" },
  { name: "split-heading-note", file: "tests/split-heading-note-tests.mjs" },
  { name: "ai-paragraphs", file: "tests/ai-paragraphs-tests.mjs" },
  { name: "proof", file: "tests/proof-tests.mjs" },
  { name: "hotkeys", file: "tests/hotkeys-tests.mjs" },
  { name: "word-lookup", file: "tests/word-lookup-tests.mjs" },
  { name: "link-rewrite", file: "tests/link-rewrite-tests.mjs" },
  { name: "note-types", file: "tests/note-types-tests.mjs" },
  { name: "print-layout", file: "tests/print-layout-tests.mjs" },
  { name: "palette-jump", file: "tests/palette-jump-tests.mjs" },
  { name: "broken-links", file: "tests/broken-links-tests.mjs" },
  { name: "backlinks", file: "tests/backlinks-tests.mjs" },
  { name: "nav-history", file: "tests/nav-history-tests.mjs" },
  { name: "docx-export", file: "tests/docx-export-tests.mjs" },
  { name: "open-kinds", file: "tests/open-kinds-tests.mjs" },
  { name: "xlsx-patch", file: "tests/xlsx-patch-tests.mjs" },
  { name: "chart-draw", file: "tests/chart-draw-tests.mjs" },
  { name: "app-update", file: "tests/app-update-tests.cjs" },
  { name: "sheet-workbook", file: "tests/sheet-workbook-tests.mjs" },
  { name: "rename-detect", file: "tests/rename-detect-tests.mjs" },
  { name: "proof-dict", file: "tests/proof-dict-tests.mjs" },
  { name: "note-files", file: "tests/note-files-tests.mjs" },
  { name: "note-home-layout", file: "tests/note-home-layout-tests.mjs" },
  { name: "split-view", file: "tests/split-view-tests.mjs" },
  { name: "doc-tabs", file: "tests/doc-tabs-tests.mjs" },
  { name: "find-text", file: "tests/find-text-tests.mjs" },
  { name: "tool-prefs", file: "tests/tool-prefs-tests.mjs" },
  { name: "edit-bar-layout", file: "tests/edit-bar-layout-tests.mjs" },
  { name: "print-pdf", file: "tests/print-pdf-tests.mjs" },
  { name: "text-markup", file: "tests/text-markup-tests.mjs" },
  { name: "outline-tree", file: "tests/outline-tree-tests.mjs" },
  { name: "annot-pdf", file: "tests/annot-pdf-tests.mjs" },
  { name: "save-controller", file: "tests/save-controller-tests.mjs" },
  { name: "file-save", file: "tests/file-save-tests.mjs" },
  { name: "home-file-ops", file: "tests/home-file-ops-tests.mjs" },
  { name: "home-journal-c7", file: "tests/home-journal-c7-tests.mjs" },
  { name: "doc-identity", file: "tests/doc-identity-tests.mjs" },
  { name: "page-plan", file: "tests/page-plan-tests.mjs" },
  { name: "syncthing-client", file: "tests/syncthing-client-tests.mjs" },
  { name: "recorder", file: "tests/recorder-tests.mjs" },
  { name: "recorder-router", file: "tests/recorder-router-tests.mjs" },
  { name: "asr-engine", file: "tests/asr-engine-tests.mjs" },
  { name: "shared-ocr", file: "tests/shared-ocr-tests.mjs" },
  { name: "ai-access", file: "tests/ai-access-tests.mjs" },
  { name: "agent-journal", file: "tests/agent-journal-tests.mjs" },
  { name: "agent-begin-task", file: "tests/agent-begin-task-tests.mjs" },
  { name: "agent-pack", file: "tests/agent-pack-tests.mjs" },
  { name: "agent-session-host", file: "tests/agent-session-host-tests.mjs" },
  { name: "agent-panel", file: "tests/agent-panel-tests.mjs" },
  { name: "mcp-cli", file: "tests/mcp-cli-tests.mjs" },
  { name: "agent-host", file: "tests/agent-host-tests.mjs" },
  { name: "clock", file: "tests/clock-tests.mjs" },
  { name: "study-full", file: "tests/study-full-tests.mjs" },
  { name: "claude-engine", file: "tests/claude-engine-tests.mjs" },
  { name: "export-bundle", file: "tests/export-bundle-tests.mjs" },
  { name: "nook-bundle", file: "tests/nook-bundle-tests.mjs" },
  { name: "nook-connect-notice", file: "tests/nook-connect-notice-tests.mjs" },
  { name: "nook-panel-model", file: "tests/nook-panel-model-tests.mjs" },
  { name: "capture-format", file: "tests/capture-format-tests.mjs" },
  { name: "satchel-contract-fixtures", file: "tests/satchel-contract-fixtures-tests.mjs" },
  { name: "inbox", file: "tests/inbox-tests.mjs" },
  { name: "inbox-move", file: "tests/inbox-move-tests.mjs" },
  { name: "folder-apps-journal", file: "tests/folder-apps-journal-tests.mjs" },
  { name: "practice-index", file: "tests/practice-index-tests.mjs" },
  { name: "progress-store", file: "tests/progress-store-tests.mjs" },
  { name: "right-dock", file: "tests/right-dock-tests.mjs" },
  { name: "ask-progress", file: "tests/ask-progress-tests.mjs" },
  { name: "privacy-zones", file: "tests/privacy-zones-tests.mjs" },
  { name: "atlas-graph", file: "tests/atlas-graph-tests.mjs" },
  { name: "inbox-electron", file: "tests/inbox-electron-tests.mjs" },
  { name: "inbox-seen", file: "tests/inbox-seen-tests.mjs" },
  { name: "workspace", file: "tests/workspace-tests.mjs" },
  { name: "sync-kit", file: "tests/sync-kit-tests.mjs" },
  { name: "import-bundle", file: "tests/import-bundle-tests.mjs" },
  { name: "fonts", file: "tests/fonts-tests.mjs" },
  { name: "tokens-hex-budget", file: "tests/tokens-hex-budget-tests.mjs" },
  { name: "writing-comfort", file: "tests/writing-comfort-tests.mjs" },
  { name: "vault-write", file: "tests/vault-write-tests.mjs" },
  { name: "journal-undo", file: "tests/journal-undo-tests.mjs" },
  { name: "journal-model", file: "tests/journal-model-tests.mjs" },
  { name: "approval-rules", file: "tests/approval-rules-tests.mjs" },
  { name: "guide-core", file: "tests/guide-core-tests.mjs" },
  { name: "guide-eval", file: "tests/guide-eval-tests.mjs" },
  { name: "mcp-journal-rules", file: "tests/mcp-journal-rules-tests.mjs" },
  { name: "approvals-enforce", file: "tests/approvals-enforce-tests.mjs" },
  { name: "approvals-ui", file: "tests/approvals-ui-tests.mjs" },
  { name: "folder-nav", file: "tests/folder-nav-tests.mjs" },
  { name: "heading-nav", file: "tests/heading-nav-tests.mjs" },
  { name: "link-list-nav", file: "tests/link-list-nav-tests.mjs" },
  { name: "focus-mode", file: "tests/focus-mode-tests.mjs" },
  { name: "doc-chrome-nav", file: "tests/doc-chrome-nav-tests.mjs" },
  { name: "binder-nav", file: "tests/binder-nav-tests.mjs" },
  { name: "vault-index", file: "tests/vault-index-tests.mjs" },
  { name: "ask-search", file: "tests/ask-search-tests.mjs" },
  { name: "ambient", file: "tests/ambient-tests.mjs" },
  { name: "home-ask", file: "tests/home-ask-tests.mjs" },
  { name: "cloud-vault", file: "tests/cloud-vault-tests.cjs" },
  { name: "cloud-vault-host", file: "tests/cloud-vault-host-tests.cjs" },
  { name: "card-sync", file: "tests/card-sync-tests.cjs" },
  { name: "cloud-vault-budget", file: "tests/cloud-vault-budget-tests.cjs" },
  { name: "cloud-account", file: "tests/cloud-account-tests.cjs" },
  { name: "calm-ports-cards", file: "tests/calm-ports-cards-tests.mjs" },
  { name: "look", file: "tests/look-tests.mjs" },
  { name: "check-tokens", file: "scripts/check-tokens.cjs" },
  { name: "check-contrast", file: "scripts/check-contrast.cjs" },
];

const SUITES = [
  { name: "full-sweep", path: "/tests/full-sweep-tests.html", timeoutMs: 180000 },
  { name: "ui-button-sweep", path: "/tests/ui-button-sweep-tests.html", timeoutMs: 120000 },
  { name: "reliability", path: "/tests/reliability-tests.html", timeoutMs: 30000 },
  { name: "core-modules", path: "/tests/core-modules-tests.html", timeoutMs: 30000 },
  { name: "fonts", path: "/tests/fonts-tests.html", timeoutMs: 30000 },
  { name: "writing-comfort", path: "/tests/writing-comfort-tests.html", timeoutMs: 30000 },
  { name: "viewer-ux", path: "/tests/viewer-ux-tests.html", timeoutMs: 30000 },
  { name: "doc-tabs-html", path: "/tests/doc-tabs-tests.html", timeoutMs: 30000 },
  { name: "sticker-redact", path: "/tests/sticker-redact-tests.html", timeoutMs: 30000 },
  { name: "text-edit", path: "/tests/text-edit-tests.html", timeoutMs: 90000 },
  { name: "page-edit", path: "/tests/page-edit-tests.html", timeoutMs: 90000 },
  { name: "bookmarks", path: "/tests/bookmark-tests.html", timeoutMs: 90000 },
  { name: "sidebar", path: "/tests/sidebar-tests.html", timeoutMs: 180000 },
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
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
};

function contentType(filePath) {
  return MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream";
}

function runNodeSuite(suite) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(ROOT, suite.file)], {
      cwd: ROOT,
      stdio: ["ignore", "pipe", "pipe"],
      env: process.env,
    });
    let out = "";
    child.stdout.on("data", (chunk) => {
      out += chunk;
      process.stdout.write(chunk);
    });
    child.stderr.on("data", (chunk) => {
      out += chunk;
      process.stderr.write(chunk);
    });
    child.on("exit", (code) => {
      resolve({
        suite: suite.name,
        ok: code === 0,
        passed: code === 0 ? 1 : 0,
        failed: code === 0 ? 0 : 1,
        total: 1,
        message: code === 0 ? undefined : `exit ${code}`,
        results: [],
        out,
      });
    });
  });
}

async function runNodeSuites() {
  const reports = [];
  let failed = 0;
  process.stdout.write(`\n── Node suites (${NODE_SUITES.length}) ──\n`);
  for (const suite of NODE_SUITES) {
    process.stdout.write(`\n▶ Running ${suite.name}…\n`);
    const report = await runNodeSuite(suite);
    reports.push(report);
    if (!report.ok) failed += 1;
    process.stdout.write(
      report.ok
        ? `✔ ${suite.name}: ok\n`
        : `✖ ${suite.name}: failed${report.message ? ` — ${report.message}` : ""}\n`,
    );
  }
  return { reports, failed };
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
  return new Promise((resolve, reject) => {
    server.once("error", (error) => {
      reject(new Error(`Test server can't listen on port ${PORT} (${error.code || error.message}). Set PDF_EDITOR_TEST_PORT to a free port.`));
    });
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
  // Electron's stdout doesn't always reach the parent console on Windows; mirror it to a file.
  const logFile = path.join(ROOT, "tests", ".browser-run.log");
  try {
    fs.writeFileSync(logFile, "");
    const write = process.stdout.write.bind(process.stdout);
    process.stdout.write = (chunk, ...rest) => {
      try {
        fs.appendFileSync(logFile, chunk);
      } catch {
        /* ignore */
      }
      return write(chunk, ...rest);
    };
  } catch {
    /* ignore */
  }
  for (const flag of ["disable-renderer-backgrounding", "disable-background-timer-throttling", "disable-backgrounding-occluded-windows"]) {
    app.commandLine.appendSwitch(flag);
  }
  await app.whenReady();

  // A never-shown window only gets one animation frame per second, so every `await frames()`
  // costs a second. Show it without focus, parked off-screen, so frames run at display rate.
  // PDF_EDITOR_TEST_VISIBLE=1 puts it on screen to watch a run.
  const visible = process.env.PDF_EDITOR_TEST_VISIBLE === "1";
  const win = new BrowserWindow({
    show: false,
    x: visible ? 40 : -20000,
    y: visible ? 40 : -20000,
    width: 1280,
    height: 900,
    skipTaskbar: !visible,
    focusable: visible,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });
  win.showInactive();
  if (!visible) win.setPosition(-20000, -20000);

  // The app's service worker serves cached files first; a leftover cache would test last run's code.
  await win.webContents.session.clearStorageData({ storages: ["serviceworkers", "cachestorage"] }).catch(() => {});
  // Saved settings from the last run (tool prefs, tabs, Home state) would make suites order- and history-dependent.
  await win.webContents.session
    .clearStorageData({ origin: `http://127.0.0.1:${PORT}`, storages: ["localstorage", "indexdb"] })
    .catch(() => {});

  const reports = [];
  let failed = 0;

  const only = String(process.env.PDF_EDITOR_ONLY_SUITES || "").split(",").map((s) => s.trim()).filter(Boolean);
  for (const suite of SUITES) {
    if (only.length && !only.includes(suite.name)) continue;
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
  process.stdout.write(`\n═══ Browser summary: ${totalPassed} passed, ${totalFailed} failed across ${reports.length} suites ═══\n`);

  server.close();
  // Give the server a moment, then quit.
  setTimeout(() => {
    app.exit(failed ? 1 : 0);
  }, 200);
}

async function main() {
  const underElectron = process.argv.includes("--under-electron");
  const skipNode = process.env.PDF_EDITOR_SKIP_NODE_TESTS === "1";

  // Node suites run only in the outer process (not again under Electron).
  if (!underElectron && !skipNode) {
    const nodeResult = await runNodeSuites();
    if (nodeResult.failed) {
      process.stdout.write(`\n═══ Node suites failed (${nodeResult.failed}) — aborting browser suites ═══\n`);
      process.exit(1);
      return;
    }
    if (process.env.PDF_EDITOR_SKIP_BROWSER_TESTS === "1") {
      process.stdout.write(`\n═══ Node suites: all ${nodeResult.reports.length} passed ═══\n`);
      process.exit(0);
      return;
    }
  }

  if (!underElectron) {
    const launched = await loadElectron();
    if (launched.relaunched) {
      process.exit(launched.code);
      return;
    }
  }

  let server;
  try {
    server = await startServer();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
    return;
  }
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
