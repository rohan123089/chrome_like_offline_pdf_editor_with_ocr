/**
 * Keep card: parse and write (Kula-Implementation-Plan, Contracts: "Keep card").
 * Pure: no DOM, no files. A card is one Markdown file; unknown frontmatter lines are kept as they were.
 */
import { tickedText, untickedText } from "../todo/todoModel.js";

export const COLORS = ["butter", "blush", "sage", "sky", "lilac", "teal", "rose", "plain"];
export const KINDS = ["note", "list", "link", "photo", "file", "voice"];

const FM = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const CHECK = /^(\s*)- \[( |x|X)\] (.*)$/;

/** Splits a file into its frontmatter lines and body. */
export function splitFile(text) {
  const src = String(text ?? "");
  const m = FM.exec(src);
  if (!m) return { lines: [], body: src, hasFrontmatter: false };
  return { lines: m[1].split(/\r?\n/), body: src.slice(m[0].length), hasFrontmatter: true };
}

function unquote(raw) {
  const v = raw.trim();
  if (v.length >= 2 && ((v[0] === '"' && v.at(-1) === '"') || (v[0] === "'" && v.at(-1) === "'"))) {
    return v[0] === '"' ? v.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\") : v.slice(1, -1).replace(/''/g, "'");
  }
  return v;
}

/** One frontmatter value: booleans, [a, b] lists, quoted or plain text. Never throws. */
export function parseValue(raw) {
  const v = String(raw ?? "").trim();
  if (v === "") return "";
  if (v === "true") return true;
  if (v === "false") return false;
  if (v[0] === "[" && v.at(-1) === "]") {
    const inner = v.slice(1, -1).trim();
    if (!inner) return [];
    const out = [];
    let cur = "";
    let quote = "";
    for (const ch of inner) {
      if (quote) {
        cur += ch;
        if (ch === quote) quote = "";
      } else if (ch === '"' || ch === "'") {
        quote = ch;
        cur += ch;
      } else if (ch === ",") {
        out.push(unquote(cur));
        cur = "";
      } else cur += ch;
    }
    out.push(unquote(cur));
    return out.filter((s) => s !== "");
  }
  // trailing comment ("  # note") only when the value is not quoted
  if (v[0] === '"' || v[0] === "'") return unquote(v);
  return v.replace(/\s+#.*$/, "");
}

/** Reads `key: value` lines (top level only). */
export function parseProps(lines) {
  const props = {};
  for (const line of lines) {
    const m = /^([A-Za-z_][\w-]*):(?:\s+(.*)|\s*)$/.exec(line);
    if (m) props[m[1]] = parseValue(m[2] ?? "");
  }
  return props;
}

/** Text for a frontmatter value. Strings that could be read as something else are quoted. */
export function formatValue(v) {
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") return String(v);
  if (Array.isArray(v)) return `[${v.map((x) => formatValue(String(x))).join(", ")}]`;
  const s = String(v ?? "");
  if (s === "") return '""';
  if (/^(true|false)$/.test(s) || /^[\s[\]{}>|*&!%@`#,'"-]/.test(s) || /\s#|: |:$|\s$/.test(s) || /^\d{1,4}(?:-\d\d){0,2}$/.test(s) === false && /^[\d.+-]+$/.test(s)) {
    return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  }
  return s;
}

/**
 * @typedef {object} Card
 * @property {string} kind
 * @property {string} color
 * @property {boolean} pinned
 * @property {boolean} archived
 * @property {boolean} trashed
 * @property {string} page      id of the page it is on (empty = the first page)
 * @property {string[]} labels
 * @property {string} rank
 * @property {string} created
 * @property {string} title
 * @property {string} body       everything after the frontmatter
 * @property {object} props      all frontmatter values
 */
export function parseCard(text) {
  const { lines, body } = splitFile(text);
  const props = parseProps(lines);
  const labels = Array.isArray(props.labels) ? props.labels.map(String) : props.labels ? [String(props.labels)] : [];
  const kind = KINDS.includes(props.kind) ? props.kind : /^\s*- \[[ xX]\] /m.test(body) ? "list" : "note";
  return {
    kind,
    color: COLORS.includes(props.color) ? props.color : "plain",
    pinned: props.pinned === true,
    archived: props.archived === true,
    trashed: props.trashed === true,
    page: typeof props.page === "string" ? props.page : "",
    labels,
    rank: typeof props.rank === "string" ? props.rank : "",
    created: typeof props.created === "string" ? props.created : props.created ? String(props.created) : "",
    title: titleOf(body),
    body,
    props,
  };
}

/** The first line is the title, unless that line is a checkbox or a heading mark only. */
export function titleOf(body) {
  for (const raw of String(body || "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (CHECK.test(raw)) return "";
    return line.replace(/^#{1,6}\s+/, "").slice(0, 200);
  }
  return "";
}

/**
 * Sets (or with `undefined`/null removes) frontmatter keys and returns the new file text. Lines that are not
 * touched stay exactly as they were, so a Claude edit or a hand edit is never reformatted.
 */
export function setProps(text, changes) {
  const src = String(text ?? "");
  const { lines, body, hasFrontmatter } = splitFile(src);
  const out = [...lines];
  for (const [key, value] of Object.entries(changes || {})) {
    const at = out.findIndex((l) => new RegExp(`^${key}:(?:\\s|$)`).test(l));
    if (value === undefined || value === null) {
      if (at >= 0) {
        let end = at + 1;
        while (end < out.length && /^\s+\S|^\s*-\s/.test(out[end])) end++; // indented continuation of a block value
        out.splice(at, end - at);
      }
      continue;
    }
    const line = `${key}: ${formatValue(value)}`;
    if (at >= 0) {
      let end = at + 1;
      while (end < out.length && /^\s+\S|^\s*-\s/.test(out[end])) end++;
      out.splice(at, end - at, line);
    } else out.push(line);
  }
  const eol = src.includes("\r\n") ? "\r\n" : "\n";
  const head = `---${eol}${out.join(eol)}${eol}---${eol}`;
  return hasFrontmatter ? head + body : head + body;
}

/** Replaces the body, keeping the frontmatter lines exactly. */
export function setBody(text, newBody) {
  const src = String(text ?? "");
  const m = FM.exec(src);
  return (m ? m[0] : "") + String(newBody ?? "");
}

/** A brand-new card file. */
export function newCardText({ kind = "note", color = "plain", labels = [], rank = "", created = "", source = "", body = "", extra = {} } = {}) {
  const lines = ["type: keep-card", "keep: true", `kind: ${kind}`, `color: ${color}`, "pinned: false", "archived: false", `labels: ${formatValue(labels)}`];
  if (rank) lines.push(`rank: ${formatValue(rank)}`);
  if (created) lines.push(`created: ${created}`);
  if (source) lines.push(`source: ${source}`);
  for (const [k, v] of Object.entries(extra)) if (v !== undefined && v !== null && v !== "") lines.push(`${k}: ${formatValue(v)}`);
  return `---\n${lines.join("\n")}\n---\n${String(body).replace(/\s+$/, "")}\n`;
}

/** Checklist lines in a body: [{ line, indent, done, text }] (line is the index in the body's lines). */
export function checklistOf(body) {
  const out = [];
  String(body || "")
    .split(/\r?\n/)
    .forEach((raw, line) => {
      const m = CHECK.exec(raw);
      if (m) out.push({ line, indent: m[1].length, done: m[2] !== " ", text: m[3] });
    });
  return out;
}

/** Ticks or unticks the checkbox on body line `line`. Only that line changes. Returns null if it is not a checkbox. */
export function toggleItem(body, line, done, now = new Date()) {
  const rows = String(body ?? "").split(/(\r?\n)/); // keep the line endings
  const at = line * 2;
  const m = CHECK.exec(rows[at] ?? "");
  if (!m) return null;
  const text = done ? tickedText(m[3], now) : untickedText(m[3]);
  rows[at] = `${m[1]}- [${done ? "x" : " "}] ${text}`;
  return rows.join("");
}

/** Appends an unticked item after the last checkbox (or at the end). */
export function addItem(body, text) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (!clean) return body;
  const rows = String(body ?? "").replace(/\s+$/, "").split("\n");
  let last = -1;
  rows.forEach((r, i) => {
    if (CHECK.test(r)) last = i;
  });
  const item = `- [ ] ${clean}`;
  if (last < 0) rows.push("", item);
  else rows.splice(last + 1, 0, item);
  return `${rows.join("\n")}\n`;
}

/** Counts for a card's face: open items, done items. */
export function checklistCounts(body) {
  const items = checklistOf(body);
  const done = items.filter((i) => i.done).length;
  return { open: items.length - done, done, total: items.length };
}

/** Body lines for a card's face: title removed, markdown marks trimmed, empty lines dropped. */
export function faceLines(body, { max = 8 } = {}) {
  const rows = String(body || "").split(/\r?\n/);
  const out = [];
  let skippedTitle = false;
  for (const raw of rows) {
    const t = raw.trim();
    if (!t) continue;
    if (!skippedTitle) {
      skippedTitle = true;
      if (!CHECK.test(raw)) continue;
    }
    if (/^!?\[.*\]\(.*\)$|^!\[\[.*\]\]$/.test(t)) continue;
    const m = CHECK.exec(raw);
    if (m) out.push({ check: true, done: m[2] !== " ", text: m[3].replace(/\s*[✅📅⏳]\s*\d{4}-\d\d-\d\d/gu, "").trim() });
    else out.push({ check: false, text: t.replace(/^#{1,6}\s+/, "").replace(/^[-*]\s+/, "") });
    if (out.length >= max * 4) break;
  }
  return out;
}

/** Changes the text of one checklist line (keeps the box state and any trailing day). Only that line changes. */
export function setItemText(body, line, text) {
  const rows = String(body ?? "").split(/(\r?\n)/);
  const at = line * 2;
  const m = CHECK.exec(rows[at] ?? "");
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!m || !clean) return null;
  rows[at] = `${m[1]}- [${m[2]}] ${clean}`;
  return rows.join("");
}

/** Sets the title: the first line when it is plain text, otherwise a new first line above the checklist. */
export function setTitle(body, title) {
  const clean = String(title ?? "").replace(/\s+/g, " ").trim();
  const rows = String(body ?? "").split("\n");
  const first = rows.findIndex((r) => r.trim());
  const hasTitle = first >= 0 && !CHECK.test(rows[first]);
  if (hasTitle) {
    if (clean) rows[first] = clean;
    else rows.splice(first, 1);
  } else if (clean) rows.splice(Math.max(0, first), 0, clean, "");
  return rows.join("\n");
}

/** The body without its title line (the words under the title). A body that starts with a checkbox has no title line. */
export function restOf(body) {
  const rows = String(body ?? "").split("\n");
  const first = rows.findIndex((r) => r.trim());
  if (first < 0 || CHECK.test(rows[first])) return String(body ?? "").replace(/^\n+/, "");
  return rows.slice(first + 1).join("\n").replace(/^\n+/, "");
}

/** Replaces the words under the title, keeping the title line exactly as it was. */
export function setRest(body, rest) {
  const rows = String(body ?? "").split("\n");
  const first = rows.findIndex((r) => r.trim());
  const clean = String(rest ?? "");
  if (first < 0 || CHECK.test(rows[first])) return clean;
  const head = rows.slice(0, first + 1).join("\n");
  return clean.trim() ? `${head}\n\n${clean.replace(/^\n+/, "")}` : `${head}\n`;
}

/** A checklist's lines from plain text, one item per non-empty line (a leading "- " or "- [ ] " is dropped). */
export function listFromText(text) {
  return String(text || "")
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:[-*]\s+(?:\[[ xX]\]\s+)?)?/, "").trim())
    .filter(Boolean)
    .map((l) => `- [ ] ${l}`)
    .join("\n");
}
