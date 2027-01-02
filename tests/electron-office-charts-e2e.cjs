#!/usr/bin/env node
/** Charts in the real app: Excel's are drawn beside the grid and follow the cells; Word's are drawn on the page, and new ones can be added and saved. */
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { unzipSync, strFromU8 } = require("fflate");
const { sleep, killTree, pageTarget, connect, waitEval } = require("./helpers/electron-cdp.cjs");
const ROOT = path.join(__dirname, ".."), PORT = Number(process.env.PDF_EDITOR_E2E_PORT || 9463);

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ope-charts-")), vault = path.join(tmp, "Organized"), at = (n) => path.join(vault, n);
  fs.mkdirSync(at(".obsidian"), { recursive: true });
  for (const n of ["minutes.docx", "charts.xlsx"]) fs.copyFileSync(path.join(__dirname, "fixtures", "office", n), at(n));
  let failed = 0, child = null, cdp = null;
  const check = (ok, name, detail) => { if (!ok) failed += 1; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${JSON.stringify(detail)}`}`); };
  const ev = (x) => cdp.evaluate(x), until = (x, label, ms = 20000) => waitEval(cdp, x, label, ms), parts = (n) => unzipSync(new Uint8Array(fs.readFileSync(at(n))));
  const wait = async (fn, label) => { for (const t = Date.now(); Date.now() - t < 20000; await sleep(150)) { try { if (fn()) return; } catch { /* mid-save */ } } throw new Error(`Timeout: ${label}`); };
  const shot = async (n) => { if (!process.env.OFFICE_SHOTS) return; await sleep(600); const r = await Promise.race([cdp.send("Page.captureScreenshot", { format: "png" }), sleep(8000)]); if (r) fs.writeFileSync(path.join(process.env.OFFICE_SHOTS, n), Buffer.from(r.data, "base64")); };
  const open = async (n, ready) => { await ev(`window.__pdfEditorDebug.showHome(), true`); await until(`Boolean(document.querySelector('#homeContent [data-rel="${n}"]'))`, `${n} listed`); await ev(`document.querySelector('#homeContent [data-rel="${n}"]').dispatchEvent(new MouseEvent("dblclick", { bubbles: true })), true`); await until(ready, `${n} drawn`, 40000); await sleep(900); };
  const close = async () => { await ev(`document.getElementById("fileViewerCloseBtn").click(), true`); await until(`document.getElementById("fileViewer").hidden`, "closed"); };
  try {
    child = spawn(require("electron"), [...(process.platform === "linux" && process.getuid() === 0 ? ["--no-sandbox"] : []), ROOT, `--remote-debugging-port=${PORT}`], { cwd: ROOT, env: { ...process.env, OPE_E2E_USER_DATA: path.join(tmp, "profile") }, stdio: process.env.OFFICE_LOG ? "inherit" : "ignore", windowsHide: true });
    cdp = await connect(await pageTarget(PORT)); const booted = `Boolean(window.__pdfEditorBooted && window.__pdfEditorDebug)`; await until(booted, "boot", 45000);
    await ev(`(() => { window.__old = true;
      localStorage.setItem("chromeLikePdf.home.roots", JSON.stringify([{ id: "v", name: "Organized", kind: "electron", path: ${JSON.stringify(vault)}, addedAt: new Date().toISOString() }]));
      localStorage.setItem("chromeLikePdf.home.ui", JSON.stringify({ place: "root:v", locations: {}, views: {}, sort: "az", kind: "all" })); setTimeout(() => location.reload(), 50); return true; })()`);
    await until(`!window.__old && ${booted}`, "reload", 45000);

    await open("charts.xlsx", `document.querySelectorAll(".scPane figure").length === 10 && Boolean(document.querySelector(".scGrid canvas"))`);
    check(await ev(`document.querySelectorAll(".scPane svg").length`) === 10, "all ten kinds of chart in an Excel file are drawn"); await shot("charts-excel.png");
    const before = await ev(`document.querySelector(".scPane svg").innerHTML`), old = parts("charts.xlsx");
    await ev(`window.__pdfEditorDebug.officeEditor().model.setUserInput(0, 2, 2, "90"), true`);
    await until(`document.querySelector(".scPane svg").innerHTML !== ${JSON.stringify(before)} && [...document.querySelector(".scPane svg").querySelectorAll("text")].some((t) => t.textContent === "100")`, "chart follows the cell"); check(true, "changing a cell redraws its charts");
    await wait(() => /<c r="B2"[^>]*><v>90<\/v>/.test(strFromU8(parts("charts.xlsx")["xl/worksheets/sheet1.xml"])), "saved"); const now = parts("charts.xlsx");
    check(Object.keys(old).filter((k) => /chart|drawing/i.test(k)).every((k) => now[k] && Buffer.compare(Buffer.from(old[k]), Buffer.from(now[k])) === 0), "the charts in the file stay as they were");
    await ev(`[...document.querySelectorAll(".officeBar button")].find((b) => b.textContent.startsWith("Charts")).click(), true`); check(await ev(`document.querySelector(".scPane").getBoundingClientRect().width === 0`), "the panel can be hidden"); await close();

    const ed = `window.__pdfEditorDebug.officeEditor().editor()`, words = `[...document.querySelectorAll(".wrDoc *")].filter((n) => !n.children.length).map((n) => n.textContent).join("|")`;
    await open("minutes.docx", `/line/.test(${words}) && Boolean(${ed})`);
    const run = await ev(`(() => { const e = [...document.querySelectorAll(".wrDoc *")].filter((n) => !n.children.length && n.className.includes?.("layout-run") && n.textContent.includes("line")).at(-1); e.scrollIntoView({ block: "center" }); const b = e.getBoundingClientRect(); return [b.right - 1, b.top + b.height / 2]; })()`);
    for (const type of ["mousePressed", "mouseReleased"]) await cdp.send("Input.dispatchMouseEvent", { type, x: run[0], y: run[1], button: "left", clickCount: 1 });
    const r = await ev(`(() => { const r = ${ed}.exec({ type: "insertChart", chartType: "columnClustered", data: { categories: ["Mon", "Tue", "Wed"], series: [{ name: "Patients", values: [12, 19, 7] }, { name: "Walk-ins", values: [3, 5, 9] }] } }); return { ok: r.ok, reason: r.reason }; })()`);
    check(r.ok, "a chart can be added to a Word page", r); await until(`/Tue/.test(${words}) && /Patients/.test(${words})`, "chart drawn on the page"); check(true, "and it is drawn, with its labels"); await shot("charts-word.png");
    await wait(() => Object.keys(parts("minutes.docx")).some((k) => /word\/charts\/chart/.test(k)), "chart saved"); const f = parts("minutes.docx");
    check(Object.keys(f).some((k) => /embeddings\/.*\.xlsx$/.test(k)) && strFromU8(f[Object.keys(f).find((k) => /word\/charts\/chart[^/]*\.xml$/.test(k))]).includes("Walk-ins"), "it is saved as a real Word chart with its own data sheet", Object.keys(f)); await close();
    await open("minutes.docx", `/Patients/.test(${words})`); check(true, "and drawn again after reopening"); await close();
  } catch (error) { failed += 1; console.error("FAIL ", error.message); await shot("charts-fail.png").catch(() => {}); } finally {
    cdp?.close(); killTree(child); await sleep(400);
    if (process.env.OFFICE_KEEP) fs.cpSync(vault, process.env.OFFICE_KEEP, { recursive: true });
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* temp */ }
  }
  process.exit(failed ? 1 : 0);
}
main();
