/**
 * Inbox triage screen: the list (filter by source), the capture as saved with its "why" line,
 * and the actions. One key each: K Keep it, S Send to a destination, N Add to a note, T Make to-dos, F File in a folder,
 * X Throw away, arrows move, Z undo. Every action goes through actions.js (journaled edits, the
 * routing trail, undo). Nothing is deleted; Throw away goes to quarantine for 30 days.
 *
 * The old folder view stays reachable as "Browse folder". There is a slot for Claude's
 * suggestions (suggest-only, through Approvals); nothing here files anything by itself.
 */
import { inboxItemsFrom, parseCaptureItem } from "../capture/captureFormat.js";
import { fillPreview, hostOf, isUnverifiedPreviewHost, needsPreview } from "../capture/linkPreview.js";
import { openExternalUrl, readNoteImage, readRootText } from "../home/folderSources.js";
import { placePage, toolClosed, toolOpened } from "../ui/tools.js";
import { flip, prefersReducedMotion, readDuration } from "../ui/motion.js";
import { addToNote, createUndoStack, fileInFolder, keepIt, makeTodos, throwAway } from "./actions.js";
import { DEST_DIR, destRel, mergeDestinations, newBook, parseDestination, routeToDestination } from "./destinations.js";
import { FILING_DIR, describeRule, parseFilingRule, recordDecision, removeFilingRule, ruleSuggestions, setFilingStatus } from "./filingRules.js";
import { suggestPlaces } from "./suggest.js";
import { isOpenStatus, waitingLabel } from "./trail.js";
import { createVaultOps } from "./vaultOps.js";

const MAX_ITEMS = 500;
const FILTERS = [
  ["all", "All"],
  ["phone", "Phone"],
  ["box", "Add box"],
  ["web", "Web"],
  ["voice", "Voice"],
  ["sorted", "Sorted"],
];
const DEFAULT_LISTS = [
  { id: "st", name: "Short term" },
  { id: "lt", name: "Long term" },
  { id: "id", name: "Ideas" },
];

let layer = null;
let detach = null;

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "text") el.textContent = v;
    else if (k === "class") el.className = v;
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

/** append() that skips empty slots (a bare null would be written as the word "null"). */
function put(el, ...kids) {
  el.append(...kids.flat().filter((k) => k != null && k !== false));
  return el;
}

const STYLE = `
.ixLayer{position:fixed;inset:0;z-index:10040;display:flex;justify-content:center;padding:var(--gap-card);background:color-mix(in srgb,var(--ink) 32%,transparent)}
.ixLayer[hidden]{display:none!important}
.ixCard{width:min(76rem,100%);display:flex;flex-direction:column;min-height:0;background:var(--bg);color:var(--ink);border:1px solid var(--line);border-radius:var(--radius-card);font-family:var(--font-ui);font-size:var(--fs-ui);line-height:var(--lh-body);box-shadow:var(--shadow-md);overflow:hidden}
.ixCard :focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.ixHead{display:flex;align-items:center;gap:var(--gap-card);padding:var(--pad-card) 16px;border-bottom:1px solid var(--line);flex-wrap:wrap}
.ixHead h2{margin:0;font-size:var(--fs-title);font-weight:600;flex:1;min-width:6rem}
.ixLabel{font-size:var(--fs-label);letter-spacing:var(--ls-label);text-transform:uppercase;color:var(--muted)}
.ixBody{display:grid;grid-template-columns:minmax(15rem,22rem) minmax(0,1fr) 15rem;flex:1;min-height:0}
.ixPane{min-height:0;overflow:auto;padding:var(--pad-card)}
.ixPane + .ixPane{border-left:1px solid var(--line)}
.ixFilters{display:flex;flex-wrap:wrap;gap:4px;margin-bottom:var(--gap-card)}
.ixChip{font:inherit;font-size:var(--fs-label);padding:4px 10px;border-radius:50vmax;border:1px solid var(--line);background:transparent;color:var(--ink);cursor:pointer}
.ixChip[aria-pressed="true"]{background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}
.ixList{display:grid;gap:2px;margin:0;padding:0;list-style:none}
.ixRow{display:grid;gap:2px;padding:10px 12px;border-radius:var(--radius-card);cursor:pointer;border-bottom:1px solid var(--line)}
.ixRow[aria-selected="true"]{box-shadow:inset 0 0 0 2px var(--accent)}
.ixRowTitle{font-weight:600;overflow-wrap:anywhere}
.ixMeta{font-size:var(--fs-label);color:var(--muted);overflow-wrap:anywhere}
.ixWait{font-size:var(--fs-label);font-weight:600;color:var(--ink);border-bottom:2px solid var(--accent);justify-self:start}
.ixDetail h3{margin:0 0 4px;font-size:var(--fs-title);font-weight:600;overflow-wrap:anywhere}
.ixWhy{margin:var(--gap-card) 0;padding-left:var(--gap-card);border-left:2px solid var(--accent);font-family:var(--font-read);font-size:var(--fs-read)}
.ixPreview{margin:var(--gap-card) 0;max-width:100%;border-radius:var(--radius-card);overflow:hidden;border:1px solid var(--line);background:var(--surface)}
.ixPreview img{display:block;width:100%;max-height:18rem;object-fit:cover}
.ixDetail a{color:var(--ink);text-decoration:underline;text-decoration-color:var(--accent);text-underline-offset:3px}
.ixText{white-space:pre-wrap;overflow-wrap:anywhere;font-family:var(--font-read);font-size:var(--fs-read);line-height:var(--lh-body);margin:var(--gap-card) 0}
.ixTrail{margin:var(--gap-card) 0 0;padding:0;list-style:none;display:grid;gap:4px;font-size:var(--fs-label);color:var(--muted)}
.ixBtn{display:flex;align-items:center;gap:8px;width:100%;font:inherit;text-align:left;padding:8px 12px;border-radius:var(--radius-card);border:1px solid var(--line);background:var(--surface);color:var(--ink);cursor:pointer;margin-bottom:8px}
.ixBtn.primary{background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}
.ixBtn:disabled{opacity:.55;cursor:default}
.ixBtn.small{width:auto;margin:0}
.ixKey{margin-left:auto;font-family:var(--font-mono);font-size:var(--fs-label);padding:0 6px;border:1px solid currentColor;border-radius:var(--radius-card);opacity:.8}
.ixPicker{margin-top:var(--gap-card);border-top:1px solid var(--line);padding-top:var(--gap-card);display:grid;gap:8px}
.ixPicker input{font:inherit;padding:8px 10px;border-radius:var(--radius-card);border:1px solid var(--line);background:var(--surface);color:var(--ink);width:100%;box-sizing:border-box}
.ixOpt{font:inherit;text-align:left;padding:6px 10px;border-radius:var(--radius-card);border:0;background:transparent;color:var(--ink);cursor:pointer;overflow-wrap:anywhere}
.ixOpt[aria-selected="true"]{box-shadow:inset 0 0 0 2px var(--accent)}
.ixSlot{margin-top:var(--gap-card);padding-top:var(--gap-card);border-top:1px solid var(--line);display:grid;gap:6px}
.ixEmpty{padding:28px 8px;color:var(--muted);text-align:center}
.ixMsg{padding:6px 16px;min-height:1.5em;font-size:var(--fs-label);color:var(--muted);border-top:1px solid var(--line)}
@media (max-width:720px){
  .ixLayer{padding:0}
  .ixCard{border-radius:0;border:0}
  .ixBody{grid-template-columns:1fr;grid-auto-rows:min-content;overflow:auto}
  .ixPane{overflow:visible}
  .ixPane + .ixPane{border-left:0;border-top:1px solid var(--line)}
}
`;

function ensureStyle() {
  if (document.getElementById("inboxScreenStyle")) return;
  document.head.append(h("style", { id: "inboxScreenStyle" }, STYLE));
}

function whenText(info, item) {
  const t = info?.created ? Date.parse(info.created) : NaN;
  const d = Number.isFinite(t) ? new Date(t) : item?.mtime ? new Date(item.mtime) : null;
  return d ? d.toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "";
}

const SOURCE_NAME = { phone: "Phone", box: "Add box", web: "Web", voice: "Voice" };

/** Lists out of `Todo/_lists.md` (`  - { id: st, name: Short term, color: sky }`), else the starter lists. */
export function parseTodoLists(text) {
  const lists = [];
  for (const m of String(text || "").matchAll(/^\s*-\s*\{\s*id:\s*([\w-]+)\s*,\s*name:\s*([^,}]+?)\s*(?:,[^}]*)?\}\s*$/gm)) lists.push({ id: m[1], name: m[2].replace(/^"|"$/g, "") });
  const def = /^default-list:\s*([\w-]+)/m.exec(String(text || ""))?.[1] || "";
  return { lists: lists.length ? lists : DEFAULT_LISTS, defaultId: def || (lists[0]?.id ?? "st") };
}

/** Notes a capture can be added to: Markdown files outside Inbox, hidden and underscore folders, newest first. */
export function noteChoices(files) {
  return (files || [])
    .filter((f) => /\.md$/i.test(f.rel) && !/^(Inbox|_|\.)/i.test(f.rel) && !/(^|\/)[._][^/]*\//.test(f.rel))
    .sort((a, b) => (Number(b.mtime) || 0) - (Number(a.mtime) || 0))
    .map((f) => f.rel);
}

/**
 * @param {{
 *   root: object,
 *   files: { rel: string, name?: string, mtime?: number }[],
 *   folders: string[],
 *   status?: (msg: string) => void,
 *   onChanged?: () => void,
 *   onBrowseFolder?: () => void,
 *   onAdd?: () => void,
 * }} opts
 */
export function openInboxScreen(opts) {
  ensureStyle();
  closeInboxScreen();
  const { root, status, onChanged } = opts;
  const files = opts.files || [];
  const folders = (opts.folders || []).filter((f) => f && !/^inbox(\/|$)/i.test(f));
  const ops = createVaultOps(root, { getFiles: () => files });
  const stack = createUndoStack();
  const state = { items: [], filter: "all", selected: "", picker: null, busy: false, loading: true, undoCount: 0, dests: mergeDestinations([]), rules: [], ask: null };
  let alive = true;
  let previewObjectUrl = "";
  const revokePreview = () => {
    if (previewObjectUrl) {
      URL.revokeObjectURL(previewObjectUrl);
      previewObjectUrl = "";
    }
  };

  const msg = h("div", { class: "ixMsg", role: "status", "aria-live": "polite" });
  const filtersEl = h("div", { class: "ixFilters", role: "group", "aria-label": "Show captures from" });
  const listEl = h("ul", { class: "ixList", role: "listbox", "aria-label": "Captures" });
  const detailEl = h("div", { class: "ixPane ixDetail" });
  const actionsEl = h("div", { class: "ixPane", "aria-label": "Actions" });
  const countEl = h("span", { class: "ixLabel" });
  const previewBtn = h("button", { type: "button", class: "ixBtn small k-lift", hidden: "", onclick: () => void fillPreviews() }, "Fill in previews");
  layer = h(
    "div",
    { class: "ixLayer", role: "dialog", "aria-modal": "true", "aria-label": "Inbox" },
    h(
      "div",
      { class: "ixCard" },
      h(
        "div",
        { class: "ixHead" },
        h("h2", { text: "Inbox" }),
        countEl,
        previewBtn,
        opts.onAdd ? h("button", { type: "button", class: "ixBtn small k-lift", onclick: () => opts.onAdd() }, "Add") : null,
        opts.onBrowseFolder
          ? h("button", { type: "button", class: "ixBtn small k-lift", onclick: () => { close(); opts.onBrowseFolder(); } }, "Browse folder")
          : null,
        h("button", { type: "button", class: "ixBtn small k-lift", onclick: () => close() }, "Close"),
      ),
      h("div", { class: "ixBody" }, h("div", { class: "ixPane" }, filtersEl, listEl), detailEl, actionsEl),
      msg,
    ),
  );
  document.body.append(layer);
  if (opts.page) placePage(layer);
  toolOpened("inbox");

  const say = (text) => {
    msg.textContent = text || "";
    if (text) status?.(text);
  };

  // ---------- data ----------
  const infoOf = (rel) => state.items.find((i) => i.rel === rel);
  const isOpen = (i) => i.info && isOpenStatus(i.info.status);
  const visible = () =>
    state.items.filter((i) => {
      if (!i.info) return state.filter === "all";
      if (state.filter === "sorted") return !isOpenStatus(i.info.status);
      if (!isOpenStatus(i.info.status)) return false;
      return state.filter === "all" || i.info.group === state.filter;
    });

  async function loadItem(base) {
    const item = { ...base, info: null, error: "" };
    try {
      const { text } = await readRootText(root, item.rel, { maxBytes: 64 * 1024 });
      item.info = parseCaptureItem(text, item.rel);
      item.needsPreview = needsPreview(text);
    } catch (error) {
      item.error = error?.message || "Couldn't read it.";
    }
    return item;
  }

  async function refreshItem(rel) {
    const mtime = Date.now();
    const next = await loadItem({ rel, name: rel.split("/").pop(), mtime, companions: [] });
    const at = state.items.findIndex((i) => i.rel === rel);
    if (at >= 0) state.items[at] = { ...state.items[at], ...next };
    else state.items.unshift(next);
  }

  async function loadDestinations() {
    const saved = [];
    for (const f of files.filter((x) => new RegExp(`^${DEST_DIR}/[^/]+\\.md$`, "i").test(x.rel)).slice(0, 100)) {
      try {
        const d = parseDestination(f.rel, (await readRootText(root, f.rel, { maxBytes: 16 * 1024 })).text);
        if (d) saved.push(d);
      } catch {
        /* an unreadable destination note is just not offered */
      }
    }
    state.dests = mergeDestinations(saved);
    const rules = [];
    for (const f of files.filter((x) => new RegExp(`^${FILING_DIR}/[^/]+\\.md$`, "i").test(x.rel)).slice(0, 200)) {
      try {
        const r = parseFilingRule(f.rel, (await readRootText(root, f.rel, { maxBytes: 8 * 1024 })).text);
        if (r) rules.push(r);
      } catch {
        /* an unreadable rule is just not used */
      }
    }
    state.rules = rules;
  }

  (async () => {
    await loadDestinations();
    const base = inboxItemsFrom(files).slice(0, MAX_ITEMS);
    state.items = base.map((b) => ({ ...b, info: null, error: "" }));
    renderAll();
    const loaded = await Promise.all(base.map(loadItem));
    if (!alive) return;
    state.items = loaded;
    state.loading = false;
    const first = visible()[0];
    state.selected = first?.rel || "";
    renderAll();
    focusList();
  })();

  // ---------- render ----------
  function renderFilters() {
    filtersEl.replaceChildren();
    const open = state.items.filter(isOpen);
    for (const [id, label] of FILTERS) {
      const n = id === "all" ? open.length : id === "sorted" ? state.items.filter((i) => i.info && !isOpenStatus(i.info.status)).length : open.filter((i) => i.info.group === id).length;
      if (id !== "all" && id !== state.filter && n === 0) continue;
      filtersEl.append(
        h("button", { type: "button", class: "ixChip", "aria-pressed": String(state.filter === id), onclick: () => setFilter(id) }, `${label} ${n}`),
      );
    }
    countEl.textContent = open.length ? `${open.length} to sort` : "";
    const missing = open.filter((i) => i.needsPreview).length;
    previewBtn.hidden = missing === 0;
    previewBtn.textContent = `Fill in previews (${missing})`;
  }

  function rowFor(item) {
    const info = item.info;
    const wait = info ? waitingLabel(info, Date.now(), item.mtime) : "";
    const meta = [info ? SOURCE_NAME[info.group] || "" : "", info?.url ? hostOf(info.url) : "", info ? whenText(info, item) : ""].filter(Boolean).join(" · ");
    return h(
      "li",
      { class: "ixRow", role: "option", id: `ix-${btoa(unescape(encodeURIComponent(item.rel))).replace(/=/g, "")}`, "data-rel": item.rel, "aria-selected": String(item.rel === state.selected), onclick: () => select(item.rel) },
      h("div", { class: "ixRowTitle", text: info?.title || item.error || item.name || item.rel }),
      info?.why ? h("div", { class: "ixMeta", text: info.why }) : info?.preview ? h("div", { class: "ixMeta", text: info.preview }) : null,
      h("div", { class: "ixMeta", text: item.error ? "Couldn't read this one." : meta }),
      wait ? h("div", { class: "ixWait", text: wait }) : null,
    );
  }

  function renderList() {
    listEl.replaceChildren();
    const rows = visible();
    if (state.loading && !rows.length) {
      listEl.append(h("li", { class: "ixEmpty", text: "Reading your captures…" }));
      return;
    }
    if (!rows.length) {
      listEl.append(h("li", { class: "ixEmpty", text: state.filter === "sorted" ? "Nothing sorted yet." : state.items.some(isOpen) ? "Nothing here. Try All." : "Inbox is clear. Add something with Ctrl+Shift+C." }));
      return;
    }
    for (const item of rows) listEl.append(rowFor(item));
  }

  function renderDetail() {
    revokePreview();
    detailEl.replaceChildren();
    const item = infoOf(state.selected);
    if (!item) {
      put(detailEl, h("div", { class: "ixEmpty", text: state.loading ? "" : "Pick a capture to see it here." }));
      return;
    }
    if (!item.info) {
      put(detailEl, h("div", { class: "ixEmpty", text: item.error || "Reading…" }));
      return;
    }
    const info = item.info;
    const wait = waitingLabel(info, Date.now(), item.mtime);
    put(detailEl, 
      h("h3", { text: info.title }),
      h("div", { class: "ixMeta", text: [SOURCE_NAME[info.group], whenText(info, item), info.kind].filter(Boolean).join(" · ") }),
      wait ? h("div", { class: "ixWait", text: wait }) : null,
    );
    if (info.url) {
      const unsure = !info.description && isUnverifiedPreviewHost(info.url);
      put(detailEl, 
        h("div", { class: "ixText" }, h("a", { href: info.url, onclick: (e) => { e.preventDefault(); void openExternalUrl(info.url); } }, info.site ? `${info.site}: ${info.url}` : info.url)),
        info.description ? h("div", { class: "ixMeta", text: info.description }) : null,
        unsure ? h("div", { class: "ixMeta", text: "This site often gives no preview. The link is kept as it is." }) : null,
      );
    }
    if (info.image) {
      const frame = h("div", { class: "ixPreview", hidden: "" });
      const img = h("img", { alt: info.title ? `Preview of ${info.title}` : "Link preview" });
      frame.append(img);
      put(detailEl, frame);
      const rel = item.rel;
      const imageRel = info.image;
      void (async () => {
        try {
          const blob = await readNoteImage(root, rel, imageRel);
          if (!alive || !blob || state.selected !== rel) return;
          revokePreview();
          previewObjectUrl = URL.createObjectURL(blob);
          img.src = previewObjectUrl;
          frame.hidden = false;
        } catch {
          /* missing picture stays hidden; text detail is enough */
        }
      })();
    }
    put(detailEl, 
      info.why ? h("div", { class: "ixWhy" }, h("div", { class: "ixLabel", text: "Why keep this" }), info.why) : null,
      info.kind !== "link" && info.body && info.body.trim() !== info.title ? h("div", { class: "ixText", text: info.body.length > 4000 ? `${info.body.slice(0, 4000)}…` : info.body }) : null,
      info.labels.length ? h("div", { class: "ixMeta", text: info.labels.map((l) => `#${l}`).join(" ") }) : null,
    );
    if (info.routed.length) {
      put(detailEl, 
        h("div", { class: "ixLabel", text: "Where it went" }),
        h("ul", { class: "ixTrail" }, ...info.routed.map((r) => h("li", { text: `${r.ts ? new Date(r.ts).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : ""} · ${r.as} → ${r.to} (${r.by})` }))),
      );
    }
  }

  function actionButton(label, key, run, { primary = false, disabled = false } = {}) {
    return h("button", { type: "button", class: `ixBtn k-lift${primary ? " primary" : ""}`, disabled: disabled ? "" : null, "data-key": key, onclick: run }, label, h("span", { class: "ixKey", "aria-hidden": "true", text: key }));
  }

  function currentSuggestions() {
    const item = infoOf(state.selected);
    if (!item?.info || !isOpenStatus(item.info.status)) return [];
    const noteRels = noteChoices(files);
    const resolve = (action, target) =>
      action === "dest" ? state.dests.find((d) => d.name === target) || null : action === "note" ? (noteRels.includes(target) ? target : null) : folders.includes(target) ? target : null;
    const learned = ruleSuggestions(item.info, state.rules, resolve);
    const key = (x) => `${x.action}:${x.value?.name || x.value}`;
    const seen = new Set(learned.map(key));
    const base = suggestPlaces(item.info, { destinations: state.dests, noteRels, folders }).filter((x) => !seen.has(key(x)));
    return [...learned, ...base].slice(0, 3);
  }

  function suggestionsEl(info) {
    const sec = h("section", { class: "ixSlot", "data-slot": "suggestions", "aria-label": "Suggested places" }, h("div", { class: "ixLabel", text: "Suggested" }));
    if (!info) return sec.append(h("div", { class: "ixMeta", text: "Pick a capture to see where it could go." })), sec;
    currentSuggestions().forEach((sg, i) => {
      sec.append(
        h("button", { type: "button", class: `ixBtn k-lift${i === 0 ? " primary" : ""}`, disabled: state.busy ? "" : null, "data-suggest": String(i), onclick: () => void accept(sg) }, h("span", {}, sg.label, h("span", { class: "ixMeta", style: "display:block;color:inherit;opacity:.8", text: sg.reason })), i === 0 ? h("span", { class: "ixKey", "aria-hidden": "true", text: "↵" }) : null),
      );
    });
    sec.append(h("div", { class: "ixMeta", text: "Suggestions are rules, not guesses from an AI. One tap files it and Z undoes it." }));
    return sec;
  }

  function askEl() {
    const r = state.ask;
    if (!r) return null;
    const answer = async (yes) => {
      state.ask = null;
      try {
        if (yes) await setFilingStatus(ops, r, "approved");
        else await setFilingStatus(ops, r, "off");
        say(yes ? `Remembered: ${describeRule(r)}.` : "Okay, I won't suggest that.");
      } catch (error) {
        say(error?.message || "Couldn't save that rule.");
      }
      renderActions();
    };
    return h(
      "section",
      { class: "ixSlot", "data-slot": "remember", "aria-label": "Remember this?" },
      h("div", { class: "ixLabel", text: "Remember this?" }),
      h("div", { class: "ixMeta", text: `${describeRule(r)}. You've done this ${r.examples} times.` }),
      h("button", { type: "button", class: "ixBtn primary k-lift", onclick: () => void answer(true) }, "Yes, suggest it"),
      h("button", { type: "button", class: "ixBtn k-lift", onclick: () => void answer(false) }, "No"),
    );
  }

  function rulesEl() {
    const rules = state.rules.filter((r) => r.status !== "proposed");
    if (!rules.length) return null;
    const box = h("details", { class: "ixSlot", "aria-label": "Learned rules" }, h("summary", { class: "ixLabel", text: `Learned rules (${rules.length})` }));
    for (const r of rules) {
      box.append(
        h(
          "div",
          { class: "ixMeta" },
          h("div", { text: `${describeRule(r)}${r.status === "off" ? " (off)" : ""}` }),
          h("button", { type: "button", class: "ixBtn small k-lift", onclick: async () => { await setFilingStatus(ops, r, r.status === "off" ? "approved" : "off").catch(() => {}); renderActions(); } }, r.status === "off" ? "Turn on" : "Turn off"),
          " ",
          h("button", { type: "button", class: "ixBtn small k-lift", onclick: async () => { await removeFilingRule(ops, r).catch(() => {}); state.rules = state.rules.filter((x) => x !== r); renderActions(); } }, "Remove"),
        ),
      );
    }
    return box;
  }

  function accept(sg) {
    const by = "suggested-accepted";
    if (state.busy) return;
    if (sg.action === "keep") return run("keep", (rel) => keepIt(ops, rel, { by }), { action: "keep" });
    if (sg.action === "todo") return openPicker("todo");
    if (sg.action === "note") return run("note", (rel) => addToNote(ops, rel, sg.value, { by }), { action: "note", target: sg.value });
    if (sg.action === "folder") return run("file", (rel) => fileInFolder(ops, rel, sg.value, { by }), { action: "folder", target: sg.value });
    return run("dest", (rel) => routeToDestination(ops, rel, sg.value, { by }), { action: "dest", target: sg.value.name });
  }

  function renderActions() {
    actionsEl.replaceChildren();
    const item = infoOf(state.selected);
    const can = Boolean(item?.info && isOpenStatus(item.info.status)) && !state.busy;
    put(actionsEl, 
      h("div", { class: "ixLabel", text: "Sort it" }),
      actionButton("Keep it", "K", () => void act("keep"), { primary: true, disabled: !can }),
      actionButton("Send to…", "S", () => void act("dest"), { disabled: !can }),
      actionButton("Add to a note", "N", () => void act("note"), { disabled: !can }),
      actionButton("Make to-dos", "T", () => void act("todo"), { disabled: !can }),
      actionButton("File in a folder", "F", () => void act("file"), { disabled: !can }),
      actionButton("Throw away", "X", () => void act("throw"), { disabled: !can }),
      actionButton(stack.size ? `Undo: ${stack.peek()}` : "Undo", "Z", () => void undo(), { disabled: !stack.size || state.busy }),
    );
    if (state.picker) put(actionsEl, pickerEl());
    put(actionsEl, askEl(), suggestionsEl(can ? item.info : null), rulesEl());
  }

  function renderAll() {
    renderFilters();
    renderList();
    renderDetail();
    renderActions();
  }

  // ---------- selection ----------
  function select(rel) {
    state.selected = rel;
    state.picker = null;
    renderList();
    renderDetail();
    renderActions();
    layer.querySelector(`[data-rel="${CSS.escape(rel)}"]`)?.scrollIntoView?.({ block: "nearest" });
    listEl.setAttribute("aria-activedescendant", layer.querySelector(`[data-rel="${CSS.escape(rel)}"]`)?.id || "");
  }
  function move(delta) {
    const rows = visible();
    if (!rows.length) return;
    const at = Math.max(0, rows.findIndex((r) => r.rel === state.selected));
    select(rows[Math.min(rows.length - 1, Math.max(0, at + delta))].rel);
  }
  function setFilter(id) {
    state.filter = id;
    const rows = visible();
    state.selected = rows.some((r) => r.rel === state.selected) ? state.selected : rows[0]?.rel || "";
    state.picker = null;
    renderAll();
  }
  function focusList() {
    listEl.tabIndex = 0;
    listEl.focus({ preventScroll: true });
  }

  // ---------- pickers (N, T, F) ----------
  async function openPicker(kind) {
    let options = [];
    let label = "";
    if (kind === "note") {
      label = "Add to which note?";
      options = noteChoices(files).map((rel) => ({ value: rel, text: rel }));
    } else if (kind === "dest") {
      label = "Send to which destination?";
      options = state.dests.map((d) => ({ value: d.name, text: d.name, dest: d }));
    } else if (kind === "file") {
      label = "File in which folder?";
      options = folders.map((f) => ({ value: f, text: f }));
    } else {
      label = "Which to-do list?";
      let text = "";
      try {
        text = (await readRootText(root, "Todo/_lists.md", { maxBytes: 32 * 1024 })).text;
      } catch {
        /* no lists note yet: the starter lists are offered */
      }
      const { lists, defaultId } = parseTodoLists(text);
      options = lists.map((l) => ({ value: l.id, text: l.name, list: l })).sort((a, b) => (a.value === defaultId ? -1 : b.value === defaultId ? 1 : 0));
    }
    state.picker = { kind, label, options, query: "", idx: 0 };
    renderActions();
    actionsEl.querySelector(".ixPicker input")?.focus();
  }

  function pickerOptions() {
    const p = state.picker;
    const q = p.query.trim().toLowerCase();
    const shown = p.options.filter((o) => !q || o.text.toLowerCase().includes(q)).slice(0, 40);
    const name = p.query.trim();
    if (p.kind === "dest" && name && !p.options.some((o) => o.text.toLowerCase() === name.toLowerCase())) {
      shown.push({ text: `+ New destination “${name}”`, create: name });
      shown.push({ text: `+ New book “${name}” (one note per item)`, book: name });
    }
    return shown;
  }

  function pickerEl() {
    const p = state.picker;
    const opts2 = pickerOptions();
    p.idx = Math.min(p.idx, Math.max(0, opts2.length - 1));
    const input = h("input", { type: "text", "aria-label": p.label, placeholder: "Type to filter", value: p.query });
    input.addEventListener("input", () => {
      p.query = input.value;
      p.idx = 0;
      renderPickerList();
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closePicker();
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const n = pickerOptions().length;
        p.idx = n ? (p.idx + (e.key === "ArrowDown" ? 1 : n - 1)) % n : 0;
        renderPickerList();
      } else if (e.key === "Enter") {
        e.preventDefault();
        const chosen = pickerOptions()[p.idx];
        if (chosen) void choose(chosen);
      }
      e.stopPropagation();
    });
    const list = h("div", { class: "ixPickerList", role: "listbox", "aria-label": p.label });
    function renderPickerList() {
      list.replaceChildren();
      const shown = pickerOptions();
      if (!shown.length) list.append(h("div", { class: "ixMeta", text: p.options.length ? "No match." : "Nothing to choose from yet." }));
      shown.forEach((o, i) => list.append(h("button", { type: "button", class: "ixOpt", role: "option", "aria-selected": String(i === p.idx), onclick: () => void choose(o) }, o.text)));
    }
    renderPickerList();
    return h("div", { class: "ixPicker" }, h("div", { class: "ixLabel", text: p.label }), input, list);
  }

  function closePicker() {
    state.picker = null;
    renderActions();
    focusList();
  }

  async function choose(option) {
    const kind = state.picker?.kind;
    state.picker = null;
    if (kind === "note") await run("note", (rel) => addToNote(ops, rel, option.value), { action: "note", target: option.value });
    else if (kind === "dest") {
      const dest = option.book ? newBook(option.book) : option.create ? { name: option.create.replace(/[\\/:*?"<>|#^[\]]+/g, " ").trim(), accepts: ["any"], entry: "append-line", as: "remember", exists: false } : option.dest;
      if (!dest.name) return say("Give the destination a name.");
      dest.rel = dest.rel || destRel(dest.name);
      await run("dest", async (rel) => {
        const res = await routeToDestination(ops, rel, dest);
        if (!state.dests.some((d) => d.name.toLowerCase() === dest.name.toLowerCase())) state.dests.push({ ...dest, exists: true });
        return res;
      }, { action: "dest", target: dest.name });
    } else if (kind === "file") await run("file", (rel) => fileInFolder(ops, rel, option.value), { action: "folder", target: option.value });
    else await run("todo", (rel) => makeTodos(ops, rel, { noteRel: `Todo/${option.list.name}.md`, listId: option.list.id, listName: option.list.name }));
  }

  // ---------- actions ----------
  async function act(kind) {
    const item = infoOf(state.selected);
    if (!item?.info || !isOpenStatus(item.info.status) || state.busy) return;
    if (kind === "keep") return run("keep", (rel) => keepIt(ops, rel), { action: "keep" });
    if (kind === "throw") return run("throw", (rel) => throwAway(ops, rel));
    return openPicker(kind);
  }

  function slideAway(rel, kind) {
    const row = layer.querySelector(`[data-rel="${CSS.escape(rel)}"]`);
    if (!row?.animate) return Promise.resolve();
    const reduced = prefersReducedMotion();
    const dur = readDuration(row, kind === "keep" ? "--dur-keep" : "--dur-fold");
    let frames = [{ opacity: 1 }, { opacity: 0 }];
    if (kind === "keep" && !reduced) {
      const to = actionsEl.querySelector('[data-key="K"]')?.getBoundingClientRect();
      const from = row.getBoundingClientRect();
      const dx = to ? to.left - from.left : 0;
      const dy = to ? to.top - from.top : 0;
      frames = [{ transform: "none", opacity: 1 }, { transform: `translate(${dx}px, ${dy}px)`, opacity: 0 }];
    }
    const anim = row.animate(frames, { duration: dur, easing: "ease-out", fill: "forwards" });
    // A hidden or throttled window may never tick the animation: never wait on it for long.
    return Promise.race([anim.finished.catch(() => {}), new Promise((r) => setTimeout(r, dur + 120))]);
  }

  async function run(kind, doIt, learn = null) {
    const rel = state.selected;
    const info = infoOf(rel)?.info || null;
    if (!rel || state.busy) return;
    state.busy = true;
    renderActions();
    try {
      const res = await doIt(rel);
      stack.push(res.label, res.undo, { rel });
      if (learn && info) {
        const got = await recordDecision(ops, state.rules, info, learn);
        if (got.ask) state.ask = got.rule;
      }
      const stays = false; // every action takes the capture out of the Inbox
      await slideAway(rel, kind);
      const rows = visible();
      const at = rows.findIndex((r) => r.rel === rel);
      const next = rows[at + 1] || rows[at - 1];
      const rowsEls = () => [...listEl.querySelectorAll(".ixRow")];
      flip(rowsEls, () => {
        if (stays) {
          const it = infoOf(rel);
          if (it?.info) it.info = { ...it.info, status: "routed" };
        } else state.items = state.items.filter((i) => i.rel !== rel);
        state.selected = next && next.rel !== rel ? next.rel : "";
        renderFilters();
        renderList();
      });
      if (stays) await refreshItem(rel);
      renderAll();
      say(`${res.label}. Press Z to undo.`);
      onChanged?.();
    } catch (error) {
      say(error?.message || "That didn't work, and nothing was changed.");
    } finally {
      state.busy = false;
      renderActions();
      focusList();
    }
  }

  async function undo() {
    if (state.busy || !stack.size) return;
    state.busy = true;
    const res = await stack.undo();
    state.busy = false;
    if (!res.ok) {
      say(res.error || "Couldn't undo that.");
      renderActions();
      return;
    }
    const rel = res.meta?.rel;
    if (rel) {
      try {
        await refreshItem(rel);
        state.filter = "all";
        state.selected = rel;
      } catch {
        /* the list refreshes on reopen */
      }
    }
    renderAll();
    say(`Undone: ${res.label}.${res.note ? ` ${res.note}` : ""}`);
    onChanged?.();
    focusList();
  }

  async function fillPreviews() {
    const todo = state.items.filter((i) => i.needsPreview && i.info && isOpenStatus(i.info.status));
    let done = 0;
    let none = 0;
    previewBtn.disabled = true;
    for (const [n, item] of todo.entries()) {
      say(`Filling in previews… ${n + 1} of ${todo.length}`);
      const r = await fillPreview(ops, item.rel).catch(() => ({ status: "failed" }));
      if (r.status === "filled") done += 1;
      else none += 1;
      await refreshItem(item.rel);
      if (!alive) return;
    }
    previewBtn.disabled = false;
    renderAll();
    say(none ? `Filled in ${done}. ${none} had no preview to find; they stay as plain links.` : `Filled in ${done}.`);
  }

  // ---------- keys, live additions ----------
  function onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (state.picker) closePicker();
      else close();
      return;
    }
    const t = e.target;
    if (t?.tagName === "INPUT" || t?.tagName === "TEXTAREA" || t?.tagName === "SELECT") return;
    const k = e.key.toLowerCase();
    if (e.key === "ArrowDown") move(1);
    else if (e.key === "ArrowUp") move(-1);
    else if (k === "k") void act("keep");
    else if (k === "n") void act("note");
    else if (k === "s") void act("dest");
    else if (k === "t") void act("todo");
    else if (k === "f") void act("file");
    else if (k === "x") void act("throw");
    else if (k === "z") void undo();
    else if (e.key === "Enter" && !(t?.tagName === "BUTTON")) {
      const top = currentSuggestions()[0];
      if (!top) return;
      void accept(top);
    }
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
  layer.addEventListener("keydown", onKey);
  layer.addEventListener("mousedown", (e) => {
    if (e.target === layer) close();
  });
  const onAdded = (e) => {
    const rel = e.detail?.rel;
    if (!rel || !alive) return;
    void refreshItem(rel).then(() => {
      if (!state.selected) state.selected = rel;
      renderAll();
    });
  };
  document.addEventListener("kula:inbox-changed", onAdded);

  function close() {
    alive = false;
    revokePreview();
    document.removeEventListener("kula:inbox-changed", onAdded);
    layer?.remove();
    layer = null;
    detach = null;
    toolClosed("inbox");
  }
  detach = close;
  return { close };
}

export function closeInboxScreen() {
  detach?.();
  layer?.remove();
  layer = null;
  detach = null;
}
