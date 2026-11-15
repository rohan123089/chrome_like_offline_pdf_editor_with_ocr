/**
 * Formatting commands for the note editor's toolbar and hotkeys, as pure functions:
 * (text, { from, to }) → { changes: [{ from, to, insert }], selection: { anchor, head } } or null.
 * Changes use positions in the original text (sorted, non-overlapping); the selection uses
 * positions in the result. Everything they write is plain Obsidian Markdown.
 */

/**
 * Old position → position after `changes` (inside a replaced span it lands after the insert).
 * assoc -1: text inserted right at `pos` goes after it (the end of a selection stays put).
 */
export function mapPos(changes, pos, assoc = 1) {
  let delta = 0;
  for (const c of changes) {
    if (pos < c.from || (pos === c.from && (c.to > c.from || assoc < 0))) break;
    if (pos <= c.to) return c.from + delta + c.insert.length;
    delta += c.insert.length - (c.to - c.from);
  }
  return pos + delta;
}

export function applyChanges(text, changes) {
  let out = "";
  let at = 0;
  for (const c of changes) {
    out += text.slice(at, c.from) + c.insert;
    at = c.to;
  }
  return out + text.slice(at);
}

function edit(changes, sel) {
  const real = changes.filter((c) => c.insert !== "" || c.to > c.from).sort((a, b) => a.from - b.from);
  if (!real.length) return null;
  return { changes: real, selection: { anchor: mapPos(real, sel.from), head: mapPos(real, sel.to, sel.to > sel.from ? -1 : 1) } };
}

/** Lines the selection touches: [{ from, to, text }]. */
export function linesIn(text, from, to) {
  const out = [];
  let start = text.lastIndexOf("\n", from - 1) + 1;
  for (;;) {
    let end = text.indexOf("\n", start);
    if (end < 0) end = text.length;
    out.push({ from: start, to: end, text: text.slice(start, end) });
    if (end >= to || end >= text.length) break;
    start = end + 1;
  }
  return out;
}

/** The Markdown block prefix of a line: indent, quote markers, list marker, task box. */
export function parsePrefix(line) {
  let i = 0;
  const indent = /^[ \t]*/.exec(line)[0];
  i += indent.length;
  const quote = /^(?:>[ \t]?)*/.exec(line.slice(i))[0];
  i += quote.length;
  const inner = quote ? /^[ \t]*/.exec(line.slice(i))[0] : "";
  i += inner.length;
  let bullet = "";
  let num = null;
  let delim = "";
  let task = null;
  let m = /^([-*+])(?:[ \t]+|$)/.exec(line.slice(i));
  if (m) {
    bullet = m[1];
    i += m[0].length;
  } else if ((m = /^(\d{1,9})([.)])(?:[ \t]+|$)/.exec(line.slice(i)))) {
    num = Number(m[1]);
    delim = m[2];
    i += m[0].length;
  }
  const listStart = indent.length + quote.length + inner.length;
  if (bullet || num != null) {
    const t = /^\[([ xX])\](?:[ \t]+|$)/.exec(line.slice(i));
    if (t) {
      task = t[1];
      i += t[0].length;
    }
  }
  return { indent, quote, inner, bullet, num, delim, task, listStart, prefixLen: i, rest: line.slice(i) };
}

function runLength(text, pos, dir, ch) {
  let n = 0;
  for (let i = dir < 0 ? pos - 1 : pos; i >= 0 && i < text.length && text[i] === ch; i += dir) n += 1;
  return n;
}

/** True when runs of `mark`'s character on both sides form that mark (telling * from **). */
function runsMatch(before, after, mark) {
  if (mark === "*") return (before === 1 || before === 3) && (after === 1 || after === 3);
  return before >= mark.length && after >= mark.length;
}

const WORD = /[\p{L}\p{N}_'’-]/u;

/** Bold (**), italic (*), strikethrough (~~), highlight (==), inline code (`): on, or off if it's already on. */
export function toggleWrap(text, sel, mark) {
  const L = mark.length;
  const ch = mark[0];
  let { from, to } = sel;
  if (from === to) {
    // Inside an existing run on this line (odd number of marks before the cursor): take it off.
    if (L >= 2 || mark === "`") {
      const line = linesIn(text, from, from)[0];
      const before = text.slice(line.from, from);
      const after = text.slice(from, line.to);
      const count = before.split(mark).length - 1;
      const open = before.lastIndexOf(mark);
      const close = after.indexOf(mark);
      if (count % 2 === 1 && close >= 0) {
        const a = line.from + open;
        const b = from + close;
        return edit([{ from: a, to: a + L, insert: "" }, { from: b, to: b + L, insert: "" }], sel);
      }
    }
    let a = from;
    let b = to;
    while (a > 0 && WORD.test(text[a - 1])) a -= 1;
    while (b < text.length && WORD.test(text[b])) b += 1;
    if (a === b) {
      return { changes: [{ from, to, insert: mark + mark }], selection: { anchor: from + L, head: from + L } };
    }
    return edit([{ from: a, to: a, insert: mark }, { from: b, to: b, insert: mark }], sel);
  }
  // Leave surrounding spaces outside the marks: "** word**" isn't bold in Markdown.
  while (from < to && /\s/.test(text[from])) from += 1;
  while (to > from && /\s/.test(text[to - 1])) to -= 1;
  if (from === to) return null;
  const inner = { from, to };
  if (runsMatch(runLength(text, from, -1, ch), runLength(text, to, 1, ch), mark)) {
    return edit([{ from: from - L, to: from, insert: "" }, { from: to, to: to + L, insert: "" }], inner);
  }
  const selected = text.slice(from, to);
  if (selected.length >= 2 * L && runsMatch(runLength(selected, 0, 1, ch), runLength(selected, selected.length, -1, ch), mark)) {
    const res = edit([{ from, to: from + L, insert: "" }, { from: to - L, to, insert: "" }], inner);
    return { ...res, selection: { anchor: from, head: to - 2 * L } };
  }
  const res = edit([{ from, to: from, insert: mark }, { from: to, to, insert: mark }], inner);
  return { ...res, selection: { anchor: from + L, head: to + L } };
}

/** Heading level 1–6 on the touched lines; 0 (or the level they already have) makes them paragraphs. */
export function setHeading(text, sel, level) {
  const lines = linesIn(text, sel.from, sel.to);
  const current = lines.map((l) => /^ {0,3}(#{1,6})(?:[ \t]+|$)/.exec(l.text));
  const want = level > 0 && current.every((m) => m && m[1].length === level) ? 0 : level;
  const prefix = want > 0 ? `${"#".repeat(want)} ` : "";
  return edit(
    lines.map((l, i) => ({ from: l.from, to: l.from + (current[i] ? current[i][0].length : 0), insert: prefix })),
    sel,
  );
}

function atxLevel(line) {
  const m = /^ {0,3}(#{1,6})(?:[ \t]+|$)/.exec(line);
  return m ? m[1].length : 0;
}

/** One `#` deeper on each selected line (paragraph → H1 … H5 → H6). */
export function promoteHeading(text, sel) {
  const lines = linesIn(text, sel.from, sel.to);
  const changes = [];
  for (const l of lines) {
    const level = atxLevel(l.text);
    const next = Math.min(6, level + 1);
    if (level >= 6) continue;
    const current = /^ {0,3}(#{1,6})(?:[ \t]+|$)/.exec(l.text);
    const prefixLen = current ? current[0].length : 0;
    changes.push({ from: l.from, to: l.from + prefixLen, insert: `${"#".repeat(next)} ` });
  }
  return edit(changes, sel);
}

/** One `#` shallower on each ATX heading line (H6 → H5 … H2 → H1). */
export function demoteHeading(text, sel) {
  const lines = linesIn(text, sel.from, sel.to);
  const changes = [];
  for (const l of lines) {
    const level = atxLevel(l.text);
    if (level <= 1) continue;
    const current = /^ {0,3}(#{1,6})(?:[ \t]+|$)/.exec(l.text);
    const next = level - 1;
    changes.push({ from: l.from, to: l.from + current[0].length, insert: `${"#".repeat(next)} ` });
  }
  return edit(changes, sel);
}

const HAS = {
  bullet: (p) => Boolean(p.bullet) && p.task == null,
  numbered: (p) => p.num != null && p.task == null,
  task: (p) => p.task != null,
  quote: (p) => Boolean(p.quote),
};

/** Bulleted / numbered / task list or quote on the touched lines; off when they all have it already. */
export function toggleList(text, sel, kind) {
  let lines = linesIn(text, sel.from, sel.to);
  if (lines.length > 1) lines = lines.filter((l) => l.text.trim());
  if (!lines.length) return null;
  const parsed = lines.map((l) => parsePrefix(l.text));
  const off = parsed.every(HAS[kind]);
  const changes = [];
  let n = 1;
  lines.forEach((l, i) => {
    const p = parsed[i];
    if (kind === "quote") {
      if (off) {
        changes.push({ from: l.from + p.indent.length, to: l.from + p.indent.length + p.quote.length, insert: "" });
      } else if (!p.quote) {
        changes.push({ from: l.from, to: l.from, insert: "> " });
      }
      return;
    }
    let marker = "";
    if (!off) {
      if (kind === "bullet") marker = "- ";
      else if (kind === "task") marker = `${p.bullet || "-"} [ ] `;
      else marker = `${n++}. `;
      if (kind === "task" && p.num != null) marker = `${p.num}${p.delim} [ ] `;
    }
    changes.push({ from: l.from + p.listStart, to: l.from + p.prefixLen, insert: marker });
  });
  return edit(changes, sel);
}

/** Ctrl+L: a line becomes a task; a task's box is ticked or unticked. */
export function toggleTask(text, sel) {
  const lines = linesIn(text, sel.from, sel.to);
  const changes = lines.map((l) => {
    const p = parsePrefix(l.text);
    if (p.task != null) {
      const at = l.from + l.text.indexOf("[", p.listStart) + 1;
      return { from: at, to: at + 1, insert: p.task === " " ? "x" : " " };
    }
    if (p.bullet || p.num != null) {
      const at = l.from + p.prefixLen;
      return { from: at, to: at, insert: "[ ] " };
    }
    return { from: l.from + p.listStart, to: l.from + p.listStart, insert: "- [ ] " };
  });
  return edit(changes, sel);
}

/** Ctrl+K: [selection](|), or [|](url) when the selection is a URL. */
export function insertLink(text, sel) {
  const selected = text.slice(sel.from, sel.to);
  if (/^(https?:\/\/|mailto:|www\.)\S+$/i.test(selected.trim())) {
    return { changes: [{ from: sel.from, to: sel.to, insert: `[](${selected.trim()})` }], selection: { anchor: sel.from + 1, head: sel.from + 1 } };
  }
  const insert = `[${selected}]()`;
  const caret = selected ? sel.from + insert.length - 1 : sel.from + 1;
  return { changes: [{ from: sel.from, to: sel.to, insert }], selection: { anchor: caret, head: caret } };
}

/** [[selection]], or [[|]] to type a note name. */
export function insertWikilink(text, sel) {
  const selected = text.slice(sel.from, sel.to);
  return {
    changes: [{ from: sel.from, to: sel.to, insert: `[[${selected}]]` }],
    selection: { anchor: sel.from + 2, head: sel.from + 2 + selected.length },
  };
}

/** Wraps the touched lines in a callout (> [!note]); on an empty line, starts one with the title selected. */
export function insertCallout(text, sel, kind = "note") {
  const lines = linesIn(text, sel.from, sel.to);
  if (lines.length === 1 && !lines[0].text.trim()) {
    const head = `> [!${kind}] `;
    const title = "Title";
    const insert = `${head}${title}\n> `;
    const at = lines[0].from;
    return { changes: [{ from: at, to: lines[0].to, insert }], selection: { anchor: at + head.length, head: at + head.length + title.length } };
  }
  const changes = lines.map((l, i) => ({ from: l.from, to: l.from, insert: i === 0 ? `> [!${kind}]\n> ` : "> " }));
  return edit(changes, sel);
}

/** Inline code, or a fenced block when the selection spans lines. */
export function toggleCode(text, sel) {
  const lines = linesIn(text, sel.from, sel.to);
  if (lines.length < 2) return toggleWrap(text, sel, "`");
  const first = lines[0];
  const last = lines[lines.length - 1];
  return edit([{ from: first.from, to: first.from, insert: "```\n" }, { from: last.to, to: last.to, insert: "\n```" }], sel);
}

/**
 * Enter inside a list item or quote: the next line gets the same marker (numbers count up, new
 * tasks start unticked). Enter on an empty item ends the list. Null when there's nothing to continue.
 */
export function continueMarkup(text, pos) {
  const line = linesIn(text, pos, pos)[0];
  const p = parsePrefix(line.text);
  if (!p.quote && !p.bullet && p.num == null) return null;
  if (pos < line.from + p.prefixLen) return null;
  if (!p.rest.trim() && pos === line.to) {
    const keep = p.bullet || p.num != null ? p.indent + p.quote + p.inner : p.indent + p.quote.replace(/>[ \t]?$/, "");
    return { changes: [{ from: line.from, to: line.to, insert: keep }], selection: { anchor: line.from + keep.length, head: line.from + keep.length } };
  }
  let marker = "";
  if (p.bullet) marker = `${p.bullet} `;
  else if (p.num != null) marker = `${p.num + 1}${p.delim} `;
  if (p.task != null) marker += "[ ] ";
  const insert = `\n${p.indent}${p.quote}${p.inner}${marker}`;
  return { changes: [{ from: pos, to: pos, insert }], selection: { anchor: pos + insert.length, head: pos + insert.length } };
}
