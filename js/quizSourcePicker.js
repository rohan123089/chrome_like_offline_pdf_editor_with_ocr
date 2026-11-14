/**
 * The "Change…" dialog for Study's question sources. "Current screen" is the first option: one
 * click quizzes whatever is on screen. Below it: quick picks, a searchable list of your notes
 * (each with how many questions were found in it), folders, and saved sets.
 */

import { parseQuizNote } from "./core/mdQuiz.js";
import { dedupeSources, deleteSet, entryKey, linkTargetsFromNote, listSets, makeSource, previewNote, saveSet, shortSourceLabel, toggleSource, withSource, withoutSource } from "./core/quizSources.js";

const PRACTICE_RE = /practice[\s-]*questions?|question[\s-]*set|\bquiz\b|self[\s-]*test/i;
const JOURNEY_RE = /study[\s-]*journey|\bjourney\b|\bSTOP\s*\d/i;
const LIST_LIMIT = 80;
const PREVIEW_LIMIT = 30;

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "text") node.textContent = v;
    else if (k === "class") node.className = v;
    else if (v != null && v !== false) node.setAttribute(k, v === true ? "" : v);
  }
  node.append(...children.filter(Boolean));
  return node;
}

/**
 * @param {{
 *   $: (id: string) => HTMLElement|null, storage: Storage, status: (m: string) => void,
 *   env: {
 *     listNotes?: () => Promise<object[]>|object[], pickFolder?: () => Promise<object|null>,
 *     screenOptions?: () => object[], linkedNotes?: () => Promise<object[]>|object[],
 *     readNote: Function,
 *   },
 *   apply: (sources: object[]) => any,
 * }} deps
 */
export function createSourcePicker({ storage, env, status, apply }) {
  let overlay = null;
  let draft = [];
  let hasPdf = false;
  let notes = [];
  let query = "";
  let previews = new Map();
  let previewRun = 0;
  let ui = {};
  let returnFocus = null;

  const noteSource = (n) => makeSource({ kind: "note", entry: { rootId: n.rootId, rel: n.rel, ...(n.path ? { path: n.path } : {}) }, label: (n.name || n.rel).replace(/\.md$/i, "") });
  const inDraft = (id) => draft.some((s) => s.id === id && s.enabled !== false);

  function build() {
    const close = el("button", { type: "button", class: "icon-btn quizPickerClose", "aria-label": "Close", text: "×" });
    ui.screen = el("div", { class: "quizPickerScreen" });
    ui.quick = el("div", { class: "quizPickerQuick" });
    ui.search = el("input", { type: "search", class: "quizPickerSearch", placeholder: "Search your notes…", "aria-label": "Search notes" });
    ui.list = el("ul", { class: "quizPickerList" });
    ui.listNote = el("p", { class: "mini quizPickerHint" });
    ui.addFolder = el("button", { type: "button", class: "studyChip", text: "Add a folder…" });
    ui.sets = el("select", { class: "quizPickerSets", "aria-label": "Saved sets" });
    ui.useSet = el("button", { type: "button", class: "studyChip", text: "Use set" });
    ui.delSet = el("button", { type: "button", class: "studyChip", text: "Delete" });
    ui.setName = el("input", { type: "text", class: "quizPickerSetName", placeholder: "Name this selection…", maxlength: "80", "aria-label": "Name for the saved set" });
    ui.saveSet = el("button", { type: "button", class: "studyChip", text: "Save set" });
    ui.draftHead = el("span", { class: "mini quizPickerDraftHead", text: "Questions from" });
    ui.draft = el("ul", { class: "quizPickerDraftList", "aria-label": "Selected sources" });
    ui.apply = el("button", { type: "button", class: "primary", text: "Use these" });
    ui.cancel = el("button", { type: "button", text: "Cancel" });
    const dialog = el(
      "div",
      { class: "quizPicker", role: "dialog", "aria-modal": "true", "aria-label": "Where should questions come from?" },
      el("header", { class: "quizPickerHead" }, el("h3", { text: "Where should Study pull questions from?" }), close),
      el("div", { class: "quizPickerBody" },
        el("section", {}, el("div", { class: "quizLabel", text: "On screen right now" }), ui.screen),
        el("section", {}, el("div", { class: "quizLabel", text: "Quick picks" }), ui.quick),
        el("section", {}, el("div", { class: "quizLabel", text: "Notes in your folders" }), el("div", { class: "quizPickerFind" }, ui.search, ui.addFolder), ui.list, ui.listNote),
        el("section", {}, el("div", { class: "quizLabel", text: "Saved sets" }), el("div", { class: "quizPickerRow" }, ui.sets, ui.useSet, ui.delSet), el("div", { class: "quizPickerRow" }, ui.setName, ui.saveSet)),
      ),
      el("footer", { class: "quizPickerFoot" }, el("div", { class: "quizPickerDraft" }, ui.draftHead, ui.draft), el("div", { class: "quizPickerBtns" }, ui.cancel, ui.apply)),
    );
    overlay = el("div", { class: "quizPickerOverlay" }, dialog);
    document.body.append(overlay);

    close.addEventListener("click", closePicker);
    ui.cancel.addEventListener("click", closePicker);
    overlay.addEventListener("mousedown", (e) => {
      if (e.target === overlay) closePicker();
    });
    overlay.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closePicker();
      }
    });
    ui.apply.addEventListener("click", () => {
      const list = dedupeSources(draft);
      closePicker();
      apply(list);
    });
    ui.search.addEventListener("input", () => {
      query = ui.search.value.trim().toLowerCase();
      renderList();
    });
    ui.addFolder.addEventListener("click", async () => {
      if (!env.pickFolder) return status("Pick folders from Home first.");
      const picked = await env.pickFolder().catch(() => null);
      if (!picked) return;
      draft = withSource(draft, makeSource({ kind: "folder", entry: { rootId: picked.rootId, rel: picked.rel || "" }, label: picked.name || picked.rel?.split("/").pop() || picked.rootName || "Folder" }));
      renderDraft();
    });
    ui.useSet.addEventListener("click", () => {
      const set = listSets(storage).find((s) => s.name === ui.sets.value);
      if (set) {
        draft = set.sources.map((s) => ({ ...s, enabled: true }));
        renderDraft();
        renderList();
      }
    });
    ui.delSet.addEventListener("click", () => {
      if (ui.sets.value) deleteSet(storage, ui.sets.value);
      renderSets();
    });
    ui.saveSet.addEventListener("click", () => {
      const name = ui.setName.value.trim();
      if (!name) return ui.setName.focus();
      if (!draft.some((s) => s.kind !== "current")) return status("Pick at least one note or folder to save.");
      saveSet(storage, name, draft);
      ui.setName.value = "";
      renderSets(name);
      status(`Saved “${name}”.`);
    });
    ui.list.addEventListener("change", (e) => {
      const cb = e.target.closest?.("input[type=checkbox]");
      if (!cb) return;
      const note = notes.find((n) => entryKey(n) === cb.dataset.key);
      if (!note) return;
      const src = noteSource(note);
      draft = cb.checked ? withSource(draft, src) : withoutSource(draft, src.id);
      renderDraft();
    });
    ui.draft.addEventListener("click", (e) => {
      const b = e.target.closest?.("[data-act]");
      if (!b) return;
      if (b.dataset.act === "remove") draft = withoutSource(draft, b.dataset.id);
      else if (b.dataset.act === "toggle") draft = toggleSource(draft, b.dataset.id);
      draft = dedupeSources(draft);
      renderDraft();
      renderList();
    });
  }

  function renderScreen() {
    ui.screen.replaceChildren();
    const options = env.screenOptions?.() || [];
    const cur = makeSource({ kind: "current" });
    const row = el("div", { class: "quizPickerRowItem" });
    const label = options[0] ? `${options[0].label}` : "Nothing is open right now";
    row.append(
      el("div", {}, el("b", { text: "Current screen" }), el("div", { class: "mini", text: options.length ? `${label}. Study follows whatever you open next.` : label })),
      el("button", { type: "button", class: "primary", text: inDraft(cur.id) ? "Added" : "Use", disabled: inDraft(cur.id) || !options.length }),
    );
    row.querySelector("button").addEventListener("click", () => {
      draft = withSource(draft, cur);
      renderScreen();
      renderDraft();
    });
    ui.screen.append(row);
    for (const o of options) {
      if (!o.entry) continue;
      const src = makeSource({ kind: "note", entry: o.entry, label: (o.name || "").replace(/\.md$/i, "") });
      const b = el("button", { type: "button", class: "studyChip", text: inDraft(src.id) ? "Pinned" : "Pin this note", disabled: inDraft(src.id) });
      b.addEventListener("click", () => {
        draft = withSource(draft, src);
        renderScreen();
        renderDraft();
      });
      ui.screen.append(el("div", { class: "quizPickerRowItem sub" }, el("span", { text: o.label }), b));
    }
  }

  function renderQuick() {
    ui.quick.replaceChildren();
    const add = (text, title, fn) => {
      const b = el("button", { type: "button", class: "studyChip", text, title });
      b.addEventListener("click", async () => {
        await fn();
        renderDraft();
        renderList();
      });
      ui.quick.append(b);
    };
    if (hasPdf) add("This lecture's deck", "The AI-made questions saved next to the PDF", () => void (draft = withSource(draft, makeSource({ kind: "deck" }))));
    if (env.linkedNotes) {
      add("Notes linked to this PDF", "Notes in the PDF's folder or that mention it", async () => {
        for (const n of ((await env.linkedNotes()) || []).slice(0, 40)) draft = withSource(draft, noteSource(n));
      });
    }
    add("Notes linked from this note", "Every [[note]] the open note links to — use this for a Study Journey or hub with no questions of its own", async () => {
      const screen = (await env.screen?.()) || { kind: "none" };
      if (screen.kind !== "note") return status("Open a note first, then use this quick pick.");
      const text = screen.text || "";
      const parsed = parseQuizNote(text, { name: screen.name || "" });
      const titles = linkTargetsFromNote(text, parsed);
      if (!titles.length) return status("That note doesn’t link to any other notes.");
      let added = 0;
      let missing = 0;
      for (const title of titles) {
        const entry = await env.findNote?.(title, screen.entry || null).catch(() => null);
        if (!entry) {
          missing += 1;
          continue;
        }
        const label = (entry.rel || entry.path || title).replace(/^.*[\\/]/, "").replace(/\.md$/i, "") || title;
        const src = makeSource({ kind: "note", entry, label });
        if (!inDraft(src.id)) added += 1;
        draft = withSource(draft, src);
      }
      if (!added && !missing) status("Those linked notes were already selected.");
      else if (!added) status(`Couldn't find the linked notes in your pinned folders (${missing} missing).`);
      else status(`Added ${added} linked note${added === 1 ? "" : "s"}${missing ? ` (${missing} not found)` : ""}. Scroll the list below to see them.`);
    });
    const addMatching = (re) => async () => {
      const hits = notes.filter((n) => re.test(n.name) || re.test(n.rel)).slice(0, 40);
      if (!hits.length) return status("No matching notes in your pinned folders.");
      for (const n of hits) draft = withSource(draft, noteSource(n));
    };
    add("Practice-question notes", "Notes named like “Practice Questions”, “Question set” or “Quiz”", addMatching(PRACTICE_RE));
    add("Study Journey notes", "Notes named like “Study Journey” or “STOP 1”", addMatching(JOURNEY_RE));
  }

  function renderSets(select = "") {
    const sets = listSets(storage);
    ui.sets.replaceChildren(new Option(sets.length ? "Choose a saved set…" : "No saved sets yet", ""));
    for (const s of sets) ui.sets.append(new Option(`${s.name} (${s.sources.length})`, s.name));
    ui.sets.value = select;
    ui.useSet.disabled = ui.delSet.disabled = !sets.length;
  }

  function renderDraft() {
    draft = dedupeSources(draft);
    ui.draft.replaceChildren();
    const on = draft.filter((s) => s.enabled !== false).length;
    ui.draftHead.textContent = draft.length ? `Questions from (${on}/${draft.length})` : "Questions from";
    if (!draft.length) {
      ui.draft.append(el("li", { class: "mini quizPickerDraftEmpty", text: "Nothing yet. Pick something above." }));
    } else {
      for (const s of draft) {
        const full = s.kind === "current" ? "Current screen" : s.kind === "deck" ? "Lecture deck" : s.kind === "folder" ? `${s.label} (folder)` : s.label;
        const short = shortSourceLabel(s, full);
        const row = el("li", { class: `quizPickerDraftRow${s.enabled === false ? " off" : ""}` });
        const cb = el("input", { type: "checkbox", "data-act": "toggle", "data-id": s.id, title: "Include or leave out" });
        cb.checked = s.enabled !== false;
        const name = el("button", { type: "button", class: "quizPickerDraftName", "data-act": "toggle", "data-id": s.id, text: full, title: `${full}\nClick to include or leave out` });
        const x = el("button", { type: "button", class: "quizChipX", "data-act": "remove", "data-id": s.id, "aria-label": `Remove ${full}`, title: `Remove ${full}`, text: "×" });
        row.append(cb, el("div", { class: "quizPickerDraftText" }, name), x);
        ui.draft.append(row);
      }
      ui.draft.scrollTop = ui.draft.scrollHeight;
    }
    ui.apply.disabled = !draft.length;
    ui.apply.textContent = draft.length ? `Use ${on || draft.length} source${(on || draft.length) === 1 ? "" : "s"}` : "Use these";
  }

  function renderList() {
    ui.list.replaceChildren();
    // Notes that look like practice questions or a Study Journey come first.
    const rank = (n) => (PRACTICE_RE.test(`${n.name} ${n.rel}`) || JOURNEY_RE.test(`${n.name} ${n.rel}`) ? 0 : 1);
    const hits = notes
      .filter((n) => !query || `${n.name} ${n.rel} ${n.rootName || ""}`.toLowerCase().includes(query))
      .sort((a, b) => {
        const aOn = inDraft(noteSource(a).id) ? 0 : 1;
        const bOn = inDraft(noteSource(b).id) ? 0 : 1;
        return aOn - bOn || rank(a) - rank(b) || String(a.name).localeCompare(String(b.name), undefined, { numeric: true, sensitivity: "base" });
      });
    // When many notes are selected (e.g. linked from a hub), keep every selected one visible in the list.
    const selected = hits.filter((n) => inDraft(noteSource(n).id));
    const rest = hits.filter((n) => !inDraft(noteSource(n).id));
    const shown = [...selected, ...rest].slice(0, Math.max(LIST_LIMIT, selected.length));
    for (const n of shown) {
      const key = entryKey(n);
      const src = noteSource(n);
      const cb = el("input", { type: "checkbox", "data-key": key, id: `qp-${key}` });
      cb.checked = inDraft(src.id);
      const info = previews.get(key);
      const count = el("span", { class: `quizPickerCount${info && !info.count ? " none" : ""}`, text: info ? info.description : "" });
      count.dataset.key = key;
      ui.list.append(
        el("li", {}, el("label", { for: cb.id }, cb, el("span", { class: "quizPickerName", text: (n.name || n.rel).replace(/\.md$/i, "") }), el("span", { class: "mini quizPickerWhere", text: [n.rootName, n.rel.includes("/") ? n.rel.slice(0, n.rel.lastIndexOf("/")) : ""].filter(Boolean).join(" / ") }), count)),
      );
    }
    ui.listNote.textContent = !notes.length
      ? "No notes found. Pin a folder on Home to list its notes here, or use Current screen above."
      : hits.length > shown.length
        ? `Showing ${shown.length} of ${hits.length}. Type to narrow the list.`
        : hits.length
          ? ""
          : "No notes match that search.";
    previewVisible(shown);
  }

  /** Counts questions in the first rows, one at a time, so the list stays responsive. */
  async function previewVisible(shown) {
    const run = (previewRun += 1);
    for (const n of shown.slice(0, PREVIEW_LIMIT)) {
      const key = entryKey(n);
      if (previews.has(key)) continue;
      const info = await previewNote({ rootId: n.rootId, rel: n.rel, ...(n.path ? { path: n.path } : {}) }, env);
      previews.set(key, info);
      if (run !== previewRun || !overlay) return;
      const span = ui.list.querySelector(`.quizPickerCount[data-key="${CSS.escape(key)}"]`);
      if (span) {
        span.textContent = info.description;
        span.classList.toggle("none", !info.count);
      }
    }
  }

  async function open({ sources = [], hasPdf: pdf = false } = {}) {
    if (!overlay) build();
    returnFocus = document.activeElement;
    draft = dedupeSources(sources.map((s) => ({ ...s })));
    hasPdf = pdf;
    query = "";
    ui.search.value = "";
    overlay.hidden = false;
    document.body.classList.add("quiz-picker-open");
    renderScreen();
    renderSets();
    renderDraft();
    ui.list.replaceChildren(el("li", { class: "mini", text: "Looking through your folders…" }));
    try {
      const raw = ((await env.listNotes?.()) || []).filter((n) => /\.md$/i.test(n.name || n.rel || ""));
      // listNotes already collapses overlapping pins; keep a second pass by entry key for older callers.
      const seen = new Set();
      notes = raw.filter((n) => {
        const k = entryKey(n);
        if (!k || seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    } catch {
      notes = [];
    }
    renderQuick();
    renderList();
    ui.apply.focus();
  }

  function closePicker() {
    if (!overlay || overlay.hidden) return;
    overlay.hidden = true;
    previewRun += 1;
    document.body.classList.remove("quiz-picker-open");
    returnFocus?.focus?.({ preventScroll: true });
  }

  return { open, close: closePicker, get isOpen() { return Boolean(overlay && !overlay.hidden); } };
}
