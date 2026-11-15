/**
 * Split one ATX heading section into a parent stub link plus a child note body (pure; no I/O).
 */

import { noteFilenameStem } from "../home/newNote.js";

const ATX = /^( {0,3})(#{1,6})\s+(.*?)\s*#*\s*$/;

/**
 * @param {string} text
 * @param {number} headingOffset  Character index at the start of the heading line
 * @returns {{
 *   before: string,
 *   linkLine: string,
 *   sectionBody: string,
 *   title: string,
 *   suggestedStem: string,
 * } | null}
 */
export function splitHeadingNote(text, headingOffset) {
  const source = String(text || "");
  const offset = Math.max(0, Number(headingOffset) || 0);
  const lineStart = offset === 0 ? 0 : source.lastIndexOf("\n", offset - 1) + 1;

  const lines = source.split("\n");
  let at = 0;
  let line = 0;
  for (; line < lines.length; line++) {
    if (at === lineStart) break;
    at += lines[line].length + 1;
  }
  if (line >= lines.length) return null;

  let fence = false;
  for (let i = 0; i < line; i++) {
    if (/^(```|~~~)/.test(lines[i])) fence = !fence;
  }

  const headingLine = lines[line];
  const h = !fence && ATX.exec(headingLine);
  if (!h) return null;
  const level = h[2].length;
  const title = h[3];
  const linkLine = `[[${title}]]`;

  let inner = fence;
  let end = line + 1;
  for (; end < lines.length; end++) {
    if (/^(```|~~~)/.test(lines[end])) inner = !inner;
    const next = !inner && ATX.exec(lines[end]);
    if (next && next[2].length <= level) break;
  }

  let sectionStart = lineStart;
  let sectionEnd = 0;
  at = 0;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (i === line) sectionStart = at;
    if (i === end) {
      sectionEnd = at;
      break;
    }
    at += raw.length + 1;
  }
  if (end >= lines.length) sectionEnd = source.length;

  const sectionBody = source.slice(sectionStart, sectionEnd);
  const tail = source.slice(sectionEnd);
  const head = source.slice(0, lineStart);
  const before = head + linkLine + (tail.length ? `\n${tail}` : "");

  return {
    before,
    linkLine,
    sectionBody,
    title,
    suggestedStem: noteFilenameStem(title),
  };
}