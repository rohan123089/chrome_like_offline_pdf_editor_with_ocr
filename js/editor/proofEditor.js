/**
 * Underlines in the Markdown editor. Spelling is red, grammar is blue. Right-click applies a
 * suggestion. Obvious typos are corrected when a space or punctuation mark follows them.
 * Grammar uses a local model only, and only for the paragraph you just paused on. It never
 * starts Ollama; if no model is already available, the blue underlines simply don't appear.
 */

import { Annotation, Decoration, EditorState, EditorView, Prec, StateField, ViewPlugin, isolateHistory, keymap } from "../../libs/codemirror/codemirror.mjs";
import {
  autoFixCandidates,
  autoFixEnabled,
  knownByVocabulary,
  spellingSuggestions,
  setAutoFixEnabled,
  GRAMMAR_PROMPT,
  GRAMMAR_SCHEMA,
  addUserDictionaryWord,
  autocorrectWordBefore,
  listUserDictionary,
  loadUserDictionaryFromStorage,
  paragraphAt,
  parseGrammarFixes,
  placeGrammarFixes,
  proofWords,
  systemProofApi,
  writingIssues,
} from "./proof.js";

const SCAN_LIMIT = 80000;
/** Idle time after the last edit before confident fixes are applied. */
const AUTO_FIX_IDLE_MS = 2500;
/** How long a fixed word keeps its "just fixed" mark, and the chip stays up. */
const FIXED_MARK_MS = 15000;
const CHIP_MS = 7000;
const RECENT_MAX = 20;
const BOUNDARY = /[\s.,;:!?)\]"']/;

let menuEl = null;
let engineCache = { at: 0, engine: null, failed: false };

function loadAdded() {
  loadUserDictionaryFromStorage();
  return new Set(listUserDictionary().map((w) => w.toLowerCase()));
}

function closeMenu() {
  menuEl?.cleanup?.();
  menuEl?.remove();
  menuEl = null;
}

/** word → misspelled? Survives across paints so typing doesn't re-IPC every unique word. */
const spellCache = new Map();

function misspelledLookup(words, api, added) {
  const need = [];
  const seen = new Set();
  for (const w of words) {
    if (added.has(w.toLowerCase()) || seen.has(w) || spellCache.has(w)) continue;
    seen.add(w);
    need.push(w);
  }
  if (need.length) {
    const known = api.knownWords?.(need);
    need.forEach((word, i) => {
      // Words from your own lecture PDFs and notes aren't misspellings, whatever Windows thinks.
      const bad = Boolean(known && !known[i] && !knownByVocabulary(word, api));
      spellCache.set(word, bad);
      if (spellCache.size > 8000) {
        const drop = spellCache.keys().next().value;
        spellCache.delete(drop);
      }
    });
  }
  return (word) => {
    if (added.has(word.toLowerCase())) return false;
    return spellCache.get(word) === true;
  };
}

async function localEngine() {
  if (engineCache.engine) return engineCache.engine;
  if (engineCache.failed && Date.now() - engineCache.at < 120000) return null;
  try {
    const { pickLocalEngine } = await import("../core/aiParagraphs.js");
    const { getRuntimeConfig } = await import("../core/runtimeConfig.js");
    const config = { ...getRuntimeConfig(), aiOllamaAutoStart: false };
    const picked = await pickLocalEngine(config);
    engineCache = { at: Date.now(), engine: picked.engine || null, failed: !picked.engine };
  } catch {
    engineCache = { at: Date.now(), engine: null, failed: true };
  }
  return engineCache.engine;
}

function showMenu(view, event, issue, api, actions) {
  closeMenu();
  event.preventDefault();
  const word = view.state.sliceDoc(issue.from, issue.to);
  const suggestions = issue.suggestions.slice();
  if (issue.kind === "spell") {
    for (const s of spellingSuggestions(word, api)) {
      if (s && !suggestions.includes(s)) suggestions.push(s);
    }
  }
  const menu = document.createElement("div");
  menu.className = "proofMenu";
  menu.setAttribute("role", "menu");
  const why = document.createElement("div");
  why.className = "proofMenuWhy";
  why.textContent = issue.kind === "spell" ? word : issue.why || "Grammar";
  menu.append(why);
  const shown = suggestions.slice(0, 6);
  if (!shown.length) {
    const empty = document.createElement("div");
    empty.className = "proofMenuEmpty";
    empty.textContent = "No suggestions";
    menu.append(empty);
  }
  for (const suggestion of shown) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "proofMenuItem";
    btn.setAttribute("role", "menuitem");
    btn.textContent = suggestion;
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", () => {
      closeMenu();
      view.focus();
      view.dispatch({
        changes: { from: issue.from, to: issue.to, insert: suggestion },
        selection: { anchor: issue.from + suggestion.length },
        userEvent: "input",
      });
    });
    menu.append(btn);
  }
  if (issue.kind === "spell") {
    const add = document.createElement("button");
    add.type = "button";
    add.className = "proofMenuItem proofMenuQuiet";
    add.setAttribute("role", "menuitem");
    add.textContent = "Add word";
    add.addEventListener("mousedown", (e) => e.preventDefault());
    add.addEventListener("click", () => {
      closeMenu();
      actions.add(word);
    });
    menu.append(add);
  }
  const ignore = document.createElement("button");
  ignore.type = "button";
  ignore.className = "proofMenuItem proofMenuQuiet";
  ignore.setAttribute("role", "menuitem");
  ignore.textContent = "Ignore";
  ignore.addEventListener("mousedown", (e) => e.preventDefault());
  ignore.addEventListener("click", () => {
    closeMenu();
    actions.ignore(issue);
  });
  menu.append(ignore);
  if (actions.autoFixToggle) {
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "proofMenuItem proofMenuQuiet";
    toggle.setAttribute("role", "menuitem");
    toggle.textContent = actions.autoFixToggle.label;
    toggle.addEventListener("mousedown", (e) => e.preventDefault());
    toggle.addEventListener("click", () => {
      closeMenu();
      actions.autoFixToggle.run();
    });
    menu.append(toggle);
  }
  document.body.append(menu);
  const rect = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(event.clientX, window.innerWidth - rect.width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(event.clientY, window.innerHeight - rect.height - 8))}px`;
  const onDown = (e) => {
    if (e.target instanceof Node && menu.contains(e.target)) return;
    closeMenu();
  };
  const onKey = (e) => {
    if (e.key === "Escape") closeMenu();
  };
  document.addEventListener("mousedown", onDown, true);
  document.addEventListener("keydown", onKey, true);
  menu.cleanup = () => {
    document.removeEventListener("mousedown", onDown, true);
    document.removeEventListener("keydown", onKey, true);
  };
  menuEl = menu;
}

/**
 * A small menu in the proof style at a point: a title line and buttons.
 * @param {{ x: number, y: number }} point
 * @param {string} title
 * @param {{ label: string, quiet?: boolean, run: () => void }[]} items
 */
function showSimpleMenu(point, title, items) {
  closeMenu();
  const menu = document.createElement("div");
  menu.className = "proofMenu";
  menu.setAttribute("role", "menu");
  if (title) {
    const why = document.createElement("div");
    why.className = "proofMenuWhy";
    why.textContent = title;
    menu.append(why);
  }
  for (const item of items) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `proofMenuItem${item.quiet ? " proofMenuQuiet" : ""}`;
    btn.setAttribute("role", "menuitem");
    btn.textContent = item.label;
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", () => {
      closeMenu();
      item.run();
    });
    menu.append(btn);
  }
  document.body.append(menu);
  const rect = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(point.x, window.innerWidth - rect.width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(point.y, window.innerHeight - rect.height - 8))}px`;
  const onDown = (e) => {
    if (e.target instanceof Node && menu.contains(e.target)) return;
    closeMenu();
  };
  const onKey = (e) => {
    if (e.key === "Escape") closeMenu();
  };
  document.addEventListener("mousedown", onDown, true);
  document.addEventListener("keydown", onKey, true);
  menu.cleanup = () => {
    document.removeEventListener("mousedown", onDown, true);
    document.removeEventListener("keydown", onKey, true);
  };
  menuEl = menu;
}

const quote = (s) => `“${String(s).length > 40 ? `${String(s).slice(0, 39)}…` : s}”`;

/** Changed ranges in the new document, widened to whole lines: what counts as "text you edited". */
function editedLineRanges(tr) {
  const out = [];
  tr.changes.iterChangedRanges((_fA, _tA, fromB, toB) => {
    const doc = tr.state.doc;
    out.push([doc.lineAt(fromB).from, doc.lineAt(Math.min(toB, doc.length)).to]);
  });
  return out;
}

/** Marks the typing transaction that autocorrected a word: { from, original, insert, end }. */
const autocorrected = Annotation.define();

/**
 * The last autocorrect (so Backspace right after it can undo it) and the words put back that
 * way, which aren't corrected again in this note.
 */
const autocorrectState = StateField.define({
  create: () => ({ last: null, keep: new Set() }),
  update(value, tr) {
    const hit = tr.annotation(autocorrected);
    if (hit) return { last: hit, keep: value.keep };
    if (value.last && (tr.docChanged || tr.selection)) return { last: null, keep: value.keep };
    return value;
  },
});

/** Backspace right after an autocorrect: put back what was typed (the boundary character goes). */
export function undoAutocorrectOnBackspace(view) {
  const st = view.state.field(autocorrectState, false);
  const last = st?.last;
  const sel = view.state.selection.main;
  if (!last || !sel.empty || sel.head !== last.end) return false;
  if (view.state.sliceDoc(last.from, last.from + last.insert.length) !== last.insert) return false;
  st.keep.add(last.original.toLowerCase());
  view.dispatch({
    changes: { from: last.from, to: last.end, insert: last.original },
    selection: { anchor: last.from + last.original.length },
    userEvent: "delete.autocorrect",
  });
  return true;
}

function autocorrectFilter(api) {
  return EditorState.transactionFilter.of((tr) => {
    if (tr.startState.readOnly || !tr.docChanged || !tr.isUserEvent("input.type")) return tr;
    const keep = tr.startState.field(autocorrectState, false)?.keep;
    let hit = null;
    tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
      if (hit || fromA !== toA) return;
      const text = inserted.toString();
      if (text.length !== 1 || !BOUNDARY.test(text)) return;
      // Only the word before the caret matters — don't allocate the whole note on every space.
      const lookFrom = Math.max(0, fromA - 128);
      const local = autocorrectWordBefore(tr.startState.sliceDoc(lookFrom, fromA), api);
      if (!local) return;
      const fix = { from: local.from + lookFrom, to: local.to + lookFrom, insert: local.insert };
      const original = tr.startState.sliceDoc(fix.from, fix.to);
      if (keep?.has(original.toLowerCase())) return;
      hit = { fix, fromA, toA, text, original };
    });
    if (!hit) return tr;
    const delta = hit.fix.insert.length - (hit.fix.to - hit.fix.from);
    const head = (tr.selection ? tr.newSelection.main.head : hit.fromA + 1) + delta;
    return {
      changes: [hit.fix, { from: hit.fromA, to: hit.toA, insert: hit.text }],
      selection: { anchor: Math.max(0, head) },
      annotations: autocorrected.of({
        from: hit.fix.from,
        original: hit.original,
        insert: hit.fix.insert,
        end: hit.fix.from + hit.fix.insert.length + hit.text.length,
      }),
      userEvent: "input.type",
    };
  });
}

/** CodeMirror extensions: autocorrect, underlines, and the right-click menu. */
export function proofExtensions(api = systemProofApi()) {
  const plugin = ViewPlugin.fromClass(
    class {
      constructor(view) {
        this.view = view;
        this.issues = [];
        this.decorations = Decoration.none;
        this.ignored = new Set();
        this.ignoredSpans = new Set();
        this.added = loadAdded();
        this.grammarCache = new Map();
        this.grammarGen = 0;
        this.grammarAbort = null;
        this.spellTimer = 0;
        this.grammarTimer = 0;
        // Auto-fix: only text edited in this editor session, never a note just because it was opened.
        this.touched = [];
        this.recentFixes = [];
        // Spots where the user put a fix back: { key, from, to }, kept in step with edits.
        this.reverted = [];
        this.autoTimer = 0;
        this.markTimer = 0;
        this.chip = null;
        this.chipTimer = 0;
        this.fixSeq = 0;
        this.schedule();
      }

      update(update) {
        if (!update.docChanged) return;
        const changes = update.changes;
        this.touched = this.touched
          .map(([a, b]) => [changes.mapPos(a, -1), changes.mapPos(b, 1)])
          .filter(([a, b]) => b > a);
        for (const fix of this.recentFixes) {
          fix.from = changes.mapPos(fix.from, -1);
          fix.to = changes.mapPos(fix.to, 1);
        }
        for (const r of this.reverted) {
          r.from = changes.mapPos(r.from, -1);
          r.to = changes.mapPos(r.to, 1);
        }
        let userEdit = false;
        for (const tr of update.transactions) {
          if (!tr.docChanged) continue;
          if (tr.isUserEvent("undo")) this.noticeUndoneFixes(update.state);
          if (tr.isUserEvent("input.autofix") || tr.isUserEvent("input.revert")) continue;
          if (tr.isUserEvent("input") || tr.isUserEvent("delete") || tr.isUserEvent("move")) {
            userEdit = true;
            this.touched.push(...editedLineRanges(tr));
          }
        }
        if (this.touched.length > 200) this.touched = this.touched.slice(-200);
        this.schedule();
        if (userEdit) this.scheduleAutoFix();
      }

      /** This spot keeps what was typed: the same fix isn't applied here again (it still is elsewhere). */
      markReverted(fix) {
        this.reverted.push({ key: `${fix.original}→${fix.insert}`, from: fix.from, to: fix.to });
        if (this.reverted.length > 200) this.reverted.shift();
      }

      /** Ctrl+Z took a fix back: treat it as "don't do that one again". */
      noticeUndoneFixes(state) {
        const keep = [];
        for (const fix of this.recentFixes) {
          const now = state.sliceDoc(fix.from, fix.to);
          if (now === fix.insert) keep.push(fix);
          else if (now === fix.original) this.markReverted(fix);
        }
        if (keep.length !== this.recentFixes.length) {
          this.recentFixes = keep;
          this.hideChip();
        }
      }

      scheduleAutoFix(delay = AUTO_FIX_IDLE_MS) {
        clearTimeout(this.autoTimer);
        if (!this.touched.length) return;
        this.autoTimer = setTimeout(() => this.autoFix(), delay);
      }

      autoFix() {
        const view = this.view;
        if (!autoFixEnabled() || view.state.readOnly || !view.dom.isConnected || !this.touched.length) return;
        // Underlines must describe the current text.
        try {
          this.paint();
        } catch {
          return;
        }
        const doc = view.state.doc.toString();
        const fixes = autoFixCandidates(this.issues, {
          doc,
          caret: view.state.selection.main.head,
          touched: this.touched,
          reverted: (key, from, to) =>
            this.reverted.some((r) => r.key === key && r.from < to + 1 && r.to > from - 1) ||
            Boolean(view.state.field(autocorrectState, false)?.keep.has(key.split("→")[0].toLowerCase())),
          api,
        });
        if (!fixes.length) return;
        view.dispatch({
          changes: fixes.map(({ from, to, insert }) => ({ from, to, insert })),
          annotations: isolateHistory.of("full"),
          userEvent: "input.autofix",
        });
        const at = Date.now();
        const pass = ++this.fixSeq;
        let shift = 0;
        for (const fix of fixes) {
          const from = fix.from + shift;
          shift += fix.insert.length - (fix.to - fix.from);
          this.recentFixes.unshift({ ...fix, from, to: from + fix.insert.length, at, pass });
        }
        this.recentFixes = this.recentFixes.slice(0, RECENT_MAX);
        this.showChip(fixes, pass);
        this.rebuild();
        clearTimeout(this.markTimer);
        this.markTimer = setTimeout(() => this.rebuild(), FIXED_MARK_MS + 50);
      }

      /** Put one fix back the way it was typed, if the text is still the fixed version. */
      revertFix(fix) {
        const view = this.view;
        if (view.state.sliceDoc(fix.from, fix.to) !== fix.insert) {
          this.recentFixes = this.recentFixes.filter((f) => f !== fix);
          return false;
        }
        this.recentFixes = this.recentFixes.filter((f) => f !== fix);
        view.dispatch({ changes: { from: fix.from, to: fix.to, insert: fix.original }, userEvent: "input.revert" });
        this.markReverted({ ...fix, to: fix.from + fix.original.length });
        return true;
      }

      revertPass(pass) {
        // Last to first, so earlier positions stay valid.
        for (const fix of this.recentFixes.filter((f) => f.pass === pass).sort((a, b) => b.from - a.from)) this.revertFix(fix);
        this.hideChip();
        this.view.focus();
      }

      showChip(fixes, pass) {
        const view = this.view;
        this.hideChip();
        const chip = document.createElement("div");
        chip.className = "proofFixChip";
        chip.setAttribute("role", "status");
        const text = document.createElement("span");
        text.className = "proofFixChipText";
        text.textContent =
          fixes.length === 1
            ? `Fixed ${quote(fixes[0].original)} → ${quote(fixes[0].insert)}`
            : `Fixed ${fixes.length} things`;
        text.title = fixes.map((f) => `${f.why}: ${f.original} → ${f.insert}`).join("\n");
        const undo = document.createElement("button");
        undo.type = "button";
        undo.className = "proofFixChipBtn";
        undo.textContent = "Undo";
        undo.title = "Put back what you typed (Ctrl+Z also works right after)";
        undo.addEventListener("mousedown", (e) => e.preventDefault());
        undo.addEventListener("click", () => this.revertPass(pass));
        const more = document.createElement("button");
        more.type = "button";
        more.className = "proofFixChipBtn";
        more.textContent = "▾";
        more.title = "Recent auto-fixes";
        more.setAttribute("aria-label", "Recent auto-fixes");
        more.addEventListener("mousedown", (e) => e.preventDefault());
        more.addEventListener("click", () => {
          const r = more.getBoundingClientRect();
          this.showRecentMenu({ x: r.left, y: r.bottom + 4 });
        });
        chip.append(text, undo, more);
        chip.addEventListener("mouseenter", () => clearTimeout(this.chipTimer));
        chip.addEventListener("mouseleave", () => {
          this.chipTimer = setTimeout(() => this.hideChip(), 2000);
        });
        view.dom.append(chip);
        this.chip = chip;
        this.chipTimer = setTimeout(() => this.hideChip(), CHIP_MS);
      }

      hideChip() {
        clearTimeout(this.chipTimer);
        this.chip?.remove();
        this.chip = null;
      }

      /** Every recent auto-fix still in the text, each revertible, plus the on/off switch. */
      showRecentMenu(point) {
        const live = this.recentFixes.filter((f) => this.view.state.sliceDoc(f.from, f.to) === f.insert);
        this.recentFixes = live;
        const items = live.slice(0, 10).map((fix) => ({
          label: `Undo: ${quote(fix.insert)} back to ${quote(fix.original)}`,
          run: () => {
            this.revertFix(fix);
            this.view.focus();
          },
        }));
        items.push(this.autoFixToggleItem());
        showSimpleMenu(point, live.length ? "Recent auto-fixes" : "No auto-fixes to undo", items);
      }

      autoFixToggleItem() {
        const on = autoFixEnabled();
        return {
          label: on ? "Turn off auto-fix" : "Turn on auto-fix",
          quiet: true,
          run: () => {
            setAutoFixEnabled(!on);
            if (on) {
              clearTimeout(this.autoTimer);
              this.hideChip();
            } else this.scheduleAutoFix(600);
          },
        };
      }

      schedule() {
        clearTimeout(this.spellTimer);
        clearTimeout(this.grammarTimer);
        // 60ms was re-scanning tens of thousands of chars mid-burst; wait for a real pause.
        this.spellTimer = setTimeout(() => this.rebuild(), 280);
        this.grammarTimer = setTimeout(() => this.checkGrammar(), 1400);
      }

      rebuild() {
        const view = this.view;
        if (!view.dom.isConnected) return;
        try {
          this.paint();
        } catch (error) {
          console.warn("Proofing failed", error);
        }
      }

      paint() {
        const view = this.view;
        const doc = view.state.doc.toString().slice(0, SCAN_LIMIT);
        const lookup = misspelledLookup(proofWords(doc).map((w) => w.word), api, this.added);
        const spelling = writingIssues(doc, { ignored: this.ignored, added: this.added, isMisspelled: lookup });
        const grammar = [];
        for (const [para, fixes] of this.grammarCache) {
          const at = doc.indexOf(para);
          if (at < 0 || doc.indexOf(para, at + 1) >= 0) continue;
          for (const fix of fixes) {
            if (this.ignoredSpans.has(para.slice(fix.from, fix.to))) continue;
            grammar.push({ ...fix, from: fix.from + at, to: fix.to + at });
          }
        }
        const issues = grammar.slice();
        for (const issue of spelling) {
          if (!issues.some((e) => e.from < issue.to && e.to > issue.from)) issues.push(issue);
        }
        issues.sort((a, b) => a.from - b.from || a.to - b.to);
        const kept = [];
        let end = -1;
        for (const issue of issues) {
          if (issue.from < issue.to && issue.to <= doc.length && issue.from >= end) {
            kept.push(issue);
            end = issue.to;
          }
        }
        this.issues = kept;
        const marks = kept.map((issue) =>
          Decoration.mark({
            class: issue.kind === "spell" ? "cm-proof-spell" : "cm-proof-grammar",
            attributes: { title: issue.why || (issue.kind === "spell" ? "Spelling" : "Grammar") },
          }).range(issue.from, issue.to),
        );
        const fresh = Date.now() - FIXED_MARK_MS;
        for (const fix of this.recentFixes) {
          if (fix.at < fresh || !(fix.from < fix.to) || fix.to > view.state.doc.length) continue;
          if (kept.some((e) => e.from < fix.to && e.to > fix.from)) continue;
          if (view.state.sliceDoc(fix.from, fix.to) !== fix.insert) continue;
          marks.push(
            Decoration.mark({
              class: "cm-proof-fixed",
              attributes: { title: `Auto-fixed from ${quote(fix.original)}. Right-click to undo.` },
            }).range(fix.from, fix.to),
          );
        }
        this.decorations = marks.length ? Decoration.set(marks, true) : Decoration.none;
        view.dispatch({});
      }

      async checkGrammar() {
        const view = this.view;
        if (view.state.readOnly || !view.dom.isConnected) return;
        const doc = view.state.doc.toString();
        const para = paragraphAt(doc, view.state.selection.main.head);
        if (!para || para.text.trim().split(/\s+/).length < 8) return;
        const sample = para.text.slice(0, 1500);
        if (this.grammarCache.has(sample)) return;
        const gen = ++this.grammarGen;
        const engine = await localEngine();
        if (!engine || gen !== this.grammarGen) return;
        this.grammarAbort?.abort();
        const ctrl = new AbortController();
        this.grammarAbort = ctrl;
        let raw = "";
        try {
          raw = await engine.chat({
            system: GRAMMAR_PROMPT,
            user: sample,
            json: true,
            schema: GRAMMAR_SCHEMA,
            temperature: 0,
            maxTokens: 400,
            signal: ctrl.signal,
          });
        } catch {
          return;
        }
        if (gen !== this.grammarGen || !view.dom.isConnected) return;
        const fixes = placeGrammarFixes(sample, parseGrammarFixes(raw));
        this.grammarCache.set(sample, fixes);
        while (this.grammarCache.size > 12) this.grammarCache.delete(this.grammarCache.keys().next().value);
        this.rebuild();
        if (fixes.length) this.scheduleAutoFix(1200);
      }

      ignore(issue) {
        const text = this.view.state.sliceDoc(issue.from, issue.to);
        if (issue.kind === "spell") this.ignored.add(text.toLowerCase());
        else this.ignoredSpans.add(text);
        this.rebuild();
      }

      add(word) {
        const next = String(word || "").trim();
        if (!next) return;
        this.added.add(next.toLowerCase());
        addUserDictionaryWord(next);
        this.rebuild();
      }

      destroy() {
        clearTimeout(this.spellTimer);
        clearTimeout(this.grammarTimer);
        clearTimeout(this.autoTimer);
        clearTimeout(this.markTimer);
        this.hideChip();
        this.grammarAbort?.abort();
        closeMenu();
      }
    },
    { decorations: (v) => v.decorations },
  );

  const menu = EditorView.domEventHandlers({
    contextmenu(event, view) {
      if (view.state.readOnly) return false;
      const proof = view.plugin(plugin);
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
      if (!proof || pos == null) return false;
      const fixed = proof.recentFixes.find((f) => pos >= f.from && pos < f.to && view.state.sliceDoc(f.from, f.to) === f.insert);
      if (fixed) {
        event.preventDefault();
        showSimpleMenu({ x: event.clientX, y: event.clientY }, `Auto-fixed: ${fixed.why}`, [
          {
            label: `Undo: back to ${quote(fixed.original)}`,
            run: () => {
              proof.revertFix(fixed);
              view.focus();
            },
          },
          { label: "Recent auto-fixes…", quiet: true, run: () => proof.showRecentMenu({ x: event.clientX, y: event.clientY }) },
          proof.autoFixToggleItem(),
        ]);
        return true;
      }
      const issue = proof.issues.find((e) => pos >= e.from && pos < e.to);
      if (!issue) return false;
      showMenu(view, event, issue, api, {
        add: (word) => proof.add(word),
        ignore: (item) => proof.ignore(item),
        autoFixToggle: proof.autoFixToggleItem(),
      });
      return true;
    },
  });

  return [
    autocorrectState,
    autocorrectFilter(api),
    Prec.highest(keymap.of([{ key: "Backspace", run: undoAutocorrectOnBackspace }])),
    plugin,
    menu,
  ];
}
