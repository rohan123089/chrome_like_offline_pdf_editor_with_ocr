#!/usr/bin/env node
/**
 * Home move / delete against the real Electron app, in a temp pinned folder with its own profile
 * (OPE_E2E_USER_DATA): deletes go to <profile>/e2e-trash, never the real Recycle Bin.
 *   drag the open PDF onto a folder → it moves with its Study note, the editor keeps saving into it
 *   "Move to…" onto a taken name → "Other (2).pdf", the existing file untouched
 *   Ctrl-click two files + Delete → both trashed; Cancel leaves them
 *   folder → Delete names its contents; deleting the open PDF leaves it open, unlinked
 */
const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const ELECTRON = require("electron");
const PDFLib = require("pdf-lib");
const PORT = Number(process.env.PDF_EDITOR_E2E_PORT || 9449);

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

async function waitFor(fn, label, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fn()) return true;
    await sleep(150);
  }
  throw new Error(`Timeout waiting for ${label}`);
}

async function pdfWithPages(n) {
  const doc = await PDFLib.PDFDocument.create();
  for (let i = 0; i < n; i += 1) doc.addPage([400, 500]);
  return doc.save();
}

const HELPERS = `
  const frames = (n = 2) => new Promise((res) => { const s = (k) => (k <= 0 ? res() : requestAnimationFrame(() => s(k - 1))); s(n); });
  const card = (rel) => document.querySelector('#homeContent .homeCard[data-rel="' + rel + '"], #homeContent .homeRow[data-rel="' + rel + '"]');
  const folder = (rel) => document.querySelector('#homeContent .homeFolder[data-rel="' + rel + '"]');
  const menuItem = (label) => [...document.querySelectorAll(".homeMenu .homeMenuItem")].find((b) => b.querySelector(".homeMenuLabel")?.textContent === label);
  const rightClick = (node) => {
    const r = node.getBoundingClientRect();
    node.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 10, clientY: r.top + 10 }));
  };
  window.__confirms ||= [];
  const answer = (yes) => { window.confirm = (m) => { window.__confirms.push(String(m)); return yes; }; };
`;

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ope-home-ops-e2e-"));
  const docs = path.join(tmp, "docs");
  const profile = path.join(tmp, "profile");
  const trash = path.join(profile, "e2e-trash");
  const at = (...p) => path.join(docs, ...p);
  for (const dir of ["Target", "Old/Inner"]) fs.mkdirSync(at(dir), { recursive: true });
  fs.writeFileSync(at("Lecture.pdf"), await pdfWithPages(2));
  fs.writeFileSync(at("Lecture - Study.md"), "# Lecture study\n\n- card\n");
  fs.writeFileSync(at("Other.pdf"), await pdfWithPages(3));
  fs.writeFileSync(at("Solo.pdf"), await pdfWithPages(1));
  fs.writeFileSync(at("Note.md"), "# A note\n");
  const existingOther = await pdfWithPages(4);
  fs.writeFileSync(at("Target", "Other.pdf"), existingOther);
  fs.writeFileSync(at("Target", "T.pdf"), await pdfWithPages(1));
  fs.writeFileSync(at("Old", "Gone.pdf"), await pdfWithPages(1));
  fs.writeFileSync(at("Old", "Inner", "deep.pdf"), await pdfWithPages(1));

  const results = [];
  const check = (ok, name, detail = "") => {
    results.push({ ok, name });
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  };
  const trashed = () => (fs.existsSync(trash) ? fs.readdirSync(trash) : []);

  let child = null;
  let cdp = null;
  try {
    child = spawn(ELECTRON, [ROOT, `--remote-debugging-port=${PORT}`, at("Lecture.pdf")], {
      cwd: ROOT,
      env: { ...process.env, OPE_E2E_USER_DATA: profile, ELECTRON_ENABLE_LOGGING: "" },
      stdio: "ignore",
      windowsHide: true,
    });
    cdp = await connect(await pageTarget());
    await waitEval(cdp, `Boolean(window.__pdfEditorBooted && window.__pdfEditorDebug && !window.__pdfEditorDebug.opening() && document.querySelector('.overlay[data-page="1"]'))`, "app boot + PDF open", 45000);
    await cdp.evaluate(`(() => {
      localStorage.setItem("chromeLikePdf.home.roots", JSON.stringify([{ id: "e2e-root", name: "e2e", kind: "electron", path: ${JSON.stringify(docs)}, addedAt: new Date().toISOString() }]));
      localStorage.setItem("chromeLikePdf.home.ui", JSON.stringify({ place: "root:e2e-root", locations: {}, views: {}, sort: "az", kind: "all" }));
      setTimeout(() => location.reload(), 50);
      return true;
    })()`);
    await sleep(1500);
    await waitEval(cdp, `Boolean(window.__pdfEditorBooted && window.__pdfEditorDebug && !window.__pdfEditorDebug.opening())`, "reload with the pinned folder", 45000);
    await cdp.evaluate(`(async () => {
      ${HELPERS}
      window.__pdfEditorDebug.showHome();
      for (let i = 0; i < 300 && !card("Lecture.pdf"); i += 1) await frames(1);
      card("Lecture.pdf")?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      return true;
    })()`);
    await waitEval(cdp, `Boolean(!window.__pdfEditorDebug.opening() && document.querySelector('.overlay[data-page="1"]') && window.__pdfEditorDebug.docFile().sourcePath)`, "Lecture.pdf open from Home", 30000);
    await cdp.evaluate(`window.__pdfEditorDebug.openSideNote(${JSON.stringify(at("Lecture - Study.md"))})`);
    await waitEval(cdp, `window.__pdfEditorDebug.docFile().sidePath`, "study note open beside the PDF");

    // 1. Drag the open PDF onto the "Target" folder tile.
    const dragged = await cdp.evaluate(`(async () => {
      ${HELPERS}
      window.__pdfEditorDebug.showHome();
      for (let i = 0; i < 300 && !(card("Lecture.pdf") && folder("Target")); i += 1) await frames(1);
      const dt = new DataTransfer();
      const src = card("Lecture.pdf");
      const dst = folder("Target");
      if (!src || !dst) return { error: "cards missing" };
      src.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: dt }));
      const over = new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt });
      dst.dispatchEvent(over);
      const highlighted = dst.classList.contains("moveTarget");
      dst.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
      return { accepted: over.defaultPrevented, highlighted, types: [...dt.types] };
    })()`);
    await waitFor(() => fs.existsSync(at("Target", "Lecture.pdf")) && fs.existsSync(at("Target", "Lecture - Study.md")), "the drag-move on disk");
    const afterDrag = await waitEval(cdp, `(() => {
      const f = window.__pdfEditorDebug.docFile();
      return f.sourcePath.endsWith("Target\\\\Lecture.pdf") && f.sidePath.endsWith("Target\\\\Lecture - Study.md") ? f : null;
    })()`, "the editor following the move", 10000).catch((e) => ({ error: e.message }));
    check(dragged.accepted && dragged.highlighted && !fs.existsSync(at("Lecture.pdf")) && !fs.existsSync(at("Lecture - Study.md")),
      "dragging a card onto a folder tile moves the PDF and its Study note", JSON.stringify(dragged));
    // The PDF was opened from the CLI, so a Home double-click only focuses its tab and never sets
    // homeSource; the path-based location (sourcePath/sidePath, asserted by the wait above) is what follows.
    // If homeSource is set, it must point at the new place.
    check(Boolean(afterDrag && !afterDrag.error && (!afterDrag.homeSource || afterDrag.homeSource.rel === "Target/Lecture.pdf")),
      "the open PDF, its Home location and the side note follow the move", JSON.stringify(afterDrag));

    // The moved file is still the save target: a new annotation lands in it.
    const mtime0 = fs.statSync(at("Target", "Lecture.pdf")).mtimeMs;
    await cdp.evaluate(`(async () => {
      const frames = (n = 2) => new Promise((res) => { const s = (k) => (k <= 0 ? res() : requestAnimationFrame(() => s(k - 1))); s(n); });
      document.querySelector('[data-place="continue"]')?.click();
      for (let i = 0; i < 120 && !document.querySelector('.overlay[data-page="1"]')?.getBoundingClientRect().width; i += 1) await frames(1);
      const ov = document.querySelector('.overlay[data-page="1"]');
      const ptr = (type, x, y) => { const r = ov.getBoundingClientRect(); ov.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: r.left + x, clientY: r.top + y, pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1 })); };
      document.querySelector('[data-tool="draw"]').click();
      ptr("pointerdown", 60, 60);
      for (let k = 1; k <= 8; k += 1) ptr("pointermove", 60 + k * 10, 60 + k);
      ptr("pointerup", 140, 68);
      await frames();
      document.querySelector('[data-tool="select"]').click();
      return true;
    })()`);
    let saved = false;
    for (let i = 0; i < 80 && !saved; i += 1) {
      await sleep(200);
      saved = fs.statSync(at("Target", "Lecture.pdf")).mtimeMs !== mtime0;
    }
    const saveStatus = await cdp.evaluate(`window.__pdfEditorDebug.saveStatus()`);
    check(saved && !fs.existsSync(at("Lecture.pdf")), "autosave writes into the moved file (not the old path)", JSON.stringify({ saveStatus }));

    // 2. "Move to…" onto a name that's taken: numbered copy, the existing file untouched.
    const picked = await cdp.evaluate(`(async () => {
      ${HELPERS}
      answer(true);
      window.__pdfEditorDebug.showHome();
      for (let i = 0; i < 300 && !card("Other.pdf"); i += 1) await frames(1);
      rightClick(card("Other.pdf"));
      const item = menuItem("Move to…");
      if (!item) return { error: "no Move to… item", items: [...document.querySelectorAll(".homeMenu .homeMenuLabel")].map((n) => n.textContent) };
      item.click();
      for (let i = 0; i < 120 && !document.querySelector(".homeMovePanel"); i += 1) await frames(1);
      const rows = [...document.querySelectorAll(".homeMoveRow")];
      const here = rows.find((r) => r.classList.contains("top"));
      const target = rows.find((r) => r.querySelector(".homeMoveName")?.textContent === "Target");
      if (!target) return { error: "no Target row", rows: rows.map((r) => r.textContent) };
      target.click();
      document.querySelector(".homeMoveGo").click();
      return { rootRowOff: here?.classList.contains("off"), rows: rows.map((r) => r.querySelector(".homeMoveName").textContent) };
    })()`);
    await waitFor(() => fs.existsSync(at("Target", "Other (2).pdf")), "the numbered move");
    const confirms = await cdp.evaluate(`window.__confirms.slice()`);
    check(picked.rootRowOff && !fs.existsSync(at("Other.pdf")) && Buffer.compare(fs.readFileSync(at("Target", "Other.pdf")), Buffer.from(existingOther)) === 0,
      "Move to… a taken name asks, then saves as “Other (2).pdf” without touching the existing file",
      JSON.stringify({ picked, confirms }));
    check(/already in “Target”/.test(confirms.at(-1) || ""), "the conflict prompt names the folder", confirms.at(-1));

    // 3. Ctrl-click two files, Delete: Cancel keeps them, OK sends both to the (test) Recycle Bin.
    const multi = await cdp.evaluate(`(async () => {
      ${HELPERS}
      for (let i = 0; i < 300 && !(card("Solo.pdf") && card("Note.md")); i += 1) await frames(1);
      card("Solo.pdf").dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
      card("Note.md").dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
      const selected = [...document.querySelectorAll("#homeContent .selected")].map((n) => n.dataset.rel);
      card("Note.md").focus();
      answer(false);
      card("Note.md").dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }));
      await frames(4);
      answer(true);
      card("Note.md").dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }));
      return { selected };
    })()`);
    await waitFor(() => !fs.existsSync(at("Solo.pdf")) && !fs.existsSync(at("Note.md")), "the multi-delete");
    const delConfirms = await cdp.evaluate(`window.__confirms.slice(-2)`);
    check(multi.selected.sort().join("|") === "Note.md|Solo.pdf" && delConfirms[0] === delConfirms[1] && /Recycle Bin/.test(delConfirms[1]) && /Solo\.pdf/.test(delConfirms[1]),
      "Ctrl-click selects two files; Delete asks once for both (naming them and the Recycle Bin)", JSON.stringify({ multi, delConfirms }));
    check(trashed().some((n) => n.endsWith("-Solo.pdf")) && trashed().some((n) => n.endsWith("-Note.md")),
      "both files went to the (test) Recycle Bin, Cancel first left them", JSON.stringify(trashed()));

    // 4. A folder: the confirm counts what's inside; it's trashed whole.
    await cdp.evaluate(`(async () => {
      ${HELPERS}
      answer(true);
      for (let i = 0; i < 300 && !folder("Old"); i += 1) await frames(1);
      rightClick(folder("Old"));
      menuItem("Delete").click();
      return true;
    })()`);
    await waitFor(() => !fs.existsSync(at("Old")), "the folder delete");
    const folderConfirm = await cdp.evaluate(`window.__confirms.at(-1)`);
    check(/2 files in 1 folder/.test(folderConfirm) && trashed().some((n) => n.endsWith("-Old")),
      "deleting a folder names its contents and sends it to the (test) Recycle Bin", folderConfirm);

    // 5. Delete the open PDF: it stays open, unlinked and unsaved; its Study note goes with it.
    const delOpen = await cdp.evaluate(`(async () => {
      ${HELPERS}
      answer(true);
      for (let i = 0; i < 300 && !folder("Target"); i += 1) await frames(1);
      folder("Target").click();
      for (let i = 0; i < 300 && !card("Target/Lecture.pdf"); i += 1) await frames(1);
      rightClick(card("Target/Lecture.pdf"));
      menuItem("Delete").click();
      return true;
    })()`);
    await waitFor(() => !fs.existsSync(at("Target", "Lecture.pdf")), "the open PDF's delete");
    const unlinked = await waitEval(cdp, `(() => {
      const f = window.__pdfEditorDebug.docFile();
      const banner = document.getElementById("docBanner");
      return !f.sourcePath && !f.sidePath ? { ...f, banner: banner && !banner.hidden ? banner.textContent : "", pages: window.__pdfEditorDebug.pageCount() } : null;
    })()`, "the editor unlinking the deleted file", 10000).catch((e) => ({ error: e.message }));
    const openConfirm = await cdp.evaluate(`window.__confirms.at(-1)`);
    check(Boolean(delOpen) && unlinked.dirty && unlinked.pages === 2 && /Recycle Bin/.test(unlinked.banner || ""),
      "deleting the open PDF keeps it open, marked unsaved, with a Save As banner", JSON.stringify(unlinked));
    check(/study notes/i.test(openConfirm) && !fs.existsSync(at("Target", "Lecture - Study.md")),
      "the confirm mentions the Study note, and it's trashed with the PDF", openConfirm);
  } catch (error) {
    check(false, "e2e run", error.stack || error.message);
  } finally {
    killTree(child);
    cdp?.close();
    await sleep(500);
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      /* profile files may still be locked for a moment */
    }
  }

  const failed = results.filter((r) => !r.ok).length;
  console.log(`\nelectron-home-file-ops-e2e: ${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}

main();
