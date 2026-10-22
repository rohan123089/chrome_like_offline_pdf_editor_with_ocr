#!/usr/bin/env node
/**
 * AI Access against the real Electron app: an AI connection (made in the profile beforehand)
 * talks to the app's MCP server over HTTP and
 *   reads the open PDF, searches it, highlights by quote and adds a note near a quote (author =
 *   the connection's name, saved into the PDF as /T), lists the pictures on a page and copies one
 *   into a vault note (attachment folder from .obsidian/app.json, embed + link back, Undo toast),
 *   renders a page, and appends to a note open with unsaved edits (goes through the editor).
 * UI: the toolbar dot, Tools → AI Access panel; pasting an image into a note; "Insert into note".
 *
 * Hidden window, own profile (OPE_E2E_USER_DATA), so a copy of the app already open is untouched.
 */
const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");

const ROOT = path.join(__dirname, "..");
const ELECTRON = require("electron");
const PDFLib = require("pdf-lib");
const { createConnectionStore } = require("../electron/mcpConnections.cjs");
const { crc32 } = require("../electron/mcpBundle.cjs");
const PORT = Number(process.env.PDF_EDITOR_E2E_PORT || 9451);
const MCP_PORT = 47931;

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

function png(w, h, rgb = [200, 40, 40]) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = w * 3 + 1;
  const raw = Buffer.alloc(row * h);
  for (let y = 0; y < h; y += 1) {
    raw[y * row] = 0;
    for (let x = 0; x < w; x += 1) raw.set(x < w / 2 ? rgb : [40, 40, 200], y * row + 1 + x * 3);
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

async function pageTarget(timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const list = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter((t) => t.type === "page");
      const page = list.find((t) => /chrome_like_offline_pdf_editor\.html/.test(t.url));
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

async function makePdf(file) {
  const doc = await PDFLib.PDFDocument.create();
  const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
  const img = await doc.embedPng(png(80, 60));
  const p1 = doc.addPage([612, 792]);
  p1.drawText("The mitochondria is the powerhouse of the cell.", { x: 72, y: 700, size: 14, font });
  p1.drawText("Figure 1 shows the adrenal zones.", { x: 72, y: 600, size: 12, font });
  p1.drawImage(img, { x: 72, y: 380, width: 200, height: 150 });
  const p2 = doc.addPage([612, 792]);
  p2.drawText("Cortisol rises in the morning.", { x: 72, y: 700, size: 14, font });
  fs.writeFileSync(file, await doc.save());
}

async function main() {
  const results = [];
  const check = (ok, name, detail = "") => {
    results.push({ ok, name });
    console.log(`${ok ? "  ✔" : "  ✖"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ai-access-e2e-"));
  const profile = path.join(tmp, "profile");
  const vault = path.join(tmp, "Vault");
  const course = path.join(vault, "Course");
  const pdfPath = path.join(course, "e2e-lecture.pdf");
  const notePath = path.join(course, "Notes.md");
  const sideNote = path.join(course, "Side.md");
  fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
  fs.mkdirSync(course, { recursive: true });
  fs.writeFileSync(path.join(vault, ".obsidian", "app.json"), JSON.stringify({ attachmentFolderPath: "./attachments" }));
  fs.writeFileSync(notePath, "# Notes\n\n## Figures\n\n");
  fs.writeFileSync(sideNote, "# Side\n\nstart\n");
  await makePdf(pdfPath);
  fs.mkdirSync(profile, { recursive: true });
  fs.writeFileSync(path.join(profile, "mcp-settings.json"), JSON.stringify({ enabled: true, port: MCP_PORT, extraRoots: [vault] }));
  const store = createConnectionStore({ file: path.join(profile, "mcp-connections.json") });
  const conn = store.create({ name: "E2E Claude", app: "claude-desktop" });
  store.flush();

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
    await waitEval(cdp, `Boolean(window.__pdfEditorBooted && document.querySelector('.overlay[data-page="1"]') && document.getElementById("fileNameLabel").textContent.includes("e2e-lecture"))`, "app boot + PDF open", 45000);
    await sleep(800);

    const disc = JSON.parse(fs.readFileSync(path.join(profile, "mcp.json"), "utf8"));
    const url = disc.url;
    check(url === `http://127.0.0.1:${MCP_PORT}/mcp`, "server listening on its saved port", url);

    let session = "";
    let nextId = 1;
    const call = async (method, params) => {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${conn.secret}`, ...(session ? { "mcp-session-id": session } : {}) },
        body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params }),
      });
      if (!session) session = res.headers.get("mcp-session-id") || "";
      const body = await res.json();
      if (body.error) throw new Error(body.error.message);
      return body.result;
    };
    const tool = async (name, args = {}) => {
      const r = await call("tools/call", { name, arguments: args });
      const textPart = r.content.find((c) => c.type === "text")?.text || "";
      if (r.isError) throw new Error(`${name}: ${textPart}`);
      let json = null;
      try {
        json = JSON.parse(textPart);
      } catch {
        /* plain text */
      }
      return { json, text: textPart, content: r.content };
    };
    await call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "1" } });
    await fetch(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${conn.secret}`, "mcp-session-id": session }, body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) });

    const st = await tool("editor_status");
    check(st.json?.activePdf?.path?.toLowerCase() === pdfPath.toLowerCase() && st.json.activePdf.pageCount === 2, "editor_status: the open PDF", st.text.slice(0, 300));

    const read = await tool("pdf_read_text", { pages: "1-2" });
    check(/powerhouse/.test(read.text) && /Cortisol/.test(read.text), "pdf_read_text: both pages", read.text.slice(0, 300));

    const found = await tool("pdf_search", { query: "cortisol" });
    check(found.json?.matches?.length === 1 && found.json.matches[0].page === 2, "pdf_search finds page 2", found.text.slice(0, 300));

    const hl = await tool("pdf_highlight", { quote: "powerhouse of the cell", page: 1 });
    check(hl.json?.ids?.length === 1, "pdf_highlight by quote", hl.text.slice(0, 300));

    const note = await tool("pdf_add_note", { page: 1, nearQuote: "mitochondria", text: "Key point" });
    check(!/error/i.test(note.text), "pdf_add_note near a quote", note.text.slice(0, 200));

    const anns = await tool("pdf_list_annotations", { page: 1 });
    const annList = anns.json?.annotations || [];
    check(annList.length >= 2 && annList.every((a) => a.author === "E2E Claude"), "annotations carry the AI's name", anns.text.slice(0, 400));

    const toast = await waitEval(cdp, `(() => { const t = document.getElementById("undoToast"); return !t.hidden && document.getElementById("undoToastMsg").textContent; })()`, "undo toast", 5000).catch((e) => e.message);
    check(/E2E Claude/.test(String(toast)), "editor shows who changed what, with Undo", String(toast));

    const imgs = await tool("pdf_list_images", { page: 1 });
    const first = (imgs.json?.images || [])[0];
    check(first && Math.abs(first.w - 200) < 2 && Math.abs(first.h - 150) < 2 && Math.abs(first.y - (792 - 530)) < 2, "pdf_list_images: the figure's box in points", imgs.text.slice(0, 300));

    const fig = await tool("pdf_image_to_note", { note: notePath, page: 1, image: 1, caption: "Adrenal zones", heading: "Figures" });
    const attach = path.join(course, "attachments", "e2e-lecture p1 fig1.png");
    const noteText = fs.readFileSync(notePath, "utf8");
    check(fs.existsSync(attach) && fs.readFileSync(attach).subarray(1, 4).toString() === "PNG", "pdf_image_to_note: PNG in the vault's attachment folder", attach);
    check(noteText.includes("![[e2e-lecture p1 fig1.png]]\n*Adrenal zones* — [[e2e-lecture.pdf#page=1|e2e-lecture, p. 1]]"), "note gets the embed, caption and page link", noteText);
    check(fig.content.some((c) => c.type === "image"), "the AI gets the picture back");
    const figToast = await waitEval(cdp, `(() => { const m = document.getElementById("undoToastMsg").textContent; return /picture/.test(m) && m; })()`, "picture toast", 5000).catch((e) => e.message);
    check(/E2E Claude added a picture/.test(String(figToast)), "note change toast", String(figToast));

    const shot = await tool("pdf_render_page", { page: 2 });
    check(shot.content.some((c) => c.type === "image" && c.data.length > 1000), "pdf_render_page returns an image");

    const saved = await tool("pdf_save");
    await sleep(500);
    const doc = await PDFLib.PDFDocument.load(fs.readFileSync(pdfPath));
    const annots = doc.getPage(0).node.Annots();
    const authors = annots ? annots.asArray().map((ref) => doc.context.lookup(ref)?.get?.(PDFLib.PDFName.of("T"))?.decodeText?.()).filter(Boolean) : [];
    check(authors.includes("E2E Claude"), "pdf_save writes the author into the PDF", `${saved.text.slice(0, 120)} authors=${JSON.stringify(authors)}`);

    // ---------- UI ----------
    const dot = await cdp.evaluate(`(() => { const d = document.getElementById("aiAccessDot"); return d && !d.hidden && d.classList.contains("active"); })()`);
    check(dot === true, "toolbar dot shows recent AI activity");
    const panel = await cdp.evaluate(`(async () => {
      document.getElementById("aiAccessMenuBtn").click();
      for (let i = 0; i < 40 && !document.querySelector("#aiAccessModal .aiConn"); i += 1) await new Promise((r) => setTimeout(r, 100));
      const m = document.getElementById("aiAccessModal");
      const text = m.textContent;
      m.querySelector(".panelRow button").click();
      return m && text.includes("E2E Claude") && text.includes("${conn.clientId}") && !text.includes("${conn.secret}");
    })()`);
    check(panel === true, "AI Access panel lists the connection without showing its secret");

    // ---------- people: paste into a note, Insert into note ----------
    await cdp.evaluate(`window.__pdfEditorDebug.openSideNote(${JSON.stringify(sideNote)})`);
    await waitEval(cdp, `window.__pdfEditorDebug.noteView("side")?.path === ${JSON.stringify(sideNote)}`, "side note open", 10000);
    const bytes = JSON.stringify([...png(30, 20)]);
    await cdp.evaluate(`(() => {
      const file = new File([new Uint8Array(${bytes})], "clip.png", { type: "image/png" });
      const dt = new DataTransfer();
      dt.items.add(file);
      const target = document.querySelector("#sidePane .noteEditor");
      target.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    })()`);
    const pasted = await waitEval(cdp, `window.__pdfEditorDebug.noteView("side").liveText().match(/!\\[\\[(Pasted image \\d+\\.png)\\]\\]/)?.[1] || ""`, "pasted embed", 10000).catch(() => "");
    check(Boolean(pasted) && fs.existsSync(path.join(course, "attachments", pasted)), "pasting an image saves it and embeds it", pasted);

    const appended = await tool("md_append", { path: sideNote, text: "- added by AI" });
    const liveAfter = await cdp.evaluate(`window.__pdfEditorDebug.noteView("side").liveText()`);
    check(/added by AI/.test(liveAfter) && /Pasted image/.test(liveAfter), "AI edit to a note open in the editor goes through the editor", `${appended.text.slice(0, 120)} | ${liveAfter}`);

    const snip = await cdp.evaluate(`(async () => {
      const v = window.__pdfEditorDebug.noteView("side");
      const s = await v.insertImage(new Uint8Array(${bytes}), "e2e-lecture p1 snip", "[[e2e-lecture.pdf#page=1|p. 1]]");
      await v.save();
      return s.name;
    })()`);
    const sideDisk = fs.readFileSync(sideNote, "utf8");
    check(snip === "e2e-lecture p1 snip.png" && sideDisk.includes("![[e2e-lecture p1 snip.png]]\n[[e2e-lecture.pdf#page=1|p. 1]]"), "Insert into note: picture + page link at the caret", sideDisk);
    check(Boolean(await cdp.evaluate(`!document.getElementById("snipNoteBtn").hidden`)), "the Snip menu offers Insert into note");
  } catch (error) {
    check(false, "run", error?.stack || String(error));
  } finally {
    cdp?.close();
    killTree(child);
    await sleep(500);
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      /* locked briefly on Windows */
    }
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n═══ electron-ai-access-e2e: ${results.length - failed} passed, ${failed} failed ═══`);
  process.exitCode = failed ? 1 : 0;
}

main();
