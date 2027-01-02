#!/usr/bin/env node
/**
 * Launch smoke test + screenshots for the real Electron app (built to run on macOS CI, but
 * works on any OS so it can be tried locally).
 *
 *   node tests/mac-smoke.cjs [--app <path to Kula executable>] [--out <dir>]
 *
 * Without --app it runs `electron .` from the repo. On CI, --app points inside the freshly
 * built Kula.app (…/Kula.app/Contents/MacOS/Kula) so the *packaged* bundle is what gets tested.
 *
 * Add --show to make the window visible, so the whole-screen capture shows the real window
 * (title bar, traffic lights, menu bar). It then also starts a third time with a Markdown note and
 * does best-effort checks (note, Settings, AI panel, bridge) that are reported but never fail the run.
 *
 * It starts the app twice, each with a throwaway profile (OPE_E2E_USER_DATA):
 *   1. no file  → waits for the app to boot, saves 01-home.png
 *   2. with PDF → waits for the PDF to render, saves 02-pdf-open.png
 * Screenshots come from the page itself (CDP), so they work on a headless runner. On macOS it
 * also grabs a whole-screen capture (best effort) so you can see the real window chrome.
 * Console errors are collected into report.json. Exit code is non-zero only if the app fails
 * to boot or to open the PDF.
 */
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const PORT = Number(process.env.PDF_EDITOR_E2E_PORT || 9461);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function arg(name, fallback = "") {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const APP = arg("--app");
const SHOW = process.argv.includes("--show");
const OUT = path.resolve(arg("--out", path.join(ROOT, "smoke-out")));
fs.mkdirSync(OUT, { recursive: true });

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  try {
    if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else child.kill("SIGKILL");
  } catch {
    /* already gone */
  }
}

async function pageTarget(timeoutMs = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      const page = list.find((t) => t.type === "page" && /chrome_like_offline_pdf_editor\.html/.test(t.url));
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {
      /* not up yet */
    }
    await sleep(300);
  }
  throw new Error("Electron debug target never appeared (app did not start or crashed)");
}

function connect(url, onEvent) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    let seq = 0;
    const pending = new Map();
    ws.onmessage = (msg) => {
      const data = JSON.parse(msg.data);
      if (!data.id) return onEvent?.(data);
      const entry = pending.get(data.id);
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
      resolve({ send, evaluate, close: () => ws.close() });
    };
  });
}

async function waitEval(cdp, expression, label, timeoutMs) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeoutMs) {
    try {
      last = await cdp.evaluate(expression);
      if (last) return last;
    } catch (error) {
      last = error.message;
    }
    await sleep(250);
  }
  throw new Error(`Timeout waiting for ${label} (last: ${JSON.stringify(last)})`);
}

async function launch({ pdfPath, profileDir, errors, tag }) {
  const flags = [`--remote-debugging-port=${PORT}`];
  // CI containers (and root on Linux) cannot use the Chromium sandbox; macOS does not need this.
  if (process.platform === "linux") flags.push("--no-sandbox");
  const args = APP ? [...flags] : [ROOT, ...flags];
  if (pdfPath) args.push(pdfPath);
  const child = spawn(APP || require("electron"), args, {
    cwd: ROOT,
    env: { ...process.env, OPE_E2E_USER_DATA: profileDir, ELECTRON_ENABLE_LOGGING: "", ...(SHOW ? { OPE_E2E_SHOW: "1" } : {}) },
    stdio: "ignore",
  });
  child.on("error", (e) => errors.push({ tag, kind: "spawn", text: String(e) }));
  const cdp = await connect(await pageTarget(), (ev) => {
    if (ev.method === "Runtime.exceptionThrown") {
      const d = ev.params.exceptionDetails;
      errors.push({ tag, kind: "exception", text: d.exception?.description || d.text });
    } else if (ev.method === "Runtime.consoleAPICalled" && ev.params.type === "error") {
      errors.push({ tag, kind: "console.error", text: ev.params.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 400) });
    }
  });
  await cdp.send("Runtime.enable");
  return { child, cdp };
}

async function shot(cdp, name) {
  const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(OUT, name), Buffer.from(data, "base64"));
  console.log(`saved ${name}`);
}

/** Whole-screen capture with the OS tool. Needs a real display, so it is best effort. */
function screenShot(name) {
  if (process.platform !== "darwin") return;
  const r = spawnSync("screencapture", ["-x", path.join(OUT, name)], { stdio: "ignore" });
  console.log(r.status === 0 ? `saved ${name}` : `screencapture failed (${r.status}) — skipped ${name}`);
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kula-smoke-"));
  const PDFLib = require("pdf-lib");
  const pdf = await PDFLib.PDFDocument.create();
  const font = await pdf.embedFont(PDFLib.StandardFonts.Helvetica);
  for (let i = 1; i <= 3; i += 1) {
    const page = pdf.addPage([612, 792]);
    page.drawText(`Kula smoke test — page ${i}`, { x: 72, y: 700, size: 28, font });
    page.drawText("The quick brown fox jumps over the lazy dog.", { x: 72, y: 650, size: 14, font });
  }
  const pdfPath = path.join(tmp, "Smoke test.pdf");
  fs.writeFileSync(pdfPath, await pdf.save());

  const errors = [];
  const report = {
    platform: process.platform,
    arch: process.arch,
    app: APP || "electron . (repo)",
    startedAt: new Date().toISOString(),
    steps: [],
  };
  let failed = false;
  const step = (name, ok, detail = "") => {
    report.steps.push({ name, ok, detail });
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
    if (!ok) failed = true;
  };

  let run = null;
  try {
    // 1. Bare launch.
    run = await launch({ profileDir: path.join(tmp, "p1"), errors, tag: "home" });
    await waitEval(run.cdp, "Boolean(window.__pdfEditorBooted)", "app boot", 60000);
    await sleep(2500); // let Home finish drawing
    report.electron = await run.cdp.evaluate("navigator.userAgent").catch(() => "");
    await shot(run.cdp, "01-home.png");
    screenShot("01-home-screen.png");
    step("app boots (packaged build)", true, `${process.platform}/${process.arch}`);
  } catch (err) {
    step("app boots (packaged build)", false, err.message);
  } finally {
    killTree(run?.child);
    run?.cdp.close();
    run = null;
  }
  await sleep(1000);

  try {
    // 2. Launch with a PDF.
    run = await launch({ pdfPath, profileDir: path.join(tmp, "p2"), errors, tag: "pdf" });
    await waitEval(
      run.cdp,
      `Boolean(window.__pdfEditorBooted && window.__pdfEditorDebug && !window.__pdfEditorDebug.opening() && document.querySelector('.overlay[data-page="1"]'))`,
      "PDF open",
      90000,
    );
    await sleep(2500); // let pdfium paint the pages
    const info = await run.cdp.evaluate(`({ canvases: document.querySelectorAll("canvas").length,
      name: document.getElementById("fileNameLabel")?.textContent || "" })`);
    await shot(run.cdp, "02-pdf-open.png");
    screenShot("02-pdf-open-screen.png");
    step("opens a PDF and renders it", info.canvases > 0 && /Smoke test/.test(info.name), JSON.stringify(info));
  } catch (err) {
    step("opens a PDF and renders it", false, err.message);
  } finally {
    killTree(run?.child);
    run?.cdp.close();
  }


  // 3. Best-effort tour (only with --show): a note, Settings, the AI/Agent panel, the bridge.
  // These are reported as PASS/WARN and never fail the run; the aim is to see what works on a Mac.
  if (SHOW) {
    const soft = (name, ok, detail = "") => {
      report.steps.push({ name, ok, soft: true, detail });
      console.log(`${ok ? "PASS" : "WARN"}  ${name}${detail ? ` — ${detail}` : ""}`);
    };
    const notePath = path.join(tmp, "Smoke note.md");
    fs.writeFileSync(
      notePath,
      [
        "---",
        "tags: [smoke]",
        "---",
        "# Smoke note",
        "",
        "A paragraph with **bold**, *italic* and a [[Linked note]].",
        "",
        "| Drug | Class |",
        "| --- | --- |",
        "| Lisinopril | ACE inhibitor |",
        "",
        "- [ ] a to-do item",
        "",
        "```js",
        "console.log('code block');",
        "```",
        "",
        "Math: $E = mc^2$",
        "",
      ].join("\n"),
    );
    run = null;
    try {
      run = await launch({ pdfPath: notePath, profileDir: path.join(tmp, "p3"), errors, tag: "note" });
      await waitEval(run.cdp, "Boolean(window.__pdfEditorBooted)", "app boot", 60000);
      await sleep(5000);
      const note = await run.cdp.evaluate(`({ label: document.getElementById("fileNameLabel")?.textContent || "",
        hasHeading: /Smoke note/.test(document.body.innerText), hasTable: Boolean(document.querySelector("table")),
        hasKatex: Boolean(document.querySelector(".katex")), hasCode: Boolean(document.querySelector("pre code, .cm-content")) })`);
      await shot(run.cdp, "03-note.png");
      screenShot("03-note-screen.png");
      soft("opens a Markdown note", note.hasHeading, JSON.stringify(note));

      await run.cdp.evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: ",", metaKey: true, bubbles: true }))`);
      await sleep(1500);
      const settings = await run.cdp.evaluate(`({ text: (document.body.innerText.match(/Settings[^\\n]*/) || [""])[0],
        sync: /Sharing & sync|Sync/.test(document.body.innerText) })`);
      await shot(run.cdp, "04-settings.png");
      soft("Settings opens (Cmd+,)", /Settings/.test(settings.text), JSON.stringify(settings));
      await run.cdp.evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: ",", metaKey: true, bubbles: true }))`);
      await sleep(500);

      await run.cdp.evaluate(`(document.getElementById("aiToolsMenubarBtn") || document.getElementById("aiBtn"))?.click()`);
      await sleep(2000);
      const ai = await run.cdp.evaluate(`(() => { const p = document.getElementById("aiPanel");
        return { open: Boolean(p && !p.hidden), engines: [...(document.querySelectorAll("#agentPicker option"))].map((o) => o.textContent.trim()).slice(0, 12),
          status: document.getElementById("agentStatus")?.textContent || "", fix: document.getElementById("agentFix")?.textContent || "" }; })()`);
      await shot(run.cdp, "05-ai-panel.png");
      screenShot("05-ai-panel-screen.png");
      soft("AI / Agent panel opens", ai.open, JSON.stringify(ai));

      const bridge = await run.cdp.evaluate(`Object.keys(window.electronAPI || {}).length`);
      soft("Electron bridge present", bridge > 0, `${bridge} methods`);
      const term = require("../electron/terminalHost.cjs").planTerminal("darwin", tmp, () => false);
      soft("Open-terminal plan on macOS", Array.isArray(term) && term.length > 0, JSON.stringify(term));
      for (const bin of ["syncthing", "whisper"]) {
        const found = APP ? fs.existsSync(path.join(path.dirname(APP), "..", "Resources", bin)) : false;
        soft(`${bin} bundled in the app`, found, found ? "present" : "not in Kula.app (expected: Windows-only)");
      }
    } catch (err) {
      soft("tour of note, Settings and AI panel", false, err.message);
    } finally {
      killTree(run?.child);
      run?.cdp.close();
    }
  }

  report.consoleErrors = errors;
  fs.writeFileSync(path.join(OUT, "report.json"), JSON.stringify(report, null, 2));
  const md = [
    `### Kula launch smoke test (${process.platform}/${process.arch})`,
    ...report.steps.map((s) => `- ${s.ok ? "✅" : s.soft ? "⚠️" : "❌"} ${s.name}${s.detail ? ` — \`${s.detail}\`` : ""}`),
    `- Console errors seen: ${errors.length}`,
    "",
  ].join("\n");
  fs.writeFileSync(path.join(OUT, "summary.md"), md);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
