/**
 * Instant (no-AI) labels for vault chunks. Study Phase 1 / S5.
 */

const KIND_CUES = [
  { kind: "definition", re: /\b(is defined as|means that|refers to|definition:)\b/i },
  { kind: "comparison", re: /\b(vs\.?|versus|compared (to|with)|differ(s|ence)|look[- ]alike|confused with)\b/i },
  { kind: "management", re: /\b(first[- ]line|next (best )?step|treat(ment|ed)|manage(ment)?|dose|therapy)\b/i },
  { kind: "presentation", re: /\b(presents? with|symptoms?|signs?|classic(ally)?|patient (with|who))\b/i },
  { kind: "mechanism", re: /\b(mechanism|pathway|inhibits?|stimulates?|binds? to|receptor|enzyme)\b/i },
  { kind: "rule", re: /\b(always|never|must|rule:|high[- ]yield|on exam|remember)\b/i },
  { kind: "background", re: /\b(histor(y|ically)|named after|etymolog|in 1\d{3}|references?)\b/i },
  { kind: "admin", re: /\b(copyright|all rights|table of contents|page \d+|syllabus)\b/i },
];

const OBJECTIVE_RE = /^(learning\s+objectives?|objectives?|goals?)\b/i;
const TERM_RE = /\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,3}|[A-Z]{2,}(?:-[A-Z]+)?)\b/g;

function kindOf(text) {
  for (const { kind, re } of KIND_CUES) {
    if (re.test(text)) return kind;
  }
  if (/^\*\*[^*]{2,40}\*\*\s*:/.test(text) || /^[A-Z][^.]{2,40}:\s/.test(text)) return "definition";
  return "mechanism";
}

function highYieldScore(text, { heading = null, isObjective = false } = {}) {
  let score = 0.35;
  if (isObjective) score += 0.25;
  if (heading && /\b(must know|high[- ]yield|tier\s*1|key|summary)\b/i.test(heading)) score += 0.2;
  if (/\b(high[- ]yield|must know|on exam|!!!|tier\s*1|learn:)\b/i.test(text)) score += 0.2;
  if (/\*\*[^*]+\*\*/.test(text)) score += 0.05;
  if (/\b(histor(y|ically)|copyright|references?)\b/i.test(text)) score -= 0.25;
  if (kindOf(text) === "admin" || kindOf(text) === "background") score -= 0.15;
  return Math.max(0, Math.min(1, Math.round(score * 100) / 100));
}

function keyTerms(text, limit = 8) {
  const seen = new Set();
  const out = [];
  const s = String(text || "");
  let m;
  TERM_RE.lastIndex = 0;
  while ((m = TERM_RE.exec(s)) && out.length < limit) {
    const t = m[1];
    if (t.length < 3 || seen.has(t.toLowerCase())) continue;
    // Skip common sentence starters.
    if (/^(The|This|That|These|Those|When|With|From|Into|Over|Under|After|Before)$/.test(t)) continue;
    seen.add(t.toLowerCase());
    out.push(t);
  }
  return out;
}

/** Label one chunk in place (returns a new object). */
export function labelChunk(chunk, { objectives = [] } = {}) {
  const text = String(chunk.text || "");
  const heading = chunk.heading || null;
  const isObjective = Boolean(heading && OBJECTIVE_RE.test(heading)) || OBJECTIVE_RE.test(text.slice(0, 80));
  const kind = kindOf(text);
  const high_yield = highYieldScore(text, { heading, isObjective });
  const key_terms = keyTerms(text);
  const objectiveHit = objectives.find((o) => text.toLowerCase().includes(String(o).toLowerCase().slice(0, 40)));
  return {
    ...chunk,
    kind,
    high_yield,
    key_terms,
    objectives: isObjective ? [heading || text.slice(0, 120)] : objectiveHit ? [objectiveHit] : [],
    domain: null,
  };
}

/** Objectives from the first two pages' chunks (PDF) or early headings. */
export function extractObjectives(chunks) {
  const out = [];
  for (const c of chunks) {
    if (c.page > 2 && c.source !== "md") continue;
    if (c.heading && OBJECTIVE_RE.test(c.heading)) {
      for (const line of String(c.text).split(/\n+/)) {
        const t = line.replace(/^[-*•\d.)\s]+/, "").trim();
        if (t.length > 12 && t.length < 200) out.push(t);
      }
    }
  }
  return out.slice(0, 40);
}

/** Label every chunk; attach lookalike stubs by shared key terms (same path skipped). */
export function labelChunks(chunks) {
  const objectives = extractObjectives(chunks);
  const labeled = chunks.map((c) => labelChunk(c, { objectives }));
  const byTerm = new Map();
  for (const c of labeled) {
    for (const t of c.key_terms || []) {
      const k = t.toLowerCase();
      if (!byTerm.has(k)) byTerm.set(k, []);
      byTerm.get(k).push(c.id);
    }
  }
  return labeled.map((c) => {
    const lookalike = [];
    const related = [];
    for (const t of c.key_terms || []) {
      for (const id of byTerm.get(t.toLowerCase()) || []) {
        if (id === c.id) continue;
        const other = labeled.find((x) => x.id === id);
        if (!other) continue;
        if (other.path === c.path) {
          if (related.length < 4) related.push(id);
        } else if (lookalike.length < 4 && other.kind === c.kind) {
          lookalike.push(id);
        } else if (related.length < 4) {
          related.push(id);
        }
      }
    }
    return { ...c, related: [...new Set(related)], lookalike: [...new Set(lookalike)] };
  });
}
