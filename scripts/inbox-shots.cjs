/**
 * Look gate for the Inbox triage screen: light and dark at 1280x800 and 390x844, saved to
 * docs/look-checks/ as inbox-<mode>-<size>.png. Also drives the screen with the keyboard against an
 * in-memory vault (the real adapter, a stubbed electronAPI) and checks the result, including Z and
 * reduced motion, so the screenshots come from the same code the app runs.
 *
 *   npx electron scripts/inbox-shots.cjs
 */
"use strict";
const { app, BrowserWindow } = require("electron");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(ROOT, "docs", "look-checks");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2", ".wasm": "application/wasm", ".png": "image/png", ".svg": "image/svg+xml" };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function serve() {
  return new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      const p = path.normalize(path.join(ROOT, decodeURIComponent(req.url.split("?")[0])));
      if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { "Content-Type": MIME[path.extname(p)] || "application/octet-stream" });
      fs.createReadStream(p).pipe(res);
    });
    s.listen(0, "127.0.0.1", () => resolve(s));
  });
}

/** Runs inside the page: stubs electronAPI over an in-memory vault, opens the screen. */
const SETUP = `(async () => {
  const day = 24 * 3600 * 1000;
  const iso = (ms) => new Date(ms).toISOString();
  const cap = (o) => ["---", "type: capture", "tags: [type/capture]", "date: " + o.created.slice(0, 10), "created: " + o.created, "source: " + o.source, "status: " + (o.status || "new"), "kind: " + o.kind,
    ...(o.url ? ['url: "' + o.url + '"'] : []), ...(o.title ? ['title: "' + o.title + '"'] : []), ...(o.description ? ['description: "' + o.description + '"'] : []), ...(o.site ? ["site: " + o.site] : []),
    ...(o.why ? ['why: "' + o.why + '"'] : []), ...(o.labels ? ["labels: [" + o.labels.join(", ") + "]"] : []), ...(o.routed ? ["routed:", ...o.routed] : []), "privacy: open", "---", "", o.body, ""].join("\\n");
  const now = Date.now();
  const V = new Map(Object.entries({
    "Inbox/2026-12-04-0910-gut-brain-axis.md": cap({ created: iso(now - 3600e3), source: "add-panel", kind: "link", url: "https://example.org/gut-brain", title: "The gut-brain axis, explained", description: "How gut bacteria talk to the nervous system, and what that means for clinic.", site: "Example Journal", body: "https://example.org/gut-brain\\n\\nfor the GI block" }),
    "Inbox/2026-12-04-0845-email-dr-sackett.md": cap({ created: iso(now - 2 * 3600e3), source: "add-panel", kind: "list", labels: ["research"], body: "- [ ] email Dr. Sackett tomorrow\\n- [ ] book room dec 12 #boards\\n- [ ] print the consent forms" }),
    "Inbox/2026-12-03-2210-phone-link.md": cap({ created: iso(now - 14 * 3600e3), source: "phone-pixel", kind: "link", url: "https://www.instagram.com/p/abc123/", body: "https://www.instagram.com/p/abc123/\\n\\nrecipe to try" }),
    "Inbox/2026-12-02-1500-idea.md": cap({ created: iso(now - 2 * day), source: "add-panel", kind: "note", why: "could be a Kula view", body: "What if the Inbox showed a flow of where captures went?" }),
    "Inbox/2026-11-22-0900-old-thought.md": cap({ created: iso(now - 12 * day), source: "add-panel", kind: "note", body: "Look up the dosing table for vancomycin troughs" }),
    "Inbox/2026-12-01-1200-voice.md": cap({ created: iso(now - 3 * day), source: "recorder", kind: "voice", body: "Remember to ask about the clinic schedule for January." }),
    "Inbox/2026-12-04-0700-web.md": cap({ created: iso(now - 5 * 3600e3), source: "web-clipper", kind: "link", url: "https://news.example.com/a", body: "https://news.example.com/a" }),
    "Inbox/2026-12-03-0900-done.md": cap({ created: iso(now - day), source: "add-panel", kind: "note", status: "routed", body: "Already sorted note", routed: ['  - { to: "Keep", as: keep, ts: ' + iso(now - 3600e3) + ', by: human }'] }),
    "Keep/old.md": "---\\ntype: keep-card\\nrank: a3\\n---\\nx\\n",
    "Todo/_lists.md": "---\\ntype: todo-lists\\ndefault-list: st\\nlists:\\n  - { id: st, name: Short term, color: sky }\\n  - { id: lt, name: Long term, color: sage }\\n---\\n",
    "School/GI.md": "# GI notes\\n\\nExisting line\\n",
  }));
  const dirs = new Set(["Inbox", "Keep", "Todo", "School", "School/GI"]);
  const rel = (abs) => abs.replace(/^C:\\\\vault\\\\?/, "").split("\\\\").join("/");
  const mt = new Map();
  window.__vault = V; window.__dirs = dirs;
  window.electronAPI = {
    async readTextFile(abs) { const r = rel(abs); if (!V.has(r)) throw new Error("no file " + r); return { text: V.get(r), truncated: false, size: V.get(r).length, mtimeMs: mt.get(r) || 1 }; },
    async writeTextFile(abs, text) { const r = rel(abs); V.set(r, text); mt.set(r, (mt.get(r) || 1) + 1); return { conflict: false, mtimeMs: mt.get(r) }; },
    async writeNewFileInFolder(rootPath, r, buf) { if (V.has(r)) return { exists: true }; V.set(r, new TextDecoder().decode(new Uint8Array(buf))); return { exists: false }; },
    async homeEntryInfo({ rel: r }) { return dirs.has(r) ? { files: 0, folders: 0, bytes: 0 } : { ok: false }; },
    async homeMakeFolder({ parentRel, name }) { const r = parentRel ? parentRel + "/" + name : name; dirs.add(r); return { rel: r, name }; },
    async homeMoveEntries({ items, destDirRel }) {
      const results = [];
      for (const it of items) {
        let to = destDirRel + "/" + it.rel.split("/").pop(), n = 1;
        while (V.has(to)) { n += 1; to = destDirRel + "/" + it.rel.split("/").pop().replace(/\\.md$/, " (" + n + ").md"); }
        V.set(to, V.get(it.rel)); V.delete(it.rel);
        results.push({ rel: it.rel, ok: true, toRel: to, companions: [] });
      }
      return { results };
    },
  };
  const { openInboxScreen } = await import("/js/inbox/inboxScreen.js");
  const root = { id: "v", kind: "electron", name: "Organized", path: "C:\\\\vault" };
  const files = [...V.keys()].filter((k) => k.endsWith(".md")).map((k, i) => ({ rel: k, name: k.split("/").pop(), mtime: now - i * 1000 }));
  openInboxScreen({ root, files, folders: ["School", "School/GI"], status: () => {}, onBrowseFolder: () => {}, onAdd: () => {} });
  await new Promise((r) => setTimeout(r, 700));
  return true;
})()`;

app.whenReady().then(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const server = await serve();
  const url = `http://127.0.0.1:${server.address().port}/chrome_like_offline_pdf_editor.html`;
  const results = [];
  const check = (name, ok, extra = "") => { results.push(ok); console.log(ok ? "  ok  " : "  FAIL", name, extra); };
  let win = null;
  for (const [mode, w, h, tag] of [["light", 1280, 800, "desktop"], ["dark", 1280, 800, "desktop"], ["light", 390, 844, "phone"], ["dark", 390, 844, "phone"]]) {
    if (!win) win = new BrowserWindow({ width: w, height: h, show: false, useContentSize: true, webPreferences: { backgroundThrottling: false } });
    win.setContentSize(w, h);
    await win.loadURL(url);
    await win.webContents.executeJavaScript(`localStorage.setItem("kula.appearance.v1", ${JSON.stringify(JSON.stringify({ look: "paper", mode }))}); true`);
    await win.loadURL(url);
    await wait(1500);
    await win.webContents.executeJavaScript(SETUP);
    // A hidden window can hand back a stale first frame: nudge the size and capture twice.
    win.setContentSize(w + 1, h);
    await wait(250);
    win.setContentSize(w, h);
    await wait(600);
    await win.webContents.capturePage();
    await wait(300);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, `inbox-${mode}-${tag}.png`), img.toPNG());
    console.log("saved", `inbox-${mode}-${tag}.png`);
    if (mode === "light" && tag === "desktop") await drive(win, check);
  }
  // Reduced motion, once: Keep it must fade, not travel.
  win.webContents.debugger.attach("1.3");
  await win.webContents.debugger.sendCommand("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await win.loadURL(url);
  await wait(1500);
  await win.webContents.executeJavaScript(SETUP);
  win.webContents.sendInputEvent({ type: "keyDown", keyCode: "k" });
  await wait(60);
  const frames = await js(win, `document.getAnimations().filter((a) => a.effect?.target?.classList?.contains("ixRow")).map((a) => a.effect.getKeyframes().map((k) => Object.keys(k).filter((p) => !["offset", "easing", "composite", "computedOffset"].includes(p)).join(",")))`);
  check("reduced motion: Keep it fades (opacity only, no travel)", frames.length > 0 && frames.flat().every((p) => p === "opacity"), JSON.stringify(frames));
  console.log(results.every(Boolean) ? "inbox-shots: all checks passed" : "inbox-shots: FAILED");
  server.close();
  app.exit(results.every(Boolean) ? 0 : 1);
});

const press = async (win, key) => { win.webContents.sendInputEvent({ type: "keyDown", keyCode: key }); win.webContents.sendInputEvent({ type: "keyUp", keyCode: key }); await wait(450); };
const js = (win, code) => win.webContents.executeJavaScript(code);

async function drive(win, check) {
  const titles = () => js(win, `[...document.querySelectorAll(".ixRow .ixRowTitle")].map((e) => e.textContent)`);
  const before = await titles();
  check("list shows 7 open captures (the sorted one is hidden)", before.length === 7, String(before.length));
  check("stuck marker shows on the 12-day-old capture", await js(win, `[...document.querySelectorAll(".ixWait")].some((e) => /waiting 12 days/.test(e.textContent))`));
  check("Claude slot is present and nothing in it acts", await js(win, `!!document.querySelector('[data-slot="claude-suggestions"] button[disabled]')`));
  const first = await js(win, `document.querySelector('.ixRow[aria-selected="true"]').dataset.rel`);
  await press(win, "k");
  const kept = await js(win, `[...window.__vault.keys()].filter((k) => k.startsWith("Keep/")).sort()`);
  check("K moves the capture into Keep/", kept.length === 2 && kept.some((k) => k.endsWith(first.split("/").pop())), kept.join(","));
  const card = await js(win, `window.__vault.get("Keep/" + ${JSON.stringify(first.split("/").pop())})`);
  check("Keep card has the contract fields and a rank at the end", /type: keep-card/.test(card) && /keep: true/.test(card) && /color: plain/.test(card) && /rank: a4/.test(card) && /routed:/.test(card) && /status: routed/.test(card), "");
  await press(win, "z");
  check("Z puts it back in Inbox exactly as it was", await js(win, `window.__vault.has(${JSON.stringify(first)}) && !window.__vault.has("Keep/" + ${JSON.stringify(first.split("/").pop())}) && !/routed:/.test(window.__vault.get(${JSON.stringify(first)}))`), await js(win, `document.querySelector(".ixMsg").textContent + " | " + [...window.__vault.keys()].filter((k) => !k.startsWith("Inbox/2026-12-0") ).join(",")`));
  await press(win, "x");
  const quarantined = await js(win, `[...window.__vault.keys()].filter((k) => k.startsWith("_Quarantine/Inbox/"))`);
  check("X sends it to _Quarantine/Inbox/", quarantined.length === 1, quarantined.join(","));
  await press(win, "z");
  await press(win, "Down");
  await press(win, "t");
  await js(win, `document.querySelector(".ixPicker input")?.focus(); true`);
  win.webContents.sendInputEvent({ type: "keyDown", keyCode: "Return" });
  await wait(500);
  const todo = await js(win, `window.__vault.get("Todo/Short term.md") || ""`);
  check("T writes - [ ] lines into the chosen list, each linking back", /- \[ \] email Dr\. Sackett tomorrow \(\[\[Inbox\//.test(todo) && /\[list:: st\]/.test(todo) && (todo.match(/- \[ \]/g) || []).length === 3, todo.split("\n")[0]);
  await press(win, "z");
  check("Z takes the to-dos back out (and quarantines the file it made)", await js(win, `!window.__vault.has("Todo/Short term.md")`));
  await js(win, `document.querySelector(".ixLayer").focus?.(); true`);
  await press(win, "Escape");
  check("Esc closes the screen", await js(win, `!document.querySelector(".ixLayer")`));
}
