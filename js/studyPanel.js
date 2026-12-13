/**
 * Study panel: a column to the right of the PDF that turns AI questions into card practice and
 * keeps the lecture's "- Study.md" up to date through studyStore.
 */

import { isAbortError, preferredEngine, requireConsent, runAiAction, sendsTextOnline } from "./core/ai.js";
import {
  addQuestions,
  endSession,
  formatPageRanges,
  grade,
  orderLabel,
  parsePageRanges,
  pickNext,
  removeQuestion,
  startSession,
  stats,
  statusOf,
  uncoveredPages,
} from "./core/studyDeck.js";
import { lectureLinks, lectureShortlist, quickRelated, resolveInIndex, resolveRelatedTitles } from "./core/vaultLinks.js";
import { enhanceObsidian, renderObsidianHtml, scrollToSubpath } from "./core/obsidianMarkdown.js";
import { splitFrontmatter } from "./home/homeModel.js";
import { loadVaultIndex } from "./studyStore.js";
import { createQuizPanel } from "./quizPanel.js";
import { makeSource } from "./core/quizSources.js";

const LETTERS = "ABCDEFGH";
const TYPE_LABEL = { short: "Short answer", mcq: "Multiple choice", truefalse: "True / false", flashcard: "Flashcard" };
const MODE_EMPTY = {
  due: "Nothing is due right now.",
  missed: "No missed questions. Nice.",
  new: "No new questions. Generate some above.",
  all: "No questions yet. Generate some above.",
};

/**
 * @param {{
 *   $: (id: string) => HTMLElement|null,
 *   getPages: () => Array<{ page: number, text: string }>,
 *   getPageCount: () => number,
 *   getPdfName: () => string,
 *   getCurrentPage: () => number,
 *   getTarget: () => object,
 *   scrollToPage: (page: number) => void,
 *   revealQuote: (page: number, quote: string) => void,
 *   runTask: (kind: string, run: Function) => Promise<any>,
 *   status: (msg: string) => void,
 *   store: ReturnType<import("./studyStore.js").createStudyStore>,
 *   ai: { config: () => object, saveConsent: () => void, engineText: () => string, confirmOnline: (c: object) => Promise<boolean>, openSettings: () => void },
 *   vaultFiles: {
 *     read: (vaultRoot: string, rel: string) => Promise<string|null>,
 *     open: ((vaultRoot: string, rel: string) => Promise<any>)|null,
 *     loadImage?: ((vaultRoot: string, rel: string, src: string) => Promise<Blob|null>)|null,
 *     popOut?: ((vaultRoot: string, rel: string, subpath: string) => any)|null,
 *     sidePane?: ((vaultRoot: string, rel: string, subpath: string) => any)|null,
 *     openPdf?: ((vaultRoot: string, fromRel: string, target: string, page: number) => any)|null,
 *   },
 *   openStudyFile: (() => Promise<any>)|null,
 *   onToggle?: (open: boolean) => void,
 *   quizEnv?: object,   // reads notes for "Questions from…" (see js/quizPanel.js); without it Study needs a PDF
 * }} deps
 */
export function createStudyPanel(deps) {
  const { $, store, ai } = deps;
  const panel = $("studyPanel");
  let isOpen = false;
  let loadedKey = null;
  let loading = null;
  let vault = null;
  let mode = "due";
  let listFilter = "all";
  let current = null;
  let revealed = false;
  let graded = false;
  let round = { seen: new Set(), answered: 0, right: 0, wrong: 0 };
  let controller = null;
  let reloadTimer = 0;
  let previewPath = "";
  let previewSub = "";
  let previewUrls = [];

  const deck = () => store.deck;
  const hasPdf = () => Boolean(deps.getPdfName());

  /** Questions that come from notes instead of (or beside) the lecture deck: see quizPanel.js. */
  const quiz = deps.quizEnv
    ? createQuizPanel({
        $,
        status: deps.status,
        env: deps.quizEnv,
        deck: {
          questions: () => (hasPdf() ? deck()?.questions || [] : []),
          grade: (id, correct) => {
            const d = deck();
            if (!d) return;
            grade(d, id, correct);
            store.markDirty();
          },
        },
        getContext: () => ({ pdfKey: stableDocKey(), legacyPdfKey: docKey(), hasPdf: hasPdf(), screenKind: deps.quizEnv.screenKind?.() || "none", screenKey: deps.quizEnv.screenKey?.() || "" }),
        onNoteGraded: (q, correct, t) => deps.onNoteGraded?.(q, correct, t),
        practiceLog: (q) => deps.practiceLog?.(q),
        onActiveChange: (active) => {
          panel.classList.toggle("quizMode", active);
          document.body.classList.toggle("quiz-open", active && isOpen);
        },
      })
    : null;
  const setText = (id, text) => {
    const el = $(id);
    if (el) el.textContent = text;
  };
  const show = (id, visible) => {
    const el = $(id);
    if (el) el.hidden = !visible;
  };

  function docKey() {
    const name = deps.getPdfName();
    if (!name) return "";
    const t = deps.getTarget();
    return `${deps.getDocId?.() || ""}|${name}|${t?.kind}|${t?.pdfPath || t?.rel || ""}`;
  }

  /** Same as docKey() without the document id, which can appear or change after the first save and would orphan remembered picks. */
  function stableDocKey() {
    const name = deps.getPdfName();
    if (!name) return "";
    const t = deps.getTarget();
    return `${name}|${t?.kind}|${t?.pdfPath || t?.rel || ""}`;
  }

  // ---------- loading ----------

  async function reload() {
    const key = docKey();
    loadedKey = key;
    current = null;
    round = { seen: new Set(), answered: 0, right: 0, wrong: 0 };
    vault = null;
    closePreview();
    if (store.deck) endSession(store.deck);
    if (!key) {
      await store.flush().catch(() => {});
      if (isOpen) await quiz?.init().catch(() => {});
      render();
      return;
    }
    await store.load({
      pdfName: deps.getPdfName(),
      pageCount: deps.getPageCount(),
      target: deps.getTarget(),
      docId: deps.getDocId?.() || "",
      embedded: deps.getEmbeddedDeck?.() || null,
    });
    if (loadedKey !== key) return;
    const d = deck();
    d.pageCount = deps.getPageCount() || d.pageCount;
    startSession(d);
    const pagesSel = $("studyPages");
    if (pagesSel) pagesSel.value = d.covered.length && uncoveredPages(d).length ? "uncovered" : "all";
    mode = stats(d).due ? "due" : stats(d).new ? "new" : "due";
    if (isOpen) await quiz?.init().catch(() => {});
    render();
    if (isOpen) attachVault(key);
  }

  function ensureLoaded() {
    if (loadedKey === docKey() && store.deck) {
      if (isOpen && !vault) attachVault(docKey());
      return Promise.resolve();
    }
    if (!loading) loading = reload().finally(() => (loading = null));
    return loading;
  }

  function attachVault(key) {
    const d = deck();
    if (!d) return;
    loadVaultIndex(deps.getTarget())
      .then((index) => {
        if (loadedKey !== key || !index) return;
        vault = index;
        const links = lectureLinks(index);
        const before = JSON.stringify([d.links, d.course]);
        d.links = links;
        if (links.course) d.course = links.course;
        if (d.questions.length && JSON.stringify([d.links, d.course]) !== before) store.markDirty();
        render();
      })
      .catch(() => {});
  }

  /**
   * The app calls this whenever the open document (or where it came from) changes. The deck is
   * loaded even with the panel closed, so every copy (study file, PDF, cache) is reconciled and
   * the PDF's next save embeds the current deck.
   */
  function documentChanged() {
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => {
      if (docKey() !== loadedKey) reload().catch((e) => deps.status(e?.message || String(e)));
    }, 60);
  }

  // ---------- open / close ----------

  async function open() {
    if (!hasPdf() && !quiz) {
      deps.status("Open a lecture PDF first, then open Study.");
      return;
    }
    deps.closeAi?.();
    isOpen = true;
    panel.hidden = false;
    document.body.classList.add("study-open");
    deps.onToggle?.(true);
    renderEngine();
    quiz?.setOpen(true);
    if (hasPdf()) await ensureLoaded();
    await quiz?.init().catch((e) => deps.status(e?.message || String(e)));
    document.body.classList.toggle("quiz-open", Boolean(quiz?.isActive()));
    render();
    panel.focus({ preventScroll: true });
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    stop();
    quiz?.setOpen(false);
    panel.hidden = true;
    document.body.classList.remove("study-open", "quiz-open");
    deps.onToggle?.(false);
    if (store.deck) endSession(store.deck);
    store.flush().catch(() => {});
    if (store.deck) startSession(store.deck);
  }

  function toggle() {
    return isOpen ? close() : open();
  }

  // ---------- rendering ----------

  function renderEngine() {
    const c = ai.config();
    setText("studyEngineLine", `Using: ${ai.engineText()}`);
    show("studyConsentRow", !c.aiConsent);
  }

  function renderHeader() {
    const d = deck();
    setText("studyTitle", d ? d.title : "Study");
    const s = d ? stats(d) : { total: 0, new: 0, missed: 0, learning: 0, mastered: 0, due: 0 };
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
    const covered = d?.covered.length ? `p. ${formatPageRanges(d.covered)}${d.pageCount ? ` of ${d.pageCount}` : ""}` : "none yet";
    setText("studyStats", d ? `Due today ${s.due} · Mastered ${s.mastered} · Learning ${s.learning} · Missed ${s.missed} · New ${s.new}` : "");
    setText("studyCovered", d ? `Pages covered: ${covered}` : "");
    show("studyDownloadBtn", Boolean(d) && !store.nextToPdf);
    show("studyOpenFileBtn", Boolean(d && store.nextToPdf && deps.openStudyFile && d.questions.length));
    const links = d?.links;
    const hub = links?.hub ? ` · ${links.hub.label}` : "";
    const baseSub = vault ? `Linked to your Obsidian vault${hub}` : "";
    setText("studySub", baseSub);
    import("./study/librarian/indexBridge.js")
      .then(({ vaultIndexStats }) => vaultIndexStats())
      .then((st) => {
        if (!$("studySub") || !st) return;
        const ready =
          st.chunks > 0
            ? `Vault index ready · ${st.documents} docs · ${st.chunks} paragraphs`
            : "Vault index empty — open folders on Home to prepare paragraphs";
        setText("studySub", [baseSub, ready].filter(Boolean).join(" · "));
      })
      .catch(() => {});
    for (const chip of document.querySelectorAll("#studyModes [data-mode]")) {
      const m = chip.dataset.mode;
      const n = m === "due" ? s.due : m === "missed" ? s.missed : m === "new" ? s.new : s.total;
      chip.classList.toggle("active", m === mode);
      chip.setAttribute("aria-selected", m === mode ? "true" : "false");
      const count = chip.querySelector(".studyCount");
      if (count) count.textContent = String(n);
    }
  }

  async function setRich(el, text) {
    if (!el) return;
    const src = String(text || "");
    if (!/[$*_=`[\]#]/.test(src)) {
      el.textContent = src;
      return;
    }
    const { html } = await renderObsidianHtml(src);
    el.innerHTML = html;
    await enhanceObsidian(el, {});
  }

  function seeChips(q) {
    const host = $("studySee");
    if (!host) return;
    host.replaceChildren();
    const related = q.related || [];
    host.hidden = !related.length;
    if (!related.length) return;
    host.append(Object.assign(document.createElement("span"), { className: "mini", textContent: "See: " }));
    for (const link of related) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "studyChip studySeeChip";
      b.dataset.path = link.path;
      b.textContent = link.label;
      b.title = link.path;
      host.append(b);
    }
  }

  function renderCard() {
    const d = deck();
    const has = Boolean(d && current);
    show("studyCardBody", has);
    show("studySummary", false);
    if (!d) {
      show("studyCardEmpty", true);
      setText("studyCardEmpty", "Open a lecture PDF to study it.");
      return;
    }
    if (!has) {
      if (round.answered) return renderSummary();
      show("studyCardEmpty", true);
      setText("studyCardEmpty", MODE_EMPTY[mode]);
      return;
    }
    show("studyCardEmpty", false);
    const q = current;
    setText("studyCardTag", `${q.id.toUpperCase()} · ${orderLabel(q.order)} · ${TYPE_LABEL[q.type] || "Question"}`);
    const src = $("studySourceBtn");
    if (src) {
      src.hidden = !q.sourcePage;
      src.textContent = q.sourcePage ? `p. ${q.sourcePage}` : "";
      src.title = q.sourceText ? `Show on page ${q.sourcePage}: “${q.sourceText}”` : `Go to page ${q.sourcePage}`;
    }
    const card = q.type === "flashcard";
    show("studyPrompt", !card);
    show("studyFlip", card);
    $("studyFlip")?.classList.remove("flipped");
    if (card) {
      setRich($("studyFlipFront"), q.prompt);
      setRich($("studyFlipBack"), q.answer);
    } else setRich($("studyPrompt"), q.prompt);
    const choices = $("studyChoices");
    choices.replaceChildren();
    choices.classList.remove("answered");
    choices.hidden = !q.choices.length;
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
      choices.append(b);
    });
    setRich($("studyAnswer"), q.answer ? `**Answer:** ${q.answer}` : "**Answer:** (none given)");
    const quote = $("studyQuote");
    quote.textContent = q.sourceText ? `“${q.sourceText}”${q.sourcePage ? ` (p. ${q.sourcePage})` : ""}` : "";
    seeChips(q);
    setText("studyFeedback", "");
    applyRevealState();
  }

  function applyRevealState() {
    const q = current;
    if (!q) return;
    const auto = q.choices.length > 0;
    const card = q.type === "flashcard";
    $("studyFlip")?.classList.toggle("flipped", card && revealed);
    show("studyAnswer", revealed && !card);
    show("studyQuote", revealed && Boolean(q.sourceText));
    const showBtn = $("studyShowAnswerBtn");
    if (showBtn?.firstChild) showBtn.firstChild.textContent = card ? "Flip " : "Show answer ";
    show("studyShowAnswerBtn", !auto && !revealed);
    show("studyMissedBtn", !auto && revealed && !graded);
    show("studyGotItBtn", !auto && revealed && !graded);
    show("studyNextBtn", graded);
  }

  function renderSummary() {
    const d = deck();
    show("studyCardEmpty", false);
    show("studyCardBody", false);
    const box = $("studySummary");
    if (!box) return;
    const dueToday = d ? stats(d).due : 0;
    box.hidden = false;
    setText(
      "studySummaryText",
      `${round.answered} answered, ${round.right} right${dueToday ? `; ${dueToday} coming back today` : ""}.`,
    );
  }

  function renderList() {
    const d = deck();
    const list = $("studyList");
    if (!list) return;
    list.replaceChildren();
    const qs = (d?.questions || []).filter((q) => listFilter === "all" || statusOf(q) === listFilter);
    setText("studyListCount", d ? `(${d.questions.length})` : "");
    for (const chip of document.querySelectorAll("#studyListFilter [data-filter]")) chip.classList.toggle("active", chip.dataset.filter === listFilter);
    for (const q of qs) {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.type = "button";
      b.className = "studyListItem";
      b.dataset.id = q.id;
      const dot = document.createElement("span");
      dot.className = `studyDot ${statusOf(q)}`;
      dot.title = statusOf(q);
      const meta = document.createElement("span");
      meta.className = "studyListMeta";
      meta.textContent = `${q.id.toUpperCase()}${q.sourcePage ? ` · p. ${q.sourcePage}` : ""}`;
      const text = document.createElement("span");
      text.className = "studyListText";
      text.textContent = q.prompt;
      b.append(dot, meta, text);
      if (current?.id === q.id) b.classList.add("current");
      li.append(b);
      list.append(li);
    }
    if (!qs.length) list.append(Object.assign(document.createElement("li"), { className: "mini studyListEmpty", textContent: d?.questions.length ? "None with this status." : "No questions yet." }));
  }

  function render() {
    quiz?.render();
    if (quiz?.isActive()) return;
    renderHeader();
    if (!current) pick();
    renderCard();
    renderList();
    const pagesSel = $("studyPages");
    show("studyRange", pagesSel?.value === "range");
  }

  // ---------- practice ----------

  function pick() {
    const d = deck();
    current = d ? pickNext(d, mode, new Date(), round.seen) : null;
    revealed = false;
    graded = false;
  }

  function setMode(next) {
    mode = next;
    round = { seen: new Set(), answered: 0, right: 0, wrong: 0 };
    pick();
    render();
  }

  function practice(id) {
    const q = deck()?.questions.find((x) => x.id === id);
    if (!q) return;
    current = q;
    revealed = false;
    graded = false;
    render();
    $("studyCard")?.scrollIntoView?.({ block: "nearest" });
  }

  function record(correct) {
    const d = deck();
    const q = current;
    if (!d || !q || graded) return;
    grade(d, q.id, correct);
    graded = true;
    revealed = true;
    round.seen.add(q.id);
    round.answered += 1;
    if (correct) round.right += 1;
    else round.wrong += 1;
    store.markDirty();
    const suggest = !correct && q.related?.length ? ` Review ${q.related[0].label} (See below).` : "";
    setText("studyFeedback", correct ? "Right. It will come back later." : `Missed. It comes back today.${suggest}`);
    renderHeader();
    renderList();
    applyRevealState();
  }

  function choose(letter) {
    const q = current;
    if (!q || graded || !q.choices.length) return;
    const correct = letter === q.correct;
    $("studyChoices")?.classList.add("answered");
    for (const b of document.querySelectorAll("#studyChoices .studyChoice")) {
      b.disabled = true;
      if (b.dataset.letter === q.correct) b.classList.add("right");
      else if (b.dataset.letter === letter) b.classList.add("wrong");
    }
    record(correct);
  }

  function showAnswer() {
    if (!current || revealed) return;
    revealed = true;
    applyRevealState();
    $("studyGotItBtn")?.focus({ preventScroll: true });
  }

  function next() {
    if (current && !graded) round.seen.add(current.id);
    pick();
    render();
  }

  function removeCurrent() {
    const d = deck();
    if (!d || !current) return;
    if (!window.confirm(`Remove ${current.id.toUpperCase()} from this lecture's study file?`)) return;
    removeQuestion(d, current.id);
    store.markDirty();
    current = null;
    pick();
    render();
  }

  function jumpToSource() {
    const q = current;
    if (!q?.sourcePage) return;
    deps.scrollToPage(q.sourcePage);
    if (q.sourceText) deps.revealQuote(q.sourcePage, q.sourceText);
  }

  function againRound() {
    round = { seen: new Set(), answered: 0, right: 0, wrong: 0 };
    pick();
    render();
  }

  // ---------- generating ----------

  function selectedPages() {
    const d = deck();
    const all = deps.getPages();
    const sel = $("studyPages")?.value || "all";
    let want = null;
    if (sel === "page") want = new Set([deps.getCurrentPage()]);
    else if (sel === "range") want = new Set(parsePageRanges($("studyRange")?.value || ""));
    else if (sel === "uncovered" && d) {
      const u = uncoveredPages(d);
      if (u.length) want = new Set(u);
    }
    return want ? all.filter((p) => want.has(p.page)) : all;
  }

  function setBusy(busy) {
    show("studyGenerateBtn", !busy);
    show("studyStopBtn", busy);
  }

  async function generate() {
    if (controller) return;
    await ensureLoaded();
    const d = deck();
    if (!d) return;
    const c = ai.config();
    if (!c.aiConsent) {
      if (!$("studyConsent")?.checked) {
        show("studyConsentRow", true);
        setText("studyGenMsg", "Tick the box above first.");
        return;
      }
      ai.saveConsent();
    }
    requireConsent(true);
    await deps.ensurePages?.();
    const pages = selectedPages().filter((p) => p.text);
    if (!pages.length) {
      setText("studyGenMsg", $("studyPages")?.value === "range" ? "Type pages like 3-7 first, or those pages have no text (run OCR)." : "No text on these pages. Run OCR on scanned pages first.");
      return;
    }
    const cfgNow = ai.config();
    const pref = preferredEngine({ engine: cfgNow.aiEngine, config: cfgNow });
    if (sendsTextOnline(pref) && !(await ai.confirmOnline(cfgNow))) {
      setText("studyGenMsg", "Cancelled: nothing was sent.");
      return;
    }
    const text = pages.map((p) => p.text).join("\n\n");
    const shortlist = vault ? lectureShortlist(vault, text) : [];
    /** P2: same evidence pack Ask uses (find_evidence / vaultRetrieve). */
    let evidenceLabels = [];
    try {
      const { vaultRetrieve } = await import("./study/librarian/indexBridge.js");
      const q = text.replace(/\s+/g, " ").trim().slice(0, 280);
      if (q) {
        const pack = await vaultRetrieve(q, { mode: "evidence", limit: 6, aiFacing: true });
        evidenceLabels = (pack.blocks || [])
          .map((b) => b.heading || (b.path && String(b.path).split(/[/\\]/).pop()) || b.id)
          .filter(Boolean);
      }
    } catch {
      /* index may be cold */
    }
    const relatedNotes = [...new Set([...shortlist.map((n) => n.title), ...evidenceLabels])];
    const order = Number($("studyOrder")?.value || 1);
    const count = Number($("studyCount")?.value || 8);
    const types = $("studyTypes")?.value || "mixed";
    controller = new AbortController();
    setBusy(true);
    setText("studyGenMsg", evidenceLabels.length ? `Evidence ${evidenceLabels.length} · Starting…` : "Starting…");
    try {
      const result = await deps.runTask("study-generate", async (update) => {
        update({ progress: 10, message: "Writing questions…" });
        return runAiAction({
          action: "questions",
          pages,
          text,
          order,
          count,
          types,
          instructions: $("studyInstructions")?.value.trim() || "",
          engine: pref,
          config: cfgNow,
          relatedNotes,
          signal: controller.signal,
          onProgress: (p) => {
            setText("studyGenMsg", p.message);
            const pct = p.total ? 10 + Math.round((85 * (p.step || 0)) / p.total) : undefined;
            update({ message: p.message, ...(pct != null ? { progress: pct } : {}) });
          },
        });
      });
      const got = result.questions || [];
      const added = addToDeck(d, result, shortlist, pages.map((p) => p.page));
      const skipped = got.length - added.length;
      const parts = [
        added.length ? `Added ${added.length} question${added.length === 1 ? "" : "s"}` : got.length ? "No new questions (all were already in the deck)" : "No questions came back",
        skipped > 0 && added.length ? `${skipped} duplicate${skipped === 1 ? "" : "s"} skipped` : "",
        result.engineLabel ? `with ${result.engineLabel}` : "",
      ].filter(Boolean);
      setText("studyGenMsg", `${parts.join(" · ")}.${result.note ? ` ${result.note}` : ""}`);
      render();
    } catch (err) {
      if (isAbortError(err)) setText("studyGenMsg", "Stopped.");
      else setText("studyGenMsg", err?.message || String(err));
    } finally {
      controller = null;
      setBusy(false);
    }
  }

  function stop() {
    controller?.abort();
  }

  /** Adds generated questions (with their "See:" notes) and switches practice to the new ones. */
  function addToDeck(d, result, shortlist = [], pages = []) {
    const got = (result?.questions || []).map((q) => {
      let related = resolveRelatedTitles(q.related, shortlist);
      if (!related.length && vault) related = quickRelated(vault, q);
      return { ...q, related };
    });
    const added = addQuestions(d, got, { engineLabel: result?.engineLabel || "", pages });
    if (added.length) {
      store.markDirty();
      mode = "new";
      round = { seen: new Set(), answered: 0, right: 0, wrong: 0 };
      current = null;
    }
    return added;
  }

  /**
   * For AI Tools, before generating: the deck for this document and the vault notes questions
   * may cite (`relatedNotes`), even with the panel closed.
   */
  async function questionContext(text) {
    if (!deps.getPdfName()) return { shortlist: [], relatedNotes: [] };
    await ensureLoaded();
    if (!vault && store.deck) {
      const key = loadedKey;
      const index = await loadVaultIndex(deps.getTarget()).catch(() => null);
      if (index && loadedKey === key) vault = index;
    }
    const shortlist = vault ? lectureShortlist(vault, text) : [];
    return { shortlist, relatedNotes: shortlist.map((n) => n.title) };
  }

  /** AI Tools questions go into the deck as soon as they're generated. @returns {string[]} added ids */
  async function addGenerated(result, context = null) {
    if (!deps.getPdfName() || !result?.questions?.length) return [];
    await ensureLoaded();
    const d = deck();
    if (!d) return [];
    const added = addToDeck(d, result, context?.shortlist || [], []);
    render();
    return added.map((q) => q.id);
  }

  function undoAdded(ids) {
    const d = deck();
    if (!d || !ids?.length) return;
    let removed = false;
    for (const id of ids) removed = removeQuestion(d, id) || removed;
    if (!removed) return;
    store.markDirty();
    current = null;
    render();
  }

  /** "Study these" from AI Tools: opens practice on them (adding any that aren't in the deck yet). */
  async function importQuestions(result) {
    await open();
    const d = deck();
    if (!d || !result?.questions?.length) return 0;
    const added = addToDeck(d, result, [], []);
    mode = "new";
    round = { seen: new Set(), answered: 0, right: 0, wrong: 0 };
    current = null;
    setText("studyGenMsg", added.length ? `Added ${added.length} question${added.length === 1 ? "" : "s"} from AI Tools.` : "Practicing the questions from AI Tools.");
    render();
    return added.length;
  }

  // ---------- note preview ("See:") ----------

  function revokePreviewUrls() {
    for (const u of previewUrls) URL.revokeObjectURL(u);
    previewUrls = [];
  }

  function closePreview() {
    previewPath = "";
    previewSub = "";
    revokePreviewUrls();
    show("studyNotePreview", false);
    const body = $("studyNoteBody");
    if (body) body.replaceChildren();
  }

  async function previewNote(path, subpath = "") {
    const link = vault?.notes.find((n) => n.path === path) || null;
    if (!vault) {
      deps.status("The linked note is in your Obsidian vault. Open it there.");
      return;
    }
    const text = await deps.vaultFiles.read(vault.vaultRoot, path).catch(() => null);
    if (text == null) {
      deps.status(`Couldn't read ${path}.`);
      return;
    }
    previewPath = path;
    previewSub = subpath;
    setText("studyNoteTitle", link?.title || path.replace(/^.*\//, "").replace(/\.md$/i, ""));
    show("studyNoteOpenBtn", Boolean(deps.vaultFiles.open));
    show("studyNotePopBtn", Boolean(deps.vaultFiles.popOut));
    show("studyNoteSideBtn", Boolean(deps.vaultFiles.sidePane));
    const body = $("studyNoteBody");
    const { html } = await renderObsidianHtml(splitFrontmatter(text).body);
    revokePreviewUrls();
    body.innerHTML = html;
    show("studyNotePreview", true);
    const root = vault.vaultRoot;
    const loadImage = deps.vaultFiles.loadImage;
    await enhanceObsidian(body, {
      loadImage: loadImage
        ? async (src) => {
            const blob = await loadImage(root, path, src).catch(() => null);
            if (!blob || previewPath !== path) return null;
            const url = URL.createObjectURL(blob);
            previewUrls.push(url);
            return url;
          }
        : null,
      loadNote: async (target) => {
        const n = resolveInIndex(vault, target, path.slice(0, path.lastIndexOf("/")));
        const t = n ? await deps.vaultFiles.read(vault.vaultRoot, n.path).catch(() => null) : null;
        return t == null ? null : { text: t };
      },
    });
    body.scrollTop = 0;
    if (subpath) scrollToSubpath(body, subpath);
  }

  function previewAction(kind) {
    const run = deps.vaultFiles[kind];
    if (!vault || !previewPath || !run) return null;
    return run(vault.vaultRoot, previewPath, previewSub);
  }

  function followPreviewLink(a) {
    const target = a.dataset.wikilink || "";
    const sub = a.dataset.subpath || "";
    const body = $("studyNoteBody");
    if (!target) {
      scrollToSubpath(body, sub);
      return;
    }
    const page = Number(/page=(\d+)/.exec(sub)?.[1]) || 0;
    const pdfName = deps.getPdfName().toLowerCase();
    if (/\.pdf$/i.test(target)) {
      if (target.replace(/^.*\//, "").toLowerCase() === pdfName && page) deps.scrollToPage(page);
      else if (deps.vaultFiles.openPdf) deps.vaultFiles.openPdf(vault.vaultRoot, previewPath, target, page);
      else deps.status("That link points to another PDF. Open it from Home.");
      return;
    }
    const n = resolveInIndex(vault, target, previewPath.slice(0, previewPath.lastIndexOf("/")));
    if (n) previewNote(n.path, sub);
    else deps.status(`No note called “${target}” in your vault index.`);
  }

  // ---------- wiring ----------

  function inTextField(el) {
    return Boolean(el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)));
  }

  function onKey(e) {
    if (!isOpen || !panel.contains(document.activeElement) || inTextField(document.activeElement)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (quiz?.isActive()) {
      if (e.key === "Escape") {
        close();
        e.preventDefault();
        e.stopPropagation();
      } else quiz.handleKey(e);
      return;
    }
    const q = current;
    let handled = true;
    if (e.key === "Escape") close();
    else if (!q) handled = false;
    else if ((e.key === " " || e.code === "Space") && !q.choices.length && !revealed) showAnswer();
    else if ((e.key === " " || e.code === "Space") && q.type === "flashcard" && revealed) $("studyFlip")?.classList.toggle("flipped");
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
  }

  function wire() {
    panel.addEventListener("keydown", onKey);
    $("studyModes")?.addEventListener("click", (e) => {
      const chip = e.target.closest?.("[data-mode]");
      if (chip) setMode(chip.dataset.mode);
    });
    $("studyListFilter")?.addEventListener("click", (e) => {
      const chip = e.target.closest?.("[data-filter]");
      if (!chip) return;
      listFilter = chip.dataset.filter;
      renderList();
    });
    $("studyList")?.addEventListener("click", (e) => {
      const item = e.target.closest?.("[data-id]");
      if (item) practice(item.dataset.id);
    });
    $("studyFlip")?.addEventListener("click", () => {
      if (!current || current.type !== "flashcard") return;
      if (!revealed) showAnswer();
      else $("studyFlip").classList.toggle("flipped");
    });
    $("studyChoices")?.addEventListener("click", (e) => {
      const b = e.target.closest?.("[data-letter]");
      if (b) choose(b.dataset.letter);
    });
    $("studySee")?.addEventListener("click", (e) => {
      const chip = e.target.closest?.("[data-path]");
      if (chip) previewNote(chip.dataset.path).catch((err) => deps.status(err?.message || String(err)));
    });
    $("studyPages")?.addEventListener("change", () => {
      show("studyRange", $("studyPages").value === "range");
      if ($("studyPages").value === "range") $("studyRange")?.focus();
    });
    $("studyNoteBody")?.addEventListener("click", (e) => {
      const a = e.target.closest?.("a");
      if (!a) return;
      e.preventDefault();
      if (a.classList.contains("qlWikilink")) followPreviewLink(a);
    });
    window.addEventListener("pagehide", () => {
      store.flushSync?.();
      store.flush().catch(() => {});
    });
  }

  wire();

  return {
    open,
    close,
    toggle,
    documentChanged,
    generate,
    stop,
    showAnswer,
    gotIt: () => record(true),
    missed: () => record(false),
    next,
    removeCurrent,
    jumpToSource,
    againRound,
    importQuestions,
    /** Study on a note: opens the panel (no PDF needed) and adds `source` ({ kind: "current" | "note", entry }) to the question sources. */
    async openQuiz(sources = null, { replace = false } = {}) {
      if (!quiz) return;
      await open();
      const list = (Array.isArray(sources) ? sources : sources ? [sources] : []).map((s) => makeSource(s));
      if (list.length && replace) await quiz.setSources(list.map((s) => ({ ...s, enabled: true })));
      else if (list.length) await quiz.addSources(list);
      document.body.classList.toggle("quiz-open", Boolean(quiz.isActive()));
    },
    /** Opens the "Questions from…" picker. */
    changeSources: () => quiz?.openPicker(),
    /** The note or PDF on screen changed: sources that follow the screen re-read it. */
    screenChanged: () => quiz?.screenChanged(),
    canQuiz: Boolean(quiz),
    /** A summary of the quiz view for tests: sources, how many questions, the card on screen. */
    quizState: () => ({
      active: Boolean(quiz?.isActive()),
      sources: (quiz?.sources || []).map((s) => ({ id: s.id, kind: s.kind, enabled: s.enabled })),
      count: quiz?.pool.length || 0,
      reports: (quiz?.reports || []).map((r) => ({ id: r.source.id, count: r.count, error: r.error })),
      current: quiz?.current ? { label: quiz.current.label, type: quiz.current.type, prompt: quiz.current.prompt } : null,
    }),
    questionContext,
    addGenerated,
    undoAdded,
    closePreview,
    openPreviewInObsidian: () => (vault && previewPath && deps.vaultFiles.open ? deps.vaultFiles.open(vault.vaultRoot, previewPath) : null),
    popOutPreview: () => previewAction("popOut"),
    previewInSidePane: () => previewAction("sidePane"),
    download: () => store.download(),
    openStudyFile: () => deps.openStudyFile?.(),
    refreshEngine: renderEngine,
    isOpen: () => isOpen,
    isBusy: () => Boolean(controller),
    get vault() {
      return vault;
    },
  };
}
