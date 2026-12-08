/**
 * To-do: every unticked checkbox across the notes you can reach, in your lists, shown in a pull-down shade.
 *   Ctrl+J opens it over whatever is open, Esc closes it. The command palette opens the same shade.
 *   Lists (Todo/_lists.md) on the left, then "where it lives" (folder, note or #tag). Steps are indented checkboxes.
 *   Keys in the list: arrows, Space tick, D day, S star, O open the note, / filter, U undo, A add.
 * Ticks, days and list moves go through the journaled note editor (actor: human), so History and Undo see them.
 */
import { listFolderRoots, writeNewRootFile, FileExistsError } from "../home/folderSources.js";
import { captureNoteText, captureRelPath, pickCaptureRoot } from "../capture/captureFormat.js";
import { flip, readDuration } from "../ui/motion.js";
import { placePage, releasePage, toolClosed, toolOpened } from "../ui/tools.js";
import {
  TINTS, addList, buildLists, buildTasks, dayLabel, dayOf, dueEdit, filterTasks, fixedWhereViews, inView, layoutSections, listCounts, listEdit, moveList, newTaskLine, noteName, normalizeStars,
  parseListsNote, parseQuickAdd, parseStarsNote, parseWhen, recolorList, removeList, renameList, serializeListsNote, serializeStarsNote, setDefaultList, starterState, stepsLabel, tickEdit, today, toggleStar, untickEdit,
  whereGroups,
} from "./todoModel.js";

/* Styles for the shade: tokens only (tokens.css); motion animates transform and opacity, reduced motion fades. */
const TODO_CSS = `
.tdLayer{position:fixed;inset:0;z-index:10040;display:flex;justify-content:center;align-items:flex-start;background:color-mix(in srgb,var(--ink) 30%,transparent);opacity:0;transition:opacity var(--dur-shade) var(--ease-shade)}
.tdLayer.open{opacity:1}
.tdLayer[hidden]{display:none!important}
.tdShade{width:min(980px,100vw);max-height:min(88vh,860px);display:flex;flex-direction:column;background:var(--surface);color:var(--ink);font:var(--fs-ui)/var(--lh-body) var(--font-ui);border:1px solid var(--line);border-top:0;border-radius:0 0 var(--radius-card) var(--radius-card);box-shadow:var(--shadow-lg);transform:translateY(-100%);transition:transform var(--dur-shade) var(--ease-shade)}
.tdLayer.open .tdShade{transform:none}
@media (prefers-reduced-motion:reduce){
  .tdLayer{transition-duration:var(--dur-lift)}
  .tdShade{transform:none;opacity:0;transition:opacity var(--dur-lift) linear}
  .tdLayer.open .tdShade{opacity:1}
}
.tdShade button,.tdShade input,.tdShade select{font:inherit;color:inherit}
.tdShade :focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.tdHead{display:flex;align-items:baseline;gap:var(--s-3);padding:var(--s-4) var(--s-4) var(--s-2)}
.tdTitle{font:var(--fs-title)/1.2 var(--font-read);flex:1;margin:0}
.tdKeys{font-size:var(--fs-label);color:var(--muted)}
.tdBtn{padding:var(--s-2) var(--s-3);border-radius:var(--radius-card);border:1px solid var(--line);background:transparent;cursor:pointer}
.tdBtn:hover{background:color-mix(in srgb,var(--ink) 6%,transparent)}
.tdBtn.primary{background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}
.tdBtn.small{padding:var(--s-1) var(--s-2);font-size:var(--fs-label)}
.tdAdd{display:flex;gap:var(--s-2);padding:var(--s-1) var(--s-4) var(--s-1);flex-wrap:wrap;align-items:center}
.tdAdd input,.tdAdd select,.tdFind,.tdRename{padding:var(--s-2) var(--s-3);border-radius:var(--radius-card);border:1px solid var(--line);background:var(--bg);min-width:0}
.tdAdd .tdText{flex:1 1 260px}
.tdAdd .tdWhen{flex:0 1 130px}
.tdHint{padding:0 var(--s-4) var(--s-2);min-height:calc(var(--lh-body) * var(--fs-label));font-size:var(--fs-label);color:var(--muted)}
.tdWrap{display:grid;grid-template-columns:224px minmax(0,1fr);flex:1;min-height:0;border-top:1px solid var(--line)}
.tdRail{overflow:auto;padding:var(--s-3) var(--s-2) var(--s-4);border-right:1px solid var(--line)}
.tdLabel{font-size:var(--fs-label);letter-spacing:var(--ls-label);text-transform:uppercase;color:var(--muted);padding:var(--s-3) var(--s-2) var(--s-1);display:flex;align-items:center;gap:var(--s-2)}
.tdLabel .tdGrow{flex:1}
.tdRailRow{display:flex;align-items:center;gap:var(--s-2);width:100%;text-align:left;padding:var(--s-1) var(--s-2);border:0;border-left:2px solid transparent;background:transparent;border-radius:0 var(--radius-card) var(--radius-card) 0;cursor:pointer}
.tdRailRow:hover{background:color-mix(in srgb,var(--ink) 5%,transparent)}
.tdRailRow[aria-current="true"]{border-left-color:var(--accent);background:color-mix(in srgb,var(--ink) 7%,transparent);font-weight:600}
.tdRailRow .tdName2{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tdRailRow .tdCount{font-size:var(--fs-label);color:var(--muted)}
.tdSwatch{flex:none;width:12px;height:12px;border-radius:50%;border:1px solid var(--line)}
.tdSeg{display:flex;gap:var(--s-1);padding:0 var(--s-2) var(--s-1)}
.tdSeg button{flex:1;padding:var(--s-1) var(--s-2);border:1px solid var(--line);background:transparent;border-radius:var(--radius-card);font-size:var(--fs-label);cursor:pointer}
.tdSeg button[aria-pressed="true"]{background:var(--ink);color:var(--surface);border-color:var(--ink)}
.tdEditRow{display:flex;flex-wrap:wrap;gap:var(--s-1);padding:var(--s-1) var(--s-2);align-items:center}
.tdEditRow .tdRename{flex:1 1 100px;padding:var(--s-1) var(--s-2)}
.tdEditRow select{padding:var(--s-1);border:1px solid var(--line);background:var(--bg);border-radius:var(--radius-card)}
.tdAsk{margin:var(--s-2);padding:var(--s-3);border:1px solid var(--line);border-radius:var(--radius-card);display:grid;gap:var(--s-2)}
.tdMain{display:flex;flex-direction:column;min-width:0;min-height:0}
.tdFindRow{padding:var(--s-3) var(--s-4) var(--s-1)}
.tdFind{width:100%;box-sizing:border-box}
.tdBody{flex:1;overflow:auto;padding:0 var(--s-2) var(--s-3);outline:none}
.tdSec{font-size:var(--fs-label);letter-spacing:var(--ls-label);text-transform:uppercase;color:var(--muted);padding:var(--s-4) var(--s-3) var(--s-1);display:flex;gap:var(--s-2);border-bottom:1px solid var(--line);margin:0 var(--s-2)}
.tdSec.first{padding-top:var(--s-2)}
.tdFold{display:flex;gap:var(--s-2);width:calc(100% - var(--s-4));margin:var(--s-1) var(--s-2) 0;padding:var(--s-2) var(--s-3);text-align:left;border:0;border-bottom:1px solid var(--line);background:transparent;cursor:pointer;color:var(--muted)}
.tdFold:hover{color:var(--ink)}
.tdFold .tdCount{margin-left:auto}
.tdMore{margin:var(--s-2) var(--s-3)}
.tdRow{display:flex;align-items:flex-start;gap:var(--s-3);padding:var(--s-2) var(--s-3);border-radius:var(--radius-card);transition:opacity var(--dur-fold) var(--ease-out)}
.tdRow:hover{background:color-mix(in srgb,var(--ink) 4%,transparent)}
.tdRow.sel{outline:2px solid var(--accent);outline-offset:-2px}
.tdRow.folding{opacity:0}
.tdTick{flex:none;width:22px;height:22px;margin-top:1px;border-radius:50%;border:2px solid var(--muted);background:transparent;cursor:pointer;padding:0}
.tdTick:hover{border-color:var(--ink)}
.tdTick.sm{width:16px;height:16px;border-width:1.5px}
.tdRow.done .tdTick,.tdStep.done .tdTick{background:var(--ink);border-color:var(--ink)}
.tdMainCol{flex:1;min-width:0}
.tdName{position:relative;display:inline;line-height:var(--lh-body);overflow-wrap:anywhere}
.tdName::after{content:"";position:absolute;left:0;right:0;top:50%;height:1px;background:currentColor;transform:scaleX(0);transform-origin:left;transition:transform var(--dur-strike) var(--ease-out)}
.tdRow.done .tdName::after,.tdStep.done .tdName::after{transform:scaleX(1)}
@media (prefers-reduced-motion:reduce){
  .tdName::after{transform:scaleX(1);opacity:0;transition:opacity var(--dur-lift) linear}
  .tdRow.done .tdName::after,.tdStep.done .tdName::after{opacity:1}
}
.tdMeta{display:flex;gap:var(--s-3);font-size:var(--fs-label);color:var(--muted);margin-top:var(--s-1);flex-wrap:wrap;align-items:center}
.tdMeta button,.tdMeta select{border:0;background:transparent;padding:0;cursor:pointer;color:inherit;font-size:inherit}
.tdDay{text-decoration:underline dotted}
.tdDay.late{color:var(--ink);font-weight:700}
.tdPri{font-weight:700;color:var(--ink)}
.tdChip{padding:0 var(--s-2);border-radius:var(--radius-card);color:var(--ink)!important;border:1px solid var(--line)!important}
.tdSteps{border:0;background:transparent;cursor:pointer;color:var(--ink)!important;text-decoration:underline dotted}
.tdStar{border:0;background:transparent;cursor:pointer;color:var(--muted);padding:0 var(--s-1);font-size:var(--fs-ui);line-height:1}
.tdStar[aria-pressed="true"]{color:var(--ink)}
.tdStepList{margin:var(--s-1) 0 0;padding:0;list-style:none;display:grid;gap:var(--s-1)}
.tdStep{display:flex;gap:var(--s-2);align-items:flex-start;color:var(--ink)}
.tdEmpty{padding:var(--s-6) var(--s-4);text-align:center;color:var(--muted)}
.tdFoot{display:flex;gap:var(--s-3);align-items:center;padding:var(--s-2) var(--s-4);border-top:1px solid var(--line);font-size:var(--fs-label);color:var(--muted)}
.tdFoot .tdMsg{flex:1;min-height:var(--s-4)}
@media (max-width:720px){
  .tdWrap{grid-template-columns:minmax(0,1fr)}
  .tdRail{max-height:30vh;border-right:0;border-bottom:1px solid var(--line)}
}
`;

const PREFS_KEY = "kula.todo.v1";
const STARS_KEY = "kula.todo.stars.v1";
const PAGE = 50;

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "text") el.textContent = v;
    else if (k === "class") el.className = v;
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}

const api = () => globalThis.electronAPI;
const jget = (k) => { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch { return null; } };
const jset = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };

const S = {
  raw: [], truncated: false, tasks: [], lists: starterState(), listsText: "", listsMtime: 0, listsExists: false,
  stars: normalizeStars(jget(STARS_KEY), today()), starsMtime: 0, starsExists: false,
  view: { kind: "mine" }, where: "folder", query: "", showAll: false, open: new Set(), pages: {}, openSteps: new Set(),
  sel: "", undo: [], toInbox: Boolean(jget(PREFS_KEY)?.toInbox), editing: false, deleting: "", loading: false, error: "",
};

let layer = null;
let shade = null;
let body = null;
let rail = null;
let msgEl = null;
let undoBtn = null;
let addEls = null;
let findEl = null;
let hintEl = null;
let opts = {};
let returnTo = null;
let closeTimer = 0;

const stars = () => normalizeStars(S.stars, today());
const defaultList = () => S.lists.defaultList || S.lists.lists[0]?.id || "";
const listName = (id) => S.lists.lists.find((l) => l.id === id)?.name || "";

function say(text, { undo = false } = {}) {
  if (!msgEl) return;
  msgEl.textContent = text || "";
  undoBtn.hidden = !(undo && S.undo.length);
}

// ---------------------------------------------------------------------------------------------- data

async function load({ keepMessage = false } = {}) {
  if (S.loading) return;
  S.loading = true;
  S.error = "";
  try {
    const [scan, lists, vaultStars] = await Promise.all([
      api().todoScan(),
      api().todoListsLoad ? api().todoListsLoad() : Promise.resolve(null),
      api().todoStarsLoad ? api().todoStarsLoad() : Promise.resolve(null),
    ]);
    if (!scan?.ok) throw new Error(scan?.error || "Couldn't read your notes.");
    S.raw = scan.todos || [];
    S.truncated = Boolean(scan.truncated);
    if (lists?.ok) {
      S.listsExists = lists.exists;
      S.listsText = lists.text || "";
      S.listsMtime = lists.mtimeMs || 0;
      const parsed = lists.exists ? parseListsNote(lists.text) : starterState();
      S.lists = parsed.lists.length ? { ...parsed, defaultList: parsed.defaultList || parsed.lists[0].id } : starterState();
    } else if (lists && !lists.ok) say(lists.error || "Couldn't read your lists. Showing the starter lists.");
    // Vault stars (Satchel) win when present for today; otherwise keep localStorage.
    const local = normalizeStars(jget(STARS_KEY), today());
    if (vaultStars?.ok && vaultStars.exists) {
      S.starsExists = true;
      S.starsMtime = vaultStars.mtimeMs || 0;
      const fromVault = parseStarsNote(vaultStars.text || "", today());
      S.stars = fromVault.keys.length ? fromVault : local;
      jset(STARS_KEY, S.stars);
    } else {
      S.starsExists = false;
      S.starsMtime = 0;
      S.stars = local;
    }
  } catch (e) {
    S.error = e?.message || "Couldn't read your notes.";
  } finally {
    S.loading = false;
  }
  rebuild();
  renderMain();
  if (!keepMessage && !S.error) say("");
}

function rebuild() {
  S.tasks = buildTasks(S.raw);
}

function visibleTasks() {
  return filterTasks(S.tasks.filter((t) => inView(t, S.view, S.lists.lists)), S.query, S.lists.lists);
}

async function edit(t, pair, okMsg) {
  const r = await api().todoEdit({ path: t.path, ...pair });
  if (!r?.ok) {
    say(r?.error || "That didn't save.");
    return false;
  }
  if (r.pendingApproval) {
    say("Waiting for your OK in the approvals inbox.");
    opts.status?.("Waiting for your OK in the approvals inbox.");
    return false;
  }
  if (okMsg) say(okMsg);
  return true;
}

async function saveLists(next, { retag = null, message = "" } = {}) {
  const text = serializeListsNote(next, S.listsText);
  const r = await api().todoListsSave({ text, expectMtime: S.listsExists ? S.listsMtime : null, retag });
  if (!r?.ok) {
    say(r?.error || "Couldn't save your lists.");
    await load({ keepMessage: true });
    return false;
  }
  if (r.pendingApproval) {
    say("Waiting for your OK in the approvals inbox.");
    return false;
  }
  S.deleting = "";
  await load({ keepMessage: true });
  say(message || "Saved.");
  return true;
}

// ---------------------------------------------------------------------------------------------- rows

function fileOf(t) {
  return noteName(t.path);
}

function stepRow(t, step) {
  const li = h("li", { class: `tdStep${step.done ? " done" : ""}` });
  const tick = h("button", {
    type: "button",
    class: "tdTick sm",
    "aria-label": step.done ? `Step done: ${step.title}` : `Mark step done: ${step.title}`,
    onclick: async () => {
      if (step.done) return;
      const pair = tickEdit(step.text);
      if (!(await edit({ path: t.path }, pair))) return;
      S.undo.push({ path: t.path, ticked: pair.replace.slice(4), label: step.title });
      step.done = true;
      t.stepsDone += 1;
      const raw = S.raw.find((r) => `${r.path}:${r.line}` === t.key);
      const rs = raw?.steps?.find((x) => x.line === step.line);
      if (rs) rs.done = true;
      li.classList.add("done");
      const lbl = li.closest(".tdMainCol")?.querySelector(".tdSteps");
      if (lbl) lbl.textContent = stepsLabel(t);
      say("Step done.", { undo: true });
    },
  });
  li.append(tick, h("span", { class: "tdName", text: step.title || "(empty)" }));
  return li;
}

function rowFor(t, todayStr) {
  const day = dayOf(t);
  const late = day && day < todayStr;
  const starred = stars().keys.includes(t.starKey);
  const row = h("div", { class: "tdRow", "data-key": t.key, role: "listitem" });
  const tick = h("button", {
    type: "button",
    class: "tdTick",
    "aria-label": `Mark done: ${t.title}`,
    onclick: () => void tickTask(t, row),
  });
  const dayBtn = h("button", { type: "button", class: `tdDay${late ? " late" : ""}`, title: "Change the day (D)", text: day ? dayLabel(day, todayStr) : "Add a day", onclick: () => startDayEdit(t, row) });
  const pick = h("select", { class: "tdChip", "aria-label": `List for ${t.title}`, title: "Move to another list" });
  pick.append(h("option", { value: "", text: "No list" }), ...S.lists.lists.map((l) => h("option", { value: l.id, text: l.name })));
  const known = S.lists.lists.find((l) => l.id === t.list);
  pick.value = known ? known.id : "";
  pick.style.setProperty("background", `var(--tint-${known?.color || "plain"})`);
  pick.addEventListener("change", async () => {
    const id = pick.value;
    if (await edit(t, listEdit(t.text, id), id ? `Moved to ${listName(id)}.` : "Taken off its list.")) await load({ keepMessage: true });
    else pick.value = known ? known.id : "";
  });
  const star = h("button", { type: "button", class: "tdStar", "aria-pressed": String(starred), "aria-label": starred ? "Unstar" : "Star for today (S)", title: "Star for today (S)", text: starred ? "★" : "☆", onclick: () => starTask(t) });
  const meta = h("div", { class: "tdMeta" }, dayBtn, t.priority === "high" ? h("span", { class: "tdPri", text: "Important" }) : null, pick, h("button", { type: "button", title: "Open the note (O)", text: fileOf(t), onclick: () => openNote(t) }));
  if (t.stepsTotal) {
    const open = S.openSteps.has(t.key);
    meta.prepend(h("button", { type: "button", class: "tdSteps", "aria-expanded": String(open), title: "Show the steps", text: stepsLabel(t), onclick: () => { if (S.openSteps.has(t.key)) S.openSteps.delete(t.key); else S.openSteps.add(t.key); renderMain(); setSel(t.key); } }));
  }
  const main = h("div", { class: "tdMainCol" }, h("div", {}, h("span", { class: "tdName", text: t.title || "(empty)" })), meta);
  if (t.stepsTotal && S.openSteps.has(t.key)) main.append(h("ul", { class: "tdStepList" }, ...t.steps.map((s) => stepRow(t, s))));
  row.append(tick, main, star);
  row.addEventListener("click", () => setSel(t.key));
  return row;
}

function startDayEdit(t, row) {
  const todayStr = today();
  const btn = row.querySelector(".tdDay");
  if (!btn) return;
  const input = h("input", { type: "text", placeholder: "today, fri, dec 12…", "aria-label": "New day", class: "tdWhen" });
  btn.replaceWith(input);
  input.focus();
  input.addEventListener("keydown", async (e) => {
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); renderMain(); setSel(t.key); return; }
    if (e.key !== "Enter") return;
    const v = input.value.trim();
    const date = v ? parseWhen(v, todayStr) : "";
    if (v && !date) { say("Try: today, tomorrow, fri, or dec 12."); return; }
    if (await edit(t, dueEdit(t.text, date), date ? `Moved to ${dayLabel(date, todayStr)}.` : "Day cleared.")) {
      await load({ keepMessage: true });
      setSel(t.key);
    }
  });
}

async function tickTask(t, row) {
  const pair = tickEdit(t.text);
  if (!(await edit(t, pair))) return;
  S.undo.push({ path: t.path, ticked: pair.replace.slice(4), label: t.title });
  row.classList.add("done");
  say("Done.", { undo: true });
  const beat = readDuration(row, "--dur-strike");
  setTimeout(() => {
    if (!row.isConnected) return;
    row.classList.add("folding");
    setTimeout(() => {
      if (!row.isConnected) return;
      const next = nextKeyAfter(t.key);
      S.raw = S.raw.filter((r) => `${r.path}:${r.line}` !== t.key);
      rebuild();
      flip(() => [...body.querySelectorAll(".tdRow:not(.folding)")], () => row.remove());
      renderRail();
      if (S.sel === t.key) setSel(next);
    }, readDuration(row, "--dur-fold"));
  }, beat);
}

async function undoLast() {
  const u = S.undo.pop();
  if (!u) return say("Nothing to undo.");
  if (await edit({ path: u.path }, untickEdit(u.ticked), `Put back: ${u.label}`)) await load({ keepMessage: true });
  else S.undo.push(u);
}

async function starTask(t) {
  const r = toggleStar(stars(), t.starKey, today());
  if (r.full) return say("Three stars for today is the limit. Unstar one first.");
  S.stars = r.stars;
  jset(STARS_KEY, r.stars);
  renderMain();
  setSel(t.key);
  try {
    if (api().todoStarsSave) {
      const text = serializeStarsNote(r.stars, today());
      const saved = await api().todoStarsSave({ text, expectMtime: S.starsExists ? S.starsMtime : null });
      if (saved?.ok && !saved.pendingApproval) {
        S.starsExists = true;
        // mtime unknown until next load; clear expect so a quick second star still writes
        S.starsMtime = 0;
      }
    }
  } catch { /* local star still applies */ }
}

function openNote(t) {
  if (typeof opts.openNote === "function") {
    opts.openNote(t.path);
    closeTodo();
  } else say(`It's in ${fileOf(t)}.`);
}

// ---------------------------------------------------------------------------------------------- selection and keys

const rowEls = () => [...(body?.querySelectorAll(":scope > .tdRow[data-key], :scope > .tdSecWrap > .tdRow[data-key]") || [])];

function setSel(key) {
  S.sel = key || "";
  for (const el of rowEls()) {
    const on = el.dataset.key === S.sel;
    el.classList.toggle("sel", on);
    if (on) { el.setAttribute("aria-current", "true"); el.scrollIntoView({ block: "nearest" }); } else el.removeAttribute("aria-current");
  }
}

function nextKeyAfter(key) {
  const keys = rowEls().filter((el) => !el.classList.contains("folding") || el.dataset.key !== key).map((el) => el.dataset.key);
  const i = keys.indexOf(key);
  return keys[i + 1] || keys[i - 1] || "";
}

function moveSel(delta) {
  const keys = rowEls().map((el) => el.dataset.key);
  if (!keys.length) return;
  const i = keys.indexOf(S.sel);
  setSel(keys[Math.max(0, Math.min(keys.length - 1, i < 0 ? (delta > 0 ? 0 : keys.length - 1) : i + delta))]);
}

const selTask = () => S.tasks.find((t) => t.key === S.sel);

function onKey(e) {
  const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(e.target?.tagName || "");
  if (e.key === "Escape") {
    e.preventDefault();
    if (typing && e.target === findEl && S.query) { findEl.value = ""; S.query = ""; resetPaging(); renderMain(); return; }
    closeTodo();
    return;
  }
  if (e.key === "Tab") return trapTab(e);
  if (e.target?.tagName === "BUTTON" && (e.key === " " || e.key === "Enter")) return; // a focused button keeps its own Space and Enter
  if (typing) {
    if (e.key === "ArrowDown" && (e.target === findEl || addEls?.text === e.target)) { e.preventDefault(); body.focus(); moveSel(1); }
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const t = selTask();
  const k = e.key.toLowerCase();
  if (e.key === "ArrowDown") { e.preventDefault(); moveSel(1); } else if (e.key === "ArrowUp") { e.preventDefault(); moveSel(-1); } else if (e.key === " " && t) {
    e.preventDefault();
    const row = body.querySelector(`.tdRow[data-key="${CSS.escape(t.key)}"]`);
    if (row && !row.classList.contains("done")) void tickTask(t, row);
  } else if (k === "d" && t) { e.preventDefault(); startDayEdit(t, body.querySelector(`.tdRow[data-key="${CSS.escape(t.key)}"]`)); } else if (k === "s" && t) { e.preventDefault(); starTask(t); } else if (k === "o" && t) { e.preventDefault(); openNote(t); } else if (k === "u") { e.preventDefault(); void undoLast(); } else if (e.key === "/") { e.preventDefault(); findEl.focus(); } else if (k === "a") { e.preventDefault(); addEls.text.focus(); }
}

function trapTab(e) {
  const f = [...shade.querySelectorAll("button,input,select,[tabindex='0']")].filter((el) => !el.disabled && !el.hidden && el.offsetParent !== null);
  if (!f.length) return;
  const first = f[0];
  const last = f[f.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}

// ---------------------------------------------------------------------------------------------- render

function resetPaging() {
  S.pages = {};
}

function renderMain() {
  const todayStr = today();
  const tasks = visibleTasks();
  const filtering = Boolean(S.query.trim());
  const kids = [];
  if (S.loading && !S.raw.length) kids.push(h("div", { class: "tdEmpty", text: "Looking through your notes…" }));
  else if (S.error) kids.push(h("div", { class: "tdEmpty" }, h("div", { text: S.error }), h("button", { type: "button", class: "tdBtn", onclick: () => void load() }, "Try again")));
  else if (!tasks.length) {
    kids.push(h("div", { class: "tdEmpty", text: filtering ? `No to-dos match "${S.query.trim()}".` : S.view.kind === "mine" ? "Nothing to do. Add something above." : S.view.kind === "notes" ? "No other open checkboxes in your notes." : "Nothing here." }));
  } else {
    const lists = buildLists(tasks, todayStr);
    const lay = layoutSections(lists, { stars: stars(), showAll: S.showAll || filtering, open: S.open, pages: S.pages, pageSize: PAGE });
    let first = true;
    for (const sec of lay.sections) {
      if (sec.folded) {
        kids.push(h("button", { type: "button", class: "tdFold", "aria-expanded": "false", onclick: () => { S.open.add(sec.key); renderMain(); } }, h("span", { text: sec.label }), h("span", { class: "tdCount", text: String(sec.total) })));
        continue;
      }
      const wrap = h("div", { class: "tdSecWrap", role: "list", "aria-label": sec.label });
      wrap.append(h("div", { class: `tdSec${first ? " first" : ""}`, text: `${sec.label} · ${sec.total}` }));
      first = false;
      for (const t of sec.items) wrap.append(rowFor(t, todayStr));
      if (sec.rest > 0 && (S.showAll || filtering)) wrap.append(h("button", { type: "button", class: "tdBtn small tdMore", onclick: () => { S.pages[sec.key] = (S.pages[sec.key] || 1) + 1; renderMain(); } }, `Show ${Math.min(PAGE, sec.rest)} more`));
      kids.push(wrap);
    }
    if (lay.more > 0 && !S.showAll && !filtering) kids.push(h("button", { type: "button", class: "tdBtn small tdMore", onclick: () => { S.showAll = true; renderMain(); } }, `Show more (${lay.more})`));
    if (S.showAll && !filtering) kids.push(h("button", { type: "button", class: "tdBtn small tdMore", onclick: () => { S.showAll = false; resetPaging(); renderMain(); } }, "Show less"));
  }
  if (S.truncated) kids.push(h("div", { class: "tdEmpty", text: "Showing the first 500. Finish a few and the rest will appear." }));
  body.replaceChildren(...kids);
  if (!rowEls().some((el) => el.dataset.key === S.sel)) S.sel = "";
  setSel(S.sel);
  renderRail();
}

function railRow({ label, count, color, active, onclick }) {
  const row = h("button", { type: "button", class: "tdRailRow", "aria-current": active ? "true" : "false", onclick },
    color ? h("span", { class: "tdSwatch", style: `background:var(--tint-${color})` }) : null,
    h("span", { class: "tdName2", text: label }),
    h("span", { class: "tdCount", text: String(count) }));
  if (!active) row.removeAttribute("aria-current");
  return row;
}

function select(view) {
  S.view = view;
  S.sel = "";
  resetPaging();
  renderMain();
}

function renderRail() {
  if (!rail) return;
  const lists = S.lists.lists;
  const counts = listCounts(S.tasks, lists);
  const kids = [];
  kids.push(h("div", { class: "tdLabel" }, h("span", { class: "tdGrow", text: "Lists" }), h("button", { type: "button", class: "tdBtn small", "aria-pressed": String(S.editing), onclick: () => { S.editing = !S.editing; S.deleting = ""; renderRail(); } }, S.editing ? "Done" : "Edit")));
  const mineCount = S.tasks.filter((t) => inView(t, { kind: "mine" }, lists)).length;
  kids.push(railRow({ label: "My to-dos", count: mineCount, active: S.view.kind === "mine", onclick: () => select({ kind: "mine" }) }));
  if (!S.editing) {
    for (const l of lists) kids.push(railRow({ label: l.name, count: counts.get(l.id) || 0, color: l.color, active: S.view.kind === "list" && S.view.id === l.id, onclick: () => select({ kind: "list", id: l.id }) }));
    if (counts.get("")) kids.push(railRow({ label: "No list", count: counts.get(""), color: "plain", active: S.view.kind === "list" && S.view.id === "", onclick: () => select({ kind: "list", id: "" }) }));
  } else {
    lists.forEach((l, i) => kids.push(editRow(l, i, lists.length, counts.get(l.id) || 0)));
    kids.push(newListRow());
  }
  if (!S.editing) kids.push(railRow({ label: "From my notes", count: S.tasks.length - mineCount, active: S.view.kind === "notes", onclick: () => select({ kind: "notes" }) }));
  kids.push(h("div", { class: "tdLabel", text: "Where it lives" }));
  for (const g of fixedWhereViews(S.tasks)) {
    kids.push(railRow({
      label: g.label,
      count: g.count,
      active: S.view.kind === "where" && S.view.mode === "folder" && String(S.view.key || "").toLowerCase() === g.key.toLowerCase(),
      onclick: () => select({ kind: "where", mode: "folder", key: g.key }),
    }));
  }
  kids.push(h("div", { class: "tdSeg", role: "group", "aria-label": "Group by" }, ...[["folder", "Folder"], ["note", "Note"], ["tag", "Tag"]].map(([m, label]) => h("button", { type: "button", "aria-pressed": String(S.where === m), onclick: () => { S.where = m; renderRail(); } }, label))));
  for (const g of whereGroups(S.tasks, S.where).slice(0, 40)) {
    kids.push(railRow({
      label: g.label,
      count: g.count,
      active: S.view.kind === "where" && S.view.mode === S.where && String(S.view.key || "").toLowerCase() === String(g.key || "").toLowerCase(),
      onclick: () => select({ kind: "where", mode: S.where, key: g.key }),
    }));
  }
  rail.replaceChildren(...kids);
  refreshDest();
}

function editRow(l, i, n, count) {
  const name = h("input", { type: "text", class: "tdRename", value: l.name, "aria-label": `Name of ${l.name}`, maxlength: "60" });
  const commit = async () => {
    const v = name.value.trim();
    if (!v || v === l.name) { name.value = l.name; return; }
    try { await saveLists(renameList(S.lists, l.id, v), { message: `Renamed to ${v}.` }); } catch (e) { say(e.message); name.value = l.name; }
  };
  name.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); void commit(); } else if (e.key === "Escape") { e.stopPropagation(); name.value = l.name; body.focus(); } });
  name.addEventListener("blur", () => void commit());
  const color = h("select", { "aria-label": `Colour of ${l.name}` }, ...TINTS.map((c) => h("option", { value: c, text: c })));
  color.value = l.color;
  color.addEventListener("change", () => void saveLists(recolorList(S.lists, l.id, color.value), { message: "Colour changed." }));
  const row = h("div", { class: "tdEditRow" },
    h("span", { class: "tdSwatch", style: `background:var(--tint-${l.color})` }),
    name, color,
    h("button", { type: "button", class: "tdBtn small", "aria-label": `Move ${l.name} up`, disabled: i === 0, onclick: () => void saveLists(moveList(S.lists, l.id, i - 1), { message: "Moved." }) }, "Up"),
    h("button", { type: "button", class: "tdBtn small", "aria-label": `Move ${l.name} down`, disabled: i === n - 1, onclick: () => void saveLists(moveList(S.lists, l.id, i + 1), { message: "Moved." }) }, "Down"),
    h("button", { type: "button", class: "tdBtn small", "aria-label": `Delete ${l.name}`, disabled: n <= 1, onclick: () => { S.deleting = l.id; renderRail(); } }, "Delete"));
  if (S.deleting !== l.id) return row;
  const others = S.lists.lists.filter((x) => x.id !== l.id);
  const dest = h("select", { "aria-label": "Where its to-dos go" }, ...others.map((x) => h("option", { value: x.id, text: x.name })), h("option", { value: "", text: "No list" }));
  dest.value = others.some((x) => x.id === defaultList()) && defaultList() !== l.id ? defaultList() : others[0]?.id || "";
  const ask = h("div", { class: "tdAsk", role: "group", "aria-label": `Delete ${l.name}` },
    h("div", { text: count ? `${l.name} has ${count} open to-do${count === 1 ? "" : "s"}. Where should they go?` : `Delete ${l.name}?` }),
    count ? dest : null,
    h("div", { class: "tdEditRow" },
      h("button", { type: "button", class: "tdBtn small primary", onclick: async () => { try { const r = removeList(S.lists, l.id, count ? dest.value : ""); if (S.view.kind === "list" && S.view.id === l.id) S.view = { kind: "all" }; await saveLists(r.state, { retag: count ? r.retag : null, message: count ? `Deleted ${l.name}. Its to-dos moved.` : `Deleted ${l.name}.` }); } catch (e) { say(e.message); } } }, "Delete list"),
      h("button", { type: "button", class: "tdBtn small", onclick: () => { S.deleting = ""; renderRail(); } }, "Keep it")));
  return h("div", {}, row, ask);
}

function newListRow() {
  const input = h("input", { type: "text", class: "tdRename", placeholder: "New list", "aria-label": "Name for a new list", maxlength: "60" });
  const go = async () => { try { await saveLists(addList(S.lists, input.value, "plain"), { message: `Added ${input.value.trim()}.` }); } catch (e) { say(e.message); } };
  input.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); void go(); } else if (e.key === "Escape") { input.value = ""; body.focus(); } });
  return h("div", { class: "tdEditRow" }, input, h("button", { type: "button", class: "tdBtn small", onclick: () => void go() }, "Add list"));
}

// ---------------------------------------------------------------------------------------------- add

function refreshDest() {
  if (!addEls) return;
  const sel = addEls.dest;
  const keep = S.toInbox ? "inbox" : defaultList();
  sel.replaceChildren(...S.lists.lists.map((l) => h("option", { value: l.id, text: l.name })), h("option", { value: "inbox", text: "Inbox, sort it later" }));
  sel.value = keep;
}

function updateHint() {
  const p = parseQuickAdd(addEls.text.value, today(), S.lists.lists);
  const when = addEls.when.value.trim();
  const due = when ? parseWhen(when, today()) : p.due;
  const parts = [];
  if (due) parts.push(dayLabel(due, today()));
  if (p.listId) parts.push(listName(p.listId));
  hintEl.textContent = parts.length ? `Reads as: ${parts.join(" · ")}` : "Try: call mom fri #short-term";
}

async function add() {
  const todayStr = today();
  const p = parseQuickAdd(addEls.text.value, todayStr, S.lists.lists);
  const when = addEls.when.value.trim();
  const due = when ? parseWhen(when, todayStr) : p.due;
  if (when && !due) return say("Try: today, tomorrow, fri, or dec 12.");
  const dest = addEls.dest.value;
  const listId = p.listId || (dest === "inbox" ? "" : dest);
  let line;
  try { line = newTaskLine(p.title, due, listId); } catch (e) { return say(e.message); }
  if (dest === "inbox") {
    const root = pickCaptureRoot(listFolderRoots());
    if (!root) return say("Pin your vault folder in Home first.");
    const text = captureNoteText(line, { source: "todo-panel", kind: "task" });
    const baseRel = captureRelPath(line.replace(/^- \[ \]\s*/, ""));
    for (let n = 1; n < 50; n += 1) {
      const rel = n === 1 ? baseRel : baseRel.replace(/\.md$/i, `-${n}.md`);
      try {
        await writeNewRootFile(root, rel, new TextEncoder().encode(text));
        break;
      } catch (e) {
        if (e instanceof FileExistsError || e?.name === "FileExistsError") continue;
        return say(e?.message || "Couldn't add that.");
      }
    }
  } else {
    const r = await api().todoAdd({ line });
    if (!r?.ok) return say(r?.error || "Couldn't add that.");
    if (r.pendingApproval) return say("Waiting for your OK in the approvals inbox.");
  }
  addEls.text.value = "";
  addEls.when.value = "";
  updateHint();
  await load({ keepMessage: true });
  say(dest === "inbox" ? "Added to the Inbox." : `Added to ${listName(listId) || "your to-dos"}.`);
}

async function chooseDest() {
  const v = addEls.dest.value;
  S.toInbox = v === "inbox";
  jset(PREFS_KEY, { ...(jget(PREFS_KEY) || {}), toInbox: S.toInbox });
  if (!S.toInbox && v !== defaultList()) await saveLists(setDefaultList(S.lists, v), { message: `New to-dos go into ${listName(v)}.` });
  else say(S.toInbox ? "New to-dos go to the Inbox." : "");
}

// ---------------------------------------------------------------------------------------------- shell

function css() {
  if (document.getElementById("todoCss")) return;
  document.head.append(h("style", { id: "todoCss", text: TODO_CSS }));
}

function ensureUi() {
  if (layer) return;
  css();
  const text = h("input", { type: "text", class: "tdText", placeholder: "Add a to-do", "aria-label": "New to-do", autocomplete: "off" });
  const when = h("input", { type: "text", class: "tdWhen", placeholder: "When? today, fri…", "aria-label": "When", autocomplete: "off" });
  const dest = h("select", { "aria-label": "A new to-do goes into", title: "A new to-do goes into" });
  addEls = { text, when, dest };
  hintEl = h("div", { class: "tdHint", "aria-live": "polite" });
  for (const el of [text, when]) {
    el.addEventListener("input", updateHint);
    el.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); void add(); } });
  }
  dest.addEventListener("change", () => void chooseDest());
  findEl = h("input", { type: "search", class: "tdFind", placeholder: "Filter  ( / )", "aria-label": "Filter to-dos", autocomplete: "off" });
  findEl.addEventListener("input", () => { S.query = findEl.value; resetPaging(); renderMain(); });
  body = h("div", { class: "tdBody", tabindex: "0", "aria-label": "To-do list" });
  rail = h("nav", { class: "tdRail", "aria-label": "Lists and where to-dos live" });
  msgEl = h("div", { class: "tdMsg", role: "status", "aria-live": "polite" });
  undoBtn = h("button", { type: "button", class: "tdBtn small", hidden: "", onclick: () => void undoLast() }, "Undo");
  shade = h(
    "div",
    { class: "tdShade" },
    h("div", { class: "tdHead" }, h("h2", { class: "tdTitle", text: "To-do" }), h("span", { class: "tdKeys", text: "Ctrl+J to open or close" }), h("button", { type: "button", class: "tdBtn", onclick: () => closeTodo() }, "Close")),
    h("div", { class: "tdAdd" }, text, when, dest, h("button", { type: "button", class: "tdBtn primary", onclick: () => void add() }, "Add")),
    hintEl,
    h("div", { class: "tdWrap" }, rail, h("div", { class: "tdMain" }, h("div", { class: "tdFindRow" }, findEl), body)),
    h("div", { class: "tdFoot" }, msgEl, undoBtn, h("span", { text: "↑↓ move · Space tick · D day · S star · O open · U undo" })),
  );
  layer = h("div", { class: "tdLayer", role: "dialog", "aria-modal": "true", "aria-label": "To-do list", hidden: "" }, shade);
  layer.addEventListener("mousedown", (e) => { if (e.target === layer) closeTodo(); });
  layer.addEventListener("keydown", onKey);
  document.addEventListener("kula:todo-changed", () => { if (layer && !layer.hidden) void load({ keepMessage: true }); }); // a capture just added to-dos
  document.body.append(layer);
}

export function openTodo(options = {}) {
  const asPage = Boolean(options.page);
  opts = { ...opts, ...options };
  delete opts.page;
  if (!api()?.todoScan) {
    opts.status?.("The to-do list works in the desktop app.");
    return;
  }
  ensureUi();
  clearTimeout(closeTimer);
  if (!layer.hidden && layer.classList.contains("open") && layer.classList.contains("isPage") === asPage) { addEls.text.focus(); return; }
  releasePage(layer);
  if (asPage) placePage(layer);
  returnTo = document.activeElement;
  S.undo = [];
  S.showAll = false;
  S.sel = "";
  layer.hidden = false;
  refreshDest();
  updateHint();
  void layer.offsetWidth; // let the shade start above the edge, then slide down
  layer.classList.add("open");
  addEls.text.focus();
  toolOpened("todo");
  if (S.raw.length) { rebuild(); renderRail(); renderMain(); } // show what was loaded last time at once, then refresh
  void load();
}

export function closeTodo() {
  if (!layer || layer.hidden) return;
  layer.classList.remove("open");
  clearTimeout(closeTimer);
  const wasPage = layer.classList.contains("isPage");
  closeTimer = setTimeout(() => { layer.hidden = true; releasePage(layer); }, wasPage ? 0 : readDuration(shade, "--dur-shade"));
  toolClosed("todo");
  try { returnTo?.focus?.(); } catch { /* it may be gone */ }
  returnTo = null;
}

export function isTodoOpen() {
  return Boolean(layer && !layer.hidden && layer.classList.contains("open"));
}

export function toggleTodo(options = {}) {
  if (isTodoOpen()) closeTodo();
  else openTodo(options);
}

let shortcutOn = false;
/** The one wiring call: Ctrl+J opens or closes the shade over whatever is open. */
export function installTodoShortcut(options = {}) {
  opts = { ...opts, ...options };
  if (shortcutOn) return;
  shortcutOn = true;
  document.addEventListener("keydown", (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "j") return;
    if (!api()?.todoScan) return;
    e.preventDefault();
    if (isTodoOpen()) { closeTodo(); return; }
    if (opts.openPage) opts.openPage(); // the page, when Home is showing (see js/ui/tools.js)
    else openTodo();
  }, true);
}
