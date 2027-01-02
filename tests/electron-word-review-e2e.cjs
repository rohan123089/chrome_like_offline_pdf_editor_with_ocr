#!/usr/bin/env node
/**
 * Comments and suggested changes in Word files, in the real app with real key presses, checked in the saved file:
 * existing ones show, then add, reply, edit, mark done, delete, undo; suggest mode, accept, reject, accept all; reopen.
 */
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { unzipSync, strFromU8 } = require("fflate");
const { sleep, killTree, pageTarget, connect, waitEval } = require("./helpers/electron-cdp.cjs");

const ROOT = path.join(__dirname, ".."), PORT = Number(process.env.PDF_EDITOR_E2E_PORT || 9461), FILE = "minutes.docx";

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ope-word-review-")), vault = path.join(tmp, "Organized"), at = (n) => path.join(vault, n);
  fs.mkdirSync(at(".obsidian"), { recursive: true });
  for (const n of [FILE, "locked.docx"]) fs.copyFileSync(path.join(__dirname, "fixtures", "office", FILE), at(n));
  fs.chmodSync(at("locked.docx"), 0o444);
  let failed = 0, child = null, cdp = null;
  const check = (ok, name, detail) => { if (!ok) failed += 1; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${JSON.stringify(detail)}`}`); };
  const xml = (part) => { const p = unzipSync(new Uint8Array(fs.readFileSync(at(FILE)))); return p[part] ? strFromU8(p[part]) : ""; };
  const body = () => xml("word/document.xml"), notes = () => xml("word/comments.xml"), ext = () => xml("word/commentsExtended.xml");
  const ev = (x) => cdp.evaluate(x), until = (x, label, ms = 20000) => waitEval(cdp, x, label, ms);
  const saved = async (fn, label) => { for (const t = Date.now(); Date.now() - t < 15000; await sleep(150)) { try { if (fn()) return check(true, label); } catch { /* mid-save */ } } check(false, label, "not in the saved file"); };
  const key = async (k, code, vk, modifiers = 0) => { const o = { key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers }; await cdp.send("Input.dispatchKeyEvent", { type: k === "Enter" && !modifiers ? "keyDown" : "rawKeyDown", ...o, ...(k === "Enter" && !modifiers ? { text: "\r" } : {}) }); await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...o }); await sleep(60); };
  const type = async (text) => { for (const c of text) { await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", text: c, key: c, unmodifiedText: c }); await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: c }); await sleep(15); } };
  const clickAt = async (x, y, n = 1) => { for (let i = 1; i <= n; i += 1) for (const t of ["mousePressed", "mouseReleased"]) await cdp.send("Input.dispatchMouseEvent", { type: t, x, y, button: "left", clickCount: i }); await sleep(250); };
  const box = (x) => ev(`(() => { const e = ${x}; if (!e) return null; e.scrollIntoView({ block: "center" }); const b = e.getBoundingClientRect(); return [b.left, b.top, b.width, b.height]; })()`);
  const run = (words) => `[...document.querySelectorAll(".wrDoc *")].filter((n) => !n.children.length && n.textContent.includes(${JSON.stringify(words)}) && n.className.includes?.("layout-run")).at(-1)`;
  const slip = (words) => `[...document.querySelectorAll(".wrSlip")].find((n) => n.textContent.includes(${JSON.stringify(words)}))`;
  const press = async (label, scope = `document.querySelector(".wrPane")`) => {
    const q = `[...(${scope}?.querySelectorAll("button") || [])].find((b) => b.textContent.startsWith(${JSON.stringify(label)}) && !b.disabled)`;
    await until(`Boolean(${q})`, `button ${label}`); const b = await box(q); await clickAt(b[0] + b[2] / 2, b[1] + b[3] / 2);
  };
  const shot = async (n) => { if (!process.env.OFFICE_SHOTS) return; await sleep(500); const r = await Promise.race([cdp.send("Page.captureScreenshot", { format: "png" }), sleep(8000)]); if (r) fs.writeFileSync(path.join(process.env.OFFICE_SHOTS, n), Buffer.from(r.data, "base64")); };
  const open = async (n) => {
    await ev(`window.__pdfEditorDebug.showHome(), true`); await until(`Boolean(document.querySelector('#homeContent [data-rel="${n}"]'))`, `${n} listed`);
    await ev(`document.querySelector('#homeContent [data-rel="${n}"]').dispatchEvent(new MouseEvent("dblclick", { bubbles: true })), true`);
    await until(`Boolean(document.querySelector(".wrPane .wrFoot span")) && Boolean(${run("line")})`, `${n} drawn`, 40000); await sleep(700);
  };
  const close = async () => { await ev(`document.getElementById("fileViewerCloseBtn").click(), true`); await until(`document.getElementById("fileViewer").hidden`, "closed"); };
  const pane = `document.querySelector(".wrPane").innerText`;
  try {
    const flags = process.platform === "linux" && process.getuid() === 0 ? ["--no-sandbox"] : [];
    child = spawn(require("electron"), [...flags, ROOT, `--remote-debugging-port=${PORT}`], { cwd: ROOT, env: { ...process.env, OPE_E2E_USER_DATA: path.join(tmp, "profile") }, stdio: process.env.OFFICE_LOG ? "inherit" : "ignore", windowsHide: true });
    cdp = await connect(await pageTarget(PORT));
    const booted = `Boolean(window.__pdfEditorBooted && window.__pdfEditorDebug)`;
    await until(booted, "boot", 45000);
    await ev(`(async () => { window.__old = true; await window.electronAPI.syncKitSettingsSet({ displayName: "Rohan" });
      localStorage.setItem("chromeLikePdf.home.roots", JSON.stringify([{ id: "v", name: "Organized", kind: "electron", path: ${JSON.stringify(vault)}, addedAt: new Date().toISOString() }]));
      localStorage.setItem("chromeLikePdf.home.ui", JSON.stringify({ place: "root:v", locations: {}, views: {}, sort: "az", kind: "all" }));
      setTimeout(() => location.reload(), 50); return true; })()`);
    await until(`!window.__old && ${booted}`, "reload", 45000);

    /* what the file already has */
    const old = notes().match(/<w:t[^>]*>([^<]+)/)[1], first = fs.statSync(at(FILE)).mtimeMs;
    await open(FILE);
    check(await ev(`!document.querySelector(".wrRow").classList.contains("shut") && ${pane}.includes(${JSON.stringify(old)})`), "a file with comments opens with them showing", await ev(pane));
    await shot("review-open.png"); await sleep(2200);
    check(fs.statSync(at(FILE)).mtimeMs === first, "looking at comments doesn't rewrite the file");

    /* add */
    const pick = async (words) => { for (let i = 0; i < 4; i += 1) { const b = await box(run(words)); await sleep(150); const c = await box(run(words)); if (b.join() !== c.join()) continue; await clickAt(c[0] + 6, c[1] + c[3] / 2, 2); if (await ev(`!window.__pdfEditorDebug.officeEditor().editor().snapshot().selectionCollapsed`)) return; await sleep(600); } };
    /* nothing selected: says so instead of opening a comment that can't be placed */
    { const b = await box(run("last")); await clickAt(b[0] + 6, b[1] + b[3] / 2, 1); } await press("Comment on selected text"); await until(`${pane}.includes("Select the words")`, "hint"); check(!(await ev(`Boolean(document.querySelector(".wrSlip textarea"))`)), "with nothing selected it asks you to pick words first"); await sleep(600);
    await pick("last"); await press("Comment on selected text"); await until(`document.activeElement.matches(".wrSlip textarea")`, "comment box focused");
    await type("Check this with Lydia"); await shot("review-draft.png"); await key("Enter", "Enter", 13, 2);
    await saved(() => /w:author="Rohan"/.test(notes()) && notes().includes("Check this with Lydia") && (body().match(/<w:commentRangeStart/g) || []).length === 2, "a new comment is saved, with your name, on the words you picked");
    /* reply, edit, done, reopen */
    await press("Reply", slip("Check this with Lydia")); await type("She said yes"); await press("Reply", `document.querySelector(".wrSlip textarea").parentElement`);
    await saved(() => notes().includes("She said yes") && /w15:paraIdParent=/.test(ext()), "a reply is saved in its thread");
    await press("Edit", slip("Check this with Lydia")); await until(`document.activeElement.value === "Check this with Lydia"`, "edit box"); await key("End", "End", 35); await type(" today"); await press("Save", `document.querySelector(".wrSlip textarea").parentElement`);
    await saved(() => notes().includes("Check this with Lydia today"), "your own comment can be edited");
    check(!(await ev(`[...${slip(old)}.querySelectorAll("button")].some((b) => b.textContent === "Edit")`)), "someone else's comment can't be edited");
    await press("Mark done", slip("Check this with Lydia")); await saved(() => /w15:done="1"/.test(ext()), "marked done in the file");
    check(!(await ev(`Boolean(${slip("Check this with Lydia")})`)), "done comments fold away");
    await press("Show done"); await press("Reopen", slip("Check this with Lydia")); await saved(() => !/w15:done="1"/.test(ext()), "and can be reopened");
    await shot("review-thread.png");
    /* delete needs a second press; undo brings it back */
    await press("Delete", slip("Check this with Lydia")); await sleep(1800); check(notes().includes("Check this with Lydia"), "one press of Delete only asks");
    await press("Delete with replies?", slip("Check this with Lydia")); await saved(() => !notes().includes("Check this with Lydia") && !notes().includes("She said yes") && notes().includes(old), "the second press deletes that thread only");
    await ev(`window.__pdfEditorDebug.officeEditor().editor().exec({ type: "undo" }), true`); await saved(() => notes().includes("Check this with Lydia") && notes().includes("She said yes"), "undo brings the thread back");

    /* suggested changes */
    await press("Changes"); await press("Suggest changes"); await until(`window.__pdfEditorDebug.officeEditor().editor().getEditingMode() === "suggesting"`, "suggesting");
    await pick("last"); await type("Suggested");
    await saved(() => /<w:ins [^>]*w:author="Rohan"[^>]*>(?:(?!<\/w:ins>).)*Suggested/s.test(body()) && /<w:del [^>]*w:author="Rohan"/.test(body()), "typing while suggesting is saved as a suggestion");
    await until(`Boolean(${slip("Suggested")})`, "listed"); await shot("review-changes.png");
    await press("Reject", slip("Suggested")); await saved(() => !body().includes("Suggested") && !/<w:del [^>]*w:author="Rohan"/.test(body()), "reject puts the old words back");
    await pick("last"); await type("Kept"); await until(`Boolean(${slip("Kept")})`, "listed again"); await press("Accept", slip("Kept"));
    await saved(() => body().includes("Kept") && !/w:author="Rohan"/.test(body()) && /<w:ins /.test(body()), "accept keeps the new words and leaves other people's changes");
    await press("Accept all"); await saved(() => !/<w:(ins|del) /.test(body()) && body().includes("Kept"), "accept all settles the rest");
    await press("Suggesting: on"); await until(`window.__pdfEditorDebug.officeEditor().editor().getEditingMode() === "editing"`, "editing");
    await close(); await open(FILE);
    check(await ev(`${pane}.includes("Check this with Lydia today") && ${pane}.includes("She said yes") && ${pane}.includes(${JSON.stringify(old)})`), "everything is there after closing and reopening", await ev(pane)); await close();

    await open("locked.docx");
    check(await ev(`${pane}.includes("View only") && ![...document.querySelectorAll(".wrPane .wrBtn")].some((b) => /Comment on|Reply|Delete|Accept|Suggest/.test(b.textContent))`), "a view-only file shows comments without buttons that can't work", await ev(pane)); await close();
  } catch (error) { failed += 1; console.error("FAIL ", error.message); console.error(await ev(pane).catch(() => "")); await shot("review-fail.png").catch(() => {}); } finally {
    cdp?.close(); killTree(child); await sleep(400);
    if (process.env.OFFICE_KEEP) fs.cpSync(vault, process.env.OFFICE_KEEP, { recursive: true });
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* temp */ }
  }
  process.exit(failed ? 1 : 0);
}

main();
