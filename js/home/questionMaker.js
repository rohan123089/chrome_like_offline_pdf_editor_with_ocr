/**
 * "Make questions" dialog: pick any PDFs and notes from the pinned folders (or a whole folder),
 * set how many / order / type, add your own instructions, and get one "<title> - Questions.md"
 * with every question and answer, each linked back to its file and page.
 */

import { el, iconSpan } from "./homeView.js";
import * as model from "./homeModel.js";
import { isAbortError, preferredEngine, requireConsent, runAiAction, sendsTextOnline } from "../core/ai.js";
import { MAX_INSTRUCTIONS } from "../core/aiPrompts.js";
import { combineSources, defaultTitle, queuedStems, questionSetFileName, serializeQuestionSet, traceQuestions } from "../core/questionSet.js";

const MAX_FILES = 40;
const RESULT_ROWS = 30;
const IDEAS = [
  "Clinical vignettes, Step 1 style",
  "Focus on mechanisms",
  "Drug names, uses and side effects",
  "Compare and contrast similar things",
  "Make them harder",
  "Skip history and trivia",
];

/**
 * @param {{
 *   listFiles: () => Array<{ rootId: string, rootName: string, rel: string, name: string, size?: number, mtime?: number }>,
 *   folderFiles: (rootId: string, rel: string) => Array<object>,
 *   pickFolder: (opts: { title: string, start?: object }) => Promise<{ rootId: string, rel: string }|null>,
 *   readSource: (item: object) => Promise<Array<{ page: number, text: string }>>,
 *   saveFile: (rootId: string, rel: string, text: string) => Promise<{ rel: string, name: string }>,
 *   openResult: (rootId: string, rel: string) => any,
 *   showInFolder?: ((rootId: string, rel: string) => any)|null,
 *   rootName: (rootId: string) => string,
 *   ai: { config: () => object, engineText: () => string, confirmOnline: (c: object) => Promise<boolean>, saveConsent: () => void, openSettings: () => void },
 *   runTask: (kind: string, run: Function) => Promise<any>,
 *   status: (msg: string) => void,
 * }} deps
 */
export function createQuestionMaker(deps) {
  let overlay = null;
  let picked = [];
  let saveAt = null;
  let titleTouched = false;
  let controller = null;
  let kindFilter = "all";
  let ui = {};

  const keyOf = (item) => `${item.rootId}|${item.rel}`;
  const kindOf = (name) => (model.isPdfName(name) ? "pdf" : /\.(md|markdown|txt)$/i.test(String(name || "")) ? "md" : null);
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const folderText = (item) => {
    const dir = model.parentRel(item.rel);
    return dir ? `${item.rootName} / ${dir.split("/").join(" / ")}` : item.rootName;
  };

  function usable(items) {
    return items.filter((f) => f && !f.cloud && kindOf(f.name) && !/\s-\s(Study|Questions)\.md$/i.test(f.name));
  }

  function add(items) {
    const have = new Set(picked.map(keyOf));
    let added = 0;
    let full = false;
    for (const f of usable(items)) {
      if (have.has(keyOf(f))) continue;
      if (picked.length >= MAX_FILES) {
        full = true;
        break;
      }
      picked.push({ ...f, kind: kindOf(f.name) });
      have.add(keyOf(f));
      added += 1;
    }
    if (!saveAt && picked.length) saveAt = { rootId: picked[0].rootId, rel: model.parentRel(picked[0].rel) };
    if (!titleTouched && ui.title) ui.title.value = defaultTitle(picked);
    if (full) say(`Up to ${MAX_FILES} files at a time.`);
    renderPicked();
    renderResults();
    return added;
  }

  function remove(key) {
    picked = picked.filter((f) => keyOf(f) !== key);
    if (!titleTouched && ui.title) ui.title.value = picked.length ? defaultTitle(picked) : "";
    renderPicked();
    renderResults();
  }

  function say(text, tone = "") {
    if (!ui.msg) return;
    ui.msg.textContent = text;
    ui.msg.dataset.tone = tone;
  }

  // ---------- rendering ----------

  function fileBadge(kind) {
    return el("span", { class: `qmBadge ${kind}`, text: kind === "pdf" ? "PDF" : "MD" });
  }

  function renderPicked() {
    if (!ui.chips) return;
    ui.chips.replaceChildren();
    if (!picked.length) {
      ui.chips.append(
        el("div", { class: "qmEmpty" }, el("span", { class: "qmEmptyArt", text: "📚" }), el("span", { text: "No files yet. Search below, or add a whole folder." })),
      );
    }
    for (const f of picked) {
      ui.chips.append(
        el(
          "div",
          { class: `qmChip ${f.kind}`, title: `${folderText(f)} / ${f.name}` },
          fileBadge(f.kind),
          el("span", { class: "qmChipText" }, el("span", { class: "qmChipName", text: f.name }), el("span", { class: "qmChipSub", text: folderText(f) })),
          el("button", { type: "button", class: "qmChipX", title: `Remove ${f.name}`, "aria-label": `Remove ${f.name}`, text: "×", onclick: () => remove(keyOf(f)) }),
        ),
      );
    }
    const pdfs = picked.filter((f) => f.kind === "pdf").length;
    const notes = picked.length - pdfs;
    ui.countText.textContent = picked.length ? [plural(picked.length, "file"), pdfs ? plural(pdfs, "PDF") : "", notes ? plural(notes, "note") : ""].filter(Boolean).join(" · ") : "";
    ui.clear.hidden = !picked.length;
    ui.where.textContent = saveAt ? `${deps.rootName(saveAt.rootId)}${saveAt.rel ? ` / ${saveAt.rel.split("/").join(" / ")}` : ""}` : "pick a file first";
    ui.go.disabled = !picked.length || Boolean(controller);
  }

  function renderResults() {
    if (!ui.results) return;
    const q = ui.search.value.trim();
    const have = new Set(picked.map(keyOf));
    let all = usable(deps.listFiles()).filter((f) => !have.has(keyOf(f)));
    if (kindFilter !== "all") all = all.filter((f) => kindOf(f.name) === kindFilter);
    const scored = q
      ? all
          .map((f) => ({ f, s: model.fuzzyScore(q, f.name, `${f.rootName}/${model.parentRel(f.rel)}`) }))
          .filter((x) => x.s > 0)
          .sort((a, b) => b.s - a.s)
          .map((x) => x.f)
      : all.sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
    const rows = scored.slice(0, RESULT_ROWS);
    ui.results.replaceChildren(
      ...rows.map((f) =>
        el(
          "button",
          { type: "button", class: "qmResult", title: `Add ${f.name}`, onclick: () => add([f]) },
          fileBadge(kindOf(f.name)),
          el("span", { class: "qmChipText" }, el("span", { class: "qmChipName", text: f.name }), el("span", { class: "qmChipSub", text: folderText(f) })),
          el("span", { class: "qmAdd", text: "+" }),
        ),
      ),
    );
    if (!rows.length) {
      ui.results.append(el("div", { class: "qmNone", text: q ? "Nothing matches. Try part of a file or folder name." : "Pin a folder on Home to pick files from it." }));
    }
    ui.resultsHead.textContent = q ? `${scored.length > RESULT_ROWS ? `Top ${RESULT_ROWS} of ${scored.length}` : plural(scored.length, "match", "matches")}` : "Recently changed";
  }

  function renderEngine() {
    const c = deps.ai.config();
    ui.engine.textContent = `Using: ${deps.ai.engineText()}`;
    ui.consentRow.hidden = Boolean(c.aiConsent);
  }

  function setBusy(busy) {
    ui.go.hidden = busy;
    ui.stop.hidden = !busy;
    ui.go.disabled = !picked.length || busy;
    ui.panel.classList.toggle("busy", busy);
  }

  // ---------- actions ----------

  async function addFolder() {
    const start = saveAt || (picked[0] ? { rootId: picked[0].rootId, rel: model.parentRel(picked[0].rel) } : null);
    const pick = await deps.pickFolder({ title: "Add every PDF and note in…", start, actionLabel: "Add this folder" });
    if (!pick) return;
    const files = deps.folderFiles(pick.rootId, pick.rel);
    const n = add(files);
    say(n ? `Added ${plural(n, "file")} from that folder.` : usable(files).length ? "Those files are already in the list." : "That folder has no PDFs or notes.");
  }

  /** Add every capture queued in "Study questions" (the Inbox exit): the notes its lines link to. */
  async function addStudyQueue() {
    const all = deps.listFiles();
    const queue = all.find((f) => /^Destinations\/Study questions\.md$/i.test(f.rel));
    if (!queue) return say("Nothing queued yet. Send captures to Study questions from the Inbox first.");
    let pages = [];
    try {
      pages = await deps.readSource(queue);
    } catch {
      return say("Couldn't read the study queue.");
    }
    const stems = queuedStems(pages.map((p) => p.text).join("\n"));
    const files = all.filter((f) => stems.has(f.rel.replace(/\.md$/i, "").toLowerCase()));
    const n = add(files);
    say(n ? `Added ${plural(n, "queued capture")}.` : stems.size ? "Those queued captures are already in the list." : "Nothing queued yet. Send captures to Study questions from the Inbox first.");
  }

  async function changeSaveAt() {
    const pick = await deps.pickFolder({ title: "Save the questions in…", start: saveAt, actionLabel: "Save here" });
    if (pick) {
      saveAt = pick;
      renderPicked();
    }
  }

  /** AI settings open underneath Home's overlays, so step aside until they close. */
  function changeEngine() {
    if (!overlay) return;
    overlay.hidden = true;
    deps.ai.openSettings();
    const timer = setInterval(() => {
      if (!overlay) return clearInterval(timer);
      if (document.body.classList.contains("ai-open")) return;
      clearInterval(timer);
      overlay.hidden = false;
      renderEngine();
    }, 400);
  }

  function addIdea(text) {
    const box = ui.instructions;
    const cur = box.value.trim();
    if (cur.toLowerCase().includes(text.toLowerCase())) return;
    box.value = cur ? `${cur.replace(/[.;,]?$/, ".")} ${text}.` : `${text}.`;
    box.focus();
  }

  async function make() {
    if (controller || !picked.length) return;
    const cfg = deps.ai.config();
    if (!cfg.aiConsent) {
      if (!ui.consent.checked) {
        ui.consentRow.hidden = false;
        say("Tick the box above first.", "warn");
        return;
      }
      deps.ai.saveConsent();
    }
    requireConsent(true);
    const cfgNow = deps.ai.config();
    const pref = preferredEngine({ engine: cfgNow.aiEngine, config: cfgNow });
    const files = picked.slice();
    const what = files.length === 1 ? `the text of “${files[0].name}”` : `the text of these ${files.length} files`;
    if (sendsTextOnline(pref) && !(await deps.ai.confirmOnline(cfgNow, { what, docKey: `set:${files.map(keyOf).sort().join(",")}` }))) {
      say("Cancelled: nothing was sent.");
      return;
    }
    const at = saveAt;
    const title = ui.title.value.trim() || defaultTitle(files);
    const count = Number(ui.count.value) || 10;
    const order = Number(ui.order.value) || 2;
    const types = ui.types.value || "mixed";
    const answers = ui.answers.value || "folded";
    const instructions = ui.instructions.value.trim().slice(0, MAX_INSTRUCTIONS);
    controller = new AbortController();
    const signal = controller.signal;
    setBusy(true);
    ui.done.hidden = true;
    say("Reading files…");
    try {
      const saved = await deps.runTask("question-set", async (update) => {
        const sources = [];
        const skipped = [];
        for (let i = 0; i < files.length; i += 1) {
          if (signal.aborted) throw Object.assign(new Error("Stopped."), { name: "AbortError" });
          const f = files[i];
          const msg = `Reading ${i + 1}/${files.length}: ${f.name}`;
          say(msg);
          update({ progress: Math.round((20 * i) / files.length), message: msg });
          try {
            const pages = await deps.readSource(f);
            const withText = pages.filter((p) => p.text);
            if (!withText.length) skipped.push(`${f.name} (no text; run OCR on it first)`);
            else sources.push({ name: f.name, kind: f.kind, link: f.name, pages: withText, rootId: f.rootId, rel: f.rel });
          } catch (error) {
            skipped.push(`${f.name} (${error?.message || "couldn't read it"})`);
          }
        }
        if (!sources.length) throw new Error(`None of the files had text to use: ${skipped.join("; ")}.`);
        const { pages, where } = combineSources(sources);
        say("Writing questions…");
        update({ progress: 22, message: "Writing questions…" });
        const result = await runAiAction({
          action: "questions",
          pages,
          text: pages.map((p) => p.text).join("\n\n"),
          order,
          count,
          types,
          instructions,
          engine: pref,
          config: cfgNow,
          signal,
          onProgress: (p) => {
            say(p.message);
            const pct = p.total ? 22 + Math.round((70 * (p.step || 0)) / p.total) : undefined;
            update({ message: p.message, ...(pct != null ? { progress: pct } : {}) });
          },
        });
        const questions = traceQuestions(result.questions || [], where);
        if (!questions.length) throw new Error(`No questions came back.${result.note ? ` ${result.note}` : ""}`);
        const used = sources.map((s, i) => ({
          ...s,
          pages: s.kind === "pdf" ? [...new Set(questions.filter((q) => q.source?.index === i).map((q) => q.source.page))] : [],
        }));
        const text = serializeQuestionSet({ title, sources: used, questions, order, types, instructions, engineLabel: result.engineLabel || "", answers });
        update({ progress: 95, message: "Saving…" });
        const file = await deps.saveFile(at.rootId, `${at.rel ? `${at.rel}/` : ""}${questionSetFileName(title)}`, text);
        return { file, count: questions.length, wanted: count, note: result.note || "", skipped, engineLabel: result.engineLabel || "", rootId: at.rootId };
      });
      const bits = [
        `Saved “${saved.file.name}” with ${plural(saved.count, "question")}${saved.engineLabel ? ` (${saved.engineLabel})` : ""}.`,
        saved.skipped.length ? `Skipped: ${saved.skipped.join("; ")}.` : "",
        saved.note,
      ].filter(Boolean);
      say(bits.join(" "), "ok");
      ui.done.hidden = false;
      if (ui.study) {
        ui.study.onclick = () => {
          close();
          deps.studyResult?.(saved.rootId, saved.file.rel);
        };
      }
      ui.open.onclick = () => {
        close();
        deps.openResult(saved.rootId, saved.file.rel);
      };
      if (ui.reveal) ui.reveal.onclick = () => deps.showInFolder?.(saved.rootId, saved.file.rel);
      deps.status(`Questions saved to ${saved.file.name}.`);
    } catch (error) {
      if (isAbortError(error)) say("Stopped. Nothing was saved.");
      else say(error?.message || String(error), "warn");
    } finally {
      controller = null;
      if (overlay) setBusy(false);
    }
  }

  // ---------- dialog ----------

  function select(id, label, options, value) {
    const s = el("select", { id, class: "qmSelect" }, ...options.map(([v, t]) => el("option", { value: v, text: t, selected: String(v) === String(value) })));
    return { s, wrap: el("label", { class: "qmField", for: id }, el("span", { class: "qmFieldLabel", text: label }), s) };
  }

  function build() {
    const search = el("input", { type: "search", class: "qmSearch", placeholder: "Search PDFs and notes to add…", "aria-label": "Search files to add", autocomplete: "off", spellcheck: "false" });
    const kindChips = el(
      "div",
      { class: "qmKinds", role: "group", "aria-label": "Show" },
      ...[
        ["all", "All"],
        ["pdf", "PDFs"],
        ["md", "Notes"],
      ].map(([k, t]) => el("button", { type: "button", class: `qmKind${k === kindFilter ? " on" : ""}`, dataset: { kind: k }, text: t })),
    );
    const count = select("qmCount", "How many", [[5, "5"], [10, "10"], [15, "15"], [20, "20"], [30, "30"]], 10);
    const order = select("qmOrder", "Order", [[1, "1st · recall"], [2, "2nd · explain"], [3, "3rd · apply"]], 2);
    const types = select("qmTypes", "Type", [["mixed", "Mixed"], ["mcq", "Multiple choice"], ["flashcard", "Flashcards"], ["short", "Short answer"], ["truefalse", "True / false"]], "mixed");
    const answers = select("qmAnswers", "Answers", [["folded", "Hidden (tap to reveal)"], ["inline", "Shown under each"], ["key", "Key at the end"]], "folded");
    const instructions = el("textarea", {
      class: "qmInstructions",
      rows: "3",
      maxlength: String(MAX_INSTRUCTIONS),
      placeholder: "Tell the AI what you want, in your own words. e.g. “Clinical vignettes about adrenal disorders, Step 1 style. Focus on mechanisms, skip the history.”",
      "aria-label": "Your instructions for the questions",
    });
    const ideas = el("div", { class: "qmIdeas" }, ...IDEAS.map((t) => el("button", { type: "button", class: "qmIdea", text: `+ ${t}`, onclick: () => addIdea(t) })));
    const title = el("input", { type: "text", class: "qmTitle", placeholder: "Title", "aria-label": "Title of the questions file" });
    const consent = el("input", { type: "checkbox" });
    const consentRow = el("label", { class: "qmConsent", hidden: true }, consent, " AI answers can be wrong. I'll check them against my files.");
    const go = el("button", { type: "button", class: "qmGo", text: "✨ Make questions" });
    const stop = el("button", { type: "button", class: "qmStop", text: "Stop", hidden: true });
    const cancel = el("button", { type: "button", class: "qmCancel", text: "Close" });
    const study = deps.studyResult ? el("button", { type: "button", class: "qmGo small", text: "Study now" }) : null;
    const open = el("button", { type: "button", class: study ? "qmCancel" : "qmGo small", text: "Open note" });
    const reveal = deps.showInFolder ? el("button", { type: "button", class: "qmCancel", text: "Show in folder" }) : null;
    const done = el("div", { class: "qmDone", hidden: true }, study, open, reveal);
    const msg = el("p", { class: "qmMsg", "aria-live": "polite" });
    const engine = el("span", { class: "qmEngine" });
    const chips = el("div", { class: "qmChips" });
    const results = el("div", { class: "qmResults", role: "list" });
    const resultsHead = el("div", { class: "qmResultsHead" });
    const where = el("span", { class: "qmWhere" });
    const clear = el("button", { type: "button", class: "qmLink", text: "Clear all", onclick: () => { picked = []; titleTouched = false; ui.title.value = ""; renderPicked(); renderResults(); } });
    const countEl = el("span", { class: "qmCountText" });

    const panel = el(
      "div",
      { class: "homeQOPanel qmPanel", role: "dialog", "aria-modal": "true", "aria-label": "Make questions from files" },
      el(
        "div",
        { class: "qmHead" },
        el("div", { class: "qmHeadText" }, el("div", { class: "qmHeadTitle", text: "Make questions" }), el("div", { class: "qmHeadSub", text: "Pick any PDFs and notes, say what you want, and get one .md with every question and answer." })),
        el("button", { type: "button", class: "qmX", title: "Close (Esc)", "aria-label": "Close", text: "×", onclick: () => close() }),
      ),
      el(
        "div",
        { class: "qmBody" },
        el("section", { class: "qmSection" }, el("div", { class: "qmSectionHead" }, el("span", { class: "qmStep", text: "1" }), el("span", { text: "Files" }), countEl, clear), chips,
          el("div", { class: "qmAddBar" }, el("div", { class: "qmSearchWrap" }, iconSpan("search", "qmSearchIco"), search), el("button", { type: "button", class: "qmFolderBtn", onclick: () => addFolder() }, iconSpan("folder", "qmBtnIco"), "Add a folder…"), el("button", { type: "button", class: "qmFolderBtn", title: "Add the captures you sent to Study questions", onclick: () => void addStudyQueue() }, iconSpan("folder", "qmBtnIco"), "Study queue")),
          el("div", { class: "qmPickRow" }, resultsHead, kindChips),
          results),
        el("section", { class: "qmSection" }, el("div", { class: "qmSectionHead" }, el("span", { class: "qmStep", text: "2" }), el("span", { text: "Questions" })), el("div", { class: "qmFields" }, count.wrap, order.wrap, types.wrap, answers.wrap)),
        el("section", { class: "qmSection" }, el("div", { class: "qmSectionHead" }, el("span", { class: "qmStep", text: "3" }), el("span", { text: "Your instructions" }), el("span", { class: "qmOptional", text: "optional" })), instructions, ideas),
        el("section", { class: "qmSection" }, el("div", { class: "qmSectionHead" }, el("span", { class: "qmStep", text: "4" }), el("span", { text: "Save as" })),
          el("div", { class: "qmSaveRow" }, title, el("span", { class: "qmSuffix", text: "- Questions.md" })),
          el("div", { class: "qmWhereRow" }, el("span", { text: "in " }), where, el("button", { type: "button", class: "qmLink", text: "Change…", onclick: () => changeSaveAt() }))),
      ),
      el(
        "div",
        { class: "qmFoot" },
        el("div", { class: "qmFootLine" }, engine, el("button", { type: "button", class: "qmLink", text: "Change", onclick: () => changeEngine() })),
        consentRow,
        msg,
        done,
        el("div", { class: "qmButtons" }, cancel, stop, go),
      ),
    );
    overlay = el("div", { class: "homeQO qmOverlay" }, panel);
    ui = { panel, search, chips, results, resultsHead, countText: countEl, clear, where, count: count.s, order: order.s, types: types.s, answers: answers.s, instructions, title, consent, consentRow, go, stop, cancel, study, open, reveal, done, msg, engine };

    search.addEventListener("input", () => renderResults());
    search.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        ui.results.querySelector(".qmResult")?.click();
      }
    });
    kindChips.addEventListener("click", (e) => {
      const b = e.target.closest?.("[data-kind]");
      if (!b) return;
      kindFilter = b.dataset.kind;
      for (const c of kindChips.children) c.classList.toggle("on", c === b);
      renderResults();
    });
    title.addEventListener("input", () => (titleTouched = true));
    go.addEventListener("click", () => make());
    stop.addEventListener("click", () => controller?.abort());
    cancel.addEventListener("click", () => close());
    overlay.addEventListener("pointerdown", (e) => {
      if (e.target === overlay && !controller) close();
    });
    overlay.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape") {
        e.preventDefault();
        if (controller) controller.abort();
        else close();
      }
    });
  }

  /** Open the dialog, adding `files` (Home file entries) to the list. */
  function open(files = []) {
    if (!overlay) {
      build();
      document.body.append(overlay);
    }
    add(files);
    renderPicked();
    renderResults();
    renderEngine();
    say("");
    (picked.length ? ui.instructions : ui.search).focus({ preventScroll: true });
  }

  function close() {
    if (controller) return;
    overlay?.remove();
    overlay = null;
    ui = {};
    picked = [];
    saveAt = null;
    titleTouched = false;
    kindFilter = "all";
  }

  return { open, close, isOpen: () => Boolean(overlay) };
}
