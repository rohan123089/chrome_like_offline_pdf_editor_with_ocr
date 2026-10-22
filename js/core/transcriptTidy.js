/**
 * Turns a raw recorder transcript into the notes the user asked for (meeting notes, lecture notes,
 * a reorganized or cleaned-up version…) with the same engines as AI Tools: Auto means Ollama,
 * then the downloaded built-in model; Online is used only when picked and confirmed.
 *
 * Long transcripts are tidied in parts that fit the model's context, then merged (map-reduce).
 * "Clean verbatim" keeps every part's text, so its parts are simply joined.
 *
 * "Routed lecture notes" and "Enhance my notes" work from the study map instead: one model call
 * per section of the material, under headings written by code (see studyMap.js).
 */
import { STOPWORDS, estimateTokens } from "./aiText.js";
import { inputBudget, isAbortError } from "./aiPrompts.js";
import { describeEngine, resolveEngine } from "./ai.js";
import { tidyMarkdown } from "./mdTidy.js";
import { formatClock, parseClock, stampLink } from "./transcriptDoc.js";
import { sectionHeading } from "./studyMap.js";

const SHARED_RULES = [
  "The input is an automatic speech-to-text transcript. Lines start with a [mm:ss] timestamp; [Page N] lines mark which slide or page was on screen. \"Me:\" after a timestamp is the person recording, \"Them:\" someone else on the call or video.",
  "Speech recognition makes mistakes: fix obvious mis-hearings, especially technical terms (use the reference text for spelling when given), but never add facts that weren't said.",
  "Write in Markdown. Don't wrap the answer in a code block and don't add a preamble like \"Here are the notes\".",
];

export const TIDY_STYLES = {
  routed: {
    label: "Routed lecture notes",
    task: "Write study-note bullets for one section of a lecture. Output only Markdown bullet points (\"- \", nested with two spaces where useful): the key concepts, definitions, mechanisms, numbers and examples the speaker gave. Use the slide text to understand the context and for spelling, but write down what was said, not the whole slide. No headings, no introduction.",
    combine: null,
    mapped: true,
  },
  enhance: {
    label: "Enhance my notes",
    task: "",
    combine: null,
    mapped: true,
  },
  verbatim: {
    label: "Clean verbatim",
    task: "Rewrite the transcript as clean, readable prose: fix punctuation and capitalization, remove filler words (um, uh, like, you know), false starts and repetitions, and break it into paragraphs by topic. Keep everything that was said, in the original order and wording otherwise. Keep a [mm:ss] timestamp at the start of each paragraph.",
    combine: null,
  },
  lecture: {
    label: "Lecture notes",
    task: "Write study notes from this lecture: ## headings by topic, concise bullet points with the key concepts, definitions, mechanisms, numbers and examples, and a final \"High-yield points\" list. When a [Page N] marker applies, cite it like (p. 12).",
    combine: "Merge these partial lecture notes into one set of study notes: ## headings by topic in the lecture's order, concise bullets, page citations like (p. 12) kept, repetition removed, and one final \"High-yield points\" list.",
  },
  meeting: {
    label: "Meeting notes",
    task: "Write meeting notes: a 2-3 sentence summary, then sections \"Discussion\" (bullets by topic), \"Decisions\", and \"Action items\" (a checklist like \"- [ ] Who: what (by when)\"). Only list people, decisions and deadlines that were actually mentioned. Where lines are labelled Me/Them, use that to say who committed to what (\"Me\" is the reader, so write \"Me\" as \"I\").",
    combine: "Merge these partial meeting notes into one: a 2-3 sentence summary, then \"Discussion\" (bullets by topic), \"Decisions\", and \"Action items\" as a \"- [ ]\" checklist. Remove duplicates; keep every distinct decision and action item.",
  },
  topics: {
    label: "Reorganize by topic",
    task: "Reorganize what was said by topic rather than by time: ## headings per topic, with the points made about it as bullets or short paragraphs. Keep details and examples; drop small talk.",
    combine: "Merge these partial topic outlines into one: combine sections about the same topic under a single ## heading, keep all distinct points, remove repetition.",
  },
  summary: {
    label: "Summary",
    task: "Summarize the recording: a one-paragraph overview, then the key points as bullets.",
    combine: "Merge these partial summaries into one: a one-paragraph overview, then the key points as bullets, without repetition.",
  },
  custom: {
    label: "Custom instructions",
    task: "",
    combine: "Merge these partial results into one coherent answer that follows the same instructions, without repetition.",
  },
};

export const TIDY_STYLE_IDS = Object.keys(TIDY_STYLES);

function systemPrompt(styleId, customPrompt, part) {
  const style = TIDY_STYLES[styleId] || TIDY_STYLES.lecture;
  const task = styleId === "custom" ? String(customPrompt || "").trim() || TIDY_STYLES.summary.task : style.task;
  const partNote = part ? `This is part ${part.index} of ${part.total} of a longer recording; work only on this part and don't add an introduction or conclusion.` : "";
  return [task, partNote, ...SHARED_RULES].filter(Boolean).join("\n");
}

/** Lines grouped into parts of at most `maxTokens`, never splitting a line. */
export function splitTranscript(text, maxTokens) {
  const parts = [];
  let current = [];
  let used = 0;
  for (const line of String(text || "").split("\n")) {
    const cost = estimateTokens(line) + 1;
    if (current.length && used + cost > maxTokens) {
      parts.push(current.join("\n"));
      current = [];
      used = 0;
    }
    current.push(line);
    used += cost;
  }
  if (current.length) parts.push(current.join("\n"));
  return parts.filter((p) => p.trim());
}

function referenceBlock(reference, maxTokens) {
  const ref = String(reference || "").trim();
  if (!ref || maxTokens < 100) return "";
  const cut = ref.length > maxTokens * 4 ? `${ref.slice(0, maxTokens * 4)}…` : ref;
  return `Reference text (the slides or document shown during the recording; use it for terms and spelling only):\n${cut}\n\n`;
}

/**
 * Tidy with an already-resolved engine.
 * @param {{ engine: object, transcript: string, style: string, customPrompt?: string, reference?: string,
 *   onToken?: (delta: string|null, full: string) => void, onProgress?: (p: object) => void, signal?: AbortSignal }} opts
 */
export async function tidyWithEngine({ engine, transcript, style, customPrompt = "", reference = "", onToken, onProgress, signal }) {
  const verbatim = style === "verbatim";
  // Verbatim replies are as long as their input, so input gets half of what's left.
  const reply = verbatim ? 0 : 1200;
  const budget = inputBudget(engine.contextTokens, reply);
  const partBudget = verbatim ? Math.floor(budget / 2) : budget;
  const refTokens = Math.min(Math.floor(partBudget * 0.25), 1500);
  const ref = referenceBlock(reference, refTokens);
  const textBudget = Math.max(300, partBudget - estimateTokens(ref));
  const parts = splitTranscript(transcript, textBudget);
  if (!parts.length) return { text: "", note: "" };

  if (parts.length === 1) {
    onProgress?.({ phase: "generating", message: "Writing notes…", step: 1, total: 1 });
    const text = await engine.chat({ system: systemPrompt(style, customPrompt), user: `${ref}Transcript:\n${parts[0]}`, onToken, signal });
    return { text, note: "" };
  }

  const outs = [];
  for (let i = 0; i < parts.length; i++) {
    if (signal?.aborted) throw Object.assign(new Error("Stopped."), { name: "AbortError" });
    onProgress?.({ phase: "generating", message: `Working through the recording… part ${i + 1} of ${parts.length}`, step: i + 1, total: parts.length + (verbatim ? 0 : 1) });
    const prefix = verbatim && outs.length ? `${outs.join("\n\n")}\n\n` : "";
    const piece = await engine.chat({
      system: systemPrompt(style, customPrompt, { index: i + 1, total: parts.length }),
      user: `${ref}Transcript part ${i + 1}:\n${parts[i]}`,
      signal,
      onToken: verbatim && onToken ? (_d, full) => onToken(null, `${prefix}${full}`) : undefined,
    });
    outs.push(piece.trim());
  }
  if (verbatim) return { text: outs.join("\n\n"), note: `Long recording: cleaned in ${parts.length} parts.` };

  const combine = TIDY_STYLES[style]?.combine || TIDY_STYLES.summary.combine;
  const custom = style === "custom" && customPrompt ? `Instructions: ${customPrompt}\n` : "";
  let notes = outs.map((o, i) => `Part ${i + 1}:\n${o}`).join("\n\n");
  const combineBudget = inputBudget(engine.contextTokens, reply);
  if (estimateTokens(notes) > combineBudget) notes = notes.slice(0, combineBudget * 4);
  onProgress?.({ phase: "generating", message: "Combining the parts…", step: parts.length + 1, total: parts.length + 1 });
  const text = await engine.chat({ system: [custom, combine, ...SHARED_RULES.slice(2)].filter(Boolean).join("\n"), user: notes, onToken, signal });
  return { text, note: `Long recording: tidied in ${parts.length} parts, then combined.` };
}

/** Without a language model: the transcript as paragraphs (timestamps and pages kept). */
export function basicTidy(transcript) {
  const paras = [];
  for (const line of String(transcript || "").split("\n")) {
    const t = line.trim();
    if (!t) continue;
    const page = /^\[Page (\d+)\]$/.exec(t);
    if (page) paras.push(`*Page ${page[1]}*`);
    else paras.push(t.replace(/^\[([\d:]+)\]\s*/, "**$1** "));
  }
  return paras.join("\n\n");
}

// ---------- study-map styles ----------

const HIGH_YIELD = "From these lecture notes, list the 5-10 highest-yield points (the facts most likely to be tested) as Markdown bullets. Use only facts that are in the notes. Output only the bullets.";

const ENHANCE_TASK = [
  "You are improving the user's own notes with what was said in a recording.",
  "Copy every line under \"Your notes\" exactly as written, in the same order, each on its own line.",
  "Under the closest of those lines, add bullets (\"- \") for the important points from the transcript that the notes miss. Don't repeat what the notes already say.",
  "End every added bullet with the [mm:ss] time of the transcript line it came from.",
  "No headings and no introduction.",
].join("\n");

const SOURCE_LABELS = {
  outline: "the PDF's bookmarks",
  titles: "the slide titles",
  pages: "the PDF's pages",
  note: "your note's headings",
  time: "10-minute blocks",
};

function checkAbort(signal) {
  if (signal?.aborted) throw Object.assign(new Error("Stopped."), { name: "AbortError" });
}

/** "[12:30] text" lines for a section's entries, with "[Page N]" where the page changes. */
export function sectionTranscript(entries) {
  const out = [];
  let page = 0;
  for (const e of entries || []) {
    if (e.page && e.page !== page) {
      out.push(`[Page ${e.page}]`);
      page = e.page;
    }
    out.push(`[${formatClock(e.t0)}] ${e.speaker ? `${e.speaker}: ` : ""}${String(e.text || "").trim()}`);
  }
  return out.join("\n");
}

/** Model output under a code-written heading: its own headings become bold bullets. */
function bulletsOnly(text) {
  return String(text || "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => (/^#{1,6}\s+/.test(l.trim()) ? `- **${l.trim().replace(/^#+\s*/, "")}**` : l))
    .join("\n")
    .trim();
}

function words(text) {
  return String(text || "")
    .toLowerCase()
    .match(/[a-z][a-z0-9'-]{2,}/g)
    ?.filter((w) => !STOPWORDS.has(w)) || [];
}

/** The entry a stamp or a sentence belongs to: the paragraph containing `sec`, else the one sharing most words. */
function entryFor(entries, sec, text) {
  if (!entries.length) return null;
  if (sec != null) {
    let hit = null;
    for (const e of entries) if (e.t0 <= sec + 0.5) hit = e;
    if (hit) return hit;
  }
  const w = new Set(words(text));
  let best = entries[0];
  let bestN = -1;
  for (const e of entries) {
    let n = 0;
    for (const x of words(e.text)) if (w.has(x)) n += 1;
    if (n > bestN) {
      best = e;
      bestN = n;
    }
  }
  return best;
}

const STAMP_END = /\s*[[(]\s*(\d{1,2}:\d{2}(?::\d{2})?)\s*[\])]\s*[.,;]?$/;
const STAMP_START = /^[[(]\s*(\d{1,2}:\d{2}(?::\d{2})?)\s*[\])]\s*/;
const LIST_ITEM = /^\s*([-*+]|\d+[.)])\s/;

/** An added line as a bullet ending with its recording stamp link, nested under a list item of yours. */
function addedLine(raw, entries, indent) {
  let text = raw
    .trim()
    .replace(/^([-*+]|\d+[.)])\s+/, "")
    .replace(/\s*\*?\(\[\[#\^t\d+\|[\d:]+\]\]\)\*?\s*$/, "");
  let sec = null;
  const end = STAMP_END.exec(text);
  if (end) {
    sec = parseClock(end[1]);
    text = text.slice(0, end.index).trim();
  } else {
    const start = STAMP_START.exec(text);
    if (start) {
      sec = parseClock(start[1]);
      text = text.slice(start[0].length).trim();
    }
  }
  if (!text) return "";
  const e = entryFor(entries, sec, text);
  const pad = indent >= 0 ? " ".repeat(indent + 2) : "";
  return `${pad}- ${text}${e ? ` ${stampLink(e.t0)}` : ""}`;
}

/**
 * Enhance output checked against your lines: each of them appears verbatim and in order (a line
 * the model dropped or reworded is put back where it belongs), and every other line becomes a
 * bullet marked with its recording stamp.
 * @returns {{ lines: string[], restored: number }}
 */
export function mergeEnhanced(output, mine, entries) {
  const norm = (s) => String(s).trim().replace(/\s+/g, " ");
  const mineN = mine.map(norm);
  const out = [];
  let ptr = 0;
  let restored = 0;
  let indent = -1;
  const emitMine = (k) => {
    out.push(mine[k]);
    indent = LIST_ITEM.test(mine[k]) ? mine[k].match(/^\s*/)[0].length : -1;
  };
  for (const raw of String(output || "").replace(/\r\n?/g, "\n").split("\n")) {
    if (!raw.trim()) continue;
    const n = norm(raw);
    const k = mineN.indexOf(n, ptr);
    if (k >= 0) {
      for (; ptr < k; ptr++, restored++) emitMine(ptr);
      emitMine(k);
      ptr = k + 1;
      continue;
    }
    if (mineN.includes(n) || /^#{1,6}\s/.test(raw.trim()) || /^your notes:?$/i.test(n) || /^transcript:?$/i.test(n)) continue;
    const line = addedLine(raw, entries, indent);
    if (line) out.push(line);
  }
  for (; ptr < mine.length; ptr++, restored++) emitMine(ptr);
  return { lines: out, restored };
}

function section(heading, body) {
  return [heading, body].filter((x) => String(x || "").trim()).join("\n\n");
}

async function tidyRouted({ engine, map, pdfName, onToken, onProgress, signal }) {
  const budget = inputBudget(engine.contextTokens, 900);
  const refTokens = Math.min(Math.floor(budget * 0.3), 1200);
  const blocks = [];
  const total = map.sections.length + 1;
  const show = (partial = "") => onToken?.(null, [...blocks, partial].filter(Boolean).join("\n\n"));
  for (let i = 0; i < map.sections.length; i++) {
    checkAbort(signal);
    const sec = map.sections[i];
    const heading = sectionHeading(sec, pdfName);
    onProgress?.({ phase: "generating", message: `Writing “${sec.title}” (${i + 1} of ${map.sections.length})…`, step: i + 1, total });
    const ref = sec.slideText ? referenceBlock(sec.slideText, refTokens) : "";
    const parts = splitTranscript(sectionTranscript(sec.entries), Math.max(300, budget - estimateTokens(ref) - 50));
    const bullets = [];
    for (const part of parts) {
      checkAbort(signal);
      const out = await engine.chat({
        system: [TIDY_STYLES.routed.task, ...SHARED_RULES].join("\n"),
        user: `Section: ${sec.title}\n\n${ref}Transcript:\n${part}`,
        signal,
        onToken: (_d, full) => show(section(heading, [...bullets, full].join("\n"))),
      });
      bullets.push(bulletsOnly(out));
    }
    blocks.push(section(heading, bullets.filter(Boolean).join("\n") || "_Nothing to note._"));
    show();
  }
  checkAbort(signal);
  onProgress?.({ phase: "generating", message: "Picking the high-yield points…", step: total, total });
  let notes = blocks.join("\n\n");
  if (estimateTokens(notes) > budget) notes = notes.slice(0, budget * 4);
  const hy = bulletsOnly(await engine.chat({ system: [HIGH_YIELD, SHARED_RULES[2]].join("\n"), user: notes, signal, onToken: (_d, full) => show(section("## High-yield points", full)) }));
  if (hy) blocks.push(section("## High-yield points", hy));
  return { text: blocks.join("\n\n"), note: `Sections follow ${SOURCE_LABELS[map.source] || "the recording"}.` };
}

function enhanceHeaded(map) {
  return !(map.source === "time" && map.sections.length === 1);
}

async function tidyEnhance({ engine, map, pdfName, onToken, onProgress, signal }) {
  const budget = inputBudget(engine.contextTokens, 1200);
  const blocks = [];
  let restored = 0;
  const headed = enhanceHeaded(map);
  const show = (partial = "") => onToken?.(null, [...blocks, partial].filter(Boolean).join("\n\n"));
  for (let i = 0; i < map.sections.length; i++) {
    checkAbort(signal);
    const sec = map.sections[i];
    const heading = headed ? sectionHeading(sec, pdfName) : "";
    const mine = sec.typedLines.map((l) => l.text);
    if (!sec.entries.length) {
      blocks.push(section(heading, mine.join("\n")));
      continue;
    }
    onProgress?.({ phase: "generating", message: `Adding to your notes: “${sec.title}” (${i + 1} of ${map.sections.length})…`, step: i + 1, total: map.sections.length });
    const yours = mine.length ? mine.join("\n") : "(nothing yet: write the important points as bullets)";
    const parts = splitTranscript(sectionTranscript(sec.entries), Math.max(300, budget - estimateTokens(yours) - 50));
    const lines = [];
    for (let p = 0; p < parts.length; p++) {
      checkAbort(signal);
      // Later parts of a long section only add bullets; your lines went with the first.
      const own = p === 0 ? mine : [];
      const out = await engine.chat({
        system: [ENHANCE_TASK, ...SHARED_RULES].join("\n"),
        user: `Your notes:\n${p === 0 ? yours : "(already handled: only add bullets)"}\n\nTranscript:\n${parts[p]}`,
        signal,
        onToken: (_d, full) => show(section(heading, [...lines, full].join("\n"))),
      });
      const merged = mergeEnhanced(out, own, sec.entries);
      restored += merged.restored;
      lines.push(...merged.lines);
    }
    blocks.push(section(heading, lines.join("\n")));
    show();
  }
  const notes = [restored ? `${restored} of your lines were put back word for word.` : "", `Sections follow ${SOURCE_LABELS[map.source] || "the recording"}.`];
  return { text: blocks.join("\n\n"), note: notes.filter(Boolean).join(" ") };
}

/**
 * Study-map notes without a language model: the code-written headings with the transcript
 * paragraphs under them (Enhance: your lines first, then the paragraphs as stamped bullets).
 */
export function basicMapped(map, { style = "routed", pdfName = "" } = {}) {
  const enhance = style === "enhance";
  const headed = !enhance || enhanceHeaded(map);
  return map.sections
    .map((sec) => {
      const heading = headed ? sectionHeading(sec, pdfName) : "";
      const said = sec.entries.map((e) => (enhance ? `- ${String(e.text).trim()} ${stampLink(e.t0)}` : `**${formatClock(e.t0)}** ${e.speaker ? `${e.speaker}: ` : ""}${String(e.text).trim()}`));
      const body = enhance ? [...sec.typedLines.map((l) => l.text), ...said].join("\n") : said.join("\n\n");
      return section(heading, body);
    })
    .filter(Boolean)
    .join("\n\n");
}

/** True for styles that need a study map (`map.sections`). */
export function isMappedStyle(style) {
  return Boolean(TIDY_STYLES[style]?.mapped);
}

/**
 * Resolve an engine for `pref` and tidy. Falls back to the built-in model when the chosen engine
 * fails, and to `basicTidy` when no language model is available.
 * map: the study map (`buildStudyMap`), needed by the routed and enhance styles; without one they
 * fall back to lecture notes.
 * prepare(engine): runs once a model is found, before the notes; may return a new transcript.
 * @returns {Promise<{ text: string, engineLabel: string, note: string, usedModel: boolean, engine?: object }>}
 */
export async function runTranscriptTidy({ transcript: rawTranscript, style: wanted = "lecture", customPrompt = "", reference = "", map = null, pdfName = "", pref = "auto", config = {}, deps, prepare, onToken, onProgress, signal }) {
  let transcript = rawTranscript;
  const mapped = isMappedStyle(wanted) && map?.sections?.length > 0;
  const style = isMappedStyle(wanted) && !mapped ? "lecture" : wanted;
  const resolve = deps?.resolveEngine || ((p, c, d, prog) => resolveEngine(p, c, undefined, prog));
  const finish = (result, engine, notes = []) => {
    const raw = String(result.text || "").trim();
    return {
      // Enhance keeps your lines byte for byte, so the Markdown cleanup (headings, bold labels) stays off.
      text: style === "enhance" ? raw : tidyMarkdown(raw).text.trim(),
      engineLabel: describeEngine(engine),
      note: [...notes, result.note].filter(Boolean).join(" "),
      usedModel: true,
      engine,
    };
  };
  const basic = (note) => ({
    text: mapped ? basicMapped(map, { style, pdfName }) : basicTidy(transcript),
    engineLabel: describeEngine(null),
    note: [note, `No language model was available, so the notes are the transcript in paragraphs${mapped ? " under the study map's headings" : ""}. Set up Ollama or the built-in model in AI settings, then use Re-tidy.`].filter(Boolean).join(" "),
    usedModel: false,
  });
  if (!String(transcript || "").trim()) return { text: "", engineLabel: "", note: "Nothing was transcribed.", usedModel: false };

  const pick = pref === "basic" ? "auto" : pref;
  onProgress?.({ phase: "loading", message: "Finding a language model…" });
  const { engine, note: resolveNote } = await resolve(pick, config, undefined, onProgress);
  if (!engine) return basic(resolveNote);
  if (prepare) {
    // e.g. term spelling fixes with the same model; must not stop the notes if it fails.
    try {
      transcript = (await prepare(engine)) ?? transcript;
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) throw err;
    }
  }
  const run = (eng) => {
    if (style === "routed" && mapped) return tidyRouted({ engine: eng, map, pdfName, onToken, onProgress, signal });
    if (style === "enhance" && mapped) return tidyEnhance({ engine: eng, map, pdfName, onToken, onProgress, signal });
    return tidyWithEngine({ engine: eng, transcript, style, customPrompt, reference, onToken, onProgress, signal });
  };
  try {
    onProgress?.({ phase: "loading", message: loadingMessage(engine) });
    return finish(await run(engine), engine, [resolveNote]);
  } catch (err) {
    if (isAbortError(err) || signal?.aborted) throw err;
    const failed = `${describeEngine(engine)} failed: ${err?.message || err}.`;
    if (engine.id !== "builtin") {
      const fb = await resolve("builtin", config, undefined, onProgress).catch(() => ({}));
      if (fb?.engine?.id === "builtin") {
        try {
          return finish(await run(fb.engine), fb.engine, [`${failed} Used the built-in model instead.`]);
        } catch (fbErr) {
          if (isAbortError(fbErr) || signal?.aborted) throw fbErr;
        }
      }
    }
    return basic(failed);
  }
}

function loadingMessage(engine) {
  if (engine.id === "ollama") return `Loading ${engine.model}…`;
  if (engine.id === "builtin") return "Loading the built-in model…";
  return `Contacting ${engine.label}…`;
}
