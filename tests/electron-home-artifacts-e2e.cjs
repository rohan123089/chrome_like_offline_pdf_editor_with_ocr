#!/usr/bin/env node
/**
 * "Claude artifacts" in Home's left bar, against the real app with its own profile:
 * shown only when the vault has an Artifacts folder, opens it, counts sorted notes,
 * and its highlight follows you in and out of the folder.
 */
const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const ELECTRON = require("electron");
const PORT = Number(process.env.PDF_EDITOR_E2E_PORT || 9457);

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
      resolve({ send, evaluate, close: () => ws.close() });
    };
  });
}

async function waitEval(cdp, expression, label, timeoutMs = 30000) {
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


async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ope-home-artifacts-e2e-"));
  const vault = path.join(tmp, "Organized");
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(vault, rel)), { recursive: true }); fs.writeFileSync(path.join(vault, rel), text); };
  put("Projects/Plan.md", "# Plan\n");
  if (process.env.ARTIFACTS_SAMPLE) fs.cpSync(process.env.ARTIFACTS_SAMPLE, path.join(vault, "Artifacts"), { recursive: true });
  else {
    put("Artifacts/All artifacts.md", "# All artifacts\n");
    put("Artifacts/Kula/One.md", "# One\n");
    put("Artifacts/Kula/Two.md", "# Two\n");
    put("Artifacts/Unsorted/Three.md", "# Three\n");
  }
  const want = Number(process.env.ARTIFACTS_COUNT || 3);
  let failed = 0;
  const check = (ok, name, detail) => { if (!ok) failed += 1; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${JSON.stringify(detail)}`}`); };
  let child = null, cdp = null;
  try {
    const flags = process.platform === "linux" && process.getuid() === 0 ? ["--no-sandbox"] : [];
    child = spawn(ELECTRON, [...flags, ROOT, `--remote-debugging-port=${PORT}`], { cwd: ROOT, env: { ...process.env, OPE_E2E_USER_DATA: path.join(tmp, "profile") }, stdio: "ignore", windowsHide: true });
    cdp = await connect(await pageTarget());
    const booted = `Boolean(window.__pdfEditorBooted && window.__pdfEditorDebug)`;
    await waitEval(cdp, booted, "app boot", 45000);
    const pin = async (folder) => {
      await cdp.evaluate(`(() => {
        window.__old = true;
        localStorage.setItem("chromeLikePdf.home.roots", JSON.stringify([{ id: "v", name: "Organized", kind: "electron", path: ${JSON.stringify(folder)}, addedAt: new Date().toISOString() }]));
        localStorage.setItem("chromeLikePdf.home.ui", JSON.stringify({ place: "root:v", locations: {}, views: {}, sort: "az", kind: "all" }));
        setTimeout(() => location.reload(), 50); return true; })()`);
      await waitEval(cdp, `!window.__old && ${booted}`, "reload", 45000);
      await cdp.evaluate(`window.__pdfEditorDebug.showHome(), true`);
    };
    const place = (id) => `document.querySelector('.homePlace[data-place="${id}"]')`;
    const current = `[...document.querySelectorAll(".homePlace.current")].map((n) => n.dataset.place)`;
    const folderEl = (rel) => `document.querySelector('#homeContent .homeFolder[data-rel="${rel}"]')`;
    await pin(vault);
    await waitEval(cdp, `Boolean(${place("artifacts")})`, "sidebar entry");
    const info = await cdp.evaluate(`({ label: ${place("artifacts")}.querySelector(".homePlaceLabel").textContent, count: Number(${place("artifacts")}.querySelector(".homePlaceCount")?.textContent), last: [...document.querySelectorAll(".homePlace")].filter((n) => !n.dataset.place.startsWith("online")).at(-1).dataset.place, current: ${current} })`);
    check(info.label === "Claude artifacts" && info.count === want, "entry shows with the number of sorted notes", info);
    check(info.last === "artifacts", "entry is last in Folders (below Drive)", info);
    check(info.current.join() === "root:v", "vault highlighted at first", info);
    await cdp.evaluate(`${place("artifacts")}.click()`);
    await waitEval(cdp, `Boolean(${folderEl("Artifacts/Kula")})`, "Artifacts folder open");
    check((await cdp.evaluate(current)).join() === "artifacts", "clicking opens the folder and moves the highlight", await cdp.evaluate(current));
    if (process.env.ARTIFACTS_SHOT) {
      await sleep(900);
      const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(process.env.ARTIFACTS_SHOT, Buffer.from(shot.data, "base64"));
    }
    await cdp.evaluate(`${place("root:v")}.click()`);
    await waitEval(cdp, `${current}.join() === "root:v"`, "highlight back on the vault");
    check(true, "clicking the vault moves the highlight back");
    const bare = path.join(tmp, "bare", "Organized");
    fs.mkdirSync(bare, { recursive: true }); fs.writeFileSync(path.join(bare, "Lonely.md"), "# x\n");
    await pin(bare);
    await waitEval(cdp, `Boolean(document.querySelector('#homeContent [data-rel="Lonely.md"]'))`, "bare vault listed");
    check(!(await cdp.evaluate(`Boolean(${place("artifacts")})`)), "no Artifacts folder, no entry");
  } catch (error) { failed += 1; console.error("FAIL ", error.message); } finally {
    cdp?.close(); killTree(child); await sleep(400);
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* temp */ }
  }
  process.exit(failed ? 1 : 0);
}

main();
