/**
 * Matching shared by every Ctrl+F surface (PDF pages, rendered notes, the note editor).
 * Like Chrome: case-, accent- and whitespace-insensitive. The searchable text keeps a map from
 * each of its characters back to the piece (text item, DOM text node) and offset it came from.
 */

const MAX_MATCHES = 10000;
/** Soft hyphen and zero-width characters: invisible, so they never break a match. */
const IGNORABLE = /[\u00AD\u200B-\u200D\u2060\uFEFF]/;
const IGNORABLE_ALL = new RegExp(IGNORABLE.source, "g");
const HYPHENS = new Set(["-", "\u2010"]);
const LETTER = /\p{L}/u;
const LOWER = /\p{Ll}/u;

/**
 * Lowercase first, then NFKD and drop marks: the same result whether a string is folded
 * whole (the query) or one character at a time (the page text). NFKD also opens up
 * ligatures (ﬁ → fi) and full-width letters. Final sigma folds to σ because a lone
 * character never lowercases to ς.
 */
function fold(text) {
  return text.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/ς/g, "σ");
}

/** The query as the matcher sees it; "" means nothing to search for. */
export function foldQuery(query) {
  return fold(String(query || "").replace(IGNORABLE_ALL, "")).replace(/\s+/g, " ").trim();
}

function isBlank(ch) {
  return ch.charCodeAt(0) <= 32 || /\s/.test(ch);
}

function nextVisibleChar(pieces, from) {
  for (let p = from; p < pieces.length; p += 1) {
    for (const ch of pieces[p] || "") {
      if (!isBlank(ch) && !IGNORABLE.test(ch)) return ch;
    }
  }
  return "";
}

/** Index of a trailing "letter-" (optionally followed by one space) in the folded chars, or -1. */
function hyphenTail(chars) {
  let j = chars.length - 1;
  if (chars[j] === " ") j -= 1;
  return j >= 1 && HYPHENS.has(chars[j]) && LETTER.test(chars[j - 1]) ? j : -1;
}

/**
 * @param {string[]} pieces
 * @param {(index: number) => boolean} [breakAfter] true when piece i ends a line or block, so its
 *   last word doesn't run into the next piece's first word.
 * @returns {{ text: string, piece: Int32Array, offset: Int32Array }} text[i] came from
 *   pieces[piece[i]][offset[i]]; an offset equal to the piece length marks a synthetic break.
 */
export function buildSearchText(pieces, breakAfter = () => false) {
  const chars = [];
  const piece = [];
  const offset = [];
  let lastSpace = true;
  // Set after a line-end hyphen was dropped: swallow the line break so "exam-" ⏎ "ple" reads "example".
  let glue = false;
  for (let p = 0; p < pieces.length; p += 1) {
    const s = pieces[p] || "";
    for (let k = 0; k < s.length; k += 1) {
      const ch = s[k];
      const code = ch.charCodeAt(0);
      if (isBlank(ch)) {
        if (!lastSpace && !glue) {
          chars.push(" ");
          piece.push(p);
          offset.push(k);
          lastSpace = true;
        }
        continue;
      }
      if (code >= 128 && IGNORABLE.test(ch)) continue;
      const folded = code < 128 ? ch.toLowerCase() : fold(ch);
      for (const c of folded) {
        if (isBlank(c)) continue;
        chars.push(c);
        piece.push(p);
        offset.push(k);
      }
      if (folded) {
        lastSpace = false;
        glue = false;
      }
    }
    if (breakAfter(p) && !glue) {
      const j = hyphenTail(chars);
      if (j >= 0 && LOWER.test(nextVisibleChar(pieces, p + 1))) {
        chars.length = j;
        piece.length = j;
        offset.length = j;
        lastSpace = false;
        glue = true;
        continue;
      }
    }
    if (!lastSpace && !glue && breakAfter(p)) {
      chars.push(" ");
      piece.push(p);
      offset.push(s.length);
      lastSpace = true;
    }
  }
  return { text: chars.join(""), piece: Int32Array.from(piece), offset: Int32Array.from(offset) };
}

/** [start, end) pairs in search-text positions. `query` must already be folded. */
export function findMatches(search, query, limit = MAX_MATCHES) {
  const out = [];
  if (!query || !search?.text) return out;
  let from = 0;
  while (out.length < limit) {
    const at = search.text.indexOf(query, from);
    if (at < 0) break;
    out.push([at, at + query.length]);
    from = at + query.length;
  }
  return out;
}

/**
 * A match split per source piece: [{ piece, start, end }] with source offsets, end exclusive.
 * Spaces only join words, so they never start a segment (a synthetic break has no source char).
 */
export function matchSegments(search, start, end) {
  const segs = [];
  for (let i = start; i < end; i += 1) {
    if (search.text[i] === " ") continue;
    const p = search.piece[i];
    const k = search.offset[i];
    const last = segs[segs.length - 1];
    if (last && last.piece === p) {
      last.start = Math.min(last.start, k);
      last.end = Math.max(last.end, k + 1);
    } else {
      segs.push({ piece: p, start: k, end: k + 1 });
    }
  }
  return segs;
}

/** Source endpoints of a match: { startPiece, startOffset, endPiece, endOffset } (end exclusive). */
export function matchBounds(search, start, end) {
  const segs = matchSegments(search, start, end);
  const first = segs[0];
  const last = segs[segs.length - 1];
  return first
    ? { startPiece: first.piece, startOffset: first.start, endPiece: last.piece, endOffset: last.end }
    : null;
}

export { MAX_MATCHES };
