/**
 * Next / previous ATX heading in a note (Navigation-Plan A).
 *
 * Pure helpers: levels 1–3 only, skip fenced code, stop at ends with status.
 * Not wired into app.js — see `headingNavCommands.js` for palette + wire points.
 */

export const MAX_HEADING_LEVEL = 3;

const HEADING_RE = /^(#{1,3})\s+(.*?)\s*#*\s*$/;

/**
 * @typedef {object} NoteHeading
 * @property {number} level   1–3
 * @property {string} text    Heading title (trailing #s stripped by regex)
 * @property {number} offset  Char index of start of this heading line
 * @property {number} line    0-based line index
 */

/**
 * @typedef {object} HeadingNavOk
 * @property {true} ok
 * @property {NoteHeading} heading
 * @property {number} index
 * @property {number} total
 */

/**
 * @typedef {object} HeadingNavStop
 * @property {false} ok
 * @property {"at-start"|"at-end"|"empty"} reason
 * @property {string} message
 * @property {number} index
 * @property {number} total
 */

/** @typedef {HeadingNavOk|HeadingNavStop} HeadingNavResult */

/**
 * List ATX headings `#`–`###` outside fenced code blocks.
 * @param {string} text  Markdown with `\n` line endings
 * @returns {NoteHeading[]}
 */
export function listHeadings(text) {
  const lines = String(text || "").split("\n");
  const headings = [];
  let fence = false;
  let at = 0;
  for (let line = 0; line < lines.length; line++) {
    const raw = lines[line];
    if (/^(```|~~~)/.test(raw)) fence = !fence;
    if (!fence) {
      const h = HEADING_RE.exec(raw);
      if (h) {
        headings.push({
          level: h[1].length,
          text: h[2],
          offset: at,
          line,
        });
      }
    }
    at += raw.length + 1;
  }
  return headings;
}

/**
 * Index of the last heading whose `offset` is <= `caret`, or -1 if before the first.
 * @param {NoteHeading[]} headings
 * @param {number} caret
 * @returns {number}
 */
export function headingIndexAt(headings, caret) {
  const list = headings || [];
  const o = Math.max(0, Number(caret) || 0);
  let idx = -1;
  for (let i = 0; i < list.length; i++) {
    if (list[i].offset <= o) idx = i;
    else break;
  }
  return idx;
}

/**
 * @param {NoteHeading[]|string} headingsOrText
 * @returns {NoteHeading[]}
 */
function asHeadings(headingsOrText) {
  if (Array.isArray(headingsOrText)) return headingsOrText;
  return listHeadings(headingsOrText);
}

/**
 * @param {NoteHeading[]} headings
 * @param {"at-start"|"at-end"|"empty"} reason
 * @param {number} index
 * @returns {HeadingNavStop}
 */
function stopResult(headings, reason, index) {
  const total = headings.length;
  const messages = {
    "at-start": "Already at the first heading.",
    "at-end": "Already at the last heading.",
    empty: "No headings in this note.",
  };
  return {
    ok: false,
    reason,
    message: messages[reason],
    index,
    total,
  };
}

/**
 * First heading with offset strictly after `caret` (no wrap).
 * @param {NoteHeading[]|string} headingsOrText
 * @param {number} caret
 * @returns {HeadingNavResult}
 */
export function nextHeading(headingsOrText, caret) {
  const headings = asHeadings(headingsOrText);
  const total = headings.length;
  const o = Math.max(0, Number(caret) || 0);
  if (total === 0) return stopResult(headings, "empty", -1);

  const i = headings.findIndex((h) => h.offset > o);
  if (i < 0) {
    return stopResult(headings, "at-end", total - 1);
  }
  return { ok: true, heading: headings[i], index: i, total };
}

/**
 * Last heading with offset strictly before `caret` (no wrap).
 * @param {NoteHeading[]|string} headingsOrText
 * @param {number} caret
 * @returns {HeadingNavResult}
 */
export function prevHeading(headingsOrText, caret) {
  const headings = asHeadings(headingsOrText);
  const total = headings.length;
  const o = Math.max(0, Number(caret) || 0);
  if (total === 0) return stopResult(headings, "empty", -1);

  let i = -1;
  for (let j = 0; j < total; j++) {
    if (headings[j].offset < o) i = j;
    else break;
  }
  if (i < 0) {
    return stopResult(headings, "at-start", headingIndexAt(headings, o));
  }
  return { ok: true, heading: headings[i], index: i, total };
}