#!/usr/bin/env node
/**
 * Ctrl+F and the note editor against the real Electron app:
 *   PDF: Ctrl+F finds text on two pages, draws boxes on the page, Enter moves to the next hit.
 *   .txt: opens editable, autosaves with its CRLF line endings, Ctrl+F marks hits in the editor.
 *   .md: renders, Ctrl+F highlights the rendered text, Ctrl+E edits in Live (CodeMirror), Word
 *        hides the Markdown and Source shows it without changing the text, the Bold button and
 *        Ctrl+Z work, Ctrl+S saves, and an outside change while editing is a conflict.
 *   Side pane: Ctrl+F / Ctrl+E / autosave inside it, and closing it saves pending edits.
 *   Pop-out window: Ctrl+F / Ctrl+E / Ctrl+S; with the same file open in the main window, a save
 *        in one quietly reloads the other, edits in both are a conflict, and closing saves first.
 *
 * Hidden window, own profile (OPE_E2E_USER_DATA), so a copy of the app already open is untouched.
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

async function targets() {
  return (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter((t) => t.type === "page");
}

async function pageTarget(timeoutMs = 30000, urlPattern = /chrome_like_offline_pdf_editor\.html/) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const page = (await targets()).find((t) => urlPattern.test(t.url));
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

/** Second launch with a file: the running instance opens it, like a double-click. */
function openInRunningApp(filePath, profileDir) {
  const child = spawn(ELECTRON, [ROOT, filePath], {
    cwd: ROOT,
    env: { ...process.env, OPE_E2E_USER_DATA: profileDir, ELECTRON_ENABLE_LOGGING: "" },
    stdio: "ignore",
    windowsHide: true,
  });
  return new Promise((resolve) => child.on("exit", resolve));
}

const KEY = `
  const key = (k, opts = {}) => document.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...opts }));
  const frames = (n = 2) => new Promise((r) => { const step = () => (n-- <= 0 ? r() : requestAnimationFrame(step)); step(); });
  const typeFind = async (q) => {
    const input = document.getElementById("findInput");
    input.value = q;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    for (let i = 0; i < 200 && /…|^$/.test(document.getElementById("findCount").textContent); i += 1) await frames(1);
    await new Promise((r) => setTimeout(r, 300));
    await frames(3);
  };
  const enter = (shiftKey = false) => document.getElementById("findInput").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey, bubbles: true, cancelable: true }));
  const until = async (fn, ms = 8000) => { const end = Date.now() + ms; while (!fn() && Date.now() < end) await new Promise((r) => setTimeout(r, 20)); return fn(); };
  const noteViewOf = (which) => (window.__noteWindow ? window.__noteWindow.view : window.__pdfEditorDebug.noteView(which));
  const cmText = (which) => noteViewOf(which)?.mdEditor?.getText() ?? null;
  const cmAppend = (which, text) => {
    const v = noteViewOf(which).mdEditor.view;
    v.focus();
    const end = v.state.doc.length;
    v.dispatch({ changes: { from: end, insert: text }, selection: { anchor: end + text.length }, userEvent: "input.type" });
  };
  const pressed = (id) => document.querySelector("#" + id + " [aria-pressed='true']")?.dataset.mode || "";
`;

/** Where "cortisol" on page 1 is, as fractions of the page (x from the left, baseline from the top). */
let expectedHit = null;

async function makePdf(file) {
  const doc = await PDFLib.PDFDocument.create();
  const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
  expectedHit = {
    left: (72 + font.widthOfTextAtSize("The adrenal cortex makes ", 16)) / 612,
    right: (72 + font.widthOfTextAtSize("The adrenal cortex makes cortisol", 16)) / 612,
    baseline: (792 - 700) / 792,
  };
  const lines = [
    ["The adrenal cortex makes cortisol in the zona fasciculata.", "Aldosterone comes from the zona glomerulosa."],
    ["Nothing to see on this page."],
    ["Too much cortisol causes Cushing syndrome."],
  ];
  for (const pageLines of lines) {
    const page = doc.addPage([612, 792]);
    pageLines.forEach((text, i) => page.drawText(text, { x: 72, y: 700 - i * 28, size: 16, font }));
  }
  fs.writeFileSync(file, await doc.save());
}

async function main() {
  const results = [];
  const check = (ok, name, detail = "") => {
    results.push({ ok, name });
    console.log(`${ok ? "  ✔" : "  ✖"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "find-notes-e2e-"));
  const profile = path.join(tmp, "profile");
  const pdfPath = path.join(tmp, "find-e2e.pdf");
  const txtPath = path.join(tmp, "plain.txt");
  const mdPath = path.join(tmp, "Lecture.md");
  const sidePath = path.join(tmp, "Side.md");
  await makePdf(pdfPath);
  fs.writeFileSync(sidePath, "# Side\n\nThe side note mentions cortisol.\n");
  fs.writeFileSync(txtPath, "first line\r\nsecond line mentions cortisol\r\nthird line cortisol\r\n");
  fs.writeFileSync(mdPath, "# Lecture\n\nThe **adrenal** gland makes cortisol.\n\n## Part B\n\nCortisol again.\n");
  let child = null;
  let cdp = null;
  let pop = null;
  try {
    child = spawn(ELECTRON, [ROOT, `--remote-debugging-port=${PORT}`, pdfPath], {
      cwd: ROOT,
      env: { ...process.env, OPE_E2E_USER_DATA: profile, ELECTRON_ENABLE_LOGGING: "" },
      stdio: "ignore",
      windowsHide: true,
    });
    cdp = await connect(await pageTarget());
    await waitEval(cdp, `Boolean(window.__pdfEditorBooted && document.querySelector('.overlay[data-page="1"]') && document.getElementById("fileNameLabel").textContent.includes("find-e2e"))`, "app boot + PDF open", 45000);
    await sleep(800);

    // ---------- PDF ----------
    const pdf = await cdp.evaluate(`(async () => {
      ${KEY}
      key("f", { ctrlKey: true });
      await frames();
      const barOpen = !document.getElementById("findBar").hidden && document.activeElement?.id === "findInput";
      await typeFind("CORTISOL");
      const first = document.getElementById("findCount").textContent;
      const hits1 = [...document.querySelectorAll('.pageShell[data-page="1"] .findLayer .findHit')];
      const shell1 = document.querySelector('.pageShell[data-page="1"]').getBoundingClientRect();
      const box = hits1[0]?.getBoundingClientRect();
      enter();
      for (let i = 0; i < 30; i += 1) await frames(1);
      const second = document.getElementById("findCount").textContent;
      const cur3 = document.querySelector('.pageShell[data-page="3"] .findLayer .findHit.current');
      const r3 = cur3?.getBoundingClientRect();
      const vr = document.getElementById("viewer").getBoundingClientRect();
      return {
        barOpen, first, second, hits1: hits1.length,
        box: box && {
          left: (box.left - shell1.left) / shell1.width,
          right: (box.right - shell1.left) / shell1.width,
          top: (box.top - shell1.top) / shell1.height,
          bottom: (box.bottom - shell1.top) / shell1.height,
        },
        cur3Visible: Boolean(r3 && r3.top >= vr.top && r3.bottom <= vr.bottom),
      };
    })()`);
    check(pdf.barOpen, "Ctrl+F opens the find bar with the input focused", JSON.stringify(pdf));
    check(pdf.first === "1/2" && pdf.hits1 === 1, "finds the word on two pages, case-insensitively, and boxes the hit on page 1", JSON.stringify(pdf));
    const b = pdf.box;
    const e = expectedHit;
    check(
      b && Math.abs(b.left - e.left) < 0.012 && Math.abs(b.right - e.right) < 0.012 && b.top < e.baseline && b.bottom > e.baseline && b.bottom - b.top < 0.05,
      "the hit box sits on the word in the page", JSON.stringify({ box: b, expected: e }),
    );
    check(pdf.second === "2/2" && pdf.cur3Visible, "Enter moves to the hit on page 3 and scrolls it into view", JSON.stringify(pdf));
    const phrase = await cdp.evaluate(`(async () => {
      ${KEY}
      await typeFind("zona   FASCICULATA");
      const count = document.getElementById("findCount").textContent;
      await typeFind("no such words");
      const none = { count: document.getElementById("findCount").textContent, red: document.getElementById("findBar").classList.contains("noMatch") };
      document.getElementById("findInput").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await frames();
      return { count, none, closed: document.getElementById("findBar").hidden, layers: document.querySelectorAll(".findLayer").length };
    })()`);
    check(phrase.count === "1/1", "phrases match across extra spaces", JSON.stringify(phrase));
    check(phrase.none.count === "0/0" && phrase.none.red, "no match shows 0/0 in red", JSON.stringify(phrase));
    check(phrase.closed && phrase.layers === 0, "Esc closes the bar and removes the boxes", JSON.stringify(phrase));

    // ---------- .txt ----------
    await openInRunningApp(txtPath, profile);
    const txt = await waitEval(cdp, `(() => {
      const ta = document.querySelector("#noteDocBody .noteEditorText");
      if (document.getElementById("noteDoc").hidden || !ta) return null;
      const view = document.querySelector("#noteDocBody .noteView");
      return {
        value: ta.value, editing: view.classList.contains("editing"), title: document.getElementById("noteDocTitle").textContent,
        switchHidden: document.getElementById("noteDocModeSwitch").hidden, fontBtn: !document.getElementById("noteDocFontBtn").hidden,
        font: getComputedStyle(ta).fontFamily,
      };
    })()`, "the .txt open in the editor", 20000);
    check(txt.editing && txt.value === "first line\nsecond line mentions cortisol\nthird line cortisol\n" && txt.title === "plain.txt" && txt.switchHidden,
      "a .txt opens straight into the editor", JSON.stringify(txt));
    const txtFont = await cdp.evaluate(`(async () => {
      ${KEY}
      const ta = document.querySelector("#noteDocBody .noteEditorText");
      document.getElementById("noteDocFontBtn").click();
      await frames(2);
      const mono = getComputedStyle(ta).fontFamily;
      document.getElementById("noteDocFontBtn").click();
      await frames(2);
      return { mono, back: getComputedStyle(ta).fontFamily, saved: localStorage.getItem("noteView.txtFont") };
    })()`);
    check(txt.fontBtn && !/mono|consolas/i.test(txt.font) && /mono|consolas/i.test(txtFont.mono) && txtFont.back === txt.font && txtFont.saved === "sans",
      "a .txt reads in a proportional font, with a Mono toggle", JSON.stringify({ txt, txtFont }));
    const txtFind = await cdp.evaluate(`(async () => {
      ${KEY}
      const ta = document.querySelector("#noteDocBody .noteEditorText");
      ta.setSelectionRange(0, 0);
      key("f", { ctrlKey: true });
      await typeFind("cortisol");
      const marks = document.querySelectorAll("#noteDocBody .noteEditorBackdrop mark").length;
      const count = document.getElementById("findCount").textContent;
      document.getElementById("findInput").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await frames();
      return { marks, count, selected: ta.value.slice(ta.selectionStart, ta.selectionEnd), focused: document.activeElement === ta };
    })()`);
    check(txtFind.marks === 2 && txtFind.count === "1/2", "Ctrl+F marks both hits in the editor", JSON.stringify(txtFind));
    check(txtFind.selected === "cortisol" && txtFind.focused, "closing Find leaves the match selected in the editor", JSON.stringify(txtFind));
    await cdp.evaluate(`(async () => {
      const ta = document.querySelector("#noteDocBody .noteEditorText");
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
      document.execCommand("insertText", false, "added by e2e\\n");
    })()`);
    await sleep(2200);
    const txtDisk = fs.readFileSync(txtPath, "utf8");
    const txtState = await cdp.evaluate(`document.getElementById("noteDocSaveState").textContent`);
    check(txtDisk === "first line\r\nsecond line mentions cortisol\r\nthird line cortisol\r\nadded by e2e\r\n" && txtState === "Saved",
      "edits autosave and keep the file's CRLF line endings", JSON.stringify({ txtDisk, txtState }));
    // ---------- .md ----------
    await openInRunningApp(mdPath, profile);
    await waitEval(cdp, `document.querySelector("#noteDocBody .noteBody h1")?.textContent === "Lecture"`, "the .md rendered", 20000);
    const mdFind = await cdp.evaluate(`(async () => {
      ${KEY}
      key("f", { ctrlKey: true });
      await typeFind("cortisol");
      const count = document.getElementById("findCount").textContent;
      const hl = CSS.highlights.get("find-hit");
      const across = await (async () => { await typeFind("adrenal gland"); return document.getElementById("findCount").textContent; })();
      await typeFind("cortisol");
      return {
        count, ranges: hl ? hl.size : -1, across, modes: [...document.querySelectorAll("#noteDocModeSwitch [data-mode]")].map((b) => b.textContent).join("|"), pressed: pressed("noteDocModeSwitch"),
        readingIcons: !document.getElementById("noteDocTidyBtn").hidden || !document.getElementById("noteDocAiParaBtn").hidden,
        obsidianRow: document.getElementById("noteObsidianMenuBtn")?.hidden === false,
      };
    })()`);
    check(mdFind.count === "1/2" && mdFind.ranges === 2, "Ctrl+F highlights hits in the rendered note", JSON.stringify(mdFind));
    check(mdFind.across === "1/1", "a phrase matches across bold text", JSON.stringify(mdFind));
    check(mdFind.modes === "Reading|Live|Word|Source" && mdFind.pressed === "preview", "a .md opens in Reading, with the Reading / Live / Word / Source switch", JSON.stringify(mdFind));
    check(!mdFind.readingIcons && mdFind.obsidianRow, "Reading hides Tidy / AI paragraphs; File › Open note in Obsidian is offered", JSON.stringify(mdFind));
    const mdEdit = await cdp.evaluate(`(async () => {
      ${KEY}
      key("e", { ctrlKey: true });
      await until(() => document.querySelector("#noteDocBody .noteView.mdEditing .cm-content"));
      await until(() => document.querySelectorAll("#noteDocBody .cm-find-hit").length === 2, 3000);
      const editing = document.querySelector("#noteDocBody .noteView").classList.contains("editing");
      const findMarks = document.querySelectorAll("#noteDocBody .cm-find-hit").length;
      const level = document.querySelector("#noteDocBody .cm-editor")?.dataset.level;
      const iconBtns = ["noteDocTidyBtn", "noteDocAiParaBtn"].map((id) => document.getElementById(id));
      const editIcons = iconBtns.every((b) => !b.hidden && b.querySelector("svg") && b.offsetWidth > 0 && b.offsetWidth < 48);
      document.getElementById("findCloseBtn").click();
      cmAppend("doc", "\\nSaved with Ctrl+S.\\n");
      key("s", { ctrlKey: true });
      for (let i = 0; i < 100 && document.getElementById("noteDocSaveState").textContent !== "Saved"; i += 1) await frames(1);
      return { editing, findMarks, level, editIcons, pressed: pressed("noteDocModeSwitch"), focused: document.querySelector("#noteDocBody .cm-editor").contains(document.activeElement), state: document.getElementById("noteDocSaveState").textContent };
    })()`);
    check(mdEdit.editing && mdEdit.level === "live" && mdEdit.pressed === "live" && mdEdit.findMarks === 2,
      "Ctrl+E switches the note to Live editing, and Find follows", JSON.stringify(mdEdit));
    check(mdEdit.editIcons, "editing shows Tidy / AI paragraphs as icon buttons", JSON.stringify(mdEdit));
    check(fs.readFileSync(mdPath, "utf8").endsWith("Cortisol again.\n\nSaved with Ctrl+S.\n") && mdEdit.state === "Saved", "Ctrl+S saves the note", JSON.stringify(mdEdit));
    const savedMd = fs.readFileSync(mdPath, "utf8");
    const levels = await cdp.evaluate(`(async () => {
      ${KEY}
      const content = () => document.querySelector("#noteDocBody .cm-content").textContent;
      const click = async (mode) => { document.querySelector("#noteDocModeSwitch [data-mode='" + mode + "']").click(); await frames(3); };
      noteViewOf("doc").mdEditor.view.dispatch({ selection: { anchor: 0 } });
      await click("word");
      const word = { level: document.querySelector("#noteDocBody .cm-editor").dataset.level, stars: content().includes("**"), adrenal: content().includes("adrenal") };
      await click("source");
      const source = { level: document.querySelector("#noteDocBody .cm-editor").dataset.level, stars: content().includes("**adrenal**") };
      const ed = noteViewOf("doc").mdEditor;
      const at = ed.getText().indexOf("gland");
      ed.view.dispatch({ selection: { anchor: at, head: at + 5 } });
      ed.view.focus();
      document.querySelector("#noteDocBody .noteTool-bold").click();
      const bolded = ed.getText().includes("**gland**");
      ed.view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "z", code: "KeyZ", keyCode: 90, ctrlKey: true, bubbles: true, cancelable: true }));
      const undone = !ed.getText().includes("**gland**");
      await click("live");
      return { word, source, bolded, undone, text: ed.getText(), remembered: localStorage.getItem("noteEditor.level") };
    })()`);
    check(levels.word.level === "word" && !levels.word.stars && levels.word.adrenal && levels.source.level === "source" && levels.source.stars,
      "Word hides the Markdown, Source shows it", JSON.stringify(levels));
    check(levels.bolded && levels.undone && levels.text === savedMd.replace(/\r\n/g, "\n") && levels.remembered === "live",
      "the Bold button writes **…**, Ctrl+Z takes it back, and switching levels never changes the text", JSON.stringify(levels));

    await sleep(300);
    fs.writeFileSync(mdPath, "# Lecture\n\nChanged in Obsidian.\n");
    const later = new Date(Date.now() + 3000);
    fs.utimesSync(mdPath, later, later);
    await cdp.evaluate(`(() => {
      ${KEY}
      cmAppend("doc", "my edit");
    })()`);
    const conflict = await waitEval(cdp, `(() => {
      const el = document.querySelector("#noteDocBody .noteConflict");
      return el && !el.hidden ? { state: document.getElementById("noteDocSaveState").textContent } : null;
    })()`, "the conflict notice", 8000);
    check(conflict.state === "Changed on disk" && fs.readFileSync(mdPath, "utf8") === "# Lecture\n\nChanged in Obsidian.\n",
      "an outside change while editing is a conflict, not an overwrite", JSON.stringify(conflict));
    await cdp.evaluate(`document.querySelector("#noteDocBody .noteConflict button.primary").click()`);
    await waitEval(cdp, `document.getElementById("noteDocSaveState").textContent === "Saved"`, "keep-mine save", 8000);
    check(fs.readFileSync(mdPath, "utf8").includes("my edit"), "Keep my version overwrites on purpose");
    await cdp.evaluate(`(async () => {
      ${KEY}
      key("e", { ctrlKey: true });
      await frames(10);
    })()`);
    const preview = await waitEval(cdp, `document.querySelector("#noteDocBody .noteBody")?.textContent.includes("my edit") && !document.querySelector("#noteDocBody .noteView").classList.contains("editing")`, "preview re-render", 8000);
    check(Boolean(preview), "Preview shows the edited text rendered");

    // ---------- side pane ----------
    await cdp.evaluate(`document.getElementById("noteDocCloseBtn").click()`);
    await waitEval(cdp, `document.getElementById("noteDoc").hidden`, "the note document closed", 8000);
    await cdp.evaluate(`window.__pdfEditorDebug.openSideNote(${JSON.stringify(sidePath)})`);
    const side = await waitEval(cdp, `(() => {
      const h1 = document.querySelector("#sidePaneBody .noteBody h1");
      return !document.getElementById("sidePane").hidden && h1 ? { h1: h1.textContent, modes: !document.getElementById("sidePaneModeSwitch").hidden } : null;
    })()`, "the side pane note", 15000);
    check(side.h1 === "Side" && side.modes, "the side pane shows the note with the mode switch", JSON.stringify(side));
    const sideFind = await cdp.evaluate(`(async () => {
      ${KEY}
      document.querySelector("#sidePaneBody .noteScroll").focus();
      key("f", { ctrlKey: true });
      await typeFind("cortisol");
      const hl = CSS.highlights.get("find-hit");
      const out = {
        count: document.getElementById("findCount").textContent,
        ranges: hl ? hl.size : -1,
        inSide: [...(hl || [])].every((r) => document.getElementById("sidePaneBody").contains(r.startContainer)),
        pdfBoxes: document.querySelectorAll(".findLayer .findHit").length,
      };
      document.getElementById("findInput").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await frames();
      return out;
    })()`);
    check(sideFind.count === "1/1" && sideFind.ranges === 1 && sideFind.inSide && sideFind.pdfBoxes === 0,
      "Ctrl+F with focus in the side pane searches the side note, not the PDF", JSON.stringify(sideFind));
    const sideEdit = await cdp.evaluate(`(async () => {
      ${KEY}
      document.querySelector("#sidePaneBody .noteScroll").focus();
      key("e", { ctrlKey: true });
      await until(() => document.querySelector("#sidePaneBody .noteView.mdEditing .cm-content"));
      await frames(2);
      const out = {
        editing: document.querySelector("#sidePaneBody .noteView").classList.contains("editing"),
        focused: Boolean(document.querySelector("#sidePaneBody .cm-editor")?.contains(document.activeElement)),
        pressed: pressed("sidePaneModeSwitch"),
      };
      cmAppend("side", "Typed in the side pane.\\n");
      return out;
    })()`);
    await waitEval(cdp, `document.getElementById("sidePaneSaveState").textContent === "Saved"`, "side pane autosave", 8000).catch(() => null);
    const sideDisk = fs.readFileSync(sidePath, "utf8");
    check(sideEdit.editing && sideEdit.focused && sideEdit.pressed === "live" && sideDisk.endsWith("Typed in the side pane.\n"),
      "Ctrl+E edits the side note and it autosaves", JSON.stringify({ sideEdit, sideDisk }));
    const sideClose = await cdp.evaluate(`(async () => {
      ${KEY}
      cmAppend("side", "Saved on close.\\n");
      const pending = document.getElementById("sidePaneSaveState").textContent;
      document.getElementById("sidePaneCloseBtn").click();
      for (let i = 0; i < 250 && !document.getElementById("sidePane").hidden; i += 1) await new Promise((r) => setTimeout(r, 20));
      return { pending, hidden: document.getElementById("sidePane").hidden };
    })()`);
    check(sideClose.pending === "Unsaved" && sideClose.hidden && fs.readFileSync(sidePath, "utf8").endsWith("Saved on close.\n"),
      "closing the side pane saves the pending edit first", JSON.stringify(sideClose));

    // ---------- pop-out window, with the same file also open in the main window ----------
    await cdp.evaluate(`window.electronAPI.openNoteWindow(${JSON.stringify(sidePath)}, "")`);
    pop = await connect(await pageTarget(20000, /note\.html/));
    // The side pane was left editing, so the next note opens in Live too.
    const popShown = await waitEval(pop, `(() => {
      const content = document.querySelector(".noteView.mdEditing .cm-content");
      return content?.textContent.includes("Side") ? { pressed: document.querySelector("#noteModeSwitch [aria-pressed='true']")?.dataset.mode, toolbar: Boolean(document.querySelector(".noteToolbar .noteTool-bold")) } : null;
    })()`, "the pop-out note", 20000);
    check(popShown.pressed === "live" && popShown.toolbar, "the pop-out window opens the note in the last mode used (Live), with the toolbar", JSON.stringify(popShown));
    const popFind = await pop.evaluate(`(async () => {
      ${KEY}
      key("f", { ctrlKey: true });
      await typeFind("cortisol");
      const out = { open: !document.getElementById("findBar").hidden, count: document.getElementById("findCount").textContent, marks: document.querySelectorAll(".cm-find-hit").length };
      document.getElementById("findInput").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      return out;
    })()`);
    check(popFind.open && popFind.count === "1/1" && popFind.marks === 1, "Ctrl+F works in the pop-out window's editor", JSON.stringify(popFind));

    await openInRunningApp(sidePath, profile);
    await waitEval(cdp, `document.querySelector("#noteDocBody .cm-content")?.textContent.includes("Saved on close.")`, "the same note in the main window", 20000);
    const popSave = await pop.evaluate(`(async () => {
      ${KEY}
      cmAppend("pop", "From the pop-out.\\n");
      key("s", { ctrlKey: true });
      for (let i = 0; i < 150 && document.getElementById("noteSaveState").textContent !== "Saved"; i += 1) await new Promise((r) => setTimeout(r, 20));
      return { editing: document.querySelector(".noteView").classList.contains("editing"), state: document.getElementById("noteSaveState").textContent };
    })()`);
    check(popSave.editing && popSave.state === "Saved" && fs.readFileSync(sidePath, "utf8").endsWith("From the pop-out.\n"),
      "Ctrl+E and Ctrl+S in the pop-out window save the note", JSON.stringify(popSave));
    const reloaded = await waitEval(cdp, `(() => { ${KEY} return cmText("doc")?.includes("From the pop-out.") && document.getElementById("noteDocSaveState").textContent !== "Unsaved"; })()`, "the main window reload", 8000).catch(() => false);
    check(Boolean(reloaded), "the main window, with no edits of its own, quietly reloads after the pop-out saves");

    // Both edit: the main window types (autosave pending), the pop-out saves first with Ctrl+S,
    // so the main window's save must stop at a conflict.
    await cdp.evaluate(`(() => {
      ${KEY}
      cmAppend("doc", "MAIN-EDIT\\n");
    })()`);
    const popSave2 = await pop.evaluate(`(async () => {
      ${KEY}
      cmAppend("pop", "POP-EDIT\\n");
      key("s", { ctrlKey: true });
      for (let i = 0; i < 150 && document.getElementById("noteSaveState").textContent !== "Saved"; i += 1) await new Promise((r) => setTimeout(r, 20));
      return document.getElementById("noteSaveState").textContent;
    })()`);
    const mainConflict = await waitEval(cdp, `(() => {
      const el = document.querySelector("#noteDocBody .noteConflict");
      return el && !el.hidden ? { state: document.getElementById("noteDocSaveState").textContent } : null;
    })()`, "the main window conflict notice", 8000).catch((error) => ({ error: error.message }));
    const bothDisk = fs.readFileSync(sidePath, "utf8");
    check(popSave2 === "Saved" && mainConflict.state === "Changed on disk" && bothDisk.includes("POP-EDIT") && !bothDisk.includes("MAIN-EDIT"),
      "edits in both windows: the second save is a conflict, not an overwrite", JSON.stringify({ popSave2, mainConflict, bothDisk }));
    const useDisk = await cdp.evaluate(`(async () => {
      ${KEY}
      [...document.querySelectorAll("#noteDocBody .noteConflict button")].find((b) => !b.classList.contains("primary")).click();
      for (let i = 0; i < 100 && !document.querySelector("#noteDocBody .noteConflict").hidden; i += 1) await new Promise((r) => setTimeout(r, 20));
      return { hidden: document.querySelector("#noteDocBody .noteConflict").hidden, text: cmText("doc"), state: document.getElementById("noteDocSaveState").textContent };
    })()`);
    check(useDisk.hidden && useDisk.text.includes("POP-EDIT") && !useDisk.text.includes("MAIN-EDIT") && fs.readFileSync(sidePath, "utf8") === bothDisk,
      "“Use the version on disk” takes the other window's save", JSON.stringify(useDisk));

    // Closing the pop-out with an unsaved edit (before autosave) saves it first.
    await pop.evaluate(`(() => {
      ${KEY}
      cmAppend("pop", "Typed just before closing.\\n");
      setTimeout(() => window.close(), 0);
      return true;
    })()`);
    pop.close();
    pop = null;
    let popGone = false;
    for (let i = 0; i < 60 && !popGone; i += 1) {
      await sleep(250);
      popGone = !(await targets()).some((t) => /note\.html/.test(t.url));
    }
    const closeDisk = fs.readFileSync(sidePath, "utf8");
    check(popGone && closeDisk.endsWith("Typed just before closing.\n"), "closing the pop-out window saves the pending edit first", JSON.stringify({ popGone, closeDisk }));
  } catch (error) {
    check(false, "e2e run", error.stack || error.message);
  } finally {
    pop?.close();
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
  console.log(`\nelectron-find-notes-e2e: ${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}

main();
