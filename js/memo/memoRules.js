/**
 * Memo rules: one memo in, one or more pieces out, each with the place it goes and the words for its tag.
 * The only copy of this logic on the laptop. The phone's copy is satchel/format .../memo/MemoRules.kt; both must pass
 * tests/fixtures/contracts/memo-rules.json, so a memo is filed the same way wherever it was made.
 * Pure: no files, no network, no AI. Plain rules, so the same memo always goes to the same place.
 *
 * fileMemo(text, { today, cards, notes }) -> [{ text, to, title, due, at, target, isNew, ask, options, who, url }]
 *   to      todo | keep | note | calendar | read | agent | message | memo
 *   target  the existing card or note it is added to ("" for a new one)
 *   ask     "" when it is filed straight away; otherwise the question, with `options` [{ label, to, target }]
 */
const I = "i";
const PREFIX = new RegExp("^(to-?do|keep|note|read)\\s*:\\s*", I);
const LEAD = "^(?:(?:and|also|then|oh|ok|okay|so|please)[, ]+)*";
const AGENT = new RegExp(`${LEAD}(?:have|ask|tell|get|let)\\s+(claude|chat ?gpt|antigravity|instinct)\\s+(?:to\\s+)?(.+)$`, I);
const MESSAGE = new RegExp(`${LEAD}(?:text|message|whatsapp|dm|email)\\s+((?:dr\\.?\\s+|my\\s+)?[\\w'-]+)\\s*(?:\\s(?:that|to say|saying)\\s|:\\s*)(.+)$`, I);
const ADD = new RegExp(`${LEAD}(?:add|put|save|write|stick)\\s+(.+?)\\s+(?:to|on|in|into|onto|under)\\s+(?:my|the|our)\\s+(.+)$`, I);
const ADD_COLON = new RegExp(`${LEAD}add\\s+to\\s+(?:my\\s+|the\\s+|our\\s+)?([^:]{2,50}):\\s*(.+)$`, I);
const TODO_LEAD = new RegExp(`${LEAD}(?:remind me(?: to)?|don'?t (?:let me )?forget(?: to)?|remember to|(?:i )?(?:need|have|got|want) to|i should|make sure (?:i |to )?)\\s*(.+)$`, I);
const TASK = new RegExp(`${LEAD}(?:buy|pick up|get|call|text|email|message|reply to|pay|send|submit|book|schedule|cancel|renew|finish|return|drop off|order|check on|follow up|ask|sign up|register|print|upload|download|clean|fix|review|study|read|watch|write|draft|update|apply|turn in|look up|look into|find out|find|research|compare|plan|outline|summari[sz]e)\\s+\\S`, I);
const MUSING = new RegExp(`${LEAD}(?:i wonder|i'?m wondering|thinking out loud|just thinking|not sure (?:if|why|what|how)|i keep thinking|i feel like|maybe i)\\b`, I);
const URL = /https?:\/\/\S+/i;
const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAY_WORD = "(?:sun|mon|tues?|wed(?:nes)?|thur?s?|fri|sat(?:ur)?)(?:day)?";
const DAY = new RegExp(`\\b(?:(?:on|by|due|for|this)\\s+)?(today|tonight|tomorrow|tmrw|(?:next\\s+)?${DAY_WORD}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?)(?![\\w-])`, I);
const TIME = new RegExp("\\b(?:at\\s+(noon|midnight|\\d{1,2}(?::\\d{2})?)\\s*(am|pm)?|(\\d{1,2}(?::\\d{2})?)\\s*(am|pm)|(noon))(?![\\w:])", I);
const STOP = new Set("a an the my our your of for to in on at and or with list lists note notes card page doc idea ideas thing things stuff".split(" "));
const LONG = 45; // words

const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const dateOf = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const plus = (s, n) => { const d = dateOf(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const squeeze = (s) => s.replace(/\s+/g, " ").trim();
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const wordCount = (s) => (s.match(/\S+/g) || []).length;

/** The day and time in a piece of text, and the text without them. "at 7" means evening for 1 to 7, morning for 8 to 11. */
export function when(text, today) {
  let due = "", at = "", rest = text;
  const t = TIME.exec(rest);
  if (t) {
    const raw = (t[1] || t[3] || t[5]).toLowerCase(), half = (t[2] || t[4] || "").toLowerCase();
    let [h, m] = raw === "noon" ? [12, 0] : raw === "midnight" ? [0, 0] : raw.split(":").map(Number);
    m = m || 0;
    if (half === "pm" && h < 12) h += 12;
    else if (half === "am" && h === 12) h = 0;
    else if (!half && /^\d/.test(raw) && h >= 1 && h <= 7) h += 12;
    if (h < 24 && m < 60) { at = `${pad(h)}:${pad(m)}`; rest = rest.slice(0, t.index) + " " + rest.slice(t.index + t[0].length); }
  }
  const d = DAY.exec(rest);
  if (d) {
    const w = d[1].toLowerCase().replace(/\s+/g, " ");
    if (w === "today" || w === "tonight") due = today;
    else if (w === "tomorrow" || w === "tmrw") due = plus(today, 1);
    else {
      const next = w.startsWith("next "), name = w.replace("next ", ""), md = /^([a-z]{3})[a-z]*\.? (\d{1,2})/.exec(name);
      if (md && MONTHS.includes(md[1])) {
        const y = Number(today.slice(0, 4)), mo = MONTHS.indexOf(md[1]) + 1, day = Number(md[2]);
        const make = (yy) => { const x = `${yy}-${pad(mo)}-${pad(day)}`; return iso(dateOf(x)) === x ? x : ""; };
        due = make(y) && make(y) < today ? make(y + 1) : make(y);
      } else {
        const i = DAYS.findIndex((x) => x.startsWith(name.slice(0, 3))), cur = dateOf(today).getUTCDay();
        due = plus(today, ((i - cur + 7) % 7) || 7);
        // "next friday" is the one in the week after this one (weeks start on Monday).
        if (next && plus(today, (7 - ((cur + 6) % 7))) > due) due = plus(due, 7);
      }
    }
    if (due) rest = rest.slice(0, d.index) + " " + rest.slice(d.index + d[0].length);
  }
  return { due, at, rest: squeeze(rest).replace(/\s+([,.!?])/g, "$1").replace(/[\s,;:.]+$/, "") };
}

const stem = (w) => (w.length > 4 && w.endsWith("ies") ? w.slice(0, -3) + "y" : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("is") ? w.slice(0, -1) : w);
const tokens = (s) => [...new Set((s.toLowerCase().match(/[a-z0-9]+/g) || []).filter((w) => w.length > 1 && !STOP.has(w)).map(stem))];

/** Cards and notes whose whole name is in the text, best (longest name) first. */
function matches(text, places) {
  const have = new Set(tokens(text));
  return places.map((p) => ({ p, t: tokens(p.title) })).filter((x) => x.t.length && x.t.every((w) => have.has(w)))
    .sort((a, b) => b.t.length - a.t.length || (a.p.title < b.p.title ? -1 : 1)).map((x) => ({ ...x.p, size: x.t.length }));
}

const piece = (text, to, more = {}) => ({ text, to, title: "", due: "", at: "", target: "", isNew: true, ask: "", options: [], who: "", url: "", ...more });

/** Something the person said to add to a named place. */
function named(text, what, whereRaw, places) {
  const where = squeeze(whereRaw.replace(/[.!?]+$/, ""));
  const title = cap(what.replace(/[\s,.]+$/, ""));
  if (/^(?:to-?dos?|to-?do list|tasks?|task list)$/i.test(where)) return piece(text, "todo", { title });
  if (/^(?:reading list|read later|to read)$/i.test(where)) return piece(text, "read", { title });
  if (/^calendar$/i.test(where)) return null; // the day and time rules below know better
  const hit = matches(where, places)[0];
  if (hit) return piece(text, hit.to, { title, target: hit.title, isNew: false });
  // They named a card that isn't there yet: make it.
  const name = cap(squeeze(where.replace(/\b(?:list|card|note|page)$/i, "")) || where);
  return piece(text, "keep", { title, target: name, isNew: true });
}

/** A piece with a clear purpose, or null when it is only words. */
function clear(raw, today, places) {
  const text = raw.trim();
  const pre = PREFIX.exec(text);
  if (pre) {
    const body = text.slice(pre[0].length), kind = pre[1].toLowerCase().replace("-", "");
    if (kind === "todo") { const w = when(body, today); return piece(text, "todo", { title: cap(w.rest), due: w.due, at: w.at }); }
    return piece(text, kind, { title: titleOf(body), url: (URL.exec(body) || [""])[0] });
  }
  let m = AGENT.exec(text);
  if (m) {
    const who = { claude: "Claude", chatgpt: "ChatGPT", antigravity: "Antigravity", instinct: "Instinct" }[m[1].toLowerCase().replace(" ", "")];
    return piece(text, "agent", { who, title: cap(m[2].replace(/[\s.]+$/, "")) });
  }
  m = MESSAGE.exec(text);
  if (m) return piece(text, "message", { who: cap(m[1].replace(/^my /i, "")), title: cap(m[2].trim()) });
  m = ADD_COLON.exec(text);
  if (m) { const n = named(text, m[2], m[1], places); if (n) return n; }
  m = ADD.exec(text);
  if (m) { const n = named(text, m[1], m[2], places); if (n) return n; }
  const url = (URL.exec(text) || [""])[0];
  if (url) return piece(text, "read", { url, title: cap(squeeze(text.replace(url, " ").replace(/^(?:read|save|check out)\b(?: this| later)?[:\s]*/i, ""))) || url.replace(/^https?:\/\/(?:www\.)?/i, "").replace(/\/$/, "") });
  if (MUSING.test(text)) return null;
  const lead = TODO_LEAD.exec(text), w = when(lead ? lead[1] : text.replace(new RegExp(LEAD, I), ""), today);
  if (lead || (TASK.test(text) && wordCount(text) <= 25)) return piece(text, "todo", { title: cap(w.rest), due: w.due, at: w.at });
  if (w.due && w.at) return piece(text, "calendar", { title: cap(w.rest.replace(/^add\s+(.+?)\s+(?:to|on)\s+(?:my|the)\s+calendar$/i, "$1")), due: w.due, at: w.at });
  if (w.due && wordCount(text) <= 12) return piece(text, "todo", { title: cap(w.rest), due: w.due });
  return null;
}

function titleOf(text) {
  const line = squeeze(text.split("\n").find((l) => l.trim()) || "").replace(/^[-*#>\s]+/, "").replace(/^\[[ x]\]\s*/i, "");
  const first = (/^.+?[.!?](?=\s|$)/.exec(line) || [line])[0].replace(/[.!?:]+$/, "");
  if (first.length <= 60) return cap(first);
  return cap(first.slice(0, 60).replace(/\s+\S*$/, "")) + "\u2026";
}

/** Words with no clear purpose: short ones are kept, long ones become a note, thinking out loud stays a memo. */
function words(raw, places) {
  const text = raw.trim(), title = titleOf(text), n = wordCount(text), long = n > LONG;
  if (MUSING.test(text) && !long) return piece(text, "memo", { title });
  const near = matches(text, places).filter((p) => p.size >= 2 || n <= 20).slice(0, 2);
  const fresh = long ? { label: "New note", to: "note", target: "" } : { label: "New card", to: "keep", target: "" };
  if (near.length) {
    return piece(text, near[0].to, {
      title, target: near[0].title, isNew: false,
      ask: near.length > 1 ? "Add this to one of these?" : `Add to ${near[0].title}?`,
      options: [...near.map((p) => ({ label: near.length > 1 ? p.title : "Add", to: p.to, target: p.title })), fresh],
    });
  }
  if (n <= 2) return piece(text, "keep", { title, ask: "What is this?", options: [{ label: "To-do", to: "todo", target: "" }, { label: "Keep", to: "keep", target: "" }] });
  return piece(text, long ? "note" : "keep", { title });
}

/** Sentences and lines. Abbreviations ("Dr. Sackett") and web addresses are not ends of sentences. */
function sentences(text) {
  const out = [];
  for (const line of text.split(/\n+/)) {
    const l = line.replace(/^\s*(?:[-*]\s+)?(?:\[[ x]\]\s*)?/i, "");
    let from = 0;
    for (const m of l.matchAll(/[.!?]+\s+|[,;]?\s+(?=(?:and |also |then )+(?:remind me|don'?t (?:let me )?forget|(?:have|ask|tell) (?:claude|chat ?gpt|antigravity|instinct)|add |text |email |i (?:need|have) to )|remind me to )/gi)) {
      if (/^\./.test(m[0]) && /\b(?:dr|mr|mrs|ms|st|vs|e\.g|i\.e|etc)$/i.test(l.slice(from, m.index))) continue;
      out.push(l.slice(from, m.index + (/^[.!?]/.test(m[0]) ? m[0].trimEnd().length : 0)));
      from = m.index + m[0].length;
    }
    out.push(l.slice(from));
    out.push("\n");
  }
  out.pop();
  return out;
}

export function fileMemo(memo, { today, cards = [], notes = [] }) {
  const text = String(memo || "").replace(/\r\n?/g, "\n").trim();
  if (!text) return [];
  const places = [...cards.map((c) => ({ title: c.title, to: "keep" })), ...notes.map((c) => ({ title: c.title, to: "note" }))];
  // "keep:" and "note:" at the start mean all of it, however long.
  const pre = PREFIX.exec(text);
  if (pre && /^(?:keep|note)$/i.test(pre[1])) { const body = text.slice(pre[0].length).trim(); return [piece(body, pre[1].toLowerCase(), { title: titleOf(body) })]; }
  const out = [];
  let loose = "";
  const flush = () => { if (loose.trim()) out.push(words(loose, places)); loose = ""; };
  for (const s of sentences(text)) {
    if (s === "\n") { if (loose) loose += "\n"; continue; }
    if (!s.trim()) continue;
    const c = clear(s, today, places);
    if (c) { flush(); out.push(c); } else loose += (loose && !loose.endsWith("\n") ? " " : "") + s.trim();
  }
  flush();
  // A long memo is a piece of writing. One stray sentence that sounds like a task doesn't cut it in two, unless it was said as one.
  if (out.length > 1 && wordCount(text) > LONG) {
    const asked = (p) => p.to !== "todo" || TODO_LEAD.test(p.text) || PREFIX.test(p.text);
    const lines = text.split("\n").filter((l) => l.trim()).length;
    if (lines <= 2 && out.some((p) => p.to === "note" || p.to === "keep") && !out.some((p) => p.to !== "keep" && p.to !== "note" && p.to !== "memo" && asked(p))) return [words(text, places)];
  }
  return out;
}

/**
 * What Claude can start on straight away for this piece, or "". Only work that ends in something to read: a draft, a
 * plan, an answer, practice questions. Never sending, buying, booking or calling: those stay with the person.
 */
export function helpFor(p) {
  if (p.ask) return "";
  if (p.to === "agent") return "answer";
  if (p.to !== "todo") return "";
  const t = p.title.toLowerCase();
  if (/^(?:email|reply to|message|write to|follow up)\b/.test(t) || /^(?:write|draft)\b.*\b(?:email|letter|message|reply)\b/.test(t)) return "draft";
  if (/^(?:look up|look into|find out|find|research|compare|check on)\b/.test(t)) return "lookup";
  if (/^(?:review|study)\b/.test(t)) return "questions";
  if (/^(?:plan|outline|write|draft|summari[sz]e)\b/.test(t)) return "plan";
  return "";
}

const PLACE = { todo: "To-do", keep: "Keep", note: "Note", calendar: "Calendar", read: "To read", agent: "", message: "Draft", memo: "Memo" };
const SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export function dayLabel(due, today) {
  if (!due) return "";
  if (due === today) return "Today";
  if (due === plus(today, 1)) return "Tomorrow";
  const d = dateOf(due);
  return due > today && due < plus(today, 7) ? SHORT_DAYS[d.getUTCDay()] : `${cap(MONTHS[d.getUTCMonth()])} ${d.getUTCDate()}`;
}
export function timeLabel(at) {
  if (!at) return "";
  const [h, m] = at.split(":").map(Number);
  return `${h % 12 || 12}${m ? ":" + pad(m) : ""} ${h < 12 ? "am" : "pm"}`;
}
/** The two halves of the tag: where, and which one. */
export function tagOf(p, today) {
  if (p.to === "agent") return [p.who, ""];
  if (p.to === "message") return [PLACE.message, p.who];
  if (p.to === "todo" || p.to === "calendar") return [PLACE[p.to], [dayLabel(p.due, today), timeLabel(p.at)].filter(Boolean).join(" ")];
  return [PLACE[p.to], p.target];
}
