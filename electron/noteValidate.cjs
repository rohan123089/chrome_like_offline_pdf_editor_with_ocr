/**
 * Checks on one note's text, for the md_validate tool: Mermaid blocks that are likely broken, and question sets
 * that Study mode would parse badly. Pure (no Electron, no disk), so it is unit-tested in plain Node.
 * The Mermaid check is a fast structural scan, not Mermaid's own parser: it catches the usual slips
 * (unknown diagram type, unclosed `subgraph`, unbalanced brackets or quotes) and says so.
 */
const { parseSet, splitFrontmatter } = require("./practiceCore.cjs");

const DIAGRAMS = ["flowchart", "graph", "sequenceDiagram", "classDiagram", "stateDiagram", "stateDiagram-v2", "erDiagram", "journey", "gantt", "pie", "quadrantChart", "requirementDiagram", "gitGraph", "mindmap", "timeline", "sankey-beta", "xychart-beta", "block-beta", "packet-beta", "architecture-beta", "kanban", "C4Context"];

/** Fenced ```mermaid blocks with the 1-based line of the opening fence. */
function mermaidBlocks(text) {
  const lines = String(text).split(/\r?\n/);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*(```|~~~)\s*mermaid\b/i.test(lines[i])) continue;
    const fence = /^\s*(```|~~~)/.exec(lines[i])[1];
    const body = []; let j = i + 1;
    while (j < lines.length && !lines[j].trim().startsWith(fence)) body.push(lines[j++]);
    out.push({ line: i + 1, body, closed: j < lines.length });
    i = j;
  }
  return out;
}

function checkMermaid(block) {
  const problems = [];
  const at = (offset, msg) => problems.push({ line: block.line + 1 + offset, message: msg });
  if (!block.closed) problems.push({ line: block.line, message: "the mermaid block is never closed (missing closing ```)" });
  const meaningful = block.body.map((l, i) => ({ l, i })).filter((x) => x.l.trim() && !x.l.trim().startsWith("%%") && !/^\s*---\s*$/.test(x.l));
  // a YAML front matter header (--- ... ---) before the diagram type is allowed
  let start = 0;
  if (block.body[0] && /^\s*---\s*$/.test(block.body[0])) { const e = block.body.findIndex((l, i) => i > 0 && /^\s*---\s*$/.test(l)); if (e > 0) start = e + 1; }
  const body = meaningful.filter((x) => x.i >= start);
  if (!body.length) { problems.push({ line: block.line, message: "the mermaid block is empty" }); return problems; }
  const first = body[0].l.trim();
  const kind = DIAGRAMS.find((d) => first === d || first.startsWith(d + " ") || first.startsWith(d + "\t"));
  if (!kind) at(body[0].i, `first line "${first.slice(0, 40)}" is not a known diagram type`);
  let depth = 0;
  for (const { l, i } of body) {
    const t = l.trim();
    if (/^subgraph\b/.test(t)) depth++;
    else if (/^end\b/.test(t) && (kind === "flowchart" || kind === "graph")) { depth--; if (depth < 0) { at(i, "`end` with no matching `subgraph`"); depth = 0; } }
    if (kind === "flowchart" || kind === "graph") {
      const noStr = t.replace(/"[^"]*"/g, '""');
      if ((t.match(/"/g) || []).length % 2) at(i, "unclosed double quote");
      for (const [o, c, name] of [["[", "]", "[ ]"], ["(", ")", "( )"], ["{", "}", "{ }"]]) {
        const a = noStr.split(o).length - 1, b = noStr.split(c).length - 1;
        if (a !== b) { at(i, `unbalanced ${name} (a label with brackets or parentheses inside needs "quotes")`); break; }
      }
    }
  }
  if (depth > 0) problems.push({ line: block.line, message: `${depth} \`subgraph\` block(s) never closed with \`end\`` });
  return problems;
}

const LOOKS_LIKE_SET = /^##\s+Questions?\b|^###\s+Question\s+\d+\s*$|^\*\*Correct:\s*[A-F]\*\*/im;

/** Problems Study mode would hit: no answer key, answers and questions out of step, odd letters, one letter overused. */
function checkQuestionSet(text) {
  if (!LOOKS_LIKE_SET.test(text)) return null;
  const problems = [];
  const set = parseSet(text);
  const qs = set.questions;
  if (!qs.length) { problems.push({ message: "looks like a question set but no answer key could be read, so Study mode would show no questions" }); return { questions: 0, problems }; }
  const noStem = qs.filter((q) => !q.stem).map((q) => q.n);
  if (noStem.length) problems.push({ message: `${noStem.length} answer(s) have no matching question text: ${noStem.slice(0, 8).join(", ")}${noStem.length > 8 ? "…" : ""}` });
  if (set.stemCount && set.stemCount !== qs.length) problems.push({ message: `${set.stemCount} questions but ${qs.length} answers` });
  const bad = qs.filter((q) => !/^[A-F]$/.test(q.letter || "")).map((q) => q.n);
  if (bad.length) problems.push({ message: `answer letter is not A-F for: ${bad.slice(0, 8).join(", ")}` });
  const dupes = qs.filter((q) => String(q.n).includes(".")).map((q) => String(q.n));
  if (dupes.length) problems.push({ message: `question number(s) used twice: ${dupes.slice(0, 8).join(", ")}` });
  const spread = {}; for (const q of qs) spread[q.letter] = (spread[q.letter] || 0) + 1;
  if (qs.length >= 8) { const top = Math.max(...Object.values(spread)); if (top / qs.length > 0.5) problems.push({ message: `one answer letter is correct for ${top} of ${qs.length} questions (${JSON.stringify(spread)})` }); }
  return { questions: qs.length, letterSpread: spread, problems };
}

/**
 * Structure checks. `requireHeadings`: headings the note must have (e.g. ["Picture it"]), case-insensitive.
 * `maxChars`: warn if the note is longer. Sourcing is advisory (it never makes a note "not ok"): a note that
 * names no source (a `source` front matter key or tag, a Source(s) heading, or a "Source:" line) is flagged so
 * "written from standard content" notes can be found.
 */
function checkStructure(t, { requireHeadings = [], maxChars = 0 } = {}) {
  const problems = [], advice = [];
  if (!/^---\r?\n/.test(t)) problems.push({ message: "no front matter (---) at the top" });
  const heads = [...t.matchAll(/^#{1,6}\s+(.+?)\s*#*\s*$/gm)].map((m) => m[1].toLowerCase());
  for (const h of requireHeadings) if (!heads.includes(String(h).trim().toLowerCase())) problems.push({ message: `missing the "${h}" section` });
  if (maxChars && t.length > maxChars) problems.push({ message: `note is ${t.length} characters, over the ${maxChars} limit` });
  const fm = splitFrontmatter(t).fm || {};
  const hasSource = Object.keys(fm).some((k) => /^sources?$/i.test(k)) || (Array.isArray(fm.tags) ? fm.tags : []).some((x) => /^source\b/i.test(String(x).replace(/^#/, "")))
    || heads.some((h) => /^sources?\b/.test(h)) || /^\s*\**sources?\**\s*:/im.test(t);
  if (!hasSource) advice.push({ message: "names no source (add a `source:` front matter key, a Sources heading, or a Source: line)" });
  return { problems, advice };
}

/** Everything md_validate reports for one note. */
function validateNote(text, opts = {}) {
  const t = String(text ?? "");
  const mer = mermaidBlocks(t);
  const mermaid = { blocks: mer.length, problems: mer.flatMap(checkMermaid) };
  const set = checkQuestionSet(t);
  const { problems: structure, advice } = checkStructure(t, opts);
  const problems = mermaid.problems.length + (set ? set.problems.length : 0) + structure.length;
  return { ok: problems === 0, problems, mermaid, ...(set ? { questionSet: set } : {}), structure, advice, hasFrontmatter: Object.keys(splitFrontmatter(t).fm || {}).length > 0 };
}

module.exports = { validateNote, mermaidBlocks, checkMermaid, checkQuestionSet };
