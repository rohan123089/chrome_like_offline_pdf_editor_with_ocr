#!/usr/bin/env node
/**
 * Autosave acceptance test against the real Electron app:
 *   open a PDF from disk → draw + type → wait ~3 s → force-kill (no close handler runs)
 *   → the file on disk holds both edits as real annotations → reopening shows them as
 *   editable app annotations (not flattened).
 *
 * Runs in a hidden window with its own profile (OPE_E2E_USER_DATA), so a copy of the
 * app that is already open is never touched.
 */
const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const ELECTRON = require("electron");
const PDFLib = require("pdf-lib");
const PORT = Number(process.env.PDF_EDITOR_E2E_PORT || 9447);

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

async function pageTarget(timeoutMs = 30000, urlPattern = /chrome_like_offline_pdf_editor\.html/) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json`);
      const list = await res.json();
      const page = list.find((t) => t.type === "page" && urlPattern.test(t.url));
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

async function launch(pdfPath, profileDir) {
  const child = spawn(ELECTRON, [ROOT, `--remote-debugging-port=${PORT}`, pdfPath], {
    cwd: ROOT,
    env: { ...process.env, OPE_E2E_USER_DATA: profileDir, ELECTRON_ENABLE_LOGGING: "" },
    stdio: "ignore",
    windowsHide: true,
  });
  const cdp = await connect(await pageTarget());
  const name = path.basename(pdfPath, ".pdf");
  await waitEval(
    cdp,
    `Boolean(window.__pdfEditorBooted && window.__pdfEditorDebug && !window.__pdfEditorDebug.opening() && document.querySelector('.overlay[data-page="1"]') && document.getElementById("fileNameLabel").textContent.includes(${JSON.stringify(name)}))`,
    "app boot + PDF open",
    45000,
  );
  return { child, cdp };
}

const PAGE_HELPERS = `
  const ov = () => document.querySelector('.overlay[data-page="1"]');
  const ptr = (type, x, y) => {
    const r = ov().getBoundingClientRect();
    ov().dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true,
      clientX: r.left + x, clientY: r.top + y, pointerId: 1, pointerType: "mouse", isPrimary: true,
      button: 0, buttons: type === "pointerup" ? 0 : 1 }));
  };
  const frames = (n = 2) => new Promise((res) => { const s = (k) => (k <= 0 ? res() : requestAnimationFrame(() => s(k - 1))); s(n); });
  const tool = (name) => document.querySelector('[data-tool="' + name + '"]').click();
`;

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ope-autosave-e2e-"));
  // Documents in their own folder (pinned on Home later); the app profiles live beside it.
  const docsDir = path.join(tmp, "docs");
  fs.mkdirSync(docsDir);
  const pdfPath = path.join(docsDir, "autosave-e2e.pdf");
  const base = await PDFLib.PDFDocument.create();
  base.addPage([600, 800]);
  base.addPage([500, 700]); // a different size, so page order is visible in the saved file
  fs.writeFileSync(pdfPath, await base.save());
  const { readOpeFile } = await import(pathToFileURL(path.join(ROOT, "js", "core", "annotPdf.js")).href);

  const results = [];
  const check = (ok, name, detail = "") => {
    results.push({ ok, name });
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  };

  let run = null;
  try {
    run = await launch(pdfPath, path.join(tmp, "profile-1"));
    const made = await run.cdp.evaluate(`(async () => {
      ${PAGE_HELPERS}
      tool("draw");
      ptr("pointerdown", 100, 100);
      for (let i = 1; i <= 30; i += 1) ptr("pointermove", 100 + i * 6, 100 + i * 3);
      ptr("pointerup", 280, 190);
      await frames();
      tool("text");
      ptr("pointerdown", 80, 400); ptr("pointerup", 80, 400);
      ov().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true,
        clientX: ov().getBoundingClientRect().left + 80, clientY: ov().getBoundingClientRect().top + 400 }));
      for (let i = 0; i < 20 && !document.activeElement?.classList?.contains("annBody"); i += 1) await frames(1);
      const body = document.activeElement;
      if (!body?.classList?.contains("annBody")) return { error: "text box not focused" };
      document.execCommand("insertText", false, "autosaved");
      document.execCommand("insertLineBreak");
      document.execCommand("insertText", false, "line two");
      const anns = window.__pdfEditorDebug.annotations();
      return { types: anns.map((a) => a.type), text: anns.find((a) => a.type === "text")?.text || null,
        textId: anns.find((a) => a.type === "text")?.id || null };
    })()`);
    check(!made.error && made.types.includes("drawing") && made.text === "autosaved\nline two", "draw + type in the live app", JSON.stringify(made));

    const studyIds = await run.cdp.evaluate(`window.__pdfEditorDebug.studyAdd([
      { type: "flashcard", prompt: "E2E card front", answer: "E2E card back" },
      { type: "short", prompt: "What does the end-to-end study check prove?", answer: "Questions persist" },
    ])`);
    const studyPath = path.join(docsDir, "autosave-e2e - Study.md");
    const sidecar = fs.existsSync(studyPath) ? fs.readFileSync(studyPath, "utf8") : "";
    check(studyIds?.length === 2 && sidecar.includes("E2E card front::E2E card back") && sidecar.includes("end-to-end study check"),
      "generated questions are written to the Study note next to the PDF", JSON.stringify({ studyIds, sidecar: sidecar.slice(0, 200) }));

    await sleep(3000);
    killTree(run.child);
    run.cdp.close();
    run = null;
    await sleep(500);

    const onDisk = await readOpeFile({ PDFLib, bytes: new Uint8Array(fs.readFileSync(pdfPath)) });
    const diskText = onDisk.annotations.find((a) => a.type === "text");
    check(
      onDisk.annotations.filter((a) => a.type === "drawing").length === 1 && onDisk.annotations.length === 2,
      "drawing is in the file after a force-quit (exactly one drawing + one text box)",
      JSON.stringify(onDisk.annotations.map((a) => a.type)),
    );
    check(diskText?.text === "autosaved\nline two", "typed text (with its line break) is in the file", JSON.stringify(diskText?.text));
    check(diskText?.id === made.textId, "annotation keeps its id across the save");

    run = await launch(pdfPath, path.join(tmp, "profile-2"));
    const reopened = await run.cdp.evaluate(`(async () => {
      ${PAGE_HELPERS}
      await frames(3);
      const anns = window.__pdfEditorDebug.annotations();
      const text = anns.find((a) => a.type === "text");
      const node = text && document.querySelector('.ann.text[data-id="' + text.id + '"]');
      return { types: anns.map((a) => a.type), text: text?.text || null, id: text?.id || null, hasNode: Boolean(node) };
    })()`);
    check(reopened.types.includes("drawing") && reopened.id === made.textId && reopened.text === "autosaved\nline two" && reopened.hasNode,
      "reopening shows the edits as editable app annotations", JSON.stringify(reopened));

    const reEdit = await run.cdp.evaluate(`(async () => {
      ${PAGE_HELPERS}
      const id = ${JSON.stringify(made.textId)};
      tool("select");
      await frames();
      const el = document.querySelector('.ann.text[data-id="' + id + '"]');
      el.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
      for (let i = 0; i < 20 && !document.activeElement?.classList?.contains("annBody"); i += 1) await frames(1);
      const body = el.querySelector(".annBody");
      body.focus();
      const sel = getSelection(); sel.selectAllChildren(body); sel.collapseToEnd();
      document.execCommand("insertText", false, "!");
      return window.__pdfEditorDebug.annotations().find((a) => a.id === id)?.text || null;
    })()`);
    check(reEdit === "autosaved\nline two!", "the reopened text box can be edited again", JSON.stringify(reEdit));

    const moved = await run.cdp.evaluate(`(async () => {
      ${PAGE_HELPERS}
      document.activeElement?.blur?.();
      document.getElementById("viewer").scrollTop = 0;
      await frames(3);
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true, cancelable: true }));
      const dbg = window.__pdfEditorDebug;
      const immediate = dbg.annotations().map((a) => a.page);
      await dbg.pageEditsIdle();
      await frames(3);
      return { immediate, after: dbg.annotations().map((a) => a.page), pending: dbg.pageStructurePending(), pages: dbg.pageCount(),
        canvases: document.querySelectorAll("#pages .pageShell canvas, #pages .pageShell img").length };
    })()`);
    check(moved.immediate.every((p) => p === 2) && moved.after.every((p) => p === 2) && !moved.pending && moved.pages === 2,
      "Alt+Down moves page 1 below page 2 with its annotations", JSON.stringify(moved));

    await sleep(3000);
    killTree(run.child);
    run.cdp.close();
    run = null;
    await sleep(500);
    const afterMove = new Uint8Array(fs.readFileSync(pdfPath));
    const movedDoc = await PDFLib.PDFDocument.load(afterMove);
    const sizes = movedDoc.getPages().map((p) => Math.round(p.getWidth()));
    const movedAnns = await readOpeFile({ PDFLib, bytes: afterMove });
    const movedIds = movedAnns.annotations.map((a) => a.id);
    check(JSON.stringify(sizes) === "[500,600]" && movedAnns.annotations.length === 2 && new Set(movedIds).size === movedIds.length
      && movedAnns.annotations.every((a) => a.page === 2)
      && movedAnns.annotations.find((a) => a.type === "text")?.text === "autosaved\nline two!",
      "the move (and the re-edit) are saved into the file", JSON.stringify({ sizes, anns: movedAnns.annotations.map((a) => [a.type, a.page]) }));
    const embeddedMd = movedAnns.studyDeck?.markdown || "";
    check(embeddedMd.includes("E2E card front") && fs.readFileSync(path.join(docsDir, "autosave-e2e - Study.md"), "utf8").includes("E2E card front"),
      "after saving edits over the file, the deck is in the Study note and embedded in the PDF", JSON.stringify({ embedded: Boolean(movedAnns.studyDeck) }));

    // The file's folder pinned on Home (and watched): autosaves must not make Home rescan or redraw.
    run = await launch(pdfPath, path.join(tmp, "profile-3"));
    await run.cdp.evaluate(`(() => {
      localStorage.setItem("chromeLikePdf.home.roots", JSON.stringify([{ id: "e2e-root", name: "e2e", kind: "electron",
        path: ${JSON.stringify(docsDir)}, addedAt: new Date().toISOString() }]));
      setTimeout(() => location.reload(), 50);
      return true;
    })()`);
    await sleep(1500);
    await waitEval(run.cdp, `Boolean(window.__pdfEditorBooted && window.__pdfEditorDebug && !window.__pdfEditorDebug.opening()
      && (document.querySelector('.overlay[data-page="1"]') || document.querySelector('.homeCard[data-rel="autosave-e2e.pdf"]')))`, "reload with the pinned folder", 45000);
    await run.cdp.evaluate(`(() => {
      if (document.querySelector('.overlay[data-page="1"]')) return true;
      document.querySelector('.homeCard[data-rel="autosave-e2e.pdf"]')?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      return true;
    })()`);
    await waitEval(run.cdp, `Boolean(!window.__pdfEditorDebug.opening() && document.querySelector('.overlay[data-page="1"]'))`, "PDF open from its pinned folder", 30000);
    await waitEval(run.cdp, `window.__pdfEditorDebug.homeRescan().then(() => Boolean(window.__pdfEditorDebug.homeFileInfo()))`, "Home scanned the pinned folder", 30000);
    const before = await run.cdp.evaluate(`window.__pdfEditorDebug.homeCounters()`);
    let saves = 0;
    for (let i = 0; i < 10; i += 1) {
      const mtime = fs.statSync(pdfPath).mtimeMs;
      await run.cdp.evaluate(`(async () => {
        ${PAGE_HELPERS}
        tool("draw");
        ptr("pointerdown", 60, 60 + ${i} * 20);
        for (let k = 1; k <= 8; k += 1) ptr("pointermove", 60 + k * 10, 60 + ${i} * 20 + k);
        ptr("pointerup", 140, 68 + ${i} * 20);
        await frames();
        return true;
      })()`);
      const start = Date.now();
      while (Date.now() - start < 15000 && fs.statSync(pdfPath).mtimeMs === mtime) await sleep(200);
      if (fs.statSync(pdfPath).mtimeMs !== mtime) saves += 1;
    }
    await sleep(2500);
    const after = await run.cdp.evaluate(`window.__pdfEditorDebug.homeCounters()`);
    const homeInfo = await run.cdp.evaluate(`window.__pdfEditorDebug.homeFileInfo()`);
    const disk = fs.statSync(pdfPath);
    check(saves === 10 && before && after && after.renders === before.renders && after.scans === before.scans,
      "10 autosaves in a watched Home folder: no Home rescans or redraws", JSON.stringify({ saves, before, after }));
    check(homeInfo?.size === disk.size && homeInfo?.mtime === Math.round(disk.mtimeMs),
      "Home's record of the file follows the autosaves", JSON.stringify({ homeInfo, disk: { size: disk.size, mtime: Math.round(disk.mtimeMs) } }));

    const snipped = await run.cdp.evaluate(`(async () => {
      ${PAGE_HELPERS}
      tool("snip");
      ptr("pointerdown", 40, 40);
      for (let k = 1; k <= 10; k += 1) ptr("pointermove", 40 + k * 20, 40 + k * 15);
      ptr("pointerup", 240, 190);
      await frames();
      if (document.getElementById("snipMenu").hidden) return { error: "snip menu didn't open" };
      document.getElementById("snipSaveBtn").click();
      for (let i = 0; i < 300 && !/Saved/.test(document.getElementById("status").textContent); i += 1) await frames(1);
      tool("select");
      return { status: document.getElementById("status").textContent };
    })()`);
    const snipFile = fs.readdirSync(docsDir).find((n) => /^autosave-e2e p1 \d{6}\.png$/.test(n));
    const snipBytes = snipFile ? fs.readFileSync(path.join(docsDir, snipFile)) : Buffer.alloc(0);
    check(snipBytes.length > 200 && snipBytes.subarray(1, 4).toString() === "PNG",
      "Snip → Save PNG writes the image next to the PDF", JSON.stringify({ snipped, snipFile, size: snipBytes.length }));
    killTree(run.child);
    run.cdp.close();
    run = null;
    await sleep(500);

    // A .md opened like a file: rendered in the app with its vault image, outline and links.
    const vault = path.join(tmp, "vault");
    fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
    fs.mkdirSync(path.join(vault, "attachments"));
    fs.writeFileSync(path.join(vault, "attachments", "pic.png"), Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==", "base64"));
    fs.writeFileSync(path.join(vault, "Other Note.md"), "# Other Note\nSecond note body.");
    const notePath = path.join(vault, "Lecture Note.md");
    fs.writeFileSync(notePath, "---\ntags: [csi]\n---\n# Lecture Note\n\n## Part A\n\nIntro text.\n\n![[pic.png]]\n\nSee [[Other Note]].\n\n## Part B\n\nMore.\n");
    const noteChild = spawn(ELECTRON, [ROOT, `--remote-debugging-port=${PORT}`, notePath], {
      cwd: ROOT,
      env: { ...process.env, OPE_E2E_USER_DATA: path.join(tmp, "profile-4"), ELECTRON_ENABLE_LOGGING: "" },
      stdio: "ignore",
      windowsHide: true,
    });
    run = { child: noteChild, cdp: await connect(await pageTarget()) };
    const shown = await waitEval(run.cdp, `(() => {
      const doc = document.getElementById("noteDoc");
      const img = document.querySelector("#noteDocBody .noteBody img");
      if (!doc || doc.hidden || !img || !img.complete || !img.naturalWidth) return null;
      return {
        h1: document.querySelector("#noteDocBody .noteBody h1")?.textContent || "",
        title: document.getElementById("noteDocTitle").textContent,
        outline: [...document.querySelectorAll("#noteDocBody .noteOutlineItem")].map((b) => b.textContent),
        tags: document.querySelector("#noteDocBody .noteTags")?.textContent || "",
        blob: img.src.startsWith("blob:"),
      };
    })()`, "the .md rendered in the main window", 45000);
    check(shown.h1 === "Lecture Note" && shown.blob && shown.outline.join("|") === "Lecture Note|Part A|Part B" && shown.tags.includes("#csi"),
      "a .md opened like a file renders with its vault image, outline and tags", JSON.stringify(shown));

    const followed = await run.cdp.evaluate(`(async () => {
      ${PAGE_HELPERS}
      document.querySelector('#noteDocBody a.qlWikilink').click();
      for (let i = 0; i < 60 && !document.querySelector("#noteDocBody .noteBody h1")?.textContent.includes("Other"); i += 1) await frames(1);
      const other = document.querySelector("#noteDocBody .noteBody h1")?.textContent || "";
      const canBack = !document.getElementById("noteDocBackBtn").disabled;
      document.getElementById("noteDocBackBtn").click();
      for (let i = 0; i < 60 && !document.querySelector("#noteDocBody .noteBody h1")?.textContent.includes("Lecture"); i += 1) await frames(1);
      return { other, canBack, back: document.querySelector("#noteDocBody .noteBody h1")?.textContent || "" };
    })()`);
    check(followed.other === "Other Note" && followed.canBack && followed.back === "Lecture Note",
      "a [[wikilink]] opens the other note, and Back returns", JSON.stringify(followed));

    await run.cdp.evaluate(`window.electronAPI.openNoteWindow(${JSON.stringify(notePath)}, "")`);
    const popCdp = await connect(await pageTarget(20000, /note\.html/));
    // The title is set once the note's images and embeds have loaded, a moment after the heading appears.
    const popped = await waitEval(popCdp, `(() => {
      const h1 = document.querySelector(".noteBody h1");
      return h1 && document.title !== "Note" ? { h1: h1.textContent, title: document.title } : null;
    })()`, "the pop-out note window", 20000).catch(() => popCdp.evaluate(`({ h1: document.querySelector(".noteBody h1")?.textContent || "", title: document.title })`));
    check(popped.h1 === "Lecture Note" && popped.title === "Lecture Note", "Pop out opens the note in its own window", JSON.stringify(popped));
    popCdp.close();
  } catch (error) {
    check(false, "e2e run", error.stack || error.message);
  } finally {
    if (run) {
      killTree(run.child);
      run.cdp.close();
    }
    await sleep(500);
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      /* profile files may still be locked for a moment */
    }
  }

  const failed = results.filter((r) => !r.ok).length;
  console.log(`\nelectron-autosave-e2e: ${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}

main();
