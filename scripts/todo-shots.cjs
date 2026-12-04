/**
 * To-do look gate and live check: the real todoHost over a seeded temp vault, the real panel in Electron.
 * Saves light and dark screenshots at 1280x800 and 390x844 to docs/look-checks/ (todo-<mode>-<size>.png),
 * then checks Ctrl+J, Esc, Space-to-tick, reduced motion and the 500-item open time.
 *
 *   npx electron scripts/todo-shots.cjs
 *
 * Not part of npm test (needs Electron). Never touches your real vault: it makes its own folder.
 */
"use strict";
const { app, BrowserWindow, ipcMain } = require("electron");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createMcpFiles } = require("../electron/mcpFiles.cjs");
const { registerTodo } = require("../electron/todoHost.cjs");

const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(ROOT, "docs", "look-checks");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2", ".png": "image/png", ".svg": "image/svg+xml" };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, extra = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  " + extra : ""}`); };

const pad = (n) => String(n).padStart(2, "0");
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const D = "\u{1F4C5}";

function seed(vault, big) {
  const w = (rel, text) => { const p = path.join(vault, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
  fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
  w("Todo/_lists.md", "---\ntype: todo-lists\ndefault-list: st\nlists:\n  - { id: st, name: Short term, color: sky }\n  - { id: lt, name: Long term, color: sage }\n  - { id: id, name: Ideas, color: lilac }\n---\n");
  w("Projects/Kula/Plan.md", `# Kula\n- [ ] Review the to-do shade ${D} ${day(0)} ⏫ #kula [list:: st]\n  - [x] Lists note\n  - [ ] Steps\n  - [ ] Keys\n- [ ] Send build to the tablet ${D} ${day(-2)} #kula [list:: st]\n- [ ] Draft the Keep wall import ${D} ${day(3)} #kula [list:: lt]\n- [ ] Pick fonts for Satchel [list:: id]\n`);
  w("Projects/Clinic/Log.md", `- [ ] Email Dr. Sackett about the shadowing form ${D} ${day(0)} #clinic [list:: st]\n- [ ] Print the patient handout ${D} ${day(1)} #clinic\n- [ ] Read the sepsis guideline ${D} ${day(9)} #clinic [list:: lt]\n`);
  w("Medical School/Boards/Plan.md", `- [ ] Finish 40 UWorld questions ${D} ${day(0)} #boards [list:: st]\n- [ ] Review renal acid-base ${D} ${day(-1)} #boards [list:: st]\n- [ ] Make cards for the cardiac cycle #boards [list:: lt]\n`);
  w("Life/Home.md", `- [ ] Renew the lease #life [list:: lt]\n- [ ] Book dentist ${D} ${day(5)} #life\n- [ ] A recipe worth trying [list:: id]\n`);
  w("Projects/SDOY/Notes.md", `- [ ] Confirm the speaker list ${D} ${day(0)} #sdoy [list:: st]\n- [ ] Order name tags ${D} ${day(12)} #sdoy [list:: lt]\n`);
  if (big) {
    for (let f = 0; f < 52; f += 1) {
      const lines = [];
      for (let i = 0; i < 10; i += 1) lines.push(`- [ ] Bulk item ${f}-${i} ${i % 3 === 0 ? `${D} ${day((f + i) % 20 - 4)} ` : ""}#bulk [list:: ${["st", "lt", "id"][i % 3]}]`);
      w(`Bulk/n${f}.md`, lines.join("\n") + "\n");
    }
  }
}

function serve() {
  return new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      const rel = decodeURIComponent(req.url.split("?")[0]);
      const p = path.normalize(path.join(ROOT, rel === "/" ? "scripts/todo-harness.html" : rel));
      if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { "Content-Type": MIME[path.extname(p)] || "application/octet-stream" });
      fs.createReadStream(p).pipe(res);
    });
    s.listen(0, "127.0.0.1", () => resolve(s));
  });
}

async function shot(win, name) {
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(OUT, name + ".png"), img.toPNG());
  console.log("saved", name + ".png");
}
const js = (win, code) => win.webContents.executeJavaScript(code);
const key = (win, keyCode, modifiers = []) => { win.webContents.sendInputEvent({ type: "keyDown", keyCode, modifiers }); win.webContents.sendInputEvent({ type: "char", keyCode: keyCode.length === 1 ? keyCode.toLowerCase() : keyCode, modifiers }); win.webContents.sendInputEvent({ type: "keyUp", keyCode, modifiers }); };

app.whenReady().then(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "todo-shots-"));
  const vault = path.join(tmp, "Organized");
  seed(vault, false);
  const files = createMcpFiles({ getRoots: () => [vault], backupDir: path.join(tmp, "bak") });
  registerTodo({ ipcMain, getFiles: () => files });
  const server = await serve();
  const url = `http://127.0.0.1:${server.address().port}/`;
  const win = new BrowserWindow({ width: 1280, height: 800, show: false, useContentSize: true, webPreferences: { offscreen: true, preload: path.join(__dirname, "todo-shots-preload.cjs"), contextIsolation: true, backgroundThrottling: false } });
  const errors = [];
  win.webContents.on("console-message", (_e, level, msg) => { if (level >= 3) errors.push(msg); });

  for (const mode of ["light", "dark"]) {
    for (const [w, h, tag] of [[1280, 800, "1280"], [390, 844, "390"]]) {
      win.setContentSize(w, h);
      await win.loadURL(url);
      await js(win, `localStorage.setItem("kula.appearance.v1", ${JSON.stringify(JSON.stringify({ look: "paper", mode }))}); true`);
      await win.loadURL(url);
      await js(win, "new Promise((r) => { const t = setInterval(() => { if (window.__ready) { clearInterval(t); r(); } }, 50); })");
      await js(win, "window.__open(); true");
      await wait(1400);
      await shot(win, `todo-${mode}-${tag}`);
      if (tag === "1280") {
        await js(win, `[...document.querySelectorAll(".tdBtn")].find((b) => b.textContent === "Show more (" + (document.querySelector(".tdMore")?.textContent.match(/\\d+/)||[""])[0] + ")")?.click(); true`);
        await js(win, `document.querySelectorAll(".tdFold")[0]?.click(); true`);
        await wait(300);
        await shot(win, `todo-${mode}-${tag}-more`);
        await js(win, `[...document.querySelectorAll(".tdLabel .tdBtn")][0]?.click(); true`);
        await wait(300);
        await shot(win, `todo-${mode}-${tag}-editlists`);
      }
    }
  }

  // ---- live checks (light, desktop)
  win.setContentSize(1280, 800);
  await js(win, `localStorage.setItem("kula.appearance.v1", ${JSON.stringify(JSON.stringify({ look: "paper", mode: "light" }))}); localStorage.removeItem("kula.todo.stars.v1"); true`);
  await win.loadURL(url);
  await js(win, "new Promise((r) => { const t = setInterval(() => { if (window.__ready) { clearInterval(t); r(); } }, 50); })");
  win.webContents.focus();
  key(win, "J", ["control"]);
  await wait(700);
  check("Ctrl+J opens the shade", await js(win, "window.__isOpen()"));
  const slid = await js(win, `getComputedStyle(document.querySelector(".tdShade")).transform`);
  check("the shade ends in place (no transform left)", slid === "none" || /matrix\\(1, 0, 0, 1, 0, 0\\)/.test(slid), slid);
  key(win, "J", ["control"]);
  await wait(700);
  check("Ctrl+J closes it again", !(await js(win, "window.__isOpen()")));
  await js(win, "window.__open(); true");
  await wait(900);
  key(win, "Escape");
  await wait(600);
  check("Esc closes it", !(await js(win, "window.__isOpen()")) && (await js(win, `document.querySelector(".tdLayer").hidden`)));
  await js(win, "window.__open(); true");
  await wait(900);
  // arrows to the first row, Space to tick, and the same line is ticked in its note
  await js(win, `document.querySelector(".tdBody").focus(); true`);
  key(win, "Down");
  await wait(150);
  const first = await js(win, `document.querySelector(".tdRow.sel .tdName")?.textContent`);
  key(win, " ");
  await wait(1500);
  const all = fs.readdirSync(path.join(vault, "Projects", "Kula")).map((f) => fs.readFileSync(path.join(vault, "Projects", "Kula", f), "utf8")).join("\n") + fs.readFileSync(path.join(vault, "Projects", "Clinic", "Log.md"), "utf8") + fs.readFileSync(path.join(vault, "Medical School", "Boards", "Plan.md"), "utf8");
  check("Space ticks the selected to-do in its note", first && new RegExp(`- \\[x\\] ${first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(all.replace(/ #\w+/g, (m) => m)) || /- \[x\] .* ✅/.test(all), first);
  const j = [];
  const walk = (d) => { for (const n of fs.existsSync(d) ? fs.readdirSync(d) : []) { const f = path.join(d, n); if (fs.statSync(f).isDirectory()) walk(f); else if (f.endsWith(".jsonl")) j.push(...fs.readFileSync(f, "utf8").split("\n").filter(Boolean)); } };
  walk(path.join(vault, ".journal"));
  check("the tick is in the journal", j.length > 0);
  await js(win, "window.__close(); true");
  await wait(500);

  // reduced motion: the slide becomes a fade
  win.webContents.debugger.attach("1.3");
  await win.webContents.debugger.sendCommand("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await js(win, "window.__open(); true");
  await wait(700);
  const rm = await js(win, `(() => { const s = getComputedStyle(document.querySelector(".tdShade")); return { t: s.transform, p: s.transitionProperty }; })()`);
  check("reduced motion: no slide, opacity fade only", rm.t === "none" && /opacity/.test(rm.p) && !/transform/.test(rm.p), JSON.stringify(rm));
  await js(win, "window.__close(); true");
  await win.webContents.debugger.sendCommand("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
  win.webContents.debugger.detach();

  // 500 items: open time (dev mode, real scan and render)
  seed(vault, true);
  await win.loadURL(url);
  await js(win, "new Promise((r) => { const t = setInterval(() => { if (window.__ready) { clearInterval(t); r(); } }, 50); })");
  const ms = await js(win, `new Promise((resolve) => { const t0 = performance.now(); window.__open(); const t = setInterval(() => { if (document.querySelectorAll(".tdRow").length >= 7) { clearInterval(t); resolve(Math.round(performance.now() - t0)); } }, 5); })`);
  const rows = await js(win, `document.querySelectorAll(".tdRow").length`);
  check(`500 items open with their first rows in under 1000 ms (dev mode)`, ms < 1000, `${ms} ms, ${rows} rows drawn`);
  check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));

  console.log(results.every(Boolean) ? "ALL PASS" : "SOME FAILED");
  server.close();
  win.destroy();
  app.exit(results.every(Boolean) ? 0 : 1);
}).catch((e) => { console.error(e); app.exit(2); });
