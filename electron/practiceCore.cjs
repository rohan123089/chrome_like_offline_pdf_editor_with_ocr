// Practice Map core: pure parsing/grouping rules (no file access, no AI). Kept in step with
// Medical School/Practice Map/pq-core.mjs, which the folder-app prototype still uses.
'use strict';
// Practice Map core: pure functions, no file access, no AI.
// Same code is meant to move into Kula's main process as the native indexer / "Tidy practice questions" command.

const DASH = '[\\u2014\\u2013-]';
const ANSWER_HEADERS = [
  { re: /^###\s+(\d+)([a-z])?\.\s+(?:Correct|Answer)(?:\s+answer)?:\s*([A-F])\b/, pick: m => ({ n: +m[1], suf: m[2] || '', letter: m[3] }) },
  { re: new RegExp('^###\\s+Answer\\s+(\\d+)\\s*' + DASH + '\\s*([A-F])\\b'), pick: m => ({ n: +m[1], suf: '', letter: m[2] }) },
  { re: new RegExp('^\\*\\*Q(\\d+)\\s*' + DASH + '\\s*Answer\\s+([A-F])\\.?\\*\\*'), pick: m => ({ n: +m[1], suf: '', letter: m[2] }) },
  { re: /^(\d+)\.\s+\*\*([A-F])\.?\*\*/, pick: m => ({ n: +m[1], suf: '', letter: m[2] }) },
];
const QUESTION_ITEMS = [
  /^\*\*Q(\d+)\.\*\*\s*(.*)$/,
  /^\*\*(\d+)\.\*\*\s*(.*)$/,
  /^\*\*(\d+)\.\s+(.+?)\*\*\s*$/,
  /^(\d+)\.\s+(.*)$/,
];
const SECTION_END = /^##\s+(Seen in|Broader topic|Related concepts|Cover more material|Calibration|Source|Change log)\b/i;

function splitFrontmatter(text) {
  const t = text.replace(/\r\n/g, '\n');
  if (!t.startsWith('---\n')) return { fm: {}, body: t };
  const end = t.indexOf('\n---', 4);
  if (end < 0) return { fm: {}, body: t };
  const fm = {};
  for (const line of t.slice(4, end).split('\n')) {
    const m = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if (v.startsWith('[') && v.endsWith(']')) v = v.slice(1, -1).split(',').map(s => s.trim()).filter(Boolean);
    fm[m[1]] = v;
  }
  return { fm, body: t.slice(end + 4).replace(/^\n/, '') };
}

const clean = s => s.replace(/\*\*|\*|`/g, '').replace(/\[\[([^\]|#]+)[^\]]*\]\]/g, '$1').replace(/\s+/g, ' ').trim();
const wikilinks = line => [...line.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g)].map(m => m[1].trim());

function parseSet(text) {
  const { fm, body } = splitFrontmatter(text);
  const lines = body.split('\n');
  const title = (lines.find(l => /^#\s+/.test(l)) || '').replace(/^#\s+/, '').trim();

  const headerAt = lines.map(l => {
    for (const h of ANSWER_HEADERS) { const m = l.match(h.re); if (m) return h.pick(m); }
    return null;
  });
  // numbered-list answer lines ("1. **B.** ...") only count after an "Answer key" heading
  const keyHeading = lines.findIndex(l => /^##\s+Answer/i.test(l));
  headerAt.forEach((h, i) => { if (h && /^\d+\.\s/.test(lines[i]) && (keyHeading < 0 || i < keyHeading)) headerAt[i] = null; });
  const firstKey = headerAt.findIndex(Boolean);

  const answers = [];
  const inlineStems = new Map();
  if (firstKey >= 0) {
    let cur = null;
    for (let i = firstKey; i < lines.length; i++) {
      const hd = headerAt[i];
      if (hd) { cur = { ...hd, topics: new Set() }; answers.push(cur); continue; }
      if (SECTION_END.test(lines[i])) { cur = null; continue; }
      if (cur) for (const t of wikilinks(lines[i])) cur.topics.add(t);
    }
  } else {
    // inline layout: "### Question N" ... "**Correct: X**"
    let lastQ = null, cur = null;
    for (let i = 0; i < lines.length; i++) {
      const qh = lines[i].match(/^###\s+Question\s+(\d+)\s*$/);
      if (qh) { lastQ = +qh[1]; cur = null; let j = i + 1; while (j < lines.length && !lines[j].trim()) j++; inlineStems.set(lastQ, clean(lines[j] || '')); continue; }
      const c = lines[i].match(/^\*\*Correct:\s*([A-F])\*\*/);
      if (c && lastQ != null) { cur = { n: lastQ, suf: '', letter: c[1], topics: new Set() }; answers.push(cur); continue; }
      if (SECTION_END.test(lines[i])) cur = null;
      if (cur) for (const t of wikilinks(lines[i])) cur.topics.add(t);
    }
  }

  const stems = new Map();
  const qStart = lines.findIndex(l => /^##\s+Questions?\b/i.test(l));
  if (qStart >= 0) {
    const stop = firstKey >= 0 ? firstKey : lines.length;
    for (let i = qStart + 1; i < stop; i++) {
      if (/^##\s+Answer/i.test(lines[i])) break;
      for (const re of QUESTION_ITEMS) {
        const m = lines[i].match(re);
        if (m) { if (!stems.has(+m[1])) stems.set(+m[1], clean(m[2])); break; }
      }
      const qh = lines[i].match(/^###\s+Question\s+(\d+)\s*$/);
      if (qh) {
        let j = i + 1; while (j < stop && !lines[j].trim()) j++;
        if (!stems.has(+qh[1])) stems.set(+qh[1], clean(lines[j] || ''));
      }
    }
  }

  const seen = new Map();
  const questions = answers.map((a, idx) => {
    const base = `${a.n}${a.suf}`;
    const k = (seen.get(base) || 0) + 1; seen.set(base, k);
    return {
      n: base + (k > 1 ? '.' + k : ''),
      pos: idx + 1,
      letter: a.letter,
      topics: [...a.topics],
      stem: (stems.get(a.n) || inlineStems.get(a.n) || '').slice(0, 170),
    };
  });
  return { fm, title, questions, stemCount: stems.size || inlineStems.size };
}

const SUBJECT_BY_FOLDER = { Pathology: 'Path', Pharmacology: 'Pharm', Microbiology: 'Micro', CSI: 'CSI', Pulmonology: 'CSI', Rheumatology: 'CSI' };

function deriveMeta(rel, fm, title) {
  const hay = rel + ' ' + title;
  const parts = rel.split('/');
  let cls = null;
  if (/Path II/.test(hay)) cls = 'Path II'; else if (/Pharm II/.test(hay)) cls = 'Pharm II';
  else if (/CSI II/.test(hay)) cls = 'CSI II'; else if (/Micro II/.test(hay)) cls = 'Micro II';
  else cls = SUBJECT_BY_FOLDER[parts[0]] || null;
  let exam = null;
  const tagExam = (Array.isArray(fm.tags) ? fm.tags : []).map(t => t.match(/^exam\/(\d+)$/)).find(Boolean);
  if (fm.exam && /^\d+$/.test(String(fm.exam))) exam = +fm.exam;
  else if (tagExam) exam = +tagExam[1];
  else { const m = hay.match(/Exam\s+(\d+)/); if (m) exam = +m[1]; }
  const stopM = rel.split('/').pop().match(/Stop\s+0*(\d+)\b(?!\s*[-–]\s*\d)/);
  const stopsRange = /Stops\s+\d+\s*[-–]\s*\d+/.test(hay);
  const partM = hay.match(/\bPart\s+([A-Z])\b/);
  const weekM = hay.match(/\bWeeks?\s+(\d+)/);
  const mix = /mixed|Hard Mix|Cross-Topic|Cumulative|Discriminat|Identify-Then-Detail|All Stops|All Blocks|Quiz|Sample Exam|High-Yield Set|Weak Spots|Name the Drug|Drug to Detail|Round \d/i.test(hay) || stopsRange;
  let kind = 'other', stop = null;
  if (stopM && !mix) { kind = 'stop'; stop = +stopM[1]; }
  else if (mix) kind = 'mix';
  else if (partM) kind = 'part';
  else if (weekM) kind = 'week';
  // explicit frontmatter always wins over anything derived (so a wrong guess is fixed by editing the note)
  if (fm.class && typeof fm.class === 'string') cls = fm.class.replace(/^["']|["']$/g, '');
  if (fm.kind && /^(stop|part|week|mix|other)$/.test(fm.kind)) kind = fm.kind;
  if (fm.stop && /^\d+$/.test(String(fm.stop))) { stop = +fm.stop; kind = 'stop'; }
  return { cls, exam, kind, stop, part: partM ? partM[1] : null, week: weekM ? +weekM[1] : null };
}

function parseJourney(text) {
  const { body } = splitFrontmatter(text);
  const stops = []; let cur = null;
  for (const line of body.split('\n')) {
    const h = line.match(new RegExp('^##\\s+Stop\\s+(\\d+)\\s*' + DASH + '\\s*(.*)$'));
    if (h) { cur = { n: +h[1], title: clean(h[2]), topics: new Set() }; stops.push(cur); continue; }
    if (/^##\s/.test(line)) { cur = null; continue; }
    if (cur) for (const t of wikilinks(line)) cur.topics.add(t);
  }
  return stops.map(s => ({ ...s, topics: [...s.topics] }));
}

function stopFromJourney(topics, stops) {
  if (!stops || !topics.length) return null;
  let best = null, bestN = 0;
  for (const s of stops) {
    const n = topics.filter(t => s.topics.includes(t)).length;
    if (n > bestN) { best = s.n; bestN = n; }
  }
  return best;
}

/** Study mode decks ("<lecture> - Study.md"): questions with the right/wrong/box counts Kula writes in each `<!-- study ... -->` line. */
function parseStudyDeck(text) {
  const { fm, body } = splitFrontmatter(text);
  const out = [];
  const blocks = body.split(/^### (?=Q\d+\b)/m).slice(1);
  for (const b of blocks) {
    const meta = b.match(/<!--\s*study\s+([^>]*?)-->/);
    if (!meta) continue;
    const kv = {};
    for (const m of meta[1].matchAll(/(\w+)=(\S+)/g)) kv[m[1]] = m[2];
    const n = (kv.id || '').match(/^q(\d+)$/i);
    if (!n) continue;
    const prompt = ((b.match(/\*\*Q:\*\*\s*([\s\S]*?)(?:\s*\^q\d+)?\s*\n/) || [])[1] || '').trim();
    const see = (b.match(/\*\*See:\*\*\s*(.*)/) || ['', ''])[1] || '';
    const topics = [...see.matchAll(/\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g)].map(m => m[1].split('/').pop().trim());
    out.push({ n: +n[1], letter: kv.correct || null, topics, stem: prompt.replace(/\s+/g, ' ').slice(0, 170),
      st: { right: +kv.right || 0, wrong: +kv.wrong || 0, box: +kv.box || 0, last: kv.last || null, due: kv.due || null } });
  }
  return { fm, questions: out };
}

module.exports = { ANSWER_HEADERS, splitFrontmatter, parseSet, deriveMeta, parseJourney, stopFromJourney, parseStudyDeck };
