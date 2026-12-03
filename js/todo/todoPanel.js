/**
 * To-do list view: every unticked checkbox across the notes you can reach, grouped by day.
 * Tick, change the day, or add one. New ones land in Inbox as small notes, like any capture.
 */
import { listFolderRoots, writeNewRootFile, FileExistsError } from "../home/folderSources.js";
import { captureNoteText, captureRelPath, pickCaptureRoot } from "../capture/captureFormat.js";
import { buildLists, dayLabel, dayOf, dueEdit, newTaskLine, parseWhen, tickEdit, today, untickEdit } from "./todoModel.js";

let layer = null;
let body = null;
let status = null;
let loading = false;
const undone = new Map(); // key -> { path, text } for just-ticked rows (so Undo can find them)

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
const fileName = (p) => String(p || "").split(/[\\/]/).pop().replace(/\.md$/i, "");
const keyOf = (t) => `${t.path}:${t.line}`;

const SECTIONS = [
  ["overdue", "Overdue"],
  ["today", "Today"],
  ["soon", "Next 7 days"],
  ["later", "Later"],
  ["undated", "No day yet"],
];

function css() {
  if (document.getElementById("todoCss")) return;
  document.head.append(
    h(
      "style",
      { id: "todoCss" },
      `
.tdLayer{position:fixed;inset:0;z-index:10040;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,.25)}
.tdLayer[hidden]{display:none!important}
.tdCard{width:min(620px,96vw);max-height:min(760px,92vh);display:flex;flex-direction:column;background:var(--color-surface,#fff);color:inherit;border-radius:14px;box-shadow:0 12px 40px rgba(0,0,0,.28);border:1px solid var(--color-divider,#ddd)}
.tdHead{display:flex;align-items:center;gap:10px;padding:14px 16px 6px}
.tdTitle{font-weight:700;font-size:17px;flex:1}
.tdAdd{display:flex;gap:8px;padding:6px 16px 10px;flex-wrap:wrap}
.tdAdd input{font:inherit;padding:9px 12px;border-radius:10px;border:1px solid var(--color-divider,#ccc);background:transparent;color:inherit;min-width:0}
.tdAdd .tdText{flex:1 1 240px}.tdAdd .tdWhen{flex:0 1 140px}
.tdBtn{font:inherit;padding:8px 14px;border-radius:8px;border:1px solid var(--color-divider,#ccc);background:transparent;color:inherit;cursor:pointer}
.tdBtn.primary{background:var(--color-accent-2-600,#2563eb);border-color:transparent;color:#fff}
.tdList{overflow:auto;padding:0 8px 12px}
.tdSec{font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;opacity:.7;padding:12px 8px 4px}
.tdSec.late{color:var(--color-danger,#b42318);opacity:1}
.tdRow{display:flex;align-items:flex-start;gap:10px;padding:6px 8px;border-radius:8px}
.tdRow:hover{background:var(--color-hover,rgba(0,0,0,.04))}
.tdTick{flex:none;width:22px;height:22px;margin-top:1px;border-radius:50%;border:2px solid currentColor;opacity:.55;background:transparent;cursor:pointer;padding:0}
.tdTick:hover{opacity:1}
.tdRow.done .tdTick{background:currentColor;opacity:.8}
.tdRow.done .tdName{text-decoration:line-through;opacity:.55}
.tdMain{flex:1;min-width:0}
.tdName{line-height:1.35;overflow-wrap:anywhere}
.tdMeta{display:flex;gap:10px;font-size:12px;opacity:.7;margin-top:2px;flex-wrap:wrap;align-items:center}
.tdDay{font:inherit;font-size:12px;border:0;background:transparent;color:inherit;padding:0;cursor:pointer;text-decoration:underline dotted}
.tdDay.late{color:var(--color-danger,#b42318);opacity:1}
.tdPri{font-weight:700}
.tdEmpty{padding:28px 16px;text-align:center;opacity:.7}
.tdFoot{padding:8px 16px 12px;font-size:12px;opacity:.65}
`,
    ),
  );
}

async function load() {
  if (loading) return;
  loading = true;
  try {
    const res = await api().todoScan();
    if (!res?.ok) throw new Error(res?.error || "Couldn't read your notes.");
    render(res.todos || [], res.truncated);
  } catch (e) {
    body.replaceChildren(h("div", { class: "tdEmpty", text: e?.message || "Couldn't read your notes." }));
  } finally {
    loading = false;
  }
}

async function edit(t, pair, okMsg) {
  const r = await api().todoEdit({ path: t.path, ...pair });
  if (!r?.ok) {
    status?.(r?.error || "That didn't save.");
    return false;
  }
  if (r.pendingApproval) {
    status?.("Waiting for your OK in the approvals inbox.");
    return false;
  }
  if (okMsg) status?.(okMsg);
  return true;
}

function rowFor(t, todayStr) {
  const key = keyOf(t);
  const isDone = undone.has(key);
  const day = dayOf(t);
  const late = day && day < todayStr;
  const dayBtn = h("button", { type: "button", class: `tdDay${late ? " late" : ""}`, title: "Change the day", text: day ? dayLabel(day, todayStr) : "Add a day" });
  const row = h("div", { class: `tdRow${isDone ? " done" : ""}` });
  const tick = h("button", {
    type: "button",
    class: "tdTick",
    "aria-label": isDone ? `Mark not done: ${t.title}` : `Mark done: ${t.title}`,
    onclick: async () => {
      if (undone.has(key)) {
        const info = undone.get(key);
        if (await edit(info, untickEdit(info.ticked))) {
          undone.delete(key);
          await load();
        }
        return;
      }
      const pair = tickEdit(t.text);
      if (await edit(t, pair)) {
        undone.set(key, { path: t.path, line: t.line, ticked: pair.replace.slice(4), title: t.title, text: t.text, due: t.due, scheduled: t.scheduled });
        row.classList.add("done");
        tick.setAttribute("aria-label", `Mark not done: ${t.title}`);
        status?.("Done. Click the circle again to undo.");
      }
    },
  });
  dayBtn.addEventListener("click", () => {
    const input = h("input", { type: "text", class: "tdWhen", placeholder: "today, fri, dec 12…", "aria-label": "New day", style: "font:inherit;font-size:12px;width:130px;padding:2px 6px" });
    dayBtn.replaceWith(input);
    input.focus();
    input.addEventListener("keydown", async (e) => {
      if (e.key === "Escape") { e.stopPropagation(); await load(); }
      if (e.key !== "Enter") return;
      const v = input.value.trim();
      const date = v ? parseWhen(v, todayStr) : "";
      if (v && !date) { status?.("Try: today, tomorrow, fri, or dec 12."); return; }
      if (await edit(t, dueEdit(t.text, date), date ? `Moved to ${dayLabel(date, todayStr)}.` : "Day cleared.")) await load();
    });
  });
  const meta = h("div", { class: "tdMeta" }, dayBtn, t.priority === "high" ? h("span", { class: "tdPri", text: "Important" }) : null, h("span", { text: fileName(t.path) }));
  row.append(tick, h("div", { class: "tdMain" }, h("div", { class: "tdName", text: t.title || "(empty)" }), meta));
  return row;
}

function render(raw, truncated) {
  const todayStr = today();
  const lists = buildLists(raw, todayStr);
  const kids = [];
  let count = 0;
  for (const [k, label] of SECTIONS) {
    const items = lists[k];
    if (!items.length) continue;
    count += items.length;
    kids.push(h("div", { class: `tdSec${k === "overdue" ? " late" : ""}`, text: `${label} (${items.length})` }));
    for (const t of items) kids.push(rowFor(t, todayStr));
  }
  if (!count) kids.push(h("div", { class: "tdEmpty", text: "Nothing to do. Add something above, or write - [ ] in any note." }));
  if (truncated) kids.push(h("div", { class: "tdFoot", text: "Showing the first 500. Finish a few and the rest will appear." }));
  body.replaceChildren(...kids);
}

async function add(textEl, whenEl) {
  const when = whenEl.value.trim();
  const date = when ? parseWhen(when, today()) : "";
  if (when && !date) return status?.("Try: today, tomorrow, fri, or dec 12.");
  let line;
  try { line = newTaskLine(textEl.value, date); } catch (e) { return status?.(e.message); }
  const root = pickCaptureRoot(listFolderRoots());
  if (!root) return status?.("Pin your vault folder in Home first.");
  const text = captureNoteText(line, { source: "todo-panel", kind: "task" });
  const baseRel = captureRelPath(line.replace(/^- \[ \]\s*/, ""));
  for (let n = 1; n < 50; n += 1) {
    const rel = n === 1 ? baseRel : baseRel.replace(/\.md$/i, `-${n}.md`);
    try {
      await writeNewRootFile(root, rel, new TextEncoder().encode(text));
      textEl.value = "";
      whenEl.value = "";
      status?.("Added.");
      setTimeout(load, 400);
      return;
    } catch (e) {
      if (e instanceof FileExistsError || e?.name === "FileExistsError") continue;
      return status?.(e?.message || "Couldn't add that.");
    }
  }
}

function ensureUi() {
  if (layer) return;
  css();
  const textEl = h("input", { type: "text", class: "tdText", placeholder: "Add a to-do", "aria-label": "New to-do" });
  const whenEl = h("input", { type: "text", class: "tdWhen", placeholder: "When? today, fri…", "aria-label": "When" });
  const go = () => void add(textEl, whenEl);
  for (const el of [textEl, whenEl]) el.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); go(); } });
  body = h("div", { class: "tdList" });
  layer = h(
    "div",
    { class: "tdLayer", role: "dialog", "aria-modal": "true", "aria-label": "To-do list", hidden: "" },
    h(
      "div",
      { class: "tdCard" },
      h("div", { class: "tdHead", }, h("div", { class: "tdTitle", text: "To-do" }), h("button", { type: "button", class: "tdBtn", onclick: () => closeTodo() }, "Close")),
      h("div", { class: "tdAdd" }, textEl, whenEl, h("button", { type: "button", class: "tdBtn primary", onclick: go }, "Add")),
      body,
    ),
  );
  layer.addEventListener("mousedown", (e) => { if (e.target === layer) closeTodo(); });
  layer.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); closeTodo(); } });
  document.body.append(layer);
}

export function openTodo({ status: s } = {}) {
  status = s;
  if (!api()?.todoScan) {
    s?.("The to-do list works in the desktop app.");
    return;
  }
  ensureUi();
  undone.clear();
  layer.hidden = false;
  body.replaceChildren(h("div", { class: "tdEmpty", text: "Looking through your notes…" }));
  void load();
  layer.querySelector(".tdText")?.focus();
}

export function closeTodo() {
  if (layer) layer.hidden = true;
}

export function isTodoOpen() {
  return Boolean(layer && !layer.hidden);
}
