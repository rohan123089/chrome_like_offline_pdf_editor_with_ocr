/**
 * Study's quiz view: practice questions that already live in your Markdown notes (practice sets,
 * Study Journey recall prompts, flashcards), mixed with the lecture deck if you like. Questions are
 * read from the notes every time; nothing is copied into them or written back. The notes that explain
 * the current question open in a column to the left of the quiz.
 */

import { orderLabel, statusOf } from "./core/studyDeck.js";
import { describeProfile } from "./core/mdQuiz.js";
import { enhanceObsidian, renderObsidianHtml } from "./core/obsidianMarkdown.js";
import {
  collect,
  contextKey,
  dedupeSources,
  defaultSelection,
  gradeNoteQuestion,
  loadProgress,
  loadSelection,
  makeSource,
  pickFrom,
  saveQuestionProgress,
  applySharedProgress,
  saveSelection,
  shortSourceLabel,
  statsOf,
  toggleSource,
  withSource,
  withoutSource,
} from "./core/quizSources.js";
import { createReferenceViewer } from "./referenceViewer.js";
import { createSourcePicker } from "./quizSourcePicker.js";

const LETTERS = "ABCDEFGH";
const TYPE_LABEL = { short: "Short answer", mcq: "Multiple choice", truefalse: "True / false", flashcard: "Flashcard" };

/**
 * @param {{
 *   $: (id: string) => HTMLElement|null,
 *   storage?: Storage,
 *   status: (msg: string) => void,
 *   env: object,          // note access: readNote, findNote, folderNotes, listNotes, pickFolder, screen, screenOptions, …
 *   deck: { questions: () => object[], grade: (id: string, correct: boolean) => void, jumpToSource?: (q: object) => void },
 *   getContext: () => { pdfKey: string, hasPdf: boolean, screenKind: string },
 *   onActiveChange?: (active: boolean) => void,
 * }} deps
 */
/** "Question? Answer", "Question → Answer" or "Question — Answer": the answer part, if there is one. */
export function splitLookBack(text) {
  const t = String(text || "").trim();
  const m = t.match(/^(.+?\?)\s+(\S.*)$/s) || t.match(/^(.+?)\s+(?:→|->|—|–)\s+(\S.*)$/s);
  return m ? { question: m[1].trim(), answer: m[2].trim() } : { question: t, answer: "" };
}

export function createQuizPanel(deps) {
  const { $, status, env } = deps;
  const storage = deps.storage ?? globalThis.localStorage;
  let sources = [];
  let ctx = "none";
  let pool = [];
  let reports = [];
  let mode = "new";
  let current = null;
  let revealed = false;
  let graded = false;
  let pickedLetter = "";
  let round = { seen: new Set(), answered: 0, right: 0, wrong: 0 };
  let listFilter = "all";
  let srcFilter = "all";
  let groupFilter = "all";
  let active = false;
  let isOpen = false;
  let token = 0;
  let screenTimer = 0;
  let screenSig = "";
  let progress = {};

  const show = (id, visible) => {
    const el = $(id);
    if (el) el.hidden = !visible;
  };
  const setText = (id, text) => {
    const el = $(id);
    if (el) el.textContent = text;
  };

  const refs = createReferenceViewer({
    tabsEl: $("quizRefsTabs"),
    bodyEl: $("quizRefsBody"),
    titleEl: $("quizRefsTitle"),
    subEl: $("quizRefsSub"),
    obsidianBtn: $("quizRefsObsidianBtn"),
    sideBtn: $("quizRefsSideBtn"),
    env,
  });

  const picker = createSourcePicker({ $, storage, env, status, apply: (list) => setSources(list) });

  // Picture object URLs for the question on screen; freed when the next question is drawn.
  let imageUrls = [];
  const revokeImages = () => {
    for (const u of imageUrls) URL.revokeObjectURL(u);
    imageUrls = [];
  };

  async function setRich(el, text) {
    if (!el) return;
    const src = String(text || "");
    if (!/[$*_=`[\]#<>|\\\n]/.test(src)) {
      el.textContent = src;
      return;
    }
    const q = current;
    const entry = q?.noteEntry;
    const { html } = await renderObsidianHtml(src);
    if (q !== current) return;
    el.innerHTML = html;
    // Pictures in the note (![[x.png]], ![](x.png)) load from beside the note; clicking one enlarges it.
    await enhanceObsidian(el, {
      loadImage:
        env.loadImage && entry
          ? async (imgSrc) => {
              const blob = await env.loadImage(entry, imgSrc).catch(() => null);
              if (!blob || q !== current) return null;
              const url = URL.createObjectURL(blob);
              imageUrls.push(url);
              return url;
            }
          : null,
    });
  }

  // ---------- sources ----------

  const screenSignature = () => (env.screenOptions?.() || []).map((o) => o.label).join("|");

  const hasNoteSource = () => sources.some((s) => s.enabled && s.kind !== "deck");

  async function init() {
    srcFilter = "all";
    groupFilter = "all";
    const c = deps.getContext();
    ctx = contextKey({ pdfKey: c.hasPdf ? c.pdfKey || "pdf" : "", noteKey: c.hasPdf ? "" : c.screenKey || "" });
    const legacy = c.hasPdf && c.legacyPdfKey ? contextKey({ pdfKey: c.legacyPdfKey }) : "";
    // A lecture remembers its own picks. One that was never set up starts from its deck, not from
    // whatever notes another lecture last used.
    const remembered = loadSelection(storage, ctx, { alt: legacy, allowLast: !c.hasPdf });
    sources = remembered || defaultSelection({ hasPdf: c.hasPdf, screenKind: c.screenKind });
    if (remembered && legacy) saveSelection(storage, ctx, sources);
    // A remembered selection that only had the deck is wrong once there is no PDF.
    if (!c.hasPdf) sources = sources.filter((s) => s.kind !== "deck");
    if (!c.hasPdf && !sources.length) sources = defaultSelection({ hasPdf: false, screenKind: c.screenKind });
    await refresh();
  }

  function persist() {
    saveSelection(storage, ctx, sources);
  }

  async function setSources(list) {
    sources = dedupeSources(list);
    srcFilter = "all";
    groupFilter = "all";
    persist();
    await refresh();
  }

  async function refresh() {
    const my = (token += 1);
    // Notes switched off automatically for having no questions get another chance: they may have some now.
    sources = sources.map((s) => (s.autoOff ? { ...s, enabled: true } : s));
    screenSig = screenSignature();
    progress = loadProgress(storage);
    sources = dedupeSources(sources);
    let result;
    try {
      result = await collect({ sources, env, deckQuestions: () => deps.deck.questions(), progress });
    } catch (error) {
      result = { pool: [], reports: sources.map((source) => ({ source, count: 0, warnings: [], notes: [], error: error?.message || String(error) })) };
    }
    if (my !== token) return;
    pool = result.pool;
    reports = result.reports;
    try {
      await syncSharedProgress(pool);
      if (my !== token) return;
    } catch {
      /* the shared record is optional */
    }
    // Study Journey / group-kit hubs with no questions of their own: leave them off so From stays clean.
    let dirty = false;
    // A pinned folder that was unpinned can never be read again: drop its notes instead of leaving a "!" chip.
    const gone = new Set(reports.filter((r) => r.source.kind !== "current" && /no longer pinned/i.test(r.error || "")).map((r) => r.source.id));
    if (gone.size) {
      sources = sources.filter((s) => !gone.has(s.id));
      reports = reports.filter((r) => !gone.has(r.source.id));
      status(`Removed ${gone.size} source${gone.size === 1 ? "" : "s"} from a folder that is no longer pinned.`);
      dirty = true;
    }
    for (const s of sources) {
      if (s.kind !== "note" || s.enabled === false) continue;
      const r = reports.find((x) => x.source.id === s.id);
      if (!r || r.count || !r.error || !/no questions found/i.test(r.error)) continue;
      s.enabled = false;
      s.autoOff = true;
      dirty = true;
    }
    if (dirty) persist();
    const c = deps.getContext();
    const nowActive = sources.some((s) => s.enabled && s.kind !== "deck") || (!c.hasPdf && isOpen);
    const changed = nowActive !== active;
    active = nowActive;
    if (current && !pool.some((q) => q.uid === current.uid)) current = null;
    const st = statsOf(filtered());
    mode = st.due ? "due" : st.new ? "new" : st.missed ? "missed" : "all";
    round = { seen: new Set(), answered: 0, right: 0, wrong: 0 };
    current = null;
    if (changed) deps.onActiveChange?.(active);
    render();
  }

  /** The app calls this when the document on screen changes; "follow" sources re-read it. */
  function screenChanged() {
    if (!isOpen || !sources.some((s) => s.enabled && s.kind === "current" && s.follow !== false)) return;
    clearTimeout(screenTimer);
    screenTimer = setTimeout(() => {
      // Typing in the note doesn't change what is on screen; opening, closing or switching does.
      if (screenSignature() === screenSig) return;
      refresh().catch(() => {});
    }, 200);
  }

  function pinCurrent(id) {
    const src = sources.find((s) => s.id === id);
    if (!src) return;
    if (src.follow === false) {
      setSources(sources.map((s) => (s.id === id ? { ...s, follow: true } : s)));
      return;
    }
    Promise.resolve(env.screen?.()).then((screen) => {
    if (screen?.kind === "note" && screen.entry) {
      const pinned = makeSource({ kind: "note", entry: screen.entry, label: screen.name?.replace(/\.md$/i, "") || "" });
      setSources(withSource(withoutSource(sources, id), pinned));
    } else {
      setSources(sources.map((s) => (s.id === id ? { ...s, follow: false } : s)));
      status("This note isn't in a pinned folder, so it can only follow the screen.");
    }
    });
  }

  // ---------- filtering ----------

  function filtered() {
    return pool.filter((q) => (srcFilter === "all" || (q.noteName || "Lecture deck") === srcFilter) && (groupFilter === "all" || (q.group?.part || "") === groupFilter));
  }

  // ---------- rendering ----------

  /** What the reader found across the notes in use: counts when all is well, the gaps when not. */
  function healthLine(errors = []) {
    const notes = reports.filter((r) => r.source.enabled).flatMap((r) => r.notes || []).filter((n) => n.profile);
    if (!notes.length) return { short: errors.length ? `⚠ ${errors[0]}` : "", full: errors.join("\n"), ok: false };
    const sum = (k) => notes.reduce((n, x) => n + (x.profile[k] || 0), 0);
    const merged = { total: sum("total"), withChoices: sum("withChoices"), answered: sum("answered"), explained: sum("explained"), lookBack: sum("lookBack"), links: sum("links") };
    const problems = notes
      .filter((n) => n.profile.problems.length)
      .map((n) => `${notes.length > 1 ? `${n.title || n.name}: ` : ""}${n.profile.problems.join("; ")}`);
    const lines = notes.map((n) => `${n.title || n.name}\n  ${describeProfile(n.profile)}${n.profile.problems.length ? `\n  ⚠ ${n.profile.problems.join("; ")}` : ""}`);
    const detail = [...errors.map((e) => `⚠ ${e}`), ...lines, ...reports.flatMap((r) => r.warnings).filter(Boolean)].join("\n");
    if (errors.length) return { short: `⚠ ${errors[0]}`, full: detail, ok: false };
    if (problems.length) return { short: `⚠ ${merged.total} question${merged.total === 1 ? "" : "s"} · ${problems[0]}`, full: detail, ok: false };
    return { short: `✓ ${describeProfile(merged)}`, full: detail, ok: true };
  }

  const CHIP_SHOW = 2;

  function sourceLabel(source, report) {
    if (source.kind === "current") return `Current screen${report?.note ? `: ${report.note.replace(/\.md$/i, "")}` : ""}`;
    if (source.kind === "folder") return `${source.label} /`;
    if (source.kind === "deck") return "Lecture deck";
    return source.label;
  }

  function appendSourceChip(host, source) {
    const report = reports.find((r) => r.source.id === source.id);
    const chip = document.createElement("span");
    chip.className = `quizChip${source.enabled ? "" : " off"}${report?.error ? " problem" : ""}`;
    chip.setAttribute("role", "listitem");
    const full = sourceLabel(source, report);
    chip.title = report?.error || [full, ...(report?.warnings || [])].filter(Boolean).join("\n");
    const label = shortSourceLabel(source, full);
    const name = document.createElement("button");
    name.type = "button";
    name.className = "quizChipName";
    name.dataset.act = "toggle";
    name.dataset.id = source.id;
    name.title = source.enabled ? `${full}\nClick to leave this out for now` : "Click to include again";
    name.textContent = label;
    chip.append(name);
    const count = document.createElement("span");
    count.className = "quizChipCount";
    count.textContent = report?.error ? "!" : String(report?.count ?? "");
    chip.append(count);
    if (source.kind === "current") {
      const f = document.createElement("button");
      f.type = "button";
      f.className = "quizFollow";
      f.dataset.act = "pin";
      f.dataset.id = source.id;
      f.textContent = source.follow === false ? "Follow" : "Pin";
      f.title = source.follow === false ? "Quiz whatever is on screen" : "Keep quizzing this note even when you switch";
      chip.append(f);
    }
    const x = document.createElement("button");
    x.type = "button";
    x.className = "quizChipX";
    x.dataset.act = "remove";
    x.dataset.id = source.id;
    x.setAttribute("aria-label", `Remove ${full}`);
    x.title = `Remove ${full}`;
    x.textContent = "×";
    chip.append(x);
    host.append(chip);
  }

  function renderSources() {
    const chips = $("quizChips");
    if (!chips) return;
    chips.replaceChildren();
    const activeSources = sources.filter((s) => s.enabled !== false);
    const shownList = activeSources.length ? activeSources : sources;
    // Two named chips at most; beyond that From is just a count and Change… holds the checklist.
    if (shownList.length > CHIP_SHOW) {
      const summary = document.createElement("button");
      summary.type = "button";
      summary.className = "quizChip quizChipMore";
      summary.dataset.act = "change";
      const n = shownList.length;
      const notes = shownList.filter((s) => s.kind === "note").length;
      summary.textContent = notes === n ? `${n} notes` : `${n} sources`;
      summary.title = `${n} in total. Open Change… to see or remove them.`;
      chips.append(summary);
    } else {
      for (const source of shownList) appendSourceChip(chips, source);
    }
    // How many questions the picked notes hold: a button that opens the question list.
    const countBtn = $("quizCountBtn");
    if (countBtn) {
      const total = reports.filter((r) => r.source.enabled && !r.error).reduce((n, r) => n + (r.count || 0), 0);
      countBtn.hidden = !reports.some((r) => r.source.enabled);
      countBtn.textContent = `${total} question${total === 1 ? "" : "s"}`;
    }
    const msgs = [];
    for (const r of reports) {
      if (!r.source.enabled) continue;
      if (!r.error) continue;
      // "Current screen has no questions" is normal while you read; it only matters when it is all Study has.
      if (r.source.kind === "current" && /nothing to quiz/i.test(r.error)) {
        if (reports.filter((x) => x.source.enabled).length <= 1) msgs.push("Nothing to quiz on this screen. Open a note with questions, or tap Change… to pick notes.");
        continue;
      }
      msgs.push(`${r.source.kind === "current" ? "Current screen" : r.source.label}: ${r.error}`);
    }
    const msg = $("quizSourcesMsg");
    if (msg) {
      // One line saying what was found in the notes; click it for the per-note breakdown.
      const { short, full, ok } = healthLine(msgs);
      // All is well: say nothing (the counts live in the tooltip). Only problems get a line.
      msg.hidden = !short || ok;
      msg.classList.remove("open");
      msg.classList.toggle("ok", ok);
      msg.dataset.short = short;
      msg.dataset.full = full;
      msg.textContent = short;
      msg.title = "Click for details";
    }
  }

  function renderHeader() {
    const list = filtered();
    const s = statsOf(list);
    const names = [...new Set(pool.filter((q) => q.from === "note").map((q) => q.sourceTitle))];
    setText("studyTitle", names.length === 1 ? names[0] : names.length > 1 ? `${names.length} notes` : "Study");
    setText("studySub", "");
    setText("studyStats", "");
    const bar = $("studyProgress");
    if (bar) {
      for (const seg of bar.querySelectorAll("[data-seg]")) {
        const n = s[seg.dataset.seg] || 0;
        seg.style.flexGrow = String(n);
        seg.hidden = !n;
        seg.title = `${seg.dataset.seg}: ${n}`;
      }
      bar.classList.toggle("empty", !s.total);
    }
    for (const chip of document.querySelectorAll("#quizModes [data-qmode]")) {
      const m = chip.dataset.qmode;
      const n = m === "due" ? s.due : m === "missed" ? s.missed : m === "new" ? s.new : s.total;
      chip.classList.toggle("active", m === mode);
      chip.setAttribute("aria-selected", m === mode ? "true" : "false");
      const c = chip.querySelector(".studyCount");
      if (c) c.textContent = String(n);
    }
  }

  function renderFilters() {
    const names = [...new Set(pool.map((q) => q.noteName || "Lecture deck"))];
    const srcSel = $("quizFilterSource");
    const groups = [...new Set(pool.filter((q) => srcFilter === "all" || (q.noteName || "Lecture deck") === srcFilter).map((q) => q.group?.part).filter(Boolean))];
    show("quizFilters", names.length > 1 || groups.length > 1);
    show("quizFilterSource", names.length > 1);
    if (srcSel) {
      srcSel.replaceChildren(new Option(`All notes (${pool.length})`, "all"));
      for (const n of names) srcSel.append(new Option(`${n.replace(/\.md$/i, "")} (${pool.filter((q) => (q.noteName || "Lecture deck") === n).length})`, n));
      srcSel.value = names.includes(srcFilter) ? srcFilter : "all";
    }
    show("quizFilterGroupWrap", groups.length > 1);
    const gSel = $("quizFilterGroup");
    if (gSel) {
      gSel.replaceChildren(new Option("Whole note", "all"));
      for (const g of groups) gSel.append(new Option(g, g));
      gSel.value = groups.includes(groupFilter) ? groupFilter : "all";
    }
  }

  function emptyMessage() {
    if (!sources.length) return "Choose where Study should pull questions from. Open a note and use Change… → Current screen, or pick notes from your folders.";
    if (!pool.length) {
      const bad = reports.find((r) => r.source.enabled && r.error);
      return bad ? "No questions yet. Open Change… → Quick picks → Notes linked from this note if this is a hub." : "Everything is switched off. Turn a source back on above.";
    }
    return { due: "Nothing is due right now.", missed: "No missed questions. Nice.", new: "No new questions left in this selection.", all: "No questions in this selection." }[mode];
  }

  function render() {
    renderSources();
    show("quizView", active);
    show("studyRefs", active);
    if (!active) return;
    renderHeader();
    renderFilters();
    if (!current) pick();
    renderCard();
    renderList();
  }

  function pick() {
    current = pickFrom(filtered(), mode, { exclude: round.seen });
    revealed = false;
    graded = false;
    pickedLetter = "";
  }

  const sameName = (a, b) => String(a).toLowerCase().replace(/\W+/g, " ").trim() === String(b).toLowerCase().replace(/\W+/g, " ").trim();

  function metaLine(q) {
    const bits = [q.label];
    if (q.order && (q.hasOrder || q.from === "deck")) bits.push(orderLabel(q.order));
    bits.push(TYPE_LABEL[q.type] || "Question");
    if (q.group?.part) bits.push(q.group.part.replace(/\..*$/, ""));
    // Which note it came from, only when notes are mixed (the header already names a single one),
    // and not when that is just the journey stop already named below.
    const mixed = new Set(pool.map((x) => x.noteName || "deck")).size > 1;
    const from = q.from === "deck" ? "Lecture deck" : (q.noteName || q.sourceTitle || "").replace(/\.md$/i, "");
    if (mixed && !(q.group?.stop && sameName(q.group.stop, from))) bits.push(from);
    return bits.filter(Boolean).join(" · ");
  }

  function renderCard() {
    const q = current;
    const done = !q && round.answered;
    show("quizCard", Boolean(q));
    show("quizSummary", Boolean(done));
    show("quizEmpty", !q && !done);
    if (!q) {
      refs.clear();
      refs.lock("Pick a question to see its notes here.");
      if (done) setText("quizSummaryText", `${round.answered} answered, ${round.right} right${statsOf(filtered()).due ? `; ${statsOf(filtered()).due} coming back today` : ""}.`);
      else setText("quizEmpty", emptyMessage());
      return;
    }
    setText("quizTag", metaLine(q));
    const step = $("quizStep");
    if (step) {
      // The stop is only worth repeating when the note holds several of them.
      const stop = q.group?.stop && !sameName(q.group.stop, q.sourceTitle || q.noteName?.replace(/\.md$/i, "") || "") ? q.group.stop : "";
      step.textContent = [stop, q.stepTitle].filter(Boolean).join("  ›  ");
      step.hidden = !step.textContent;
    }
    revokeImages();
    setRich($("quizPrompt"), q.prompt);
    const box = $("quizChoices");
    box.replaceChildren();
    box.classList.remove("answered");
    box.hidden = !q.choices.length;
    q.choices.forEach((c, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "studyChoice";
      b.dataset.letter = LETTERS[i];
      const key = document.createElement("kbd");
      key.textContent = q.type === "truefalse" ? (i === 0 ? "T" : "F") : LETTERS[i];
      const label = document.createElement("span");
      label.textContent = c;
      b.append(key, label);
      box.append(b);
    });
    for (const id of ["quizResult", "quizAnswerBox", "quizExplain", "quizLook"]) show(id, false);
    refs.setRefs(q.refs || [], { source: q.from === "note" && (q.noteEntry || q.noteText) ? { entry: q.noteEntry, name: q.noteName, text: q.noteEntry ? undefined : q.noteText, anchor: q.prompt.split("\n")[0] } : null });
    refs.lock();
    applyReveal();
  }

  function applyReveal() {
    const q = current;
    if (!q) return;
    const auto = q.choices.length > 0;
    show("quizShowBtn", !auto && !revealed);
    show("quizMissedBtn", !auto && revealed && !graded);
    show("quizGotBtn", !auto && revealed && !graded);
    show("quizNextBtn", graded);
    if (!revealed && !graded) return;
    // Multiple choice already shows the right option in green; the answer box is for the rest.
    show("quizAnswerBox", !q.choices.length);
    if (!q.choices.length) setRich($("quizAnswer"), q.answer || "*The note has no answer for this one. Open the linked notes to check yourself.*");
    renderExplanation(q);
    const look = $("quizLook");
    const list = $("quizLookList");
    list.replaceChildren();
    for (const p of q.lookBack || []) {
      const li = document.createElement("li");
      li.dataset.key = p.key;
      const { question, answer } = splitLookBack(p.text);
      if (answer) {
        // The answer stays hidden until the arrow is opened, so the prompt really is "from memory".
        const det = document.createElement("details");
        det.className = "quizLookItem";
        const sum = document.createElement("summary");
        sum.textContent = question;
        const ans = document.createElement("div");
        ans.className = "quizLookAnswer";
        ans.textContent = answer;
        det.append(sum, ans);
        li.append(det);
      } else li.textContent = p.text;
      list.append(li);
    }
    look.hidden = !(q.lookBack || []).length;
    for (const id of ["quizLookKnewBtn", "quizLookMissBtn"]) $(id).hidden = false;
    refs.unlock();
  }

  function section(label, md, cls = "") {
    const sec = document.createElement("section");
    if (cls) sec.className = cls;
    const l = document.createElement("div");
    l.className = "quizLabel";
    l.textContent = label;
    const body = document.createElement("div");
    body.className = "obsMd";
    sec.append(l, body);
    setRich(body, md);
    return sec;
  }

  function renderExplanation(q) {
    const host = $("quizExplain");
    host.replaceChildren();
    const parts = q.parts;
    if (parts) {
      if (parts.stem) host.append(section("What the question is testing", parts.stem));
      const trace = (parts.extra || []).filter((x) => /^(trace|explanation|rationale|why)$/i.test(x.label));
      const why = [parts.title && q.choices.length ? `**${parts.title}**` : "", parts.answer || parts.lead, ...trace.map((x) => x.text)].filter(Boolean).join("\n\n");
      if (why) host.append(section("Why this is right", why));
      for (const x of (parts.extra || []).filter((y) => !trace.includes(y))) host.append(section(x.label, x.text));
      const wrong = pickedLetter && pickedLetter !== q.correct ? parts.distractors?.[pickedLetter] : "";
      if (wrong) host.append(section(`Why not ${pickedLetter}`, `**${pickedLetter}.** ${q.choices[LETTERS.indexOf(pickedLetter)] || ""}\n\n${wrong}`, "quizWhyNot"));
      const others = Object.entries(parts.distractors || {}).filter(([letter]) => letter !== pickedLetter || !wrong);
      if (others.length) {
        const d = document.createElement("details");
        const sum = document.createElement("summary");
        sum.textContent = wrong ? "The other options" : "Why the other options are wrong";
        d.append(sum);
        for (const [letter, why] of others) d.append(section(`${letter}. ${q.choices[LETTERS.indexOf(letter)] ? q.choices[LETTERS.indexOf(letter)].slice(0, 90) : ""}`, why));
        host.append(d);
      }
      if (parts.background) host.append(section("Background", parts.background));
      if (parts.sourceFlag) host.append(section("Source flag", parts.sourceFlag, "quizFlag"));
      if (parts.other) host.append(section("Note", parts.other));
    } else if (q.explanation) host.append(section("Explanation", q.explanation));
    if (q.from === "deck" && q.sourceText) host.append(section(q.sourcePage ? `Source (p. ${q.sourcePage})` : "Source", `“${q.sourceText}”`));
    host.hidden = !host.children.length;
  }

  function renderList() {
    const list = $("quizList");
    if (!list) return;
    list.replaceChildren();
    const all = filtered();
    const qs = all.filter((q) => listFilter === "all" || statusOf(q) === listFilter);
    setText("quizListCount", `(${all.length})`);
    for (const chip of document.querySelectorAll("#quizListFilter [data-qfilter]")) chip.classList.toggle("active", chip.dataset.qfilter === listFilter);
    for (const q of qs) {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.type = "button";
      b.className = "studyListItem";
      b.dataset.uid = q.uid;
      if (current?.uid === q.uid) b.classList.add("current");
      const dot = document.createElement("span");
      dot.className = `studyDot ${statusOf(q)}`;
      dot.title = statusOf(q);
      const meta = document.createElement("span");
      meta.className = "studyListMeta";
      meta.textContent = q.label;
      const text = document.createElement("span");
      text.className = "studyListText";
      text.textContent = q.prompt.split("\n")[0];
      b.append(dot, meta, text);
      li.append(b);
      list.append(li);
    }
    if (!qs.length) list.append(Object.assign(document.createElement("li"), { className: "mini studyListEmpty", textContent: all.length ? "None with this status." : "No questions yet." }));
  }

  // ---------- practice ----------

  function setMode(next) {
    mode = next;
    round = { seen: new Set(), answered: 0, right: 0, wrong: 0 };
    pick();
    render();
  }

  function practice(uid) {
    const q = pool.find((x) => x.uid === uid);
    if (!q) return;
    current = q;
    revealed = false;
    graded = false;
    pickedLetter = "";
    render();
    $("quizCard")?.scrollIntoView?.({ block: "nearest" });
  }

  /**
   * Practice-note questions keep their progress in the shared record (Kula's main process), so Study, the
   * Practice Map and any vault app agree. Study's older browser-storage progress is handed over once per
   * question (the store only takes it where it is richer), then the shared state replaces it.
   */
  async function syncSharedProgress(cards) {
    if (!deps.sharedProgress) return;
    const byNote = new Map();
    for (const q of cards) {
      if (q.from !== "note" || !q.noteEntry) continue; // the main process keeps only sets under Practice Questions
      const k = q.noteName + "|" + q.noteEntry.rel + "|" + q.noteEntry.path + "|" + q.noteEntry.rootId;
      if (!byNote.has(k)) byNote.set(k, []);
      byNote.get(k).push(q);
    }
    if (!byNote.size) return;
    const KEY = "pdfEditor.sharedProgress.seeded";
    let seen;
    try {
      seen = new Set(JSON.parse(storage.getItem(KEY) || "[]"));
    } catch {
      seen = new Set();
    }
    let adopted = 0;
    let handed = false;
    for (const list of byNote.values()) {
      const items = [];
      for (const q of list) {
        if (!(q.right > 0 || q.wrong > 0) || seen.has(q.uid) || (q.altUid && seen.has(q.altUid))) continue;
        items.push({ n: q.noteN, rec: { box: q.box, right: q.right, wrong: q.wrong, last: q.last, due: q.due } });
      }
      if (items.length) {
        const ok = await Promise.resolve(deps.sharedProgress.seed(list[0], items)).catch(() => null);
        if (ok) {
          for (const q of list) {
            if (items.some((i) => i.n === q.noteN)) {
              seen.add(q.uid);
              if (q.altUid) seen.add(q.altUid);
            }
          }
          handed = true;
        }
      }
      const state = await Promise.resolve(deps.sharedProgress.forNote(list[0])).catch(() => null);
      if (!state) continue;
      for (const q of list) {
        const before = `${q.box}|${q.right}|${q.wrong}|${q.due}`;
        if (applySharedProgress(q, state[q.noteN]) && before !== `${q.box}|${q.right}|${q.wrong}|${q.due}`) {
          saveQuestionProgress(storage, q);
          if (!(before.split("|")[1] | 0) && !(before.split("|")[2] | 0)) adopted += 1;
        }
      }
    }
    if (handed) {
      try {
        storage.setItem(KEY, JSON.stringify([...seen]));
      } catch {
        /* best-effort */
      }
    }
    if (adopted) status(`Picked up ${adopted} question${adopted === 1 ? "" : "s"} you had already answered in the Practice Map.`);
  }

  function record(correct) {
    const q = current;
    if (!q || graded) return;
    if (q.from === "deck") deps.deck.grade(q.id, correct);
    else {
      gradeNoteQuestion(q, correct);
      saveQuestionProgress(storage, q);
      try {
        deps.onNoteGraded?.(q, correct);
      } catch {
        /* the map is optional */
      }
    }
    graded = true;
    revealed = true;
    round.seen.add(q.uid);
    round.answered += 1;
    if (correct) round.right += 1;
    else round.wrong += 1;
    const res = $("quizResult");
    res.hidden = false;
    res.className = `quizResult ${correct ? "right" : "wrong"}`;
    res.textContent = correct ? "Right. It comes back later." : "Missed. It comes back today.";
    renderHeader();
    renderList();
    applyReveal();
    const first = refs.firstId;
    if (first) {
      if (!correct) refs.open(first).catch(() => {});
      else refs.highlight(first);
    }
  }

  /** Disabled or replaced buttons drop focus to the page; keep it in the panel so the keys keep working. */
  function keepFocus() {
    const panel = $("studyPanel");
    if (panel && (document.activeElement === document.body || !document.activeElement?.isConnected)) panel.focus({ preventScroll: true });
  }

  function choose(letter) {
    const q = current;
    if (!q || graded || !q.choices.length) return;
    pickedLetter = letter;
    $("quizChoices")?.classList.add("answered");
    for (const b of document.querySelectorAll("#quizChoices .studyChoice")) {
      b.disabled = true;
      if (b.dataset.letter === q.correct) b.classList.add("right");
      else if (b.dataset.letter === letter) b.classList.add("wrong");
    }
    record(letter === q.correct);
    keepFocus();
  }

  function showAnswer() {
    if (!current || revealed) return;
    revealed = true;
    applyReveal();
    ($("quizGotBtn") && !$("quizGotBtn").hidden ? $("quizGotBtn") : $("quizNextBtn"))?.focus({ preventScroll: true });
  }

  function next() {
    if (current && !graded) round.seen.add(current.uid);
    pick();
    render();
  }

  function again() {
    round = { seen: new Set(), answered: 0, right: 0, wrong: 0 };
    pick();
    render();
  }

  function lookAnswered(missed) {
    show("quizLookKnewBtn", false);
    show("quizLookMissBtn", false);
    if (missed) {
      const first = refs.firstId;
      if (first) refs.open(first).catch(() => {});
    }
  }

  // ---------- keyboard ----------

  function inTextField(el) {
    return Boolean(el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)));
  }

  /** Returns true when the quiz used the key. */
  function handleKey(e) {
    if (!active || !isOpen || inTextField(document.activeElement) || e.ctrlKey || e.metaKey || e.altKey) return false;
    const q = current;
    if (!q) return false;
    const space = e.key === " " || e.code === "Space";
    let handled = true;
    if (space && !q.choices.length && !revealed) showAnswer();
    else if (e.key === "1" && revealed && !graded && !q.choices.length) record(false);
    else if (e.key === "2" && revealed && !graded && !q.choices.length) record(true);
    else if (e.key === "Enter" && graded) next();
    else if (q.choices.length && !graded) {
      const k = e.key.toUpperCase();
      const letter = q.type === "truefalse" ? (k === "T" ? "A" : k === "F" ? "B" : "") : LETTERS.slice(0, q.choices.length).includes(k) ? k : "";
      if (letter) choose(letter);
      else handled = false;
    } else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
    return handled;
  }

  // ---------- wiring ----------

  function wire() {
    $("quizChips")?.addEventListener("click", (e) => {
      const b = e.target.closest?.("[data-act]");
      if (!b) return;
      e.preventDefault();
      e.stopPropagation();
      const id = b.dataset.id;
      if (b.dataset.act === "change") openPicker();
      else if (b.dataset.act === "remove") setSources(withoutSource(sources, id));
      else if (b.dataset.act === "pin") pinCurrent(id);
      else setSources(toggleSource(sources, id));
    });
    $("quizCountBtn")?.addEventListener("click", () => {
      const list = $("quizListWrap");
      if (!list) return;
      list.open = true;
      list.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    });
    $("quizSourcesMsg")?.addEventListener("click", (e) => {
      const m = e.currentTarget;
      m.classList.toggle("open");
      m.textContent = m.classList.contains("open") ? m.dataset.full : m.dataset.short;
    });
    $("quizReloadBtn")?.addEventListener("click", () => {
      refresh().then(() => status("Read the notes again.")).catch(() => {});
    });
    $("quizModes")?.addEventListener("click", (e) => {
      const chip = e.target.closest?.("[data-qmode]");
      if (chip) setMode(chip.dataset.qmode);
    });
    $("quizListFilter")?.addEventListener("click", (e) => {
      const chip = e.target.closest?.("[data-qfilter]");
      if (!chip) return;
      listFilter = chip.dataset.qfilter;
      renderList();
    });
    $("quizList")?.addEventListener("click", (e) => {
      const item = e.target.closest?.("[data-uid]");
      if (item) practice(item.dataset.uid);
    });
    $("quizChoices")?.addEventListener("click", (e) => {
      const b = e.target.closest?.("[data-letter]");
      if (b) choose(b.dataset.letter);
    });
    $("quizFilterSource")?.addEventListener("change", (e) => {
      srcFilter = e.target.value;
      groupFilter = "all";
      current = null;
      round = { seen: new Set(), answered: 0, right: 0, wrong: 0 };
      render();
    });
    $("quizFilterGroup")?.addEventListener("change", (e) => {
      groupFilter = e.target.value;
      current = null;
      round = { seen: new Set(), answered: 0, right: 0, wrong: 0 };
      render();
    });
    // [[links]] written in the question, answer or explanation open in the references column.
    for (const id of ["quizPrompt", "quizAnswer", "quizExplain", "quizLookList"]) {
      $(id)?.addEventListener("click", (e) => {
        const a = e.target.closest?.("a");
        if (!a) return;
        e.preventDefault();
        if (a.classList.contains("qlWikilink")) {
          if (refs.locked) return status("Answer the question first; its notes open after that.");
          refs.openLink(a.dataset.wikilink || "", a.dataset.subpath || "", current?.noteEntry || null).catch((err) => status(err?.message || String(err)));
        } else if (/^https?:/i.test(a.getAttribute("href") || "")) env.openExternal?.(a.getAttribute("href"));
      });
    }
    $("quizShowBtn")?.addEventListener("click", showAnswer);
    $("quizMissedBtn")?.addEventListener("click", () => record(false));
    $("quizGotBtn")?.addEventListener("click", () => record(true));
    $("quizNextBtn")?.addEventListener("click", next);
    $("quizAgainBtn")?.addEventListener("click", again);
    $("quizLookKnewBtn")?.addEventListener("click", () => lookAnswered(false));
    $("quizLookMissBtn")?.addEventListener("click", () => lookAnswered(true));
  }

  function openPicker() {
    picker.open({ sources, hasPdf: deps.getContext().hasPdf });
  }

  wire();

  return {
    init,
    refresh,
    screenChanged,
    handleKey,
    openPicker,
    setSources,
    render,
    renderHeader,
    isActive: () => active,
    setOpen(open) {
      isOpen = open;
      if (!open) {
        clearTimeout(screenTimer);
        picker.close();
      }
    },
    /**
     * Adds (and enables) sources, e.g. "Study this note" in a note header or on Home. An empty lecture
     * deck is dropped so it doesn't sit in the bar as "0".
     */
    addSources(list) {
      let next = sources;
      for (const source of list) next = withSource(next, { ...source, enabled: true });
      if (!deps.deck.questions().length) next = withoutSource(next, "deck");
      return setSources(next);
    },
    addSource(source) {
      return this.addSources([source]);
    },
    get sources() {
      return sources;
    },
    get pool() {
      return pool;
    },
    get reports() {
      return reports;
    },
    get current() {
      return current;
    },
  };
}
