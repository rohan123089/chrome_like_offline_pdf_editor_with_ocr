/**
 * Recorder transcripts as Markdown (pure functions, no DOM):
 *
 *   ---  frontmatter (type: transcript, source: "[[X.pdf]]", anchor: "[[Note]]", course, duration, tidy-style…)
 *   # Title
 *   ![[X - Transcript ….webm]]     (when the audio was kept)
 *   ## Notes                       (the AI-tidied version; replaced by Re-tidy)
 *   ## Transcript                  (raw text, timestamps, page markers; AI only respells terms,
 *                                   as the slides/dictionary spell them, counted in `term-fixes:`)
 *
 * The live file is the header followed by entries appended as chunks finish, rendered by the
 * same `renderEntries` the final write uses, so a crash mid-recording leaves a readable note.
 */
import { STOPWORDS } from "./aiText.js";

export const NOTES_HEADING = "## Notes";
export const TRANSCRIPT_HEADING = "## Transcript";
export const NOTES_PENDING = "_Notes appear here when the recording stops._";

const HALLUCINATIONS = [
  /^\[?\s*(blank[_ ]audio|silence|music|applause|laughter|inaudible|no speech|sound|noise)\s*\]?\.?$/i,
  /^\(\s*[^)]*\)$/,
  /^\[[^\]]*\]$/,
  /^♪+.*$/,
  /^thank(s| you) (so much )?for watching[.!]*$/i,
  /^(please )?(like and )?subscribe.*$/i,
  /^subtitles? by .*/i,
  /^transcribed by .*/i,
];

export function formatClock(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = String(m).padStart(h ? 2 : 1, "0");
  return h ? `${h}:${mm}:${String(r).padStart(2, "0")}` : `${mm}:${String(r).padStart(2, "0")}`;
}

/**
 * Drops what Whisper says during silence or music ("[BLANK_AUDIO]", "Thank you for watching")
 * and segments it is confident are not speech. Times stay relative to the chunk.
 * @param {{ t0: number, t1: number, text: string, noSpeech?: number }[]} segments
 */
export function cleanSegments(segments) {
  const out = [];
  for (const seg of segments || []) {
    const text = String(seg.text || "").replace(/\s+/g, " ").trim();
    if (!text) continue;
    if (HALLUCINATIONS.some((re) => re.test(text))) continue;
    if ((seg.noSpeech || 0) > 0.8) continue;
    if (/^(you|thank you|bye)[.!]?$/i.test(text) && (seg.noSpeech || 0) > 0.2) continue;
    out.push({ t0: Number(seg.t0) || 0, t1: Number(seg.t1) || 0, text });
  }
  return out;
}

const wordKey = (w) => String(w).toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/**
 * Chunks start `overlapSec` early (see PcmChunker), so the first words heard can be the previous
 * chunk's last ones. Drops the longest run of leading words of the first segment (when it starts
 * inside the overlap) that repeats the end of `prevText`; a fully repeated segment goes entirely.
 */
export function dropOverlap(segments, prevText, overlapSec = 0) {
  if (!overlapSec || !segments?.length || !prevText) return segments || [];
  const [first, ...rest] = segments;
  if (Number(first.t0) > overlapSec + 0.5) return segments;
  const tail = String(prevText).split(/\s+/).map(wordKey).filter(Boolean).slice(-12);
  const words = String(first.text).trim().split(/\s+/);
  const keys = words.map(wordKey);
  let k = Math.min(keys.length, tail.length);
  for (; k > 0; k--) if (keys.slice(0, k).join(" ") === tail.slice(-k).join(" ")) break;
  if (!k) return segments;
  if (k >= words.length) return rest;
  return [{ ...first, text: words.slice(k).join(" ") }, ...rest];
}

/** Last ~`maxChars` of transcript text: the prompt that carries wording across chunks. */
export function promptTail(entries, maxChars = 400) {
  let text = "";
  for (let i = entries.length - 1; i >= 0 && text.length < maxChars; i--) text = `${entries[i].text} ${text}`;
  text = text.trim();
  if (text.length <= maxChars) return text;
  const cut = text.slice(-maxChars);
  const space = cut.indexOf(" ");
  return space > 0 ? cut.slice(space + 1) : cut;
}

/**
 * Distinctive terms from the linked PDF's text (drug names, eponyms, jargon), so Whisper spells
 * them as the slides do. Favors words that are long, capitalized or hyphenated, and repeated.
 */
export function keyTerms(pages, { max = 40, maxChars = 350 } = {}) {
  const counts = new Map();
  for (const p of pages || []) {
    for (const raw of String(p?.text || "").match(/[A-Za-z][A-Za-z0-9'-]{3,}/g) || []) {
      const word = raw.replace(/'s$/i, "").replace(/[-']+$/, "");
      const lower = word.toLowerCase();
      if (word.length < 5 || STOPWORDS.has(lower) || COMMON.has(lower)) continue;
      const e = counts.get(lower) || { word, n: 0, caps: 0 };
      e.n += 1;
      if (/^[A-Z]/.test(word)) e.caps += 1;
      else e.word = word;
      counts.set(lower, e);
    }
  }
  const scored = [...counts.values()].map((e) => ({
    word: e.caps === e.n ? e.word : e.word.toLowerCase(),
    score: Math.log2(1 + e.n) * (1 + Math.min(e.word.length, 14) / 7) * (e.caps ? 1.3 : 1) * (e.word.includes("-") ? 1.2 : 1),
  }));
  scored.sort((a, b) => b.score - a.score);
  const out = [];
  let len = 0;
  for (const { word } of scored) {
    if (out.length >= max || len + word.length + 2 > maxChars) break;
    out.push(word);
    len += word.length + 2;
  }
  return out;
}

const COMMON = new Set(
  "about above after again against along also always among another around because become before being below between called cannot could different during early either enough every example first following found given great however important include including itself large later least level likely little might most never often other others people perhaps place point possible present rather really right second several should shown similar since small something sometimes still such table their themselves there these thing things think third those though three through today together under until using usually various where whether which while within without would years figure slide slides lecture page pages chapter section objectives learning review summary question questions answer".split(" "),
);
/** Everyday words that are never treated as terms (with the AI stopwords). */
export const COMMON_WORDS = COMMON;

/**
 * Slide terms weighted toward what's on screen: terms from the pages around `currentPage`
 * (one before to two after) come first, then the rest of the PDF's, within the same budget.
 */
export function nearbyTerms(pages, currentPage, { max = 40, maxChars = 350 } = {}) {
  const p = Number(currentPage) || 0;
  const near = p ? (pages || []).filter((x) => x.page >= p - 1 && x.page <= p + 2) : [];
  const out = [];
  const seen = new Set();
  let len = 0;
  for (const word of [...keyTerms(near, { max, maxChars }), ...keyTerms(pages, { max: max * 2, maxChars: maxChars * 3 })]) {
    const key = word.toLowerCase();
    if (seen.has(key)) continue;
    if (out.length >= max || len + word.length + 2 > maxChars) break;
    seen.add(key);
    out.push(word);
    len += word.length + 2;
  }
  return out;
}

const DICT_KIND_WEIGHT = { mine: 1, title: 0.6, alias: 0.5, heading: 0.4, bold: 0.35, link: 0.3, tag: 0.1 };

/**
 * Vault-dictionary terms ({ term, kind }) worth prompting with: those the PDF's text or what was
 * just said mention (whole term first, then any of its longer words), best first. A term nothing
 * mentions isn't returned, so an unrelated vault doesn't crowd the prompt.
 */
export function rankDictionary(terms, { pdfText = "", recentText = "" } = {}) {
  const pdf = String(pdfText || "").toLowerCase();
  const recent = String(recentText || "").toLowerCase();
  const scored = [];
  for (const t of terms || []) {
    const term = String(t?.term || "").trim();
    if (!term || t.kind === "mine") continue;
    const lower = term.toLowerCase();
    const words = lower.split(/\s+/).filter((w) => w.length >= 5 && !STOPWORDS.has(w) && !COMMON.has(w));
    let score = 0;
    if (pdf && pdf.includes(lower)) score += 3;
    if (recent && recent.includes(lower)) score += 2;
    if (!score && words.length) {
      if (words.some((w) => pdf.includes(w))) score += 1;
      if (words.some((w) => recent.includes(w))) score += 1;
    }
    if (score) scored.push({ term, score: score + (DICT_KIND_WEIGHT[t.kind] || 0) });
  }
  return scored.sort((a, b) => b.score - a.score).map((s) => s.term);
}

/** The prompt's term list: "My words" always first, then slide terms, then ranked dictionary terms. */
export function promptTermList({ mine = [], slide = [], dict = [], maxChars = 420, mineChars = 140, dictChars = 140 } = {}) {
  const out = [];
  const seen = new Set();
  let len = 0;
  const take = (list, cap) => {
    let used = 0;
    for (const raw of list || []) {
      const term = String(raw || "").trim();
      const key = term.toLowerCase();
      if (!term || seen.has(key)) continue;
      const cost = term.length + 2;
      if (used + cost > cap || len + cost > maxChars) break;
      seen.add(key);
      out.push(term);
      used += cost;
      len += cost;
    }
  };
  take(mine, mineChars);
  const dictNeed = Math.min(dictChars, (dict || []).reduce((n, t) => n + String(t).length + 2, 0));
  take(slide, Math.max(0, maxChars - len - dictNeed));
  take(dict, dictChars);
  return out;
}

/** The prompt sent with a chunk: the lecture's terms first, then what was just said. */
export function chunkPrompt({ terms = [], tail = "", title = "" } = {}) {
  const parts = [];
  if (title) parts.push(`${title}.`);
  if (terms.length) parts.push(`Terms: ${terms.join(", ")}.`);
  if (tail) parts.push(tail);
  return parts.join(" ");
}

function yamlString(s) {
  return JSON.stringify(String(s ?? ""));
}

/** "[[Lecture 4.pdf]]" -> a wikilink to the PDF that works in Obsidian and the note viewer. */
export function pdfLink(pdfName, page = 0, label = "") {
  if (!pdfName) return "";
  const target = page ? `${pdfName}#page=${page}` : pdfName;
  return `[[${target}${label ? `|${label}` : ""}]]`;
}

/**
 * @param {{ title: string, startedAt: number, pdfName?: string, anchorName?: string, course?: string, docId?: string,
 *   durationSec?: number, tidyStyle?: string, status?: string, sources?: string[], model?: string,
 *   secondPass?: string, termFixes?: number, related?: string[] }} meta
 */
export function frontmatter(meta) {
  const d = new Date(Number(meta.startedAt) || Date.now());
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const lines = ["---", "type: transcript", `date: ${date}`, `recorded: ${yamlString(d.toISOString())}`];
  if (meta.pdfName) lines.push(`source: ${yamlString(pdfLink(meta.pdfName))}`);
  if (meta.anchorName) lines.push(`anchor: ${yamlString(`[[${meta.anchorName}]]`)}`);
  if (meta.course) lines.push(`course: ${yamlString(meta.course)}`);
  if (meta.docId) lines.push(`docId: ${yamlString(meta.docId)}`);
  if (meta.durationSec != null) lines.push(`duration: ${yamlString(formatClock(meta.durationSec))}`);
  if (meta.sources?.length) lines.push(`audio-sources: [${meta.sources.join(", ")}]`);
  if (meta.model) lines.push(`speech-model: ${yamlString(meta.model)}`);
  if (meta.secondPass) lines.push(`second-pass: ${yamlString(meta.secondPass)}`);
  if (meta.termFixes) lines.push(`term-fixes: ${Number(meta.termFixes) || 0}`);
  if (meta.tidyStyle) lines.push(`tidy-style: ${meta.tidyStyle}`);
  if (meta.related?.length) lines.push(`related: [${meta.related.map(yamlString).join(", ")}]`);
  lines.push(`status: ${meta.status || "active"}`);
  lines.push("tags: [type/transcript, source/pdf-editor]");
  lines.push("---");
  return lines.join("\n");
}

/** Block id of the transcript paragraph starting at `sec`: 750 → "t1230" (12:30). */
export function stampId(sec) {
  return `t${formatClock(sec).replace(/:/g, "")}`;
}

/** " *([[#^t1230|12:30]])*": marks a line as from the recording and links to that paragraph. */
export function stampLink(sec) {
  return `*([[#^${stampId(sec)}|${formatClock(sec)}]])*`;
}

/** Speaker labels from the two recorder sources (speakers.js): the mic and the computer audio. */
const SPEAKERS = new Set(["Me", "Them"]);

/**
 * Transcript body lines for `entries` ({ t0: seconds from start, text, page?, speaker? }), one
 * paragraph per chunk with its start time (and "Me:"/"Them:" when known) and a `^t1230` block id
 * (what Enhance links point at). A page marker line goes in whenever the viewed page changes.
 * @param {{ pdfName?: string, prevPage?: number }} ctx prevPage: page of the entry before these
 */
export function renderEntries(entries, { pdfName = "", prevPage = 0 } = {}) {
  let out = "";
  let page = prevPage;
  for (const e of entries) {
    if (pdfName && e.page && e.page !== page) {
      out += `\n${pdfLink(pdfName, e.page, `Page ${e.page}`)}\n`;
      page = e.page;
    }
    const text = String(e.text || "").trim();
    const who = SPEAKERS.has(e.speaker) ? ` ${e.speaker}:` : "";
    if (text) out += `\n**[${formatClock(e.t0)}]${who}** ${text} ^${stampId(e.t0)}\n`;
  }
  return out;
}

/** The file as first written: everything but the transcript entries, which are appended live. */
export function liveHeader(meta) {
  return `${frontmatter({ ...meta, status: "active" })}\n\n# ${meta.title}\n\n${NOTES_HEADING}\n\n${NOTES_PENDING}\n\n${TRANSCRIPT_HEADING}\n`;
}

/** The whole file after Stop (and after tidying). */
export function buildTranscriptDoc({ meta, notes = "", entries = [], audioName = "" }) {
  const audio = audioName ? `![[${audioName}]]\n\n` : "";
  const body = String(notes || "").trim() || NOTES_PENDING;
  const transcript = renderEntries(entries, { pdfName: meta.pdfName }).trim() || "_Nothing was transcribed._";
  return `${frontmatter({ ...meta, status: "done" })}\n\n# ${meta.title}\n\n${audio}${NOTES_HEADING}\n\n${body}\n\n${TRANSCRIPT_HEADING}\n\n${transcript}\n`;
}

/** Sections of a transcript file, or null when it isn't one (no "## Transcript"). */
export function splitTranscriptDoc(md) {
  const text = String(md || "").replace(/\r\n?/g, "\n");
  const tIdx = text.search(/^## Transcript[ \t]*$/m);
  if (tIdx < 0) return null;
  const nIdx = text.slice(0, tIdx).search(/^## Notes[ \t]*$/m);
  const transcript = text.slice(tIdx).replace(/^## Transcript[ \t]*\n?/, "");
  return {
    head: nIdx >= 0 ? text.slice(0, nIdx) : text.slice(0, tIdx),
    notes: nIdx >= 0 ? text.slice(nIdx, tIdx).replace(/^## Notes[ \t]*\n?/, "").trim() : "",
    transcript,
  };
}

function setFrontmatterField(head, key, value) {
  const re = new RegExp(`^${key}:.*$`, "m");
  if (value == null) return head.replace(new RegExp(`^${key}:.*\\n?`, "m"), "");
  return re.test(head) ? head.replace(re, `${key}: ${value}`) : head.replace(/^(---\n[\s\S]*?)(\n---)/, `$1\n${key}: ${value}$2`);
}

/**
 * Swap in new notes (and the tidy-style and related fields); the transcript section is kept
 * byte for byte. `related`: wikilinks for frontmatter `related:` (an empty list removes it).
 */
export function replaceNotes(md, notes, style = "", related = null) {
  const parts = splitTranscriptDoc(md);
  if (!parts) throw new Error("This note has no “## Transcript” section.");
  let head = parts.head.replace(/\s+$/, "");
  if (style) head = setFrontmatterField(head, "tidy-style", style);
  if (Array.isArray(related)) head = setFrontmatterField(head, "related", related.length ? `[${related.map(yamlString).join(", ")}]` : null);
  const tIdx = String(md).replace(/\r\n?/g, "\n").search(/^## Transcript[ \t]*$/m);
  const tail = String(md).replace(/\r\n?/g, "\n").slice(tIdx);
  return `${head}\n\n${NOTES_HEADING}\n\n${String(notes || "").trim() || NOTES_PENDING}\n\n${tail}`;
}

/**
 * The transcript section as plain lines for the AI: "[12:30] text" per paragraph and
 * "[Page 12]" where the page changed, without Markdown decoration.
 */
export function transcriptForAi(transcriptSection) {
  const out = [];
  for (const raw of String(transcriptSection || "").split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const pageLink = /^\[\[[^\]|#]+#page=(\d+)(?:\|[^\]]*)?\]\]$/.exec(line);
    if (pageLink) {
      out.push(`[Page ${pageLink[1]}]`);
      continue;
    }
    const stamped = /^\*\*\[([\d:]+)\](?:\s+(Me|Them):)?\*\*\s*(.*?)(?:\s+\^t\d+)?$/.exec(line);
    if (stamped) out.push(`[${stamped[1]}] ${stamped[2] ? `${stamped[2]}: ` : ""}${stamped[3]}`);
    else if (!/^_.*_$/.test(line)) out.push(line);
  }
  return out.join("\n");
}

export function parseClock(text) {
  const parts = String(text || "").split(":").map(Number);
  if (!parts.length || parts.some((n) => !Number.isFinite(n))) return 0;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

/**
 * Entries `{ t0, text, page }` and the page timeline `[{ t, page }]` back from `transcriptForAi`
 * text, so Re-tidy can rebuild the study map of a finished recording.
 */
export function entriesFromAi(aiText) {
  const entries = [];
  const timeline = [];
  let page = 0;
  let pendingPage = 0;
  for (const line of String(aiText || "").split("\n")) {
    const p = /^\[Page (\d+)\]$/.exec(line.trim());
    if (p) {
      pendingPage = Number(p[1]);
      continue;
    }
    const m = /^\[([\d:]+)\]\s*(?:(Me|Them):\s+)?(.*)$/.exec(line.trim());
    if (!m) continue;
    const t0 = parseClock(m[1]);
    if (pendingPage && pendingPage !== page) {
      page = pendingPage;
      timeline.push({ t: t0, page });
    }
    entries.push(m[2] ? { t0, text: m[3], page, speaker: m[2] } : { t0, text: m[3], page });
  }
  return { entries, timeline };
}

/** Embedded link list with `item` added (or refreshed, matched by file name). */
export function addTranscriptLink(links, item) {
  const transcripts = (links?.transcripts || []).filter((t) => String(t.file).toLowerCase() !== String(item.file).toLowerCase());
  transcripts.push({ file: item.file, title: item.title || item.file.replace(/\.md$/i, ""), created: item.created || new Date().toISOString() });
  transcripts.sort((a, b) => String(a.created).localeCompare(String(b.created)));
  return { ...(links || {}), transcripts, updated: new Date().toISOString() };
}
