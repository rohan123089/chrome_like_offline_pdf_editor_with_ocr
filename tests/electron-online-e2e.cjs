#!/usr/bin/env node
/**
 * Home > Online in the real app, own profile, with a fake Google and a fake claude.ai on this computer:
 * two Google accounts, open + edit + save back, move, copy into the vault; two Claude accounts with separate sign-ins,
 * an opened artifact filed as a note, and the website getting out of the way of menus and other pages.
 */
const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const ELECTRON = require("electron");
const PORT = Number(process.env.PDF_EDITOR_E2E_PORT || 9458);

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



const http = require("node:http");
const { fakeGoogle, FOLDER } = require("./helpers/fake-google.cjs");
const A = "one@gmail.com", B = "two@school.edu";

async function main() {
  const g = await fakeGoogle();
  const PDFLib = require("pdf-lib");
  const doc = await PDFLib.PDFDocument.create(); doc.addPage([400, 500]);
  const klass = g.put(A, "Pharmacology", "", { mimeType: FOLDER });
  const note = g.put(A, "Beta blockers.md", "# Beta blockers\n\nstart\n");
  g.put(A, "Lecture 12.pdf", Buffer.from(await doc.save()), { mimeType: "application/pdf" });
  g.put(A, "Personal statement", "", { mimeType: "application/vnd.google-apps.document" });
  const hours = g.put(A, "Hours.xlsx", fs.readFileSync(path.join(__dirname, "fixtures", "office", "clinic-hours.xlsx")), { mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  g.put(B, "Clerkship list.xlsx", "x", { mimeType: "application/x" });
  const seen = [];
  const claude = http.createServer((q, r) => {
    seen.push({ url: q.url, cookie: q.headers.cookie || "" });
    r.writeHead(200, { "Content-Type": "text/html", ...(q.headers.cookie ? {} : { "Set-Cookie": `who=${seen.length}; Max-Age=9999` }) });
    r.end(`<title>${q.url.startsWith("/artifact/") ? "Kula test artifact | Claude" : "Claude"}</title><body style="background:#dfe8ff"><h1>Fake Claude</h1>`);
  });
  await new Promise((r) => claude.listen(0, "127.0.0.1", r));
  const claudeHome = `http://127.0.0.1:${claude.address().port}/`;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ope-online-e2e-")), vault = path.join(tmp, "Organized");
  for (const d of ["Projects", "Medical School/Pharm"]) fs.mkdirSync(path.join(vault, d), { recursive: true });
  fs.writeFileSync(path.join(vault, "Projects", "Plan.md"), "# Plan\n");
  fs.writeFileSync(path.join(vault, "Medical School", "Pharm", "x.md"), "# x\n");
  let failed = 0;
  const check = (ok, name, detail) => { if (!ok) failed += 1; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${JSON.stringify(detail)}`}`); };
  let child = null, cdp = null;
  const start = async () => {
    const flags = process.platform === "linux" && process.getuid() === 0 ? ["--no-sandbox"] : [];
    child = spawn(ELECTRON, [...flags, ROOT, `--remote-debugging-port=${PORT}`], { cwd: ROOT, stdio: process.env.ONLINE_LOG ? "inherit" : "ignore", windowsHide: true,
      env: { ...process.env, OPE_E2E_USER_DATA: path.join(tmp, "profile"), KULA_ONLINE_TEST: JSON.stringify({ googleBase: g.base, claudeHome }) } });
    cdp = await connect(await pageTarget());
    await waitEval(cdp, `Boolean(window.__pdfEditorBooted && window.__pdfEditorDebug)`, "app boot", 45000);
  };
  const ev = (x) => cdp.evaluate(x), until = (x, label, ms) => waitEval(cdp, x, label, ms);
  const wait = async (fn, label, ms = 15000) => { for (const t = Date.now(); Date.now() - t < ms; await sleep(150)) if (fn()) return; throw new Error(`Timeout: ${label}`); };
  const shot = async (name) => { if (!process.env.ONLINE_SHOTS) return; await sleep(500); const r = await cdp.send("Page.captureScreenshot", { format: "png" }); fs.writeFileSync(path.join(process.env.ONLINE_SHOTS, name), Buffer.from(r.data, "base64")); };
  const place = (label) => `[...document.querySelectorAll(".homePlace")].find((n) => n.querySelector(".homePlaceLabel").textContent === ${JSON.stringify(label)})`;
  const press = (sel, text) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((n) => n.textContent.trim() === ${JSON.stringify(text)})`;
  const click = async (x, label) => { await until(`Boolean(${x})`, label || x); await ev(`${x}.click(), true`); };
  const add = async (kind) => { await click(place("Add account"), "Add account"); await click(press(".olMenu button", kind)); };
  const row = (name) => `[...document.querySelectorAll(".olRow")].find((n) => n.title === ${JSON.stringify(name)})`;
  const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter((t) => t.url.startsWith(claudeHome));
  const home = async () => { await ev(`window.__pdfEditorDebug.showHome(), true`); };
  try {
    await start();
    await ev(`(() => { window.__old = true;
      localStorage.setItem("chromeLikePdf.runtimeConfig", JSON.stringify({ googleClientId: "id", googleClientSecret: "secret" }));
      localStorage.setItem("chromeLikePdf.home.roots", JSON.stringify([{ id: "v", name: "Organized", kind: "electron", path: ${JSON.stringify(vault)}, addedAt: new Date().toISOString() }]));
      localStorage.setItem("chromeLikePdf.home.ui", JSON.stringify({ place: "root:v", locations: {}, views: {}, sort: "az", kind: "all" }));
      setTimeout(() => location.reload(), 50); return true; })()`);
    await until(`!window.__old && Boolean(window.__pdfEditorBooted && window.__pdfEditorDebug)`, "reload", 45000);
    await home();

    for (const who of [A, B]) { g.next = who; await add("Google Drive"); await click(press(".olCard button", "Open browser")); await until(`Boolean(${place(who)}) && document.querySelector(".olWho h1")?.textContent === ${JSON.stringify(who)}`, `account ${who}`); }
    check(/select_account/.test(g.lastAuth.prompt), "Google asks which account");
    await until(`Boolean(${row("Clerkship list.xlsx")})`, "second account's files");
    check(!(await ev(`Boolean(${row("Beta blockers.md")})`)), "second account shows only its own files");
    await click(place(A)); await until(`Boolean(${row("Beta blockers.md")})`, "first account's files");
    await shot("drive.png");

    await click(row("Beta blockers.md"));
    await until(`!document.getElementById("noteDoc")?.hidden && /Beta blockers/.test(document.getElementById("noteDoc")?.textContent || "")`, "note open in Kula");
    check(!(await ev(`Boolean(document.querySelector(".olLayer"))`)), "opening a file leaves the list");
    const cache = path.join(tmp, "profile", "online-files"), dir = fs.readdirSync(cache).find((k) => JSON.parse(fs.readFileSync(path.join(cache, k, "about.json"))).id === note);
    const local = path.join(cache, dir, "Beta blockers.md");
    const wrote = await ev(`window.electronAPI.readTextFile(${JSON.stringify(local)}).then((r) => window.electronAPI.writeTextFile(${JSON.stringify(local)}, "# Beta blockers\\n\\nedited in Kula\\n", { expectMtime: r.mtimeMs })).then((r) => JSON.stringify(r).slice(0, 200), (e) => String(e))`);
    await wait(() => g.drives[A].get(note).body.toString().includes("edited in Kula"), `edit reaches Drive (${wrote})`);
    check(true, "edit made with Kula's note saver reaches the right Drive account");

    await home(); await click(place(A)); await click(row("Lecture 12.pdf"));
    await until(`Boolean(document.querySelector('.overlay[data-page="1"]')) && /online-files/.test(window.__pdfEditorDebug.docFile().sourcePath || "")`, "Drive PDF open in the editor");
    check(true, "PDF from Drive opens in the PDF editor");

    await home(); await click(place(A)); await click(row("Hours.xlsx"));
    await until(`Boolean(window.__pdfEditorDebug.officeEditor()?.model)`, "Drive spreadsheet open in the editor", 40000);
    await ev(`window.__pdfEditorDebug.officeEditor().model.setUserInput(0, 2, 3, "10"), true`);
    const driveSheet = () => require("fflate").unzipSync(new Uint8Array(g.drives[A].get(hours).body));
    await wait(() => /<c r="C2"[^>]*><v>10<\/v>/.test(Buffer.from(driveSheet()["xl/worksheets/sheet1.xml"]).toString()), "Excel edit reaches Drive");
    check(Object.keys(driveSheet()).some((k) => /charts\/chart/.test(k)), "an Excel edit goes back to Drive with its chart");

    await home(); await click(place(A)); await until(`Boolean(${row("Beta blockers.md")})`, "list again");
    await ev(`${row("Beta blockers.md")}.querySelector(".olMore").click(), true`); await shot("menu.png");
    await click(press(".olMenu button", "Move to another Drive folder…")); await click(press(".olPick button", "Pharmacology"));
    await until(`/No folders inside/.test(document.querySelector(".olPick")?.textContent || "")`, "inside the folder"); await click(press(".olCard button", "Move here"));
    await wait(() => g.drives[A].get(note).parents[0] === klass, "moved on Drive"); check(true, "file moves between Drive folders");
    await until(`!${row("Beta blockers.md")} && Boolean(${row("Pharmacology")})`, "list refreshed"); await click(row("Pharmacology")); await until(`Boolean(${row("Beta blockers.md")})`, "in folder");
    await ev(`${row("Beta blockers.md")}.querySelector(".olMore").click(), true`); await click(press(".olMenu button", "Move into Kula…"));
    await click(press(".olPick button", "Medical School/Pharm")); await click(press(".olCard button", "Move here")); await click(press(".olCard button", "Move it"));
    await wait(() => g.drives[A].get(note).trashed, "trashed on Drive");
    check(/edited in Kula/.test(fs.readFileSync(path.join(vault, "Medical School/Pharm/Beta blockers.md"), "utf8")), "file moves off Drive into the vault, with the edit");

    for (const [i, name] of ["Personal", "School"].entries()) { await add("Claude"); await until(`Boolean(document.querySelector(".olCard input"))`, "name box"); await ev(`document.querySelector(".olCard input").value = ${JSON.stringify(name)}, true`); await click(press(".olCard button", "Add")); await until(`document.querySelector(".olNote")?.textContent === "Claude" && document.querySelector(".olWho h1").textContent === ${JSON.stringify(name)}`, `${name} loaded`); await wait(() => seen.filter((s) => s.url === "/").length === i + 1, `${name}'s own Claude page`); }
    check((await targets()).length === 2 && seen.filter((s) => s.url === "/" && !s.cookie).length === 2, "two Claude accounts, separate sign-ins", seen);
    await shot("claude.png");
    const page = await connect((await targets()).at(0).webSocketDebuggerUrl);
    const spot = await ev(`(() => { const w = document.querySelector(".olWeb").getBoundingClientRect(); return [w.width, w.height].map(Math.round); })()`);
    const size = await page.evaluate(`[innerWidth, innerHeight]`);
    check(spot[0] > 400 && spot[1] > 300 && Math.abs(spot[0] - size[0]) < 3 && Math.abs(spot[1] - size[1]) < 3, "the Claude page fills its spot", { spot, size });
    if (process.env.ONLINE_SCREEN) {
      const snap = (f) => execFileSync("import", ["-window", "root", path.join(process.env.ONLINE_SCREEN, f)]);
      await sleep(800); snap("screen-claude.png");
      await ev(`${place("Add account")}.click(), true`); await sleep(800); snap("screen-menu.png"); await ev(`document.querySelector(".olMenu button").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })), true`);
    }
    check((await page.evaluate(`typeof window.electronAPI + typeof require`)) === "undefinedundefined", "the website can't reach Kula or the computer");
    await page.evaluate(`setTimeout(() => location.href = "/artifact/QMgqg1tjB5rqwt7nPcJhm6", 10), true`);
    const filed = path.join(vault, "Artifacts/Unsorted/Kula test artifact.md");
    await wait(() => fs.existsSync(filed), "artifact note"); page.close();
    check(/url: https:\/\/claude\.ai\/artifact\/QMgqg1tjB5rqwt7nPcJhm6/.test(fs.readFileSync(filed, "utf8")), "opening an artifact files its note");
    await until(`Boolean(${place("Claude artifacts")})`, "Claude artifacts entry");
    await click(place("Recent")); check(!(await ev(`Boolean(document.querySelector(".olLayer"))`)), "leaving closes the page");

    const saved = fs.readFileSync(path.join(tmp, "profile", "online-accounts.json"), "utf8");
    const enc = JSON.parse(saved).accounts.find((x) => x.kind === "google").refresh.enc;
    check(!saved.includes("r:one@gmail.com"), `sign-ins aren't stored as plain text (system lock: ${enc})`);
    cdp.close(); killTree(child); await sleep(800); await start(); await home();
    await until(`[${[A, B, "Personal", "School"].map(place).join(",")}].every(Boolean)`, "accounts after restart"); check(true, "all four accounts are still there after a restart");
    g.revoked.add(A); await click(place(A)); await until(`Boolean(${press(".olBody button", "Sign in again")})`, "expired sign-in"); check(true, "an expired sign-in asks again");
    await ev(`${place(B)}.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 60, clientY: 500 })), true`);
    await click(press(".olMenu button", "Remove from Kula")); await click(press(".olCard button", "Remove")); await until(`!${place(B)}`, "removed"); check(Boolean(await ev(`Boolean(${place(A)})`)), "removing one account leaves the others");
  } catch (error) { failed += 1; console.error("FAIL ", error.message); await shot("fail.png").catch(() => {}); } finally {
    cdp?.close(); killTree(child); g.close(); claude.closeAllConnections(); claude.close(); await sleep(400);
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* temp */ }
  }
  process.exit(failed ? 1 : 0);
}

main();
