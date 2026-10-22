/**
 * Study map (pure functions, no DOM): splits a recording into the sections of the material it
 * followed, so the notes get headings that match the slides instead of whatever a model invents.
 *
 * Sections come from the PDF's bookmarks when it has them, else from slide titles (the first
 * heading-like line of each page, consecutive pages with the same title merged), else one per
 * page. Without a PDF they come from the anchored note's own headings, else 10-minute blocks.
 * Transcript entries are routed by what was on screen when they were said; talk on pages outside
 * any section, or on sections shown for under 20 s, goes to "Also discussed".
 */
import { formatClock, pdfLink } from "./transcriptDoc.js";
import { STOPWORDS } from "./aiText.js";

export const ALSO_DISCUSSED = "Also discussed";
const SLIDE_TEXT_MAX = 2400;
const MIN_DWELL_SEC = 20;
const BLOCK_SEC = 600;

const JUNK_TITLE = [
  /^(page|slide)\s*\d+(\s*(of|\/)\s*\d+)?$/i,
  /^\d+(\s*\/\s*\d+)?$/,
  /^(©|copyright|\(c\))/i,
  /^https?:\/\//i,
  /^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$/,
  /^(learning )?objectives?:?$/i,
];

/** The first heading-like line of a page's text, or "" (page numbers, dates, URLs skipped). */
export function slideTitle(text) {
  for (const raw of String(text || "").split("\n").slice(0, 6)) {
    const line = raw.replace(/\s+/g, " ").trim().replace(/[:.]$/, "");
    if (line.length < 3 || line.length > 90) continue;
    if (JUNK_TITLE.some((re) => re.test(line))) continue;
    if ((line.match(/[A-Za-z]/g) || []).length < 3) continue;
    return line;
  }
  return "";
}

function titleKey(t) {
  return String(t || "")
    .toLowerCase()
    .replace(/\(?(cont(inued|'d|\.)?|\d+\s*of\s*\d+)\)?$/i, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Sections from bookmarks `[{ title, page, depth }]` (pages already resolved). Uses the shallowest
 * level with at least two entries, so a single "Lecture 4" root bookmark doesn't swallow the rest.
 */
export function outlineSections(flat, pageCount) {
  const items = (flat || []).filter((b) => b && Number(b.page) >= 1 && String(b.title || "").trim());
  if (!items.length) return [];
  const depths = [...new Set(items.map((b) => Number(b.depth) || 0))].sort((a, b) => a - b);
  const depth = depths.find((d) => items.filter((b) => (Number(b.depth) || 0) === d).length >= 2);
  if (depth === undefined) return [];
  const level = items
    .filter((b) => (Number(b.depth) || 0) === depth)
    .map((b) => ({ title: String(b.title).trim(), from: Number(b.page) }))
    .sort((a, b) => a.from - b.from);
  const out = [];
  for (const s of level) {
    const last = out[out.length - 1];
    if (last && last.from === s.from) continue;
    out.push(s);
  }
  const end = Math.max(Number(pageCount) || 0, out[out.length - 1]?.from || 0);
  return out.map((s, i) => ({ ...s, to: Math.max(s.from, (out[i + 1]?.from || end + 1) - 1) }));
}

/** Sections from slide titles; null when fewer than 30% of pages have one (not a slide deck). */
export function titleSections(pages) {
  const list = (pages || []).filter((p) => Number(p?.page) >= 1).sort((a, b) => a.page - b.page);
  if (!list.length) return null;
  const titled = list.map((p) => ({ page: p.page, title: slideTitle(p.text) }));
  if (titled.filter((p) => p.title).length < Math.max(2, list.length * 0.3)) return null;
  const out = [];
  for (const p of titled) {
    const last = out[out.length - 1];
    if (last && (!p.title || titleKey(p.title) === titleKey(last.title))) last.to = p.page;
    else out.push({ title: p.title || `Page ${p.page}`, from: p.page, to: p.page });
  }
  return out;
}

export function pageSections(pageCount) {
  return Array.from({ length: Math.max(0, Number(pageCount) || 0) }, (_, i) => ({ title: `Page ${i + 1}`, from: i + 1, to: i + 1 }));
}

/**
 * @param {{ outline?: { title: string, page: number, depth?: number }[], pages?: { page: number, text: string }[], pageCount?: number }} input
 * @returns {{ source: "outline"|"titles"|"pages"|"none", sections: { title: string, from: number, to: number }[] }}
 */
export function buildSections({ outline = [], pages = [], pageCount = 0 } = {}) {
  const count = Number(pageCount) || pages.length;
  const fromOutline = outlineSections(outline, count);
  if (fromOutline.length >= 2) return { source: "outline", sections: fromOutline };
  const fromTitles = titleSections(pages);
  if (fromTitles?.length) return { source: "titles", sections: fromTitles };
  if (count) return { source: "pages", sections: pageSections(count) };
  return { source: "none", sections: [] };
}

export function sectionIndexForPage(sections, page) {
  const p = Number(page) || 0;
  if (!p) return -1;
  return sections.findIndex((s) => p >= s.from && p <= s.to);
}

/** Seconds each section was on screen, from the page timeline `[{ t, page }]` up to `endSec`. */
export function dwellBySection(timeline, sections, endSec) {
  const dwell = new Array(sections.length).fill(0);
  const tl = (timeline || []).filter((x) => x && Number.isFinite(Number(x.t)));
  for (let i = 0; i < tl.length; i++) {
    const idx = sectionIndexForPage(sections, tl[i].page);
    if (idx < 0) continue;
    const until = i + 1 < tl.length ? Number(tl[i + 1].t) : Math.max(Number(endSec) || 0, Number(tl[i].t));
    dwell[idx] += Math.max(0, until - Number(tl[i].t));
  }
  return dwell;
}

function pageAt(timeline, t) {
  let page = 0;
  for (const s of timeline || []) {
    if (Number(s.t) > t) break;
    page = Number(s.page) || 0;
  }
  return page;
}

function slideTextFor(pages, from, to) {
  let text = "";
  for (const p of pages || []) {
    if (p.page < from || p.page > to) continue;
    const t = String(p.text || "").trim();
    if (t) text += `${text ? "\n\n" : ""}[Page ${p.page}]\n${t}`;
    if (text.length >= SLIDE_TEXT_MAX) break;
  }
  return text.slice(0, SLIDE_TEXT_MAX);
}

function makeSection(base, pages) {
  return {
    title: base.title,
    pages: base.from ? [base.from, base.to] : null,
    slideText: base.from ? slideTextFor(pages, base.from, base.to) : "",
    entries: [],
    typedLines: [],
    start: Infinity,
  };
}

/**
 * Transcript entries `{ t0, text, page? }` grouped into the sections that were on screen, in the
 * order the lecture first reached them (revisits merged). Short visits (< 20 s, or under a quarter
 * of a recording shorter than that allows) and pages outside every section go to "Also discussed", last.
 */
export function routeEntries(entries, timeline, sections, { pages = [], endSec = 0, minDwellSec = MIN_DWELL_SEC } = {}) {
  const lastT = (entries || []).reduce((m, e) => Math.max(m, Number(e.t0) || 0), 0);
  const dwell = dwellBySection(timeline, sections, endSec || lastT + 30);
  const minDwell = Math.min(minDwellSec, 0.25 * dwell.reduce((a, b) => a + b, 0));
  const out = new Map();
  let also = null;
  for (const e of entries || []) {
    const page = Number(e.page) || pageAt(timeline, Number(e.t0) || 0);
    const idx = sectionIndexForPage(sections, page);
    let target;
    if (idx < 0 || dwell[idx] < minDwell || !dwell[idx]) target = also ||= makeSection({ title: ALSO_DISCUSSED }, pages);
    else {
      if (!out.has(idx)) out.set(idx, makeSection(sections[idx], pages));
      target = out.get(idx);
    }
    target.entries.push(e);
    target.start = Math.min(target.start, Number(e.t0) || 0);
  }
  const list = [...out.values()].sort((a, b) => a.start - b.start);
  if (also) list.push(also);
  return list;
}

/** The anchored note's own headings (from the typed-notes timeline), each with its lines. */
export function noteHeadings(typed) {
  const out = [];
  let current = null;
  for (const line of typed || []) {
    if (line.heading && /^##?\s/.test(line.text)) {
      current = { title: line.text.replace(/^#+\s*/, "").trim(), t: line.t, pre: line.pre, lines: [] };
      out.push(current);
    } else if (current) current.lines.push(line);
  }
  return out.filter((h) => h.title);
}

function words(text) {
  return new Set(
    String(text || "")
      .toLowerCase()
      .match(/[a-z][a-z0-9'-]{2,}/g)
      ?.filter((w) => !STOPWORDS.has(w)) || [],
  );
}

/**
 * Entries routed to the note's headings. Headings typed during the recording split it by time;
 * an agenda written beforehand is matched by shared words, a miss staying with the previous topic.
 */
export function routeByHeadings(entries, headings) {
  const secs = headings.map((h) => ({ title: h.title, pages: null, slideText: "", entries: [], typedLines: [], start: Infinity, h }));
  if (!secs.length) return [];
  const timed = headings.every((h) => !h.pre) || headings.filter((h) => !h.pre).length >= 2;
  const vocab = secs.map((s) => words(`${s.title} ${s.h.lines.map((l) => l.text).join(" ")}`));
  let prev = 0;
  for (const e of entries || []) {
    let idx = prev;
    if (timed) {
      const t = Number(e.t0) || 0;
      idx = 0;
      secs.forEach((s, i) => {
        if (!s.h.pre && s.h.t <= t + 5) idx = i;
      });
    } else {
      const w = words(e.text);
      let best = 0;
      vocab.forEach((v, i) => {
        let n = 0;
        for (const x of w) if (v.has(x)) n += 1;
        if (n > best) {
          best = n;
          idx = i;
        }
      });
    }
    prev = idx;
    secs[idx].entries.push(e);
    secs[idx].start = Math.min(secs[idx].start, Number(e.t0) || 0);
  }
  return secs.map(({ h, ...s }) => s);
}

/** Fixed time blocks ("0:00–10:00"), for recordings with nothing to follow. */
export function timeBlocks(entries, blockSec = BLOCK_SEC) {
  const out = new Map();
  for (const e of entries || []) {
    const i = Math.floor((Number(e.t0) || 0) / blockSec);
    if (!out.has(i)) out.set(i, { title: `${formatClock(i * blockSec)}–${formatClock((i + 1) * blockSec)}`, pages: null, slideText: "", entries: [], typedLines: [], start: i * blockSec });
    out.get(i).entries.push(e);
  }
  return [...out.values()].sort((a, b) => a.start - b.start);
}

/**
 * The user's typed lines attached to sections: lines written during the recording go to the
 * section being talked about when they appeared; lines written before it (or that fit nowhere)
 * go to the section sharing the most words, else the first. Their order is kept.
 */
export function attachTypedLines(sections, typed) {
  if (!sections.length) return sections;
  const spans = sections.map((s) => {
    const ts = s.entries.map((e) => Number(e.t0) || 0);
    return ts.length ? [Math.min(...ts), Math.max(...ts) + 45] : [Infinity, -Infinity];
  });
  const vocab = sections.map((s) => words(`${s.title} ${s.slideText} ${s.entries.map((e) => e.text).join(" ")}`));
  let lastIdx = 0;
  for (const line of typed || []) {
    let idx = -1;
    if (!line.pre) {
      const t = Number(line.t) || 0;
      spans.forEach(([a, b], i) => {
        if (idx < 0 && t >= a - 30 && t <= b) idx = i;
      });
    }
    if (idx < 0) {
      const w = words(line.text);
      let best = 0;
      vocab.forEach((v, i) => {
        let n = 0;
        for (const x of w) if (v.has(x)) n += 1;
        if (n > best) {
          best = n;
          idx = i;
        }
      });
    }
    if (idx < 0) idx = lastIdx;
    lastIdx = idx;
    sections[idx].typedLines.push(line);
  }
  return sections;
}

/**
 * The whole map for a finished recording.
 * @param {{ entries: object[], timeline?: { t: number, page: number }[], outline?: object[], pages?: object[],
 *   pageCount?: number, typed?: object[], endSec?: number, preferNote?: boolean }} input
 * preferNote: Enhance with a note that has its own headings; they win over the PDF's sections.
 * @returns {{ source: string, sections: object[] }}
 */
export function buildStudyMap({ entries = [], timeline = [], outline = [], pages = [], pageCount = 0, typed = [], endSec = 0, preferNote = false } = {}) {
  const headings = noteHeadings(typed);
  let source;
  let sections;
  if (preferNote && headings.length >= 2) {
    source = "note";
    sections = routeByHeadings(entries, headings);
  } else {
    const built = buildSections({ outline, pages, pageCount });
    if (built.sections.length) {
      source = built.source;
      sections = routeEntries(entries, timeline, built.sections, { pages, endSec });
    } else if (headings.length >= 2) {
      source = "note";
      sections = routeByHeadings(entries, headings);
    } else {
      source = "time";
      sections = timeBlocks(entries);
    }
  }
  if (source === "note") {
    // Typed lines stay under their own heading; ones above the first heading open the first section.
    const firstHeading = typed.findIndex((l) => /^##?\s/.test(l.text));
    sections.forEach((s, i) => {
      s.typedLines = [...(i === 0 ? typed.slice(0, Math.max(0, firstHeading)) : []), ...headings[i].lines];
    });
    // Sections of the note keep their place even when nothing was said there (Enhance keeps every typed line).
    return { source, sections: sections.filter((s) => s.entries.length || s.typedLines.length) };
  }
  sections = sections.filter((s) => s.entries.length);
  attachTypedLines(sections, typed);
  return { source, sections };
}

/** "## Adrenal cortex ([[L4.pdf#page=12|pp. 12-14]])", written by code so it matches the material. */
export function sectionHeading(section, pdfName = "") {
  let title = String(section.title || "").replace(/^#+\s*/, "").trim() || "Section";
  // A bare "## Notes" or "## Transcript" would be read as the file's own sections.
  if (/^(notes|transcript)$/i.test(title)) title = `${title} (section)`;
  if (!section.pages || !pdfName) return `## ${title}`;
  const [from, to] = section.pages;
  const label = from === to ? `p. ${from}` : `pp. ${from}-${to}`;
  return `## ${title} (${pdfLink(pdfName, from, label)})`;
}
