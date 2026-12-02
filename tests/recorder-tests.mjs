/**
 * Recorder pieces that don't need a microphone or whisper.cpp: the pause-based chunker, PCM
 * conversion, the transcript .md (live header, entries, page markers, Re-tidy splice), and the
 * AI tidy map-reduce with a fake engine.
 * Run: node tests/recorder-tests.mjs
 */
import { createNodeHarness } from "./node-harness.mjs";
import { PcmChunker, SAMPLE_RATE, floatToPcm16 } from "../js/core/pcmChunker.js";
import {
  NOTES_PENDING,
  addTranscriptLink,
  buildTranscriptDoc,
  chunkPrompt,
  cleanSegments,
  dropOverlap,
  entriesFromAi,
  formatClock,
  keyTerms,
  liveHeader,
  nearbyTerms,
  promptTail,
  promptTermList,
  rankDictionary,
  renderEntries,
  replaceNotes,
  splitTranscriptDoc,
  transcriptForAi,
} from "../js/core/transcriptDoc.js";
import { basicTidy, runTranscriptTidy, splitTranscript, tidyWithEngine } from "../js/core/transcriptTidy.js";
import { entriesFromSegments, pageAtTime } from "../js/core/secondPass.js";
import { buildRecoverySession, recoverySummary } from "../js/core/recorderRecovery.js";
import { addLevels, blockLevel, newLevels, speakerFor } from "../js/core/speakers.js";
import { applyTermFixes, buildVocabulary, fixTranscriptTerms, parseTermFixes } from "../js/core/termFix.js";
import { blockSeconds, firstAudioEmbed, stampSeconds } from "../js/notePlayer.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const { test, finish } = createNodeHarness("recorder");

function tone(sec, amp = 0.2) {
  const out = new Float32Array(Math.round(sec * SAMPLE_RATE));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * 220 * i) / SAMPLE_RATE);
  return out;
}

/** Speech-like: 250 ms syllables with 80 ms dips between them (too short to count as a pause). */
function talk(sec, amp = 0.2) {
  const out = tone(sec, amp);
  const period = Math.round(0.33 * SAMPLE_RATE);
  const gap = Math.round(0.08 * SAMPLE_RATE);
  for (let i = 0; i < out.length; i++) if (i % period >= period - gap) out[i] *= 0.02;
  return out;
}

function noise(sec, amp = 0.001) {
  const out = new Float32Array(Math.round(sec * SAMPLE_RATE));
  let seed = 7;
  for (let i = 0; i < out.length; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    out[i] = amp * ((seed / 0x7fffffff) * 2 - 1);
  }
  return out;
}

/** Feed in 100 ms blocks, like the worklet does. */
function feed(chunker, ...parts) {
  const chunks = [];
  for (const part of parts) {
    for (let i = 0; i < part.length; i += 1600) chunks.push(...chunker.push(part.subarray(i, i + 1600)));
  }
  return chunks;
}

await test("note player: stamps, block ids, and audio embed", ({ assertEq }) => {
  assertEq(stampSeconds("[12:30] Me:"), 750);
  assertEq(stampSeconds("1:05"), 65);
  assertEq(stampSeconds("not a stamp"), null);
  assertEq(blockSeconds("t1230"), 750);
  assertEq(blockSeconds("^t10230"), 3750);
  assertEq(blockSeconds("nope"), null);
  assertEq(firstAudioEmbed(buildTranscriptDoc({ meta: { title: "X" }, entries: [], audioName: "L05.webm" })), "L05.webm");
  assertEq(firstAudioEmbed("# Note\n\nHello"), null);
});

await test("chunker cuts in the first pause after the minimum length", ({ assert, assertEq }) => {
  const c = new PcmChunker();
  const chunks = feed(c, noise(1), talk(24), noise(1.2), talk(8));
  assertEq(chunks.length, 1, "one chunk");
  const [ch] = chunks;
  assertEq(ch.startSec, 0);
  assert(ch.endSec > 25 && ch.endSec < 26.3, `cut in the pause, got ${ch.endSec}`);
  assert(ch.speech, "speech chunk");
  assertEq(ch.pcm.length, Math.round(ch.endSec * SAMPLE_RATE), "pcm length matches times");
  assert(Math.abs(c.startSec - ch.endSec) < 1e-9, "next chunk starts where this ended");
});

await test("chunker never exceeds the maximum when nobody pauses", ({ assert }) => {
  const c = new PcmChunker({ maxSec: 40 });
  const chunks = feed(c, talk(85));
  assert(chunks.length >= 2, `got ${chunks.length}`);
  assert(chunks.every((ch) => ch.speech), "all speech");
  for (const ch of chunks) assert(ch.endSec - ch.startSec - ch.overlapSec <= 40.001, `chunk ${ch.endSec - ch.startSec}s`);
  for (let i = 1; i < chunks.length; i++) assert(Math.abs(chunks[i].startSec + chunks[i].overlapSec - chunks[i - 1].endSec) < 1e-9, "contiguous");
});

await test("each chunk after the first repeats the last half second of the one before", ({ assert, assertEq }) => {
  const c = new PcmChunker({ minSec: 8, maxSec: 15 });
  const chunks = feed(c, talk(40));
  assert(chunks.length >= 2, `got ${chunks.length}`);
  assertEq(chunks[0].overlapSec, 0);
  const [a, b] = chunks;
  assertEq(b.overlapSec, 0.5);
  assert(Math.abs(b.startSec - (a.endSec - 0.5)) < 1e-9, `starts 0.5 s early: ${b.startSec} vs ${a.endSec}`);
  assertEq(b.pcm.length, Math.round((b.endSec - b.startSec) * SAMPLE_RATE));
  const n = 0.5 * SAMPLE_RATE;
  assert(a.pcm.subarray(a.pcm.length - n).every((v, i) => v === b.pcm[i]), "the overlap is the same audio");
  assert(chunks.every((ch) => ch.endSec - ch.startSec - ch.overlapSec <= 15.001), "8–15 s chunks for the GPU");
});

await test("chunker marks a silent stretch as no speech", ({ assert, assertEq }) => {
  const c = new PcmChunker();
  const chunks = feed(c, noise(45));
  assert(chunks.length >= 1);
  assertEq(chunks[0].speech, false);
});

await test("pending and flush cover exactly what wasn't cut", ({ assert, assertEq }) => {
  const c = new PcmChunker();
  feed(c, tone(12));
  const p = c.pending(5);
  assertEq(p.pcm.length, 5 * SAMPLE_RATE);
  assert(Math.abs(p.startSec - 7) < 1e-9, `pending start ${p.startSec}`);
  assertEq(c.pending(30).pcm.length, 12 * SAMPLE_RATE);
  const last = c.flush();
  assertEq(last.endSec, 12);
  assertEq(c.flush(), null);
});

await test("dropOverlap removes words the previous chunk already ended with", ({ assertEq }) => {
  const prev = "The zona glomerulosa makes aldosterone.";
  const segs = [
    { t0: 0.1, t1: 2, text: "makes aldosterone. The zona fasciculata" },
    { t0: 2, t1: 4, text: "makes cortisol." },
  ];
  assertEq(dropOverlap(segs, prev, 0.5).map((s) => s.text).join(" | "), "The zona fasciculata | makes cortisol.");
  assertEq(dropOverlap([{ t0: 0, t1: 0.6, text: "Aldosterone." }, ...segs.slice(1)], prev, 0.5).map((s) => s.text).join(" | "), "makes cortisol.", "a fully repeated segment is dropped");
  assertEq(dropOverlap(segs, prev, 0).length, 2, "no overlap, nothing dropped");
  assertEq(dropOverlap([{ t0: 3, t1: 4, text: "aldosterone again" }], prev, 0.5)[0].text, "aldosterone again", "only at the very start");
  assertEq(dropOverlap([{ t0: 0, t1: 1, text: "Renin rises." }], prev, 0.5)[0].text, "Renin rises.", "new words are kept");
});

await test("float to 16-bit PCM clamps and scales", ({ assertEq }) => {
  const bytes = floatToPcm16(new Float32Array([1, -1, 0, 0.5, 3]));
  const ints = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
  assertEq([...ints].join(","), "32767,-32768,0,16383,32767");
  assertEq(bytes.byteLength, 10);
});

await test("cleanSegments drops Whisper's silence hallucinations", ({ assertEq }) => {
  const out = cleanSegments([
    { t0: 0, t1: 2, text: " [BLANK_AUDIO]" },
    { t0: 2, t1: 5, text: " The adrenal cortex has three zones." },
    { t0: 5, t1: 6, text: "Thank you for watching!" },
    { t0: 6, t1: 7, text: "(music)" },
    { t0: 7, t1: 8, text: "you", noSpeech: 0.5 },
    { t0: 8, t1: 9, text: "garbled", noSpeech: 0.95 },
    { t0: 9, t1: 12, text: "  Glomerulosa makes   aldosterone. " },
  ]);
  assertEq(out.map((s) => s.text).join(" | "), "The adrenal cortex has three zones. | Glomerulosa makes aldosterone.");
});

await test("prompt carries lecture terms and the last words said", ({ assert, assertEq }) => {
  const pages = [
    { page: 1, text: "Adrenal insufficiency: Addison disease. Cortisol and aldosterone deficiency. Hyperpigmentation." },
    { page: 2, text: "Addison disease causes hyperkalemia. Cortisol replacement with hydrocortisone. Addison again." },
  ];
  const terms = keyTerms(pages);
  assert(terms.includes("Addison"), `terms: ${terms}`);
  assert(terms.some((t) => /cortisol/i.test(t)), "cortisol");
  assert(!terms.includes("with"), "no stopwords");
  const tail = promptTail([{ text: "first part." }, { text: "x".repeat(50) }, { text: "last words here" }], 30);
  assert(tail.endsWith("last words here"), tail);
  assert(tail.length <= 30, `tail length ${tail.length}`);
  assertEq(chunkPrompt({ title: "L05 Adrenal", terms: ["Addison", "cortisol"], tail: "so the" }), "L05 Adrenal. Terms: Addison, cortisol. so the");
});

const META = { title: "L05 Adrenal: recording Oct 7", startedAt: Date.UTC(2026, 9, 7, 14, 0), pdfName: "L05 Adrenal.pdf", docId: "doc-1", sources: ["microphone"], model: "base.en", tidyStyle: "lecture" };
const ENTRIES = [
  { t0: 3, page: 1, text: "Today we cover the adrenal gland." },
  { t0: 31, page: 1, text: "The cortex has three zones." },
  { t0: 65, page: 2, text: "Addison disease is primary insufficiency." },
  { t0: 3725, page: 4, text: "Questions at the end." },
];

await test("formatClock handles minutes and hours", ({ assertEq }) => {
  assertEq(formatClock(5), "0:05");
  assertEq(formatClock(65), "1:05");
  assertEq(formatClock(3725), "1:02:05");
});

await test("entries render with page markers only when the page changes", ({ assertEq, assert }) => {
  const md = renderEntries(ENTRIES, { pdfName: "L05 Adrenal.pdf" });
  assertEq((md.match(/\[\[L05 Adrenal\.pdf#page=/g) || []).length, 3, "three page markers");
  assert(md.includes("[[L05 Adrenal.pdf#page=2|Page 2]]"));
  assert(md.includes("**[1:05]** Addison disease is primary insufficiency."));
  const cont = renderEntries([{ t0: 90, page: 2, text: "More." }], { pdfName: "L05 Adrenal.pdf", prevPage: 2 });
  assert(!cont.includes("#page="), "no repeat marker across appends");
  assert(!renderEntries(ENTRIES).includes("#page="), "no PDF, no markers");
});

await test("live file (header + appended entries) parses like the final file", ({ assertEq, assert }) => {
  const live = liveHeader(META) + renderEntries(ENTRIES.slice(0, 2), { pdfName: META.pdfName }) + renderEntries(ENTRIES.slice(2), { pdfName: META.pdfName, prevPage: 1 });
  const parts = splitTranscriptDoc(live);
  assert(parts, "parses");
  assertEq(parts.notes, NOTES_PENDING);
  assert(live.startsWith("---\ntype: transcript\n"), "frontmatter first");
  assert(live.includes('source: "[[L05 Adrenal.pdf]]"'));
  assert(live.includes("tags: [type/transcript, source/pdf-editor]"));
  assert(live.includes("status: active"));
  const final = buildTranscriptDoc({ meta: { ...META, durationSec: 3730 }, entries: ENTRIES, notes: "## Adrenal\n- three zones", audioName: "L05 Adrenal - Transcript 2026-10-07 1400.webm" });
  assert(final.includes("status: done"));
  assert(final.includes('duration: "1:02:10"'));
  assert(final.includes("![[L05 Adrenal - Transcript 2026-10-07 1400.webm]]"));
  assertEq(transcriptForAi(splitTranscriptDoc(final).transcript), transcriptForAi(parts.transcript), "same transcript either way");
});

await test("transcript for the AI is plain timestamp and page lines", ({ assertEq }) => {
  const text = transcriptForAi(renderEntries(ENTRIES.slice(0, 3), { pdfName: META.pdfName }));
  assertEq(text, "[Page 1]\n[0:03] Today we cover the adrenal gland.\n[0:31] The cortex has three zones.\n[Page 2]\n[1:05] Addison disease is primary insufficiency.");
});

await test("Re-tidy swaps the notes, updates tidy-style, keeps the transcript byte for byte", ({ assertEq, assert, assertThrows }) => {
  const doc = buildTranscriptDoc({ meta: META, entries: ENTRIES, notes: "old notes" });
  const tIdx = doc.indexOf("## Transcript");
  const next = replaceNotes(doc, "## Decisions\n- none", "meeting");
  assertEq(next.slice(next.indexOf("## Transcript")), doc.slice(tIdx), "transcript untouched");
  assert(next.includes("tidy-style: meeting"));
  assert(!next.includes("old notes"));
  assertEq(splitTranscriptDoc(next).notes, "## Decisions\n- none");
  const noStyle = doc.replace(/^tidy-style:.*\n/m, "");
  assert(replaceNotes(noStyle, "x", "summary").includes("tidy-style: summary\n---"), "adds the field");
  assertThrows(() => replaceNotes("# Just a note", "x"), "not a transcript");
});

await test("embedded link list replaces an entry with the same file name", ({ assertEq }) => {
  let links = addTranscriptLink(null, { file: "A - Transcript 1.md", title: "One", created: "2026-10-07T09:00:00Z" });
  links = addTranscriptLink(links, { file: "A - Transcript 2.md", created: "2026-10-07T08:00:00Z" });
  links = addTranscriptLink(links, { file: "a - transcript 1.md", title: "One again", created: "2026-10-07T09:00:00Z" });
  assertEq(links.transcripts.length, 2);
  assertEq(links.transcripts[0].file, "A - Transcript 2.md", "sorted by created");
  assertEq(links.transcripts[1].title, "One again");
  assertEq(links.transcripts[0].title, "A - Transcript 2", "title defaults to the file name");
});

const LONG = Array.from({ length: 120 }, (_, i) => `[${formatClock(i * 30)}] Sentence number ${i} about the adrenal cortex and its hormones.`).join("\n");

function fakeEngine(contextTokens = 2000) {
  const calls = [];
  return {
    calls,
    engine: {
      id: "ollama",
      label: "Ollama",
      model: "fake",
      contextTokens,
      async chat({ system, user, onToken }) {
        calls.push({ system, user });
        const out = system.startsWith("Merge") || /Merge these/.test(system) ? `MERGED(${(user.match(/^Part \d+:/gm) || []).length})` : `notes for ${(user.match(/^\[/gm) || []).length} lines`;
        onToken?.(out, out);
        return out;
      },
    },
  };
}

await test("splitTranscript never splits a line and respects the budget", ({ assert, assertEq }) => {
  const parts = splitTranscript(LONG, 400);
  assert(parts.length > 1);
  assertEq(parts.join("\n"), LONG);
  for (const p of parts) assert(p.length / 4 <= 400 + 30, `part of ${p.length} chars`);
});

await test("short transcript: one call, no merge", async ({ assertEq }) => {
  const { engine, calls } = fakeEngine(32000);
  const res = await tidyWithEngine({ engine, transcript: LONG.split("\n").slice(0, 5).join("\n"), style: "lecture" });
  assertEq(calls.length, 1);
  assertEq(res.text, "notes for 5 lines");
});

await test("long transcript: map over parts, then merge", async ({ assert, assertEq }) => {
  const { engine, calls } = fakeEngine(2000);
  const steps = [];
  const res = await tidyWithEngine({ engine, transcript: LONG, style: "meeting", onProgress: (p) => steps.push(p.message) });
  const n = calls.length - 1;
  assert(n > 1, `parts ${n}`);
  assertEq(res.text, `MERGED(${n})`);
  assert(/part 1 of/.test(calls[0].system), "part note in prompt");
  assert(steps.some((s) => /Combining/.test(s)));
  const total = calls.slice(0, n).reduce((sum, c) => sum + (c.user.match(/^\[/gm) || []).length, 0);
  assertEq(total, 120, "every line sent exactly once");
});

await test("verbatim long transcript: parts joined in order, no merge call", async ({ assert, assertEq }) => {
  const { engine, calls } = fakeEngine(2000);
  const res = await tidyWithEngine({ engine, transcript: LONG, style: "verbatim" });
  assert(calls.length > 1);
  assert(!calls.some((c) => /Merge/.test(c.system)), "no merge");
  assertEq(res.text.split("\n\n").length, calls.length);
});

await test("custom style sends the user's instructions", async ({ assert }) => {
  const { engine, calls } = fakeEngine(32000);
  await tidyWithEngine({ engine, transcript: "[0:00] hi", style: "custom", customPrompt: "List every drug mentioned." });
  assert(calls[0].system.startsWith("List every drug mentioned."));
});

await test("no language model: transcript in paragraphs", async ({ assert, assertEq }) => {
  const res = await runTranscriptTidy({
    transcript: "[Page 3]\n[0:05] Hello there.",
    deps: { resolveEngine: async () => ({ engine: null, note: "" }) },
  });
  assertEq(res.usedModel, false);
  assertEq(res.text, basicTidy("[Page 3]\n[0:05] Hello there."));
  assert(res.text.includes("**0:05** Hello there."));
  assert(/Re-tidy/.test(res.note));
});

await test("failing engine falls back to the built-in model", async ({ assertEq, assert }) => {
  const builtin = fakeEngine(32000).engine;
  builtin.id = "builtin";
  builtin.label = "Built-in";
  const asked = [];
  const res = await runTranscriptTidy({
    transcript: "[0:00] one\n[0:30] two",
    pref: "auto",
    deps: {
      resolveEngine: async (pick) => {
        asked.push(pick);
        if (pick === "builtin") return { engine: builtin };
        return { engine: { id: "ollama", label: "Ollama", contextTokens: 8000, chat: async () => { throw new Error("connection refused"); } } };
      },
    },
  });
  assertEq(asked.join(","), "auto,builtin");
  assertEq(res.usedModel, true);
  assert(/Used the built-in model instead/.test(res.note), res.note);
});

await test("stopping the tidy is not swallowed as a failure", async ({ assert }) => {
  const controller = new AbortController();
  controller.abort();
  let threw = null;
  try {
    await runTranscriptTidy({
      transcript: "[0:00] one",
      signal: controller.signal,
      deps: {
        resolveEngine: async () => ({
          engine: { id: "ollama", label: "Ollama", contextTokens: 8000, chat: async () => { throw Object.assign(new Error("Stopped."), { name: "AbortError" }); } },
        }),
      },
    });
  } catch (err) {
    threw = err;
  }
  assert(threw?.name === "AbortError", `got ${threw}`);
});

// ---------- terms, term fixes, second pass ----------

await test("nearby slide terms come before the rest of the deck", ({ assert }) => {
  const pages = [
    { page: 1, text: "Fibroblast fibroblast fibroblast collagen collagen" },
    { page: 4, text: "Steroidogenesis" },
    { page: 5, text: "Pheochromocytoma" },
    { page: 9, text: "Osteoclast" },
  ];
  const terms = nearbyTerms(pages, 4).map((t) => t.toLowerCase());
  const at = (w) => terms.indexOf(w);
  assert(at("steroidogenesis") >= 0 && at("pheochromocytoma") >= 0, terms.join(","));
  assert(Math.max(at("steroidogenesis"), at("pheochromocytoma")) < Math.min(at("fibroblast"), at("osteoclast")), terms.join(","));
});

await test("dictionary terms: only ones the PDF or speech mention, My words first in the prompt", ({ assert, assertEq }) => {
  const dict = rankDictionary(
    [
      { term: "Krebs cycle", kind: "title" },
      { term: "Zona glomerulosa", kind: "heading" },
      { term: "Cushing syndrome", kind: "title" },
      { term: "Stuff I typed", kind: "mine" },
    ],
    { pdfText: "The zona glomerulosa makes aldosterone.", recentText: "cushing syndrome from steroids" },
  );
  assertEq(dict.join(","), "Zona glomerulosa,Cushing syndrome");
  const list = promptTermList({ mine: ["Dr. Okafor"], slide: ["aldosterone", "cortisol"], dict });
  assertEq(list.join(","), "Dr. Okafor,aldosterone,cortisol,Zona glomerulosa,Cushing syndrome");
  const tight = promptTermList({ mine: ["Dr. Okafor"], slide: Array.from({ length: 80 }, (_, i) => `slideterm${i}`), dict, maxChars: 200, dictChars: 60 });
  assert(tight.includes("Zona glomerulosa"), "dictionary keeps its share");
});

await test("term fixes respell misheard terms as the slides spell them, leave real words alone", ({ assert, assertEq }) => {
  const vocab = buildVocabulary({
    pages: [{ page: 1, text: "Zona glomerulosa secretes aldosterone. Hyperpigmentation in Addison disease. Cortisol and cortisone." }],
    dictTerms: [{ term: "Aldosteronism", kind: "title" }],
  });
  const entries = [
    { t0: 0, page: 1, text: "The zona glomerulazamaxa makes aldosterone." },
    { t0: 9, page: 1, text: "Patients get hyper pigmentation, and cortisone is not cortisol." },
    { t0: 20, page: 1, text: "Primary aldosteronism is common." },
  ];
  const res = fixTranscriptTerms(entries, vocab, { isKnown: (w) => w === "common" });
  assertEq(res.entries[0].text, "The zona glomerulosa makes aldosterone.");
  assert(/hyperpigmentation,/i.test(res.entries[1].text) && !/hyper pigmentation/i.test(res.entries[1].text), res.entries[1].text);
  assert(/cortisone is not cortisol/.test(res.entries[1].text), "a different form of the same stem is kept");
  assertEq(res.entries[2], entries[2], "unchanged entries are the same objects");
  assertEq(entries[0].text, "The zona glomerulazamaxa makes aldosterone.", "input not mutated");
  assertEq(res.count, 2);
});

await test("model term fixes are applied only when the new spelling is in the PDF or dictionary", ({ assertEq }) => {
  const fixes = parseTermFixes('Sure: [{"from":"glomerula zoma","to":"zona glomerulosa"},{"from":"heart","to":"hearts"},{"from":"pheo","to":"pheochromocytoma"}]');
  assertEq(fixes.length, 3);
  const res = applyTermFixes([{ t0: 0, text: "In the glomerula zoma the heart and pheo." }], fixes, { pdfText: "Zona glomerulosa", dictTerms: [{ term: "Pheochromocytoma" }] });
  assertEq(res.entries[0].text, "In the zona glomerulosa the heart and pheochromocytoma.");
  assertEq(parseTermFixes("no json here").length, 0);
});

await test("second pass: segments become paragraphs on the recorded page timeline", ({ assertEq }) => {
  const timeline = [{ t: 0, page: 1 }, { t: 20, page: 2 }];
  assertEq(pageAtTime(timeline, 19.9), 1);
  assertEq(pageAtTime(timeline, 20), 2);
  const entries = entriesFromSegments(
    [
      { t0: 0, t1: 4, text: "Welcome." },
      { t0: 4.5, t1: 9, text: "Today the adrenal." },
      { t0: 15, t1: 18, text: "After a pause." },
      { t0: 21, t1: 25, text: "Slide two." },
      { t0: 26, t1: 27, text: "[BLANK_AUDIO]" },
    ],
    timeline,
    { speakerAt: (t0) => (t0 < 21 ? "Them" : "Me") },
  );
  assertEq(JSON.stringify(entries), JSON.stringify([
    { t0: 0, page: 1, speaker: "Them", text: "Welcome. Today the adrenal." },
    { t0: 15, page: 1, speaker: "Them", text: "After a pause." },
    { t0: 21, page: 2, speaker: "Me", text: "Slide two." },
  ]));
});

await test("Me/Them: the source with twice the energy speaks; unclear, silent or unmeasured stays unlabelled", ({ assertEq }) => {
  assertEq(blockLevel(new Float32Array(1600).fill(0.1)), 1000);
  const lv = newLevels();
  // 0-3 s me, 3-6 s them, 6-8 s both, 8-9 s silence; nothing measured after 9 s.
  for (let i = 0; i < 90; i++) {
    const t = i / 10;
    const [mic, sys] = t < 3 ? [800, 150] : t < 6 ? [200, 900] : t < 8 ? [600, 550] : [5, 3];
    addLevels(lv, t, mic, sys);
  }
  assertEq(speakerFor(lv, 0.4, 2.6), "Me");
  assertEq(speakerFor(lv, 3.2, 5.9), "Them");
  assertEq(speakerFor(lv, 6.1, 7.9), "");
  assertEq(speakerFor(lv, 8.1, 8.9), "");
  assertEq(speakerFor(lv, 9.5, 12), "");
  assertEq(speakerFor(JSON.parse(JSON.stringify(lv)), 0.4, 2.6), "Me", "survives the sidecar's JSON");
  assertEq(speakerFor(null, 0, 3), "");
});

await test("Me/Them labels render in the transcript, reach the AI and parse back", ({ assertEq }) => {
  const md = renderEntries([
    { t0: 750, page: 3, speaker: "Me", text: "Can you send the budget?" },
    { t0: 755, page: 3, speaker: "Them", text: "Yes, by Friday." },
    { t0: 760, page: 3, text: "Unlabelled." },
  ], { pdfName: "Deck.pdf" });
  assertEq(md.includes("**[12:30] Me:** Can you send the budget? ^t1230"), true, md);
  const ai = transcriptForAi(md);
  assertEq(ai, "[Page 3]\n[12:30] Me: Can you send the budget?\n[12:35] Them: Yes, by Friday.\n[12:40] Unlabelled.");
  const back = entriesFromAi(ai).entries;
  assertEq(back.map((e) => `${e.speaker || "-"}|${e.text}`).join(" / "), "Me|Can you send the budget? / Them|Yes, by Friday. / -|Unlabelled.");
});

await test("recording sidecar: saved while recording, listed after a crash, recovered", async ({ assert, assertEq }) => {
  const requireCjs = createRequire(import.meta.url);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rec-sidecar-"));
  const electronPath = requireCjs.resolve("electron");
  const handlers = {};
  requireCjs.cache[electronPath] = {
    id: electronPath,
    filename: electronPath,
    loaded: true,
    exports: { app: { getPath: () => dir, whenReady: () => new Promise(() => {}) }, ipcMain: { handle: (n, f) => (handlers[n] = f) }, dialog: {} },
  };
  const tfPath = requireCjs.resolve("../electron/transcriptFiles.cjs");
  const { allowPath } = requireCjs("../electron/fileSave.cjs");
  let tf = requireCjs(tfPath);
  const pdf = path.join(dir, "L4 Adrenal.pdf");
  fs.writeFileSync(pdf, "%PDF-1.4\n");
  allowPath(pdf);
  const t = await tf.createTranscript({ pdfPath: pdf, startedAt: Date.now() });
  const { id } = await tf.beginPcm({ transcriptId: t.id, meta: { title: "L4 Adrenal" }, terms: ["aldosterone"] });
  await tf.appendPcm({ id, bytes: new Uint8Array(64000) });
  let bad = await tf.appendPcm({ id, bytes: new Uint8Array(3) }).catch((e) => e);
  assert(bad instanceof Error, "odd byte count refused");
  await tf.updatePcmState({ id, state: "stopped", timeline: [{ t: 0, page: 1 }, { t: "x" }], audioSec: 2, transcriptPath: "C:\\elsewhere.md" });
  bad = await tf.updatePcmState({ id, state: "exploded" }).catch((e) => e);
  assert(bad instanceof Error, "unknown state refused");
  const side = await tf.readSidecar(id);
  assertEq(side.state, "stopped");
  assertEq(side.transcriptPath, t.path, "the page can't change where the transcript goes");
  assertEq(JSON.stringify(side.timeline), JSON.stringify([{ t: 0, page: 1 }]));
  assertEq(side.terms.join(","), "aldosterone");
  assertEq((await tf.pendingRecordings()).length, 0, "this run's open recording isn't offered");

  delete requireCjs.cache[tfPath];
  tf = requireCjs(tfPath);
  const pending = await tf.pendingRecordings();
  assertEq(pending.length, 1);
  assertEq(`${pending[0].id}|${pending[0].title}|${pending[0].durationSec}|${pending[0].transcriptName}`, `${id}|L4 Adrenal|2|${t.name}`);
  const rec = await tf.recoverPcm({ id });
  assertEq(rec.path, t.path);
  assertEq(fs.statSync(tf.pcmFileFor(id)).size, 64000);
  await tf.discardPcm({ id });
  assertEq((await tf.pendingRecordings()).length, 0);
  bad = await tf.readSidecar("../../etc").catch((e) => e);
  assert(bad instanceof Error, "ids are checked");
  delete requireCjs.cache[electronPath];
  fs.rmSync(dir, { recursive: true, force: true });
});

await test("buildRecoverySession: live transcript and sidecar timeline", ({ assert, assertEq }) => {
  const md = buildTranscriptDoc({
    meta: { title: "L4: recording", startedAt: 1, pdfName: "L4.pdf", tidyStyle: "lecture" },
    entries: [{ t0: 12, text: "aldosterone rises", page: 2 }],
  });
  const rec = {
    transcriptId: "00000000-0000-4000-8000-000000000001",
    path: "/vault/L4-transcript.md",
    name: "L4-transcript.md",
    text: md,
    sidecar: {
      id: "00000000-0000-4000-8000-000000000099",
      meta: { title: "L4: recording", pdfName: "L4.pdf", tidyStyle: "lecture", startedAt: 1 },
      timeline: [{ t: 0, page: 1 }, { t: 12, page: 2 }],
      terms: ["aldosterone"],
      audioSec: 90,
      pdfPath: "C:\\course\\L4.pdf",
    },
  };
  const pending = { id: rec.sidecar.id, durationSec: 95, title: "L4" };
  const s = buildRecoverySession(rec, pending, { pass2: "small.en" });
  assertEq(s.entries.length, 1);
  assertEq(s.entries[0].text, "aldosterone rises");
  assertEq(s.pcmId, rec.sidecar.id);
  assertEq(s.audioSec, 95);
  assertEq(s.pages.length, 2);
  assertEq(s.pass2, "small.en");
  assertEq(s.linkedToPdf, true);
  assert(recoverySummary(pending).includes("L4"));
});

finish();
