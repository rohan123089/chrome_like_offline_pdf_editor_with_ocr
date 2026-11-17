#!/usr/bin/env node
/**
 * Right-click Look up against the real Electron app: a word on a PDF page, a phrase
 * selection, and a word in a rendered note. Checks the dictionary definition, the ranked
 * notes list, opening a note from it, and Escape.
 *
 * Hidden window, own profile (OPE_E2E_USER_DATA), so a copy of the app already open is untouched.
 * LOOKUP_SHOT=<file.png> also saves a screenshot with the card open.
 */
const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const ELECTRON = require("electron");
const PDFLib = require("pdf-lib");
const PORT = Number(process.env.PDF_EDITOR_E2E_PORT || 9453);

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

// Page-side helpers (no backticks inside).
const KEY = `
  const frames = (n = 2) => new Promise((r) => { const step = () => (n-- <= 0 ? r() : requestAnimationFrame(step)); step(); });
  const until = async (fn, ms = 10000) => { const end = Date.now() + ms; while (!fn() && Date.now() < end) await new Promise((r) => setTimeout(r, 30)); return fn(); };
  const textRange = (root, text) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const i = n.textContent.toLowerCase().indexOf(text.toLowerCase());
      if (i < 0) continue;
      const r = document.createRange();
      r.setStart(n, i);
      r.setEnd(n, i + text.length);
      return r;
    }
    return null;
  };
  // Like a real right-click: the event goes to whatever is on top at that point.
  const rightClickAt = (_el, x, y) => (document.elementFromPoint(x, y) || _el).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2 }));
  const card = () => document.querySelector(".lookupCard");
  const menuItems = () => [...document.querySelectorAll(".homeMenu .homeMenuItem")];
  const readCard = () => ({
    term: card()?.querySelector(".lookupTerm")?.textContent || "",
    def: card()?.querySelector(".lookupDef")?.textContent || "",
    base: card()?.querySelector(".lookupBase")?.textContent || "",
    notes: [...(card()?.querySelectorAll(".lookupNoteTitle") || [])].map((n) => n.textContent),
    empty: [...(card()?.querySelectorAll(".lookupEmpty") || [])].map((n) => n.textContent),
  });
  const lookupWord = async (root, word) => {
    card()?.querySelector(".lookupClose")?.click();
    const r = textRange(root, word);
    if (!r) return { error: "word not on screen: " + word };
    const b = r.getBoundingClientRect();
    rightClickAt(r.startContainer.parentElement, b.left + b.width / 2, b.top + b.height / 2);
    await frames();
    const items = menuItems().map((x) => x.textContent.trim());
    menuItems().find((x) => /Look up/.test(x.textContent))?.click();
    await until(() => card() && !card().querySelector(".lookupLoading"));
    return { items, ...readCard() };
  };
`;

async function makePdf(file) {
  const doc = await PDFLib.PDFDocument.create();
  const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  page.drawText("The mitochondria make ATP for the dividing cell.", { x: 72, y: 700, size: 16, font });
  fs.writeFileSync(file, await doc.save());
}

async function main() {
  const results = [];
  const check = (ok, name, detail = "") => {
    results.push({ ok, name });
    console.log(`${ok ? "  ✔" : "  ✖"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "word-lookup-e2e-"));
  const profile = path.join(tmp, "profile");
  const pdfPath = path.join(tmp, "lookup-e2e.pdf");
  await makePdf(pdfPath);
  const notes = [
    {
      path: path.join(tmp, "Mitochondria.md"),
      title: "Mitochondria",
      md: "# Mitochondria\n\nThe mitochondrion is defined as the powerhouse of the cell.\n\n## Structure\n\nMitochondria have a double membrane.\n",
    },
    { path: path.join(tmp, "Biology.md"), title: "Biology", md: "# Biology\n\n## Energy\n\nCells use mitochondria to make ATP, the powerhouse currency.\n" },
    { path: path.join(tmp, "Chemistry.md"), title: "Chemistry", md: "# Chemistry\n\nBuffers resist pH change.\n" },
  ];
  for (const n of notes) fs.writeFileSync(n.path, n.md);
  let child = null;
  let cdp = null;
  try {
    child = spawn(ELECTRON, [ROOT, `--remote-debugging-port=${PORT}`, pdfPath], {
      cwd: ROOT,
      env: { ...process.env, OPE_E2E_USER_DATA: profile, ELECTRON_ENABLE_LOGGING: "" },
      stdio: "ignore",
      windowsHide: true,
    });
    cdp = await connect(await pageTarget());
    await waitEval(cdp, `Boolean(window.__pdfEditorBooted && document.querySelector('.pageShell[data-page="1"] .textLayer span'))`, "app boot + PDF text layer", 45000);
    await sleep(800);

    // Index the notes the way the app does when it opens them.
    await cdp.evaluate(`(async () => {
      const m = await import("./js/study/librarian/indexBridge.js");
      for (const n of ${JSON.stringify(notes)}) await m.enqueueVaultIngest({ path: n.path, title: n.title, kind: "md" }, { markdown: n.md });
      return true;
    })()`);

    const LAYER = `document.querySelector('.pageShell[data-page="1"] .textLayer')`;

    // ---------- PDF ----------
    const pdf = await cdp.evaluate(`(async () => { ${KEY} return lookupWord(${LAYER}, "mitochondria"); })()`);
    check(pdf.items?.[0] === "Look up “mitochondria”", "PDF: right-click a word offers Look up", JSON.stringify(pdf));
    check(/organelle/.test(pdf.def), "PDF: dictionary defines the plural via its base form", pdf.def);
    check(pdf.base === "Showing “mitochondrion”", "PDF: says which headword it used", pdf.base);
    check(
      pdf.notes?.[0] === "Mitochondria" && pdf.notes.includes("Biology") && !pdf.notes.includes("Chemistry"),
      "PDF: notes that mention it, title match first",
      JSON.stringify(pdf.notes),
    );

    const verb = await cdp.evaluate(`(async () => { ${KEY} return lookupWord(${LAYER}, "dividing"); })()`);
    check(verb.base === "Showing “divide”" && /separate|divide|split/i.test(verb.def), "PDF: an -ing word shows the verb meaning", JSON.stringify(verb));
    check(verb.empty.some((t) => /None of your notes/.test(t)), "PDF: says when no note mentions it", JSON.stringify(verb.empty));

    const phrase = await cdp.evaluate(`(async () => { ${KEY}
      card()?.querySelector(".lookupClose")?.click();
      const r = textRange(${LAYER}, "dividing cell");
      getSelection().removeAllRanges();
      getSelection().addRange(r);
      const b = r.getBoundingClientRect();
      rightClickAt(r.startContainer.parentElement, b.left + 6, b.top + b.height / 2);
      await frames();
      const items = menuItems().map((x) => x.textContent.trim());
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      getSelection().removeAllRanges();
      return items;
    })()`);
    check(phrase?.[0] === "Look up “dividing cell”" && /Copy/.test(phrase?.[1] || ""), "PDF: right-click a selection looks up the phrase and offers Copy", JSON.stringify(phrase));

    await cdp.evaluate(`(async () => { ${KEY} return lookupWord(${LAYER}, "mitochondria"); })()`);
    if (process.env.LOOKUP_SHOT) {
      // A hidden window may never paint: don't let the screenshot hang the run.
      const shot = await Promise.race([cdp.send("Page.captureScreenshot", { format: "png" }), sleep(5000).then(() => null)]);
      if (shot) fs.writeFileSync(process.env.LOOKUP_SHOT, Buffer.from(shot.data, "base64"));
    }

    const opened = await cdp.evaluate(`(async () => { ${KEY}
      document.querySelector(".lookupNote")?.click();
      await until(() => !document.getElementById("noteDoc").hidden && document.getElementById("noteDocTitle").textContent.includes("Mitochondria"));
      return { card: Boolean(card()), title: document.getElementById("noteDocTitle").textContent };
    })()`);
    check(!opened.card && /Mitochondria/.test(opened.title), "Clicking a note closes the card and opens the note", JSON.stringify(opened));

    // ---------- Note (rendered) ----------
    const inNote = await cdp.evaluate(`(async () => { ${KEY}
      await until(() => document.querySelector("#noteDoc .noteBody")?.textContent.includes("powerhouse"));
      return lookupWord(document.querySelector("#noteDoc .noteBody"), "powerhouse");
    })()`);
    check(inNote.items?.[0] === "Look up “powerhouse”", "Note: right-click a word offers Look up", JSON.stringify(inNote));
    check(inNote.def.length > 10, "Note: dictionary definition", inNote.def);
    check(inNote.notes?.includes("Biology") && !inNote.notes.includes("Mitochondria"), "Note: lists other notes, not the open one", JSON.stringify(inNote.notes));

    const esc = await cdp.evaluate(`(async () => { ${KEY}
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await frames();
      return !card();
    })()`);
    check(esc, "Escape closes the card");
  } catch (error) {
    check(false, "run", error.stack || error.message);
  } finally {
    cdp?.close();
    killTree(child);
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      /* locked */
    }
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n═══ word-lookup-e2e: ${results.length - failed} passed, ${failed} failed ═══`);
  process.exit(failed ? 1 : 0);
}

main();
