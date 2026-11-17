/**
 * Note types (`type:` in a note's properties): the list to pick from, finding the `type:` value
 * being typed, and setting a note's type, with its `type/<value>` tag kept in step (the vault's
 * convention: Graph view filters on tags). DOM-free so it can be tested in Node.
 */

/** Built-in types with a short line on what each is for. Vault types learned from notes are added. */
export const NOTE_TYPES = Object.freeze([
  { type: "note", hint: "A plain note" },
  { type: "class-note", hint: "Notes from one lecture or class" },
  { type: "topic-note", hint: "A topic that spans lectures" },
  { type: "class-readme", hint: "Hub page for a course" },
  { type: "practice-questions", hint: "Questions and answers to study from" },
  { type: "study-log", hint: "Study log for a lecture PDF" },
  { type: "moc", hint: "Map of content: links to related notes" },
  { type: "shared-aspect", hint: "Something several projects share" },
  { type: "project-note", hint: "Notes for a project" },
  { type: "plan", hint: "Goal, build order and open items" },
  { type: "daily", hint: "A day's note" },
  { type: "weekly-review", hint: "Weekly review" },
  { type: "session-log", hint: "What a work session did" },
  { type: "capture", hint: "Quick capture to file later" },
  { type: "binder", hint: "An index note whose links are chapters" },
  { type: "system", hint: "Instructions or settings for the vault" },
  { type: "document", hint: "A printable page (letter, handout)" },
  { type: "resume", hint: "A printable resume / CV" },
  { type: "bibliography", hint: "A printable list of references" },
]);

const TYPE_CHAR = /[a-z0-9/_-]/i;

/** End of a leading `---` properties block (index of its closing line), or -1. */
function frontmatterEnd(source) {
  if (!/^---[ \t]*\r?\n/.test(source)) return -1;
  const m = /\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(source.slice(3));
  return m ? m.index + 3 : -1;
}

/** When the caret is in the value of `type:` in the properties block: where it starts and what's typed. */
export function typeQueryAt(text, pos) {
  const source = String(text || "");
  if (!Number.isInteger(pos) || pos < 0 || pos > source.length) return null;
  const end = frontmatterEnd(source);
  if (end < 0 || pos > end || pos < 4) return null;
  const lineStart = source.lastIndexOf("\n", pos - 1) + 1;
  const line = source.slice(lineStart, pos);
  const m = /^type[ \t]*:[ \t]*(["']?)([a-z0-9/_-]*)$/i.exec(line);
  if (!m) return null;
  if (pos < source.length && TYPE_CHAR.test(source[pos])) return null;
  return { from: pos - m[2].length, query: m[2] };
}

/**
 * Types to offer: `known` (from your notes, with counts) plus the built-ins, best match first.
 * When the typed value already is a type, every type is offered (to switch), that one first.
 * @param {string} query
 * @param {{ type: string, count?: number }[]} known
 */
export function filterTypeSuggestions(query, known = []) {
  const q = String(query || "").toLowerCase();
  const counts = new Map();
  for (const k of known || []) {
    const t = String(k?.type || k || "").trim().toLowerCase();
    if (t) counts.set(t, (counts.get(t) || 0) + (Number(k?.count) || 1));
  }
  const all = [...new Set([...NOTE_TYPES.map((t) => t.type), ...counts.keys()])];
  const byUse = (a, b) => (counts.get(b) || 0) - (counts.get(a) || 0);
  if (!q || all.includes(q)) {
    const rest = all.filter((t) => t !== q).sort(byUse);
    return q ? [q, ...rest] : rest;
  }
  const prefix = all.filter((t) => t.startsWith(q)).sort(byUse);
  const inside = all.filter((t) => !t.startsWith(q) && t.includes(q)).sort(byUse);
  return [...prefix, ...inside];
}

/** The note's current `type:` value, or "". */
export function currentNoteType(text) {
  const src = String(text || "");
  const end = frontmatterEnd(src);
  if (end < 0) return "";
  const m = /^type[ \t]*:[ \t]*["']?([^"'\r\n]*)/im.exec(src.slice(0, end));
  return m ? m[1].trim() : "";
}

export function typeHint(type) {
  return NOTE_TYPES.find((t) => t.type === type)?.hint || "Used in your notes";
}

/**
 * Set a note's type. Adds a properties block or a `type:` line if missing, and keeps a
 * `type/<value>` tag in `tags:` (replacing an older `type/...` one, adding `tags:` if needed).
 * @returns {{ text: string, caret: number }} caret sits at the end of the type value.
 */
export function setNoteType(text, type) {
  const src = String(text || "");
  const value = String(type || "").trim();
  const nl = src.includes("\r\n") ? "\r\n" : "\n";
  let end = frontmatterEnd(src);
  let body;
  let lines;
  if (end < 0) {
    lines = [];
    body = src;
  } else {
    const inner = src.slice(src.indexOf("\n") + 1, end).replace(/\r$/, "");
    lines = inner ? inner.split(/\r?\n/) : [];
    // Everything after the closing "---" line.
    const closeEnd = src.indexOf("\n", end + 1);
    body = closeEnd < 0 ? "" : src.slice(closeEnd + 1);
  }
  // type:
  const typeIdx = lines.findIndex((l) => /^type[ \t]*:/i.test(l));
  if (typeIdx >= 0) lines[typeIdx] = `type: ${value}`;
  else lines.unshift(`type: ${value}`);
  // tags:
  const tag = value ? `type/${value}` : "";
  const tagsIdx = lines.findIndex((l) => /^tags[ \t]*:/i.test(l));
  if (tag && tagsIdx < 0) {
    lines.splice(lines.findIndex((l) => /^type[ \t]*:/i.test(l)) + 1, 0, `tags: [${tag}]`);
  } else if (tag) {
    const rest = lines[tagsIdx].replace(/^tags[ \t]*:[ \t]*/i, "");
    if (rest.trim()) {
      const items = rest.replace(/^\[|\]$/g, "").split(",").map((s) => s.trim()).filter((s) => s && !/^["']?type\//i.test(s));
      lines[tagsIdx] = `tags: [${[tag, ...items].join(", ")}]`;
    } else {
      // Block list under tags:
      let i = tagsIdx + 1;
      let indent = "  ";
      while (i < lines.length && /^[ \t]*-[ \t]/.test(lines[i])) {
        indent = /^([ \t]*)-/.exec(lines[i])[1];
        if (/^[ \t]*-[ \t]*["']?type\//i.test(lines[i])) lines.splice(i, 1);
        else i += 1;
      }
      lines.splice(tagsIdx + 1, 0, `${indent}- ${tag}`);
    }
  }
  const head = `---${nl}${lines.join(nl)}${nl}---${nl}`;
  const caretLine = lines.findIndex((l) => /^type[ \t]*:/i.test(l));
  let caret = 3 + nl.length;
  for (let i = 0; i < caretLine; i += 1) caret += lines[i].length + nl.length;
  caret += lines[caretLine].length;
  return { text: head + (end < 0 ? src : body), caret };
}
