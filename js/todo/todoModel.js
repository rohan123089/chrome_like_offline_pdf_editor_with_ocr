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
  const title = t
    .replace(new RegExp(`${DUE}\\s*${DATE}`, "gu"), "")
    .replace(new RegExp(`${SCHED}\\s*${DATE}`, "gu"), "")
    .replace(new RegExp(`${DONE}\\s*${DATE}`, "gu"), "")
    .replace(/\[?due::\s*\d{4}-\d{2}-\d{2}\]?/g, "")
    .replace(/[⏫\u{1F53C}\u{1F53D}]/gu, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return { title, due, scheduled, priority, tags };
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
export function newTaskLine(title, due = "") {
  const t = String(title || "").replace(/\s+/g, " ").trim();
  if (!t) throw new Error("Write what you need to do.");
  return `- [ ] ${due ? withDue(t, due) : t}`;
}
