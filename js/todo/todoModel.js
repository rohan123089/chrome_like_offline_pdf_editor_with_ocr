/**
 * To-do items: plain checkbox lines inside notes (Obsidian Tasks style), so they work with or without AI.
 *   - [ ] Email Dr. Sackett 📅 2026-12-05 ⏫ #research
 *   - [x] Submit form ✅ 2026-12-03
 * Pure functions only: the main process finds the lines, this file understands them.
 */

const DUE = "\u{1F4C5}"; // 📅
const DONE = "✅"; // ✅
const SCHED = "⏳"; // ⏳
const PRI = { "⏫": "high", "\u{1F53C}": "medium", "\u{1F53D}": "low" }; // ⏫ 🔼 🔽
const DATE = "(\\d{4})-(\\d{2})-(\\d{2})";

export function isValidDate(s) {
  const m = new RegExp(`^${DATE}$`).exec(String(s || ""));
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** Local calendar date YYYY-MM-DD. */
export function today(now = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

export function addDays(date, n) {
  const [y, m, d] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function pick(text, marker) {
  const m = new RegExp(`${marker}\\s*(${DATE.replace(/[()]/g, "")})`, "u").exec(text);
  return m && isValidDate(m[1]) ? m[1] : "";
}

/**
 * Understand the text after "[ ] " (what the scanner returns).
 * @returns {{ title: string, due: string, scheduled: string, priority: string, tags: string[] }}
 */
export function parseTaskText(text) {
  const t = String(text || "");
  const due = pick(t, DUE) || pick(t, "\\[due::") || pick(t, "due::");
  const scheduled = pick(t, SCHED);
  let priority = "";
  for (const [k, v] of Object.entries(PRI)) if (t.includes(k)) priority = v;
  const tags = [...t.matchAll(/(?:^|\s)#([\p{L}\p{N}_/-]+)/gu)].map((m) => m[1]);
  const list = field(t, "list");
  const atRaw = field(t, "at");
  const at = /^\d{1,2}:\d{2}$/.test(atRaw) ? atRaw : "";
  const cal = field(t, "cal");
  const title = t
    .replace(/\s*\[(?:list|at|cal)::[^\]]*\]/g, "")
    .replace(new RegExp(`${DUE}\\s*${DATE}`, "gu"), "")
    .replace(new RegExp(`${SCHED}\\s*${DATE}`, "gu"), "")
    .replace(new RegExp(`${DONE}\\s*${DATE}`, "gu"), "")
    .replace(/\[?due::\s*\d{4}-\d{2}-\d{2}\]?/g, "")
    .replace(/[⏫\u{1F53C}\u{1F53D}]/gu, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return { title, due, scheduled, priority, tags, list, at, cal };
}

/** The value of an inline field such as `[list:: st]`, or "". */
function field(text, name) {
  const m = new RegExp(`\\[${name}::\\s*([^\\]]*?)\\s*\\]`).exec(text);
  return m ? m[1] : "";
}

/** Put (or replace, or with "" remove) the `[list:: id]` field on a to-do's text. */
export function withList(text, id) {
  const clean = String(text || "").replace(/\s*\[list::[^\]]*\]/g, "").trimEnd();
  if (!id) return clean;
  const stamp = new RegExp(`\\s*${DONE}\\s*${DATE}$`, "u").exec(clean);
  if (stamp) return `${clean.slice(0, stamp.index)} [list:: ${id}]${stamp[0]}`;
  return `${clean} [list:: ${id}]`;
}
export function listEdit(text, id) {
  return { find: `[ ] ${text}`, replace: `[ ] ${withList(text, id)}` };
}

/** The day a to-do counts for: its due date, else the day it was scheduled. */
export function dayOf(task) {
  return task.due || task.scheduled || "";
}

/** Strip any date marker of this kind from the text, then put the new one (or none) at the end. */
export function withDue(text, date) {
  const clean = String(text || "")
    .replace(new RegExp(`\\s*${DUE}\\s*${DATE}`, "gu"), "")
    .replace(/\s*\[?due::\s*\d{4}-\d{2}-\d{2}\]?/g, "")
    .trimEnd();
  if (!date) return clean;
  if (!isValidDate(date)) throw new Error("That date isn't valid.");
  // Keep a completion stamp last, so ticking and un-ticking still find it.
  const stamp = new RegExp(`\\s*${DONE}\\s*${DATE}$`, "u").exec(clean);
  if (stamp) return `${clean.slice(0, stamp.index)} ${DUE} ${date}${stamp[0]}`;
  return `${clean} ${DUE} ${date}`;
}

/** Text after the checkbox for a ticked task (adds a completion date). */
export function tickedText(text, now = new Date()) {
  const clean = String(text || "").replace(new RegExp(`\\s*${DONE}\\s*${DATE}`, "gu"), "").trimEnd();
  return `${clean} ${DONE} ${today(now)}`;
}

/** Text after the checkbox for a task that is un-ticked again. */
export function untickedText(text) {
  return String(text || "").replace(new RegExp(`\\s*${DONE}\\s*${DATE}`, "gu"), "").trimEnd();
}

/** The edit that ticks a task: a find/replace pair for the note editor, anchored on the checkbox. */
export function tickEdit(text, now = new Date()) {
  return { find: `[ ] ${text}`, replace: `[x] ${tickedText(text, now)}` };
}
export function untickEdit(doneText) {
  return { find: `[x] ${doneText}`, replace: `[ ] ${untickedText(doneText)}` };
}
export function dueEdit(text, date) {
  return { find: `[ ] ${text}`, replace: `[ ] ${withDue(text, date)}` };
}

const PRI_RANK = { high: 0, medium: 1, "": 2, low: 3 };

/**
 * Sort tasks into the lists the to-do view shows.
 * @param {{ text: string, path: string, line: number }[]} raw scanner rows
 */
export function buildLists(raw, todayStr) {
  const week = addDays(todayStr, 7);
  const lists = { overdue: [], today: [], soon: [], later: [], undated: [] };
  for (const r of raw || []) {
    const t = { ...r, ...parseTaskText(r.text) };
    const day = dayOf(t);
    if (!day) lists.undated.push(t);
    else if (day < todayStr) lists.overdue.push(t);
    else if (day === todayStr) lists.today.push(t);
    else if (day <= week) lists.soon.push(t);
    else lists.later.push(t);
  }
  const byDay = (a, b) => dayOf(a).localeCompare(dayOf(b)) || PRI_RANK[a.priority] - PRI_RANK[b.priority] || a.title.localeCompare(b.title);
  for (const k of ["overdue", "today", "soon", "later"]) lists[k].sort(byDay);
  lists.undated.sort((a, b) => PRI_RANK[a.priority] - PRI_RANK[b.priority] || a.title.localeCompare(b.title));
  return lists;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Today", "Tomorrow", "Yesterday", "Fri", or "Dec 12" in everyday words. */
export function dayLabel(date, todayStr) {
  if (!date) return "";
  if (date === todayStr) return "Today";
  if (date === addDays(todayStr, 1)) return "Tomorrow";
  if (date === addDays(todayStr, -1)) return "Yesterday";
  const [y, m, d] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (date > todayStr && date <= addDays(todayStr, 6)) return WEEKDAYS[dt.getUTCDay()];
  return `${MONTHS[m - 1]} ${d}${y !== Number(todayStr.slice(0, 4)) ? `, ${y}` : ""}`;
}

/** A short date typed by a person: "today", "tomorrow", "mon", "dec 12", "2026-12-12". Returns "" if unclear. */
export function parseWhen(input, todayStr) {
  const s = String(input || "").trim().toLowerCase();
  if (!s) return "";
  if (isValidDate(s)) return s;
  if (s === "today") return todayStr;
  if (s === "tomorrow" || s === "tmrw") return addDays(todayStr, 1);
  const wd = WEEKDAYS.findIndex((w) => s.startsWith(w.toLowerCase()));
  if (wd >= 0 && s.length >= 3 && s.length <= 9 && !/\d/.test(s)) {
    const [y, m, d] = todayStr.split("-").map(Number);
    const cur = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    return addDays(todayStr, ((wd - cur + 7) % 7) || 7);
  }
  const md = /^([a-z]{3})[a-z]*\.?\s+(\d{1,2})$/.exec(s);
  if (md) {
    const mi = MONTHS.findIndex((x) => x.toLowerCase() === md[1]);
    if (mi >= 0) {
      const year = Number(todayStr.slice(0, 4));
      let cand = `${year}-${String(mi + 1).padStart(2, "0")}-${String(Number(md[2])).padStart(2, "0")}`;
      if (!isValidDate(cand)) return "";
      if (cand < todayStr) cand = `${year + 1}${cand.slice(4)}`;
      return isValidDate(cand) ? cand : "";
    }
  }
  return "";
}

/** A new task line for the Inbox or a note. */
export function newTaskLine(title, due = "", listId = "") {
  const t = String(title || "").replace(/\s+/g, " ").trim();
  if (!t) throw new Error("Write what you need to do.");
  const listed = listId ? withList(t, listId) : t;
  return `- [ ] ${due ? withDue(listed, due) : listed}`;
}

// ---------------------------------------------------------------------------------------------
// Lists (Todo/_lists.md): names, colours and order live in one note; each to-do keeps `[list:: id]`.
// ---------------------------------------------------------------------------------------------

export const LISTS_PATH = "Todo/_lists.md";
/** Where a new to-do goes when it is written straight into the default list (not into the Inbox). */
export const NEW_TODO_PATH = "Todo/To-do.md";
export const TINTS = ["butter", "blush", "sage", "sky", "lilac", "teal", "rose", "plain"];
export const STARTER_LISTS = [
  { id: "st", name: "Short term", color: "sky" },
  { id: "lt", name: "Long term", color: "sage" },
  { id: "id", name: "Ideas", color: "lilac" },
];

export function starterState() {
  return { defaultList: "st", lists: STARTER_LISTS.map((l) => ({ ...l })) };
}

function unquote(v) {
  const s = String(v ?? "").trim();
  if (s.startsWith('"')) {
    try { return JSON.parse(s); } catch { /* fall through */ }
  }
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) return s.slice(1, -1).replace(/''/g, "'");
  return s;
}

function quoteIfNeeded(v) {
  const s = String(v ?? "");
  return !s || /[,:{}[\]#&*!|>'"%@`]|^\s|\s$/.test(s) ? JSON.stringify(s) : s;
}

/** Split `a: 1, b: "x, y"` on commas that are not inside quotes. */
function splitFlow(inner) {
  const parts = [];
  let cur = "";
  let q = "";
  for (let i = 0; i < inner.length; i += 1) {
    const c = inner[i];
    if (q) {
      cur += c;
      if (c === "\\" && q === '"') { cur += inner[i + 1] ?? ""; i += 1; } else if (c === q) q = "";
    } else if (c === '"' || c === "'") { q = c; cur += c; } else if (c === ",") { parts.push(cur); cur = ""; } else cur += c;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}

function frontmatterOf(text) {
  const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(String(text || ""));
  return m ? { raw: m[1], end: m[0].length } : null;
}

/**
 * Read `Todo/_lists.md`. Anything it cannot read is skipped, never thrown, so a hand-edited note still loads.
 * @returns {{ defaultList: string, lists: { id: string, name: string, color: string }[] }}
 */
export function parseListsNote(text) {
  const fm = frontmatterOf(text);
  const out = { defaultList: "", lists: [] };
  if (!fm) return out;
  const lines = fm.raw.split(/\r?\n/);
  let inLists = false;
  let block = null;
  const push = (o) => {
    const id = String(o.id || "").trim();
    const name = String(o.name || "").trim();
    if (id && name && !out.lists.some((l) => l.id === id)) out.lists.push({ id, name, color: TINTS.includes(o.color) ? o.color : "plain" });
  };
  for (const line of lines) {
    const top = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (top) {
      if (block) { push(block); block = null; }
      inLists = top[1] === "lists";
      if (top[1] === "default-list") out.defaultList = unquote(top[2]);
      continue;
    }
    if (!inLists) continue;
    const flow = /^\s*-\s*\{(.*)\}\s*$/.exec(line);
    if (flow) {
      if (block) { push(block); block = null; }
      const o = {};
      for (const part of splitFlow(flow[1])) {
        const kv = /^\s*([\w-]+)\s*:\s*(.*)$/.exec(part);
        if (kv) o[kv[1]] = unquote(kv[2]);
      }
      push(o);
      continue;
    }
    const item = /^\s*-\s+([\w-]+)\s*:\s*(.*)$/.exec(line);
    if (item) {
      if (block) push(block);
      block = { [item[1]]: unquote(item[2]) };
      continue;
    }
    const more = /^\s+([\w-]+)\s*:\s*(.*)$/.exec(line);
    if (more && block) block[more[1]] = unquote(more[2]);
  }
  if (block) push(block);
  if (out.defaultList && !out.lists.some((l) => l.id === out.defaultList)) out.defaultList = "";
  return out;
}

/** Write the lists into the note, keeping any other properties and the body as they were. */
export function serializeListsNote(state, previous = "") {
  const listLines = (state.lists || []).map((l) => `  - { id: ${quoteIfNeeded(l.id)}, name: ${quoteIfNeeded(l.name)}, color: ${l.color || "plain"} }`);
  const mine = ["type: todo-lists", `default-list: ${quoteIfNeeded(state.defaultList || state.lists?.[0]?.id || "")}`, "lists:", ...listLines];
  const fm = frontmatterOf(previous);
  if (!fm) return `---\n${mine.join("\n")}\n---\n\n# To-do lists\n\nNames, colours and order of your lists. Each to-do keeps its list in \`[list:: id]\`, so renaming a list changes only this note.\n`;
  const keep = [];
  let skipping = false;
  for (const line of fm.raw.split(/\r?\n/)) {
    const top = /^([A-Za-z][\w-]*):/.exec(line);
    if (top) skipping = ["type", "default-list", "lists"].includes(top[1]);
    if (!skipping) keep.push(line);
  }
  const body = String(previous).slice(fm.end);
  return `---\n${[...mine, ...keep.filter((l) => l.trim() !== "")].join("\n")}\n---\n${body}`;
}

/** A short stable code from a name, not already taken. */
export function makeListId(name, taken = []) {
  const words = String(name || "").toLowerCase().match(/[a-z0-9]+/g) || [];
  let base = words.length > 1 ? words.map((w) => w[0]).join("") : (words[0] || "list").slice(0, 3);
  if (base.length < 2) base = (words.join("") + "list").slice(0, 3);
  let id = base;
  for (let n = 2; taken.includes(id); n += 1) id = `${base}${n}`;
  return id;
}

const cleanName = (n) => String(n || "").replace(/\s+/g, " ").trim().slice(0, 60);
const sameName = (a, b) => cleanName(a).toLowerCase() === cleanName(b).toLowerCase();

export function addList(state, name, color = "plain") {
  const nm = cleanName(name);
  if (!nm) throw new Error("Give the list a name.");
  if (state.lists.some((l) => sameName(l.name, nm))) throw new Error("You already have a list with that name.");
  const id = makeListId(nm, state.lists.map((l) => l.id));
  return { ...state, lists: [...state.lists, { id, name: nm, color: TINTS.includes(color) ? color : "plain" }] };
}

export function renameList(state, id, name) {
  const nm = cleanName(name);
  if (!nm) throw new Error("Give the list a name.");
  if (state.lists.some((l) => l.id !== id && sameName(l.name, nm))) throw new Error("You already have a list with that name.");
  return { ...state, lists: state.lists.map((l) => (l.id === id ? { ...l, name: nm } : l)) };
}

export function recolorList(state, id, color) {
  if (!TINTS.includes(color)) throw new Error("That colour isn't one of the choices.");
  return { ...state, lists: state.lists.map((l) => (l.id === id ? { ...l, color } : l)) };
}

/** Move a list to a new place in the order (index in the final array). */
export function moveList(state, id, toIndex) {
  const from = state.lists.findIndex((l) => l.id === id);
  if (from < 0) return state;
  const lists = state.lists.slice();
  const [item] = lists.splice(from, 1);
  lists.splice(Math.max(0, Math.min(lists.length, toIndex)), 0, item);
  return { ...state, lists };
}

export function setDefaultList(state, id) {
  return state.lists.some((l) => l.id === id) ? { ...state, defaultList: id } : state;
}

/**
 * Take a list away. Its open to-dos must go somewhere: `moveTo` is another list id, or "" for "no list".
 * @returns {{ state: object, retag: { from: string, to: string } }}
 */
export function removeList(state, id, moveTo = "") {
  if (!state.lists.some((l) => l.id === id)) throw new Error("That list isn't there.");
  if (state.lists.length <= 1) throw new Error("Keep at least one list.");
  if (moveTo && (moveTo === id || !state.lists.some((l) => l.id === moveTo))) throw new Error("Pick another list for its to-dos.");
  const lists = state.lists.filter((l) => l.id !== id);
  const defaultList = state.defaultList === id ? (moveTo || lists[0].id) : state.defaultList;
  return { state: { ...state, lists, defaultList }, retag: { from: id, to: moveTo } };
}

// ---------------------------------------------------------------------------------------------
// Tasks with steps, where they live, filter, stars, paging
// ---------------------------------------------------------------------------------------------

const rowKey = (r) => `${r.path}:${r.line}`;

/**
 * Turn scanner rows into top-level to-dos. A row whose parent line is also a row is a step of that parent.
 * Rows may carry `steps: [{ line, done, text }]` (all direct checkbox children, ticked or not) and `parentLine`.
 */
export function buildTasks(rows) {
  const have = new Set((rows || []).map(rowKey));
  const out = [];
  for (const r of rows || []) {
    if (r.parentLine && have.has(`${r.path}:${r.parentLine}`)) continue;
    const parsed = parseTaskText(r.text);
    const steps = (r.steps || []).map((s) => ({ ...s, ...parseTaskText(s.text) }));
    out.push({
      ...r,
      ...parsed,
      key: rowKey(r),
      starKey: `${r.path}|${parsed.title.toLowerCase()}`,
      steps,
      stepsTotal: steps.length,
      stepsDone: steps.filter((s) => s.done).length,
    });
  }
  return out;
}

export function stepsLabel(task) {
  return task.stepsTotal ? `${task.stepsDone} of ${task.stepsTotal}` : "";
}

const segs = (p) => String(p || "").split(/[\\/]+/).filter(Boolean);
export const noteName = (p) => (segs(p).pop() || "").replace(/\.md$/i, "");
export const folderName = (p) => {
  const s = segs(p);
  return s.length >= 2 ? s[s.length - 2] : "";
};

/** Always-shown place views (folder names), even when count is 0. */
export const FIXED_WHERE_FOLDERS = ["Boards", "Kula", "Clinic", "SDOY", "Life"];

/**
 * Fixed place rows for the rail: Boards / Kula / Clinic / SDOY / Life.
 * Match is case-insensitive on the parent folder of the note.
 * @returns {{ key: string, label: string, count: number }[]}
 */
export function fixedWhereViews(tasks) {
  return FIXED_WHERE_FOLDERS.map((name) => {
    const key = name.toLowerCase();
    const count = tasks.filter((t) => folderName(t.path).toLowerCase() === key).length;
    return { key: name, label: name, count };
  });
}

/**
 * The "where it lives" groups on the left: by folder, note or #tag.
 * Folder mode skips the fixed place names (those have their own always-on rows).
 * @returns {{ key: string, label: string, count: number }[]} biggest first
 */
export function whereGroups(tasks, mode) {
  const map = new Map();
  const bump = (key, label) => {
    const cur = map.get(key) || { key, label, count: 0 };
    cur.count += 1;
    map.set(key, cur);
  };
  const fixed = new Set(FIXED_WHERE_FOLDERS.map((n) => n.toLowerCase()));
  for (const t of tasks) {
    if (mode === "tag") {
      if (!t.tags.length) bump("", "No tag");
      for (const tag of new Set(t.tags)) bump(tag, `#${tag}`);
    } else if (mode === "note") bump(t.path, noteName(t.path) || "(note)");
    else {
      const folder = folderName(t.path);
      if (fixed.has(folder.toLowerCase())) continue;
      bump(folder, folder || "(top level)");
    }
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/** @param {{ kind: "all" } | { kind: "list", id: string } | { kind: "where", mode: string, key: string }} view */
/** A to-do that is on one of the lists, has a day, or lives in the Todo folder: the ones the person put there on purpose. */
export function isMine(task, lists = []) {
  return Boolean((task.list && lists.some((l) => l.id === task.list)) || task.due || /(^|[\\/])Todo[\\/][^\\/]+$/i.test(String(task.path || "")));
}

export function inView(task, view, lists = []) {
  if (!view || view.kind === "all") return true;
  if (view.kind === "mine") return isMine(task, lists);
  if (view.kind === "notes") return !isMine(task, lists);
  if (view.kind === "list") {
    const known = lists.some((l) => l.id === task.list);
    return view.id ? task.list === view.id : !task.list || !known;
  }
  if (view.mode === "tag") return view.key ? task.tags.includes(view.key) : !task.tags.length;
  if (view.mode === "note") return task.path === view.key;
  return folderName(task.path).toLowerCase() === String(view.key || "").toLowerCase();
}

export function listCounts(tasks, lists) {
  const counts = new Map(lists.map((l) => [l.id, 0]));
  counts.set("", 0);
  for (const t of tasks) {
    const k = counts.has(t.list) && t.list ? t.list : "";
    counts.set(k, counts.get(k) + 1);
  }
  return counts;
}

/** `/` filter: every word must appear in the title, note, folder, tags or list name. */
export function filterTasks(tasks, query, lists = []) {
  const words = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return tasks;
  return tasks.filter((t) => {
    const l = lists.find((x) => x.id === t.list);
    const hay = `${t.title} ${noteName(t.path)} ${folderName(t.path)} ${t.tags.join(" ")} ${l?.name || ""}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

// Stars: a short list of up to three things for today, kept on this computer and dated so they clear themselves.
export const MAX_STARS = 3;
export const STARS_PATH = "Todo/_stars.md";
export function normalizeStars(stored, todayStr) {
  return stored && stored.date === todayStr && Array.isArray(stored.keys) ? { date: todayStr, keys: stored.keys.slice(0, MAX_STARS) } : { date: todayStr, keys: [] };
}
/** @returns {{ stars: { date: string, keys: string[] }, full: boolean }} */
export function toggleStar(stars, key, todayStr) {
  const cur = normalizeStars(stars, todayStr);
  if (cur.keys.includes(key)) return { stars: { ...cur, keys: cur.keys.filter((k) => k !== key) }, full: false };
  if (cur.keys.length >= MAX_STARS) return { stars: cur, full: true };
  return { stars: { ...cur, keys: [...cur.keys, key] }, full: false };
}

/** Read Top-3 stars from `Todo/_stars.md` (Satchel writes this). */
export function parseStarsNote(text, todayStr) {
  const raw = String(text || "");
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
  if (!m) return normalizeStars(null, todayStr);
  const props = {};
  for (const line of m[1].split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i <= 0) continue;
    props[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  if (props.type && props.type !== "todo-stars") return normalizeStars(null, todayStr);
  const date = (props.date || "").replace(/^["']|["']$/g, "");
  if (date !== todayStr) return normalizeStars(null, todayStr);
  let keys = [];
  const kr = (props.keys || "").trim();
  if (kr.startsWith("[") && kr.endsWith("]")) {
    keys = kr.slice(1, -1).split(",").map((x) => x.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
  }
  return normalizeStars({ date, keys }, todayStr);
}

export function serializeStarsNote(stars, todayStr) {
  const s = normalizeStars(stars, todayStr);
  const joined = s.keys.map((k) => {
    const needs = /[\s:#\[\]{}|>*&!%@`'"]/.test(k) || k === "true" || k === "false";
    return needs ? `"${String(k).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"` : k;
  }).join(", ");
  return `---\ntype: todo-stars\ndate: ${s.date}\nkeys: [${joined}]\n---\n\nTop-3 to-dos for ${s.date}. Shared with Satchel.\n`;
}

export const SECTION_LABELS = { starred: "For today", overdue: "Overdue", today: "Today", soon: "Next 7 days", later: "Later", undated: "No day yet" };
const ORDER = ["overdue", "today", "soon", "later", "undated"];

/**
 * What the list shows. Default: starred, Overdue and Today, 7 rows in all, then "Show more"; the rest are folded rows
 * with counts. With `showAll` (or a filter) every section is open; each section pages by `pageSize` so long lists stay quick.
 * @returns {{ sections: { key: string, label: string, items: object[], total: number, folded: boolean, rest: number }[], more: number }}
 */
export function layoutSections(lists, { stars = { keys: [] }, max = 7, showAll = false, open = new Set(), pages = {}, pageSize = 50 } = {}) {
  const starSet = new Set(stars.keys || []);
  const starred = [];
  const groups = {};
  for (const k of ORDER) {
    groups[k] = [];
    for (const t of lists[k] || []) {
      if (starSet.has(t.starKey) && starred.length < MAX_STARS) starred.push(t);
      else groups[k].push(t);
    }
  }
  const sections = [];
  let budget = showAll ? Infinity : max;
  let more = 0;
  const lead = [["starred", starred], ["overdue", groups.overdue], ["today", groups.today]];
  for (const [key, items] of lead) {
    if (!items.length) continue;
    const cap = showAll ? pageSize * (pages[key] || 1) : Math.min(items.length, budget);
    const shown = items.slice(0, Math.max(0, cap));
    budget -= shown.length;
    more += items.length - shown.length;
    sections.push({ key, label: SECTION_LABELS[key], items: shown, total: items.length, folded: false, rest: items.length - shown.length });
  }
  for (const key of ["soon", "later", "undated"]) {
    const items = groups[key];
    if (!items.length) continue;
    const isOpen = showAll || open.has(key);
    const shown = isOpen ? items.slice(0, pageSize * (pages[key] || 1)) : [];
    sections.push({ key, label: SECTION_LABELS[key], items: shown, total: items.length, folded: !isOpen, rest: isOpen ? items.length - shown.length : 0 });
  }
  return { sections, more };
}

/**
 * Read a to-do as you type it: a day word at the end ("tomorrow", "fri", "dec 12", "2026-12-25", optionally after on/by/due)
 * and `#name`. A `#name` that matches a list (by name or code) picks that list and leaves the words; any other `#tag` stays in the text.
 * @returns {{ title: string, due: string, listId: string }}
 */
export function parseQuickAdd(input, todayStr, lists = []) {
  let text = String(input || "").replace(/\s+/g, " ").trim();
  let listId = "";
  text = text.replace(/(?:^|\s)#([\p{L}\p{N}_-]+)/gu, (all, name) => {
    const l = lists.find((x) => x.id === name || x.name.toLowerCase().replace(/\s+/g, "-") === name.toLowerCase() || x.name.toLowerCase().replace(/\s+/g, "") === name.toLowerCase());
    if (!l || listId) return all;
    listId = l.id;
    return "";
  });
  text = text.trim();
  let due = "";
  const m = /(?:^|\s)(?:(?:on|by|due|for)\s+)?(today|tomorrow|tmrw|(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day|sday|nesday|rsday|urday)?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}|\d{4}-\d{2}-\d{2})\s*$/i.exec(text);
  if (m) {
    const d = parseWhen(m[1].replace(/^sept\b/i, "sep").replace(/^tues\b/i, "tue").replace(/^thurs?\b/i, "thu"), todayStr);
    if (d && text.slice(0, m.index).trim()) {
      due = d;
      text = text.slice(0, m.index).trim();
    }
  }
  return { title: text, due, listId };
}
