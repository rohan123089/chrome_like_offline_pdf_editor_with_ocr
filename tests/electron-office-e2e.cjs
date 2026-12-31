#!/usr/bin/env node
/**
 * Word and Excel editing in the real app, own profile, real key presses: open from Home, type, let Kula save by itself,
 * and look at the files on disk. Also: a file changed elsewhere, a view-only file, a change that can't be kept, history.
 */
const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const ELECTRON = require("electron");
const PORT = Number(process.env.PDF_EDITOR_E2E_PORT || 9459);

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



const { unzipSync, strFromU8 } = require("fflate");
const FIX = path.join(__dirname, "fixtures", "office");

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ope-office-e2e-")), vault = path.join(tmp, "Organized");
  fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
  const at = (n) => path.join(vault, n);
  for (const n of ["minutes.docx", "clinic-hours.xlsx"]) fs.copyFileSync(path.join(FIX, n), at(n));
  fs.copyFileSync(path.join(FIX, "clinic-hours.xlsx"), at("view-only.xlsx")); fs.chmodSync(at("view-only.xlsx"), 0o444);
  let failed = 0;
  const check = (ok, name, detail) => { if (!ok) failed += 1; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${JSON.stringify(detail)}`}`); };
  let child = null, cdp = null;
  const parts = (n) => unzipSync(new Uint8Array(fs.readFileSync(at(n))));
  const word = (n) => strFromU8(parts(n)["word/document.xml"]);
  const sheet = (n) => strFromU8(parts(n)["xl/worksheets/sheet1.xml"]);
  const ev = (x) => cdp.evaluate(x), until = (x, label, ms = 20000) => waitEval(cdp, x, label, ms);
  const wait = async (fn, label, ms = 20000) => { for (const t = Date.now(); Date.now() - t < ms; await sleep(150)) { try { if (fn()) return; } catch { /* mid-save */ } } throw new Error(`Timeout: ${label}`); };
  const type = async (text) => { for (const c of text) { await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", text: c, key: c, unmodifiedText: c }); await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: c }); await sleep(15); } };
  const press = async (key, code, vk, modifiers = 0) => { const k = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers }; await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...k, ...(key === "Enter" ? { type: "keyDown", text: "\r" } : {}) }); await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...k }); await sleep(60); };
  const click = async (x, y, n = 1) => { for (const type of ["mousePressed", "mouseReleased"]) await cdp.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: n }); await sleep(120); };
  const shot = async (name) => { if (!process.env.OFFICE_SHOTS) return; await sleep(500); const r = await cdp.send("Page.captureScreenshot", { format: "png" }); fs.writeFileSync(path.join(process.env.OFFICE_SHOTS, name), Buffer.from(r.data, "base64")); };
  const bar = `document.querySelector(".officeBar span")?.textContent`;
  const open = async (n) => {
    await ev(`window.__pdfEditorDebug.showHome(), true`);
    await until(`document.getElementById("fileViewer").hidden`, "viewer closed");
    await until(`Boolean(document.querySelector('#homeContent [data-rel="${n}"]'))`, `${n} listed`);
    await ev(`document.querySelector('#homeContent [data-rel="${n}"]').dispatchEvent(new MouseEvent("dblclick", { bubbles: true })), true`);
    await until(`Boolean(document.querySelector(".officeEdit")) && document.getElementById("fileViewerTitle").textContent === "${n}"`, `${n} open`, 40000);
  };
  const close = async () => { await ev(`document.getElementById("fileViewerCloseBtn").click(), true`); await until(`document.getElementById("fileViewer").hidden`, "closed"); };
  try {
    const flags = process.platform === "linux" && process.getuid() === 0 ? ["--no-sandbox"] : [];
    child = spawn(ELECTRON, [...flags, ROOT, `--remote-debugging-port=${PORT}`], { cwd: ROOT, env: { ...process.env, OPE_E2E_USER_DATA: path.join(tmp, "profile") }, stdio: process.env.OFFICE_LOG ? "inherit" : "ignore", windowsHide: true });
    cdp = await connect(await pageTarget());
    const booted = `Boolean(window.__pdfEditorBooted && window.__pdfEditorDebug)`;
    await until(booted, "boot", 45000);
    await ev(`(() => { window.__old = true;
      localStorage.setItem("chromeLikePdf.home.roots", JSON.stringify([{ id: "v", name: "Organized", kind: "electron", path: ${JSON.stringify(vault)}, addedAt: new Date().toISOString() }]));
      localStorage.setItem("chromeLikePdf.home.ui", JSON.stringify({ place: "root:v", locations: {}, views: {}, sort: "az", kind: "all" }));
      setTimeout(() => location.reload(), 50); return true; })()`);
    await until(`!window.__old && ${booted}`, "reload", 45000);
    await cdp.send("Runtime.enable");

    /* Word */
    await open("minutes.docx");
    const line = `[...document.querySelectorAll(".officePage *")].filter((n) => !n.children.length && /last|line\\./.test(n.textContent) && n.className.includes("layout-run")).at(-1)`;
    await until(`Boolean(${line})`, "document drawn", 40000);
    await sleep(700); await shot("word.png");
    const room = await ev(`document.querySelector(".officePage").getBoundingClientRect().width / innerWidth`); check(room > 0.85, "the document gets the width of the window", room);
    const before = fs.statSync(at("minutes.docx")).mtimeMs, old = parts("minutes.docx");
    await sleep(2500); check(fs.statSync(at("minutes.docx")).mtimeMs === before, "opening a Word file doesn't rewrite it");
    const r = await ev(`(() => { const e = ${line}; e.scrollIntoView({ block: "center" }); const b = e.getBoundingClientRect(); return [b.right - 1, b.top + b.height / 2]; })()`);
    await sleep(200); await click(r[0], r[1]); await press("End", "End", 35); await type(" Typed in Kula.");
    await wait(() => word("minutes.docx").replace(/<[^>]+>/g, "").includes("The last line. Typed in Kula."), "Word edit saved by itself");
    check(true, "typing in Word saves by itself");
    const now = parts("minutes.docx"), xml = word("minutes.docx");
    check(Object.keys(old).every((k) => now[k]), "every part of the Word file is still there", Object.keys(old).filter((k) => !now[k]));
    check(/<w:ins /.test(xml) && /commentReference|commentRangeStart/.test(xml) && /<w:tbl>/.test(xml) && /<w:drawing>/.test(xml) && /<w:numPr>|ListBullet/.test(xml), "tracked change, comment, table, picture and lists kept");
    await press("b", "KeyB", 66, 2); await type("BOLD"); await press("Escape", "Escape", 27);
    check(!(await ev(`document.getElementById("fileViewer").hidden`)), "Esc stays in the document");
    await close(); // straight away: closing must save
    check(/<w:b\/>[\s\S]{0,400}BOLD|<w:b w:val="(1|true)"\/>[\s\S]{0,400}BOLD/.test(word("minutes.docx")), "Ctrl+B is bold, and closing saves the last words");

    /* Excel */
    await open("clinic-hours.xlsx"); await until(`Boolean(document.querySelector(".officePage canvas"))`, "grid", 40000); await sleep(1200); await shot("excel.png");
    if (process.env.OFFICE_DBG) console.log("DBG", await ev(`document.activeElement.outerHTML.slice(0,200) + " || " + [...document.querySelectorAll(".officePage [tabindex]")].map((n) => n.className + ":" + n.tabIndex).join(", ")`));
    const first = parts("clinic-hours.xlsx");
    await press("ArrowDown", "ArrowDown", 40); await press("ArrowRight", "ArrowRight", 39); await press("ArrowRight", "ArrowRight", 39);
    await type("10"); await press("Enter", "Enter", 13);
    await wait(() => /<c r="C2"[^>]*><v>10<\/v>/.test(sheet("clinic-hours.xlsx")), "Excel edit saved by itself");
    check(/<c r="E5"[^>]*><f>SUM\(E2:E4\)<\/f><v>237.5<\/v>/.test(sheet("clinic-hours.xlsx")), "totals follow", sheet("clinic-hours.xlsx").match(/<c r="E5".*?<\/c>/)?.[0]);
    const after = parts("clinic-hours.xlsx"), lost = Object.keys(first).filter((k) => !after[k] && !/calcChain/.test(k));
    const same = Object.keys(first).filter((k) => /chart|media|comment|drawing|table|styles|theme/i.test(k));
    check(!lost.length && same.length > 5 && same.every((k) => Buffer.compare(Buffer.from(first[k]), Buffer.from(after[k])) === 0), "chart, picture, comment, table and styles untouched", { lost, same });
    await type("77"); await close(); // no Enter
    check(/<c r="C3"[^>]*><v>77<\/v>/.test(sheet("clinic-hours.xlsx")), "a half-typed cell is kept on close");

    /* changed somewhere else meanwhile */
    await open("clinic-hours.xlsx"); await until(`Boolean(document.querySelector(".officePage canvas"))`, "grid"); await sleep(800);
    fs.copyFileSync(path.join(FIX, "clinic-hours.xlsx"), at("clinic-hours.xlsx")); const theirs = fs.readFileSync(at("clinic-hours.xlsx"));
    await type("Mine"); await press("Enter", "Enter", 13);
    await wait(() => sheet("clinic-hours (copy).xlsx").includes("Mine"), "conflict copy");
    check(Buffer.compare(theirs, fs.readFileSync(at("clinic-hours.xlsx"))) === 0, "a version saved elsewhere is never overwritten"); await close();

    /* the file moves on while it's just being read: show the new version. After your own edits: ask. */
    await open("clinic-hours.xlsx"); await until(`Boolean(document.querySelector(".officePage canvas"))`, "grid"); await sleep(800);
    const live = `window.__pdfEditorDebug.officeEditor().model.getFormattedCellValue(0, 1, 1)`, headed = await ev(live);
    fs.copyFileSync(at("clinic-hours (copy).xlsx"), at("clinic-hours.xlsx")); await until(`/newer version/.test(${bar} || "")`, "newer version shown"); await until(`Boolean(document.querySelector(".officePage canvas"))`, "grid again");
    check(await ev(`window.__pdfEditorDebug.officeEditor().model.toXlsx().length > 0`) && Buffer.compare(fs.readFileSync(at("clinic-hours.xlsx")), fs.readFileSync(at("clinic-hours (copy).xlsx"))) === 0, "a newer version from elsewhere appears by itself, and isn't rewritten", headed); await sleep(600);
    await ev(`window.__pdfEditorDebug.officeEditor().model.setUserInput(0, 2, 3, "55"), true`); await wait(() => /<c r="C2"[^>]*><v>55<\/v>/.test(sheet("clinic-hours.xlsx")), "my edit");
    fs.copyFileSync(path.join(FIX, "clinic-hours.xlsx"), at("clinic-hours.xlsx")); await until(`/after you edited it here/.test(${bar} || "")`, "asked");
    await ev(`[...document.querySelectorAll(".officeBar button")].find((b) => b.textContent === "Keep mine as a copy").click(), true`); await wait(() => /<v>55<\/v>/.test(sheet("clinic-hours (copy 2).xlsx")), "kept both");
    check(Buffer.compare(theirs, fs.readFileSync(at("clinic-hours.xlsx"))) === 0, "after your own edits it asks first, and can keep both"); await close();

    /* a change that would cost something */
    await open("clinic-hours.xlsx"); await until(`Boolean(document.querySelector(".officePage canvas"))`, "grid"); await sleep(800);
    const intact = fs.readFileSync(at("clinic-hours.xlsx"));
    await ev(`window.__pdfEditorDebug.officeEditor().model.insertRows(0, 3, 1), true`);
    await until(`/without losing its charts/.test(${bar} || "")`, "warning"); await shot("excel-hold.png"); await sleep(2600);
    check(Buffer.compare(intact, fs.readFileSync(at("clinic-hours.xlsx"))) === 0, "adding a row warns and leaves the original alone");
    await ev(`[...document.querySelectorAll(".officeBar button")].find((b) => b.textContent === "Save as a copy").click(), true`);
    await wait(() => fs.existsSync(at("clinic-hours (copy 3).xlsx")), "copy saved"); await close(); check(true, "saved as a copy instead");

    check(!(await ev(`document.body.classList.contains("office-editing")`)), "Kula's own layout comes back after closing");
    await open("view-only.xlsx"); await until(`${bar} === "View only"`, "view only"); check(true, "a view-only file says so"); await close();
    const hist = []; (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.jsonl$/.test(e.name)) hist.push(...fs.readFileSync(p, "utf8").trim().split("\n").map((l) => JSON.parse(l))); } })(vault);
    const mine = hist.filter((h) => h.path === "minutes.docx"); check(mine.length === 2 && mine[0].base_hash, "history keeps the Word file from before your edits", mine.length);
  } catch (error) { failed += 1; console.error("FAIL ", error.message, await ev(bar).catch(() => "")); await shot("fail.png").catch(() => {}); } finally {
    cdp?.close(); killTree(child); await sleep(400);
    if (process.env.OFFICE_KEEP) fs.cpSync(vault, process.env.OFFICE_KEEP, { recursive: true });
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* temp */ }
  }
  process.exit(failed ? 1 : 0);
}

main();
