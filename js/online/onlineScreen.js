/**
 * "Online" page in Home: one Google Drive or Claude account at a time (electron/onlineHost.cjs does the work).
 * Drive is a file list drawn here. Claude is its own website, laid over #olWeb by the main process.
 */
import { placePage, releasePage, toolClosed, toolOpened } from "../ui/tools.js";

const CSS = `
.olLayer{display:flex;flex-direction:column;min-height:0;background:var(--bg);color:var(--ink)}
.olHead{display:flex;align-items:center;gap:10px;padding:18px 22px 12px;border-bottom:1px solid var(--line);flex-wrap:wrap}
.olWho{flex:1 1 200px;min-width:0}
.olWho h1{margin:0;font-size:1.35rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.olWho p{margin:2px 0 0;color:var(--muted);font-size:.82rem}
.olFind{flex:0 1 260px;padding:8px 14px;border:1px solid var(--line);border-radius:999px;background:var(--surface);color:var(--ink);font:inherit}
.olBtn{border:1px solid var(--line);border-radius:999px;background:transparent;color:var(--ink);font:inherit;font-size:.86rem;padding:7px 13px;cursor:pointer;white-space:nowrap;transition:background .16s ease}
.olBtn:hover{background:color-mix(in srgb,var(--ink) 7%,transparent)}
.olBtn.main{background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}
.olBtn[aria-pressed=true]{background:color-mix(in srgb,var(--accent) 16%,transparent);border-color:transparent}
.olBtn:disabled{opacity:.45;cursor:default}
.olPath{display:flex;align-items:center;gap:6px;padding:10px 22px;flex-wrap:wrap}
.olCrumbs{display:flex;align-items:center;gap:2px;flex:1;min-width:0;flex-wrap:wrap}
.olCrumbs button{border:0;background:transparent;color:var(--muted);font:inherit;padding:4px 7px;border-radius:8px;cursor:pointer}
.olCrumbs button:hover{color:var(--ink);background:color-mix(in srgb,var(--ink) 6%,transparent)}
.olCrumbs button:last-of-type{color:var(--ink);font-weight:600}
.olBody{flex:1;overflow:auto;padding:0 22px 28px;min-height:0;transition:opacity .16s ease}
.olBody.busy{opacity:.45}
.olRow{display:grid;grid-template-columns:44px minmax(0,1fr) 110px 76px auto;align-items:center;gap:12px;padding:7px 8px;border-bottom:1px solid var(--line);cursor:pointer;transition:background .14s ease}
.olRow:hover,.olRow:focus-visible{background:color-mix(in srgb,var(--accent) 8%,transparent);outline:none}
.olKind{font-size:.66rem;font-weight:700;letter-spacing:.03em;text-align:center;padding:6px 0;border-radius:3px 9px 3px 3px;background:color-mix(in srgb,var(--ink) 8%,transparent);color:var(--muted)}
.olRow.folder .olKind{border-radius:9px 9px 3px 3px;background:color-mix(in srgb,var(--accent) 20%,transparent);color:var(--ink)}
.olName{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.olRow.folder .olName{font-weight:600}
.olDim{color:var(--muted);font-size:.8rem;text-align:right;white-space:nowrap}
.olMore{border:0;background:transparent;color:var(--muted);font:inherit;font-size:1.1rem;padding:2px 9px;border-radius:8px;cursor:pointer}
.olMore:hover{background:color-mix(in srgb,var(--ink) 9%,transparent);color:var(--ink)}
.olSay{padding:44px 12px;text-align:center;color:var(--muted);display:grid;gap:14px;justify-items:center}
.olSay b{color:var(--ink);font-size:1.05rem}
.olWeb{flex:1;min-height:0;display:grid;place-items:center;color:var(--muted);background:var(--surface)}
.olShade{position:fixed;inset:0;z-index:10060;background:rgba(0,0,0,.34);display:grid;place-items:center;animation:olIn .16s ease}
.olCard{background:var(--surface);color:var(--ink);border-radius:var(--radius-md,14px);padding:18px;width:min(440px,92vw);max-height:78vh;display:flex;flex-direction:column;gap:12px;box-shadow:0 14px 48px rgba(0,0,0,.3)}
.olCard h2{margin:0;font-size:1.08rem}
.olCard p{margin:0;color:var(--muted);font-size:.9rem;line-height:1.45}
.olCard input{padding:9px 12px;border:1px solid var(--line);border-radius:9px;background:transparent;color:inherit;font:inherit}
.olPick{overflow:auto;min-height:120px;border:1px solid var(--line);border-radius:9px}
.olPick button{display:block;width:100%;text-align:left;border:0;border-bottom:1px solid var(--line);background:transparent;color:inherit;font:inherit;padding:9px 12px;cursor:pointer}
.olPick button:hover,.olPick button[aria-selected=true]{background:color-mix(in srgb,var(--accent) 14%,transparent)}
.olEnd{display:flex;justify-content:flex-end;gap:8px}
.olMenu{position:fixed;z-index:10061;min-width:210px;background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:11px;padding:5px;box-shadow:0 10px 34px rgba(0,0,0,.24);animation:olIn .12s ease}
.olMenu button{display:block;width:100%;text-align:left;border:0;background:transparent;color:inherit;font:inherit;font-size:.9rem;padding:8px 11px;border-radius:7px;cursor:pointer}
.olMenu button:hover,.olMenu button:focus-visible{background:color-mix(in srgb,var(--accent) 14%,transparent);outline:none}
@keyframes olIn{from{opacity:0}}
@media (max-width:760px){.olRow{grid-template-columns:44px minmax(0,1fr) auto}.olDim{display:none}}
@media (prefers-reduced-motion:reduce){.olShade,.olMenu{animation:none}.olBody,.olRow{transition:none}}
`;

let layer = null;
let timer = 0;
let env = {};
let account = null;
let here = null; // Drive: { view, trail:[{id,name}], query }
let turn = 0;
const places = new Map(); // account id -> last place, so switching accounts comes back to it

const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "text") el.textContent = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  el.append(...kids.flat().filter(Boolean));
  return el;
};
const btn = (text, onClick, cls = "", attrs = {}) => h("button", { type: "button", class: `olBtn ${cls}`, text, onClick, ...attrs });

/** Ask the main process. Throws an Error with a plain message (and .code). */
export async function online(action, args = {}) {
  const r = await window.electronAPI.online(action, args);
  if (!r?.ok) throw Object.assign(new Error(r?.error || "That didn't work."), { code: r?.code });
  return r.value;
}
const attempt = async (fn) => { try { return await fn(); } catch (err) { env.status?.(err.message); return undefined; } };

/* ---------- small dialogs ---------- */
function dialog(build) {
  return new Promise((resolve) => {
    const shade = h("div", { class: "olShade" });
    const before = document.activeElement;
    const done = (value) => { shade.remove(); before?.focus?.(); resolve(value); };
    shade.addEventListener("mousedown", (e) => e.target === shade && done(null));
    shade.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Escape") done(null); });
    const card = h("div", { class: "olCard", role: "dialog", "aria-modal": "true" });
    build(card, done);
    shade.append(card);
    document.body.append(shade);
    (card.querySelector("input") || card.querySelector(".olEnd .main") || card.querySelector("button"))?.focus();
  });
}
export const confirmBox = (title, text, ok) => dialog((card, done) => card.append(
  h("h2", { text: title }), h("p", { text }),
  h("div", { class: "olEnd" }, btn("Cancel", () => done(false)), btn(ok, () => done(true), "main")),
));
export const nameBox = (title, text, value, ok) => dialog((card, done) => {
  const input = h("input", { type: "text", value, maxlength: 60, "aria-label": title });
  input.addEventListener("keydown", (e) => e.key === "Enter" && done(input.value));
  card.append(h("h2", { text: title }), h("p", { text }), input, h("div", { class: "olEnd" }, btn("Cancel", () => done(null)), btn(ok, () => done(input.value), "main")));
});

/** Pick a folder on this computer, from the vault's folders. */
const pickVaultFolder = (title, ok) => dialog((card, done) => {
  const all = ["Inbox", ...env.folders()];
  let chosen = "Inbox";
  const list = h("div", { class: "olPick", role: "listbox" });
  const find = h("input", { type: "search", placeholder: "Find a folder", "aria-label": "Find a folder" });
  const draw = () => list.replaceChildren(...all.filter((f) => f.toLowerCase().includes(find.value.trim().toLowerCase())).slice(0, 300).map((f) =>
    h("button", { type: "button", role: "option", "aria-selected": String(f === chosen), text: f, onClick: () => { chosen = f; draw(); }, onDblclick: () => done(f) })));
  find.addEventListener("input", draw);
  draw();
  card.append(h("h2", { text: title }), find, list, h("div", { class: "olEnd" }, btn("Cancel", () => done(null)), btn(ok, () => done(chosen), "main")));
});

/** Walk Drive's folders to pick one. */
const pickDriveFolder = (id, title) => dialog((card, done) => {
  const trail = [{ id: "root", name: "My Drive" }];
  const where = h("div", { class: "olCrumbs" }), list = h("div", { class: "olPick" });
  const ok = btn("Move here", () => done(trail.at(-1)), "main");
  let mine = 0;
  const go = async () => {
    const t = (mine += 1);
    where.replaceChildren(...trail.map((f, i) => h("button", { type: "button", text: `${i ? "› " : ""}${f.name}`, onClick: () => { trail.length = i + 1; go(); } })));
    list.replaceChildren(h("p", { text: "Loading…", style: "padding:12px" }));
    try {
      const kids = [];
      let pageToken = "";
      do {
        const r = await online("list", { id, folderId: trail.at(-1).id, foldersOnly: true, pageToken });
        kids.push(...r.files.filter((f) => f.folder));
        pageToken = r.nextPageToken;
      } while (pageToken && t === mine);
      if (t !== mine) return;
      list.replaceChildren(...(kids.length ? kids.map((f) => h("button", { type: "button", text: f.name, onClick: () => { trail.push({ id: f.id, name: f.name }); go(); } })) : [h("p", { text: "No folders inside this one.", style: "padding:12px" })]));
    } catch (err) { if (t === mine) list.replaceChildren(h("p", { text: err.message, style: "padding:12px" })); }
  };
  card.append(h("h2", { text: title }), where, list, h("div", { class: "olEnd" }, btn("Cancel", () => done(null)), ok));
  void go();
});

export function menu(at, items) {
  document.querySelector(".olMenu")?.remove();
  const box = h("div", { class: "olMenu", role: "menu" }, items.filter(Boolean).map(([label, run]) => h("button", { type: "button", role: "menuitem", text: label, onClick: () => { close(); run(); } })));
  const close = () => { box.remove(); removeEventListener("mousedown", out, true); removeEventListener("keydown", key, true); };
  const out = (e) => !box.contains(e.target) && close();
  const key = (e) => {
    const all = [...box.children], i = all.indexOf(document.activeElement);
    if (e.key === "Escape") close();
    else if (e.key === "ArrowDown") all[(i + 1) % all.length].focus();
    else if (e.key === "ArrowUp") all[(i - 1 + all.length) % all.length].focus();
    else return;
    e.preventDefault(); e.stopPropagation();
  };
  ensureCss();
  document.body.append(box);
  const r = at.getBoundingClientRect ? at.getBoundingClientRect() : { left: at.x, right: at.x, bottom: at.y };
  box.style.left = `${Math.max(8, Math.min(r.left, innerWidth - box.offsetWidth - 8))}px`;
  box.style.top = `${Math.max(8, Math.min(r.bottom + 4, innerHeight - box.offsetHeight - 8))}px`;
  addEventListener("mousedown", out, true);
  addEventListener("keydown", key, true);
  box.firstChild?.focus();
}

function ensureCss() {
  if (document.getElementById("onlineCss")) return;
  document.head.append(h("style", { id: "onlineCss", text: CSS }));
}

/* ---------- Google Drive ---------- */
function kindOf(f) {
  if (f.folder) return "Folder";
  const g = /google-apps\.(\w+)/.exec(f.mimeType || "");
  if (g) return { document: "GDOC", spreadsheet: "GSHEET", presentation: "GSLIDE" }[g[1]] || "G";
  const ext = /\.([a-z0-9]{1,5})$/i.exec(f.name || "");
  return ext ? ext[1].toUpperCase() : "FILE";
}
const sizeOf = (n) => (!n ? "" : n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const dateOf = (s) => (s ? new Date(s).toLocaleDateString(undefined, { month: "short", day: "numeric", ...(new Date(s).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) }) : "");

function drawDrive() {
  const id = account.id;
  const find = h("input", { class: "olFind", type: "search", placeholder: "Search this Drive", value: here.query, "aria-label": "Search this Drive" });
  let wait = 0;
  const search = () => { clearTimeout(wait); if (find.value.trim() !== here.query) { here.query = find.value.trim(); load(); } };
  find.addEventListener("input", () => { clearTimeout(wait); wait = setTimeout(search, 350); });
  find.addEventListener("keydown", (e) => e.key === "Enter" && search());
  const add = btn("Add files", async () => {
    const names = await attempt(() => online("addFiles", { id, folderId: here.trail.at(-1).id, from: env.vaultPath() }));
    if (names?.length) { env.status(`Added ${names.length === 1 ? `“${names[0]}”` : `${names.length} files`} to Drive.`); load(); }
  }, "main olAdd");
  layer.replaceChildren(
    h("div", { class: "olHead" }, h("div", { class: "olWho" }, h("h1", { text: account.label }), h("p", { text: "Google Drive. Edits save back to this account." })), find, add),
    h("div", { class: "olPath" }, h("div", { class: "olCrumbs" }),
      ...[["folder", "My Drive"], ["shared", "Shared with me"], ["recent", "Recent"]].map(([view, text]) =>
        btn(text, () => { here = { view, trail: [{ id: "root", name: text }], query: "" }; find.value = ""; load(); }, "", { "data-view": view }))),
    h("div", { class: "olBody", tabindex: "-1" }),
  );
  load();
}

async function load(pageToken = "") {
  const t = (turn += 1), id = account.id, body = layer.querySelector(".olBody");
  places.set(id, here);
  const inFolder = here.trail.length > 1;
  for (const b of layer.querySelectorAll("[data-view]")) b.setAttribute("aria-pressed", String(b.dataset.view === here.view));
  layer.querySelector(".olAdd").disabled = here.view !== "folder" && !inFolder;
  layer.querySelector(".olCrumbs").replaceChildren(...(here.query ? [h("button", { type: "button", text: `Results for “${here.query}”` })] : here.trail.map((f, i) =>
    h("button", { type: "button", text: `${i ? "› " : ""}${f.name}`, onClick: () => { here.trail.length = i + 1; load(); } }))));
  body.classList.add("busy");
  try {
    const r = await online("list", { id, pageToken, query: here.query, view: inFolder ? "folder" : here.view, folderId: here.trail.at(-1).id });
    if (t !== turn || !layer) return;
    body.querySelector(".olNext")?.remove();
    if (!pageToken) { body.replaceChildren(); body.scrollTop = 0; }
    body.append(...r.files.map(rowOf));
    if (r.nextPageToken) body.append(h("div", { class: "olSay olNext" }, btn("Show more", () => load(r.nextPageToken))));
    else if (!body.children.length) body.append(h("div", { class: "olSay" }, h("b", { text: here.query ? "Nothing matches" : "Nothing in here" })));
  } catch (err) {
    if (t !== turn || !layer) return;
    body.replaceChildren(h("div", { class: "olSay" }, h("b", { text: err.message }), err.code === "expired" ? btn("Sign in again", () => env.addGoogle(), "main") : btn("Try again", () => load())));
  } finally { if (t === turn) body.classList.remove("busy"); }
}

function rowOf(f) {
  const go = () => {
    if (f.folder) { here.query = ""; layer.querySelector(".olFind").value = ""; here.trail.push({ id: f.id, name: f.name }); load(); } else openIt(f);
  };
  const more = h("button", { type: "button", class: "olMore", "aria-label": `More for ${f.name}`, text: "⋯", onClick: (e) => { e.stopPropagation(); rowMenu(f, more); } });
  return h("div", {
    class: `olRow${f.folder ? " folder" : ""}`, tabindex: "0", role: "button", "data-id": f.id, title: f.name, onClick: go,
    onKeydown: (e) => { if (e.target === e.currentTarget && e.key === "Enter") go(); },
    onContextmenu: (e) => { e.preventDefault(); rowMenu(f, { x: e.clientX, y: e.clientY }); },
  }, h("span", { class: "olKind", text: kindOf(f) }), h("span", { class: "olName", text: f.name }), h("span", { class: "olDim", text: dateOf(f.modified) }), h("span", { class: "olDim", text: sizeOf(f.size) }), more);
}

async function openIt(f, { ownApp = false } = {}) {
  const row = layer?.querySelector(`[data-id="${CSS_escape(f.id)}"] .olName`);
  if (row) row.textContent = `Opening ${f.name}…`;
  await attempt(async () => {
    const r = await online("open", { id: account.id, fileId: f.id });
    await env.openFile(r.path, { ownApp });
    env.status(r.googleDoc ? "Opened as a PDF to read. To edit it, use Open in browser." : r.editable ? `Opened “${f.name}”. Edits save back to Drive.` : `“${f.name}” is view only for this account.`);
  });
  if (row) row.textContent = f.name;
}
const CSS_escape = (s) => window.CSS.escape(s);

function rowMenu(f, at) {
  const id = account.id;
  const bring = async (remove) => {
    const folder = await pickVaultFolder(remove ? `Move “${f.name}” into Kula` : `Copy “${f.name}” into Kula`, remove ? "Move here" : "Copy here");
    if (!folder) return;
    if (remove && !(await confirmBox("Move it off Google Drive?", `“${f.name}” will be saved in ${folder}, then put in Google Drive's trash. Anyone you shared it with loses it. Google deletes trashed files for good after 30 days.`, "Move it"))) return;
    const r = await attempt(() => online("saveTo", { id, fileId: f.id, folder: env.inVault(folder), remove }));
    if (!r) return;
    env.status(remove && !r.removed ? `Copied to ${folder}. It's still on Drive because this account can't remove it.` : `${remove ? "Moved" : "Copied"} “${f.name}” to ${folder}.`);
    env.vaultChanged();
    if (r.removed) load();
  };
  menu(at, [
    !f.folder && ["Open", () => openIt(f)],
    !f.folder && !f.googleDoc && ["Open in its own app", () => openIt(f, { ownApp: true })],
    f.link && ["Open in browser", () => attempt(() => online("browse", { url: f.link }))],
    f.canMove && ["Move to another Drive folder…", async () => {
      const to = await pickDriveFolder(id, `Move “${f.name}” to`);
      if (!to || to.id === f.id) return;
      if ((await attempt(async () => { await online("move", { id, fileId: f.id, folderId: to.id }); return true; }))) { env.status(`Moved “${f.name}” to ${to.name}.`); load(); }
    }],
    !f.folder && ["Copy into Kula…", () => bring(false)],
    !f.folder && !f.googleDoc && f.canTrash && ["Move into Kula…", () => bring(true)],
  ]);
}

/* ---------- Claude ---------- */
function drawClaude() {
  const id = account.id;
  const go = (to) => attempt(() => online("claudeGo", { id, to }));
  const web = h("div", { class: "olWeb", id: "olWeb", text: "Claude" });
  layer.replaceChildren(
    h("div", { class: "olHead" }, h("div", { class: "olWho" }, h("h1", { text: account.label }), h("p", { class: "olNote", text: "Claude" })),
      btn("Back", () => go("back"), "olBack", { disabled: true }), btn("Reload", () => go("reload")), btn("Claude home", () => go("home")), btn("Open in browser", () => go("browser"))),
    web,
  );
  // The website sits above everything Kula draws, so take it away whenever something else covers this spot.
  let last = "";
  const fit = () => {
    if (!layer?.contains(web)) return;
    const r = web.getBoundingClientRect();
    const free = r.width > 40 && r.height > 40 && [[0.5, 0.5], [0.04, 0.04], [0.96, 0.04], [0.04, 0.96], [0.96, 0.96], [0.5, 0.04]]
      .every(([x, y]) => document.elementFromPoint(r.left + r.width * x, r.top + r.height * y) === web) && !document.querySelector(".olMenu,.olShade");
    const now = free ? [r.left, r.top, r.width, r.height].map(Math.round).join() : "off";
    if (now === last) return;
    last = now;
    if (free) attempt(() => online("claudeShow", { id, vaultPath: env.vaultPath(), bounds: { x: r.left, y: r.top, width: r.width, height: r.height } })).then((s) => s && claudeState(s));
    else attempt(() => online("claudeHide"));
  };
  timer = setInterval(fit, 150);
  requestAnimationFrame(fit);
}
function claudeState(s) {
  if (!layer || account?.id !== s?.id) return;
  const back = layer.querySelector(".olBack"), note = layer.querySelector(".olNote");
  if (back) back.disabled = !s.back;
  if (note) note.textContent = s.error ? `Couldn't load: ${s.error}` : s.loading ? "Loading…" : s.title || "Claude";
}

/* ---------- page ---------- */
export function onlineEvent(name, data) {
  if (name === "claude") claudeState(data);
  if (name === "claudeGoogle") env.status?.("Google sign-in doesn't work inside other apps. Enter your email on Claude's sign-in page and use the code it sends you.");
}

export function openOnlineScreen(options) {
  closeOnlineScreen();
  env = options;
  account = options.account;
  if (!account) return;
  ensureCss();
  layer = h("section", { class: "olLayer", "aria-label": account.label });
  document.body.append(layer);
  if (!placePage(layer)) Object.assign(layer.style, { position: "fixed", inset: "0", zIndex: 10040 });
  toolOpened("online");
  if (account.kind === "google") {
    here = places.get(account.id) || { view: "folder", trail: [{ id: "root", name: "My Drive" }], query: "" };
    drawDrive();
  } else drawClaude();
}

export function closeOnlineScreen() {
  clearInterval(timer);
  turn += 1;
  document.querySelector(".olMenu")?.remove();
  if (layer) {
    if (account?.kind === "claude") attempt(() => online("claudeHide"));
    releasePage(layer);
    layer.remove();
    layer = null;
  }
  account = null;
  toolClosed("online");
}
