/**
 * Underlines in the Markdown editor. Spelling is red, grammar is blue. Right-click applies a
 * suggestion. Obvious typos are corrected when a space or punctuation mark follows them.
 * Grammar uses a local model only, and only for the paragraph you just paused on. It never
 * starts Ollama; if no model is already available, the blue underlines simply don't appear.
 */

import { Decoration, EditorState, EditorView, ViewPlugin } from "../../libs/codemirror/codemirror.mjs";
import {
  GRAMMAR_PROMPT,
  GRAMMAR_SCHEMA,
  autocorrectWordBefore,
  paragraphAt,
  parseGrammarFixes,
  placeGrammarFixes,
  proofWords,
  systemProofApi,
  writingIssues,
} from "./proof.js";

const ADDED_KEY = "pdfEditor.spellAdded";
const SCAN_LIMIT = 80000;
const BOUNDARY = /[\s.,;:!?)\]"']/;

let menuEl = null;
let engineCache = { at: 0, engine: null, failed: false };

function loadAdded() {
  try {
    const list = JSON.parse(localStorage.getItem(ADDED_KEY) || "[]");
    return new Set((Array.isArray(list) ? list : []).map((w) => String(w).toLowerCase()).filter(Boolean));
  } catch {
    return new Set();
  }
}

function saveAdded(words) {
  try {
    localStorage.setItem(ADDED_KEY, JSON.stringify([...words]));
  } catch {
    /* a private window may refuse storage */
  }
}

function closeMenu() {
  menuEl?.cleanup?.();
  menuEl?.remove();
  menuEl = null;
}

function misspelledLookup(words, api, added) {
  const unique = [];
  const seen = new Set();
  for (const w of words) {
    if (added.has(w.toLowerCase()) || seen.has(w)) continue;
    seen.add(w);
    unique.push(w);
  }
  const known = unique.length ? api.knownWords?.(unique) : null;
  if (!known) return () => false;
  const bad = new Set();
  unique.forEach((word, i) => {
    if (!known[i]) bad.add(word);
  });
  return (word) => bad.has(word);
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
    for (const s of api.suggestions?.(word) || []) {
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

function autocorrectFilter(api) {
  return EditorState.transactionFilter.of((tr) => {
    if (tr.startState.readOnly || !tr.docChanged || !tr.isUserEvent("input.type")) return tr;
    let hit = null;
    tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
      if (hit || fromA !== toA) return;
      const text = inserted.toString();
      if (text.length !== 1 || !BOUNDARY.test(text)) return;
      const fix = autocorrectWordBefore(tr.startState.sliceDoc(0, fromA), api);
      if (!fix) return;
      hit = { fix, fromA, toA, text };
    });
    if (!hit) return tr;
    const delta = hit.fix.insert.length - (hit.fix.to - hit.fix.from);
    const head = (tr.selection ? tr.newSelection.main.head : hit.fromA + 1) + delta;
    return {
      changes: [hit.fix, { from: hit.fromA, to: hit.toA, insert: hit.text }],
      selection: { anchor: Math.max(0, head) },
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
        this.schedule();
      }

      update(update) {
        if (update.docChanged) this.schedule();
      }

      schedule() {
        clearTimeout(this.spellTimer);
        clearTimeout(this.grammarTimer);
        this.spellTimer = setTimeout(() => this.rebuild(), 60);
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
        this.decorations = kept.length
          ? Decoration.set(
              kept.map((issue) =>
                Decoration.mark({
                  class: issue.kind === "spell" ? "cm-proof-spell" : "cm-proof-grammar",
                  attributes: { title: issue.why || (issue.kind === "spell" ? "Spelling" : "Grammar") },
                }).range(issue.from, issue.to),
              ),
              true,
            )
          : Decoration.none;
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
      }

      ignore(issue) {
        const text = this.view.state.sliceDoc(issue.from, issue.to);
        if (issue.kind === "spell") this.ignored.add(text.toLowerCase());
        else this.ignoredSpans.add(text);
        this.rebuild();
      }

      add(word) {
        const lower = word.toLowerCase();
        this.added.add(lower);
        saveAdded(this.added);
        this.rebuild();
      }

      destroy() {
        clearTimeout(this.spellTimer);
        clearTimeout(this.grammarTimer);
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
      const issue = proof.issues.find((e) => pos >= e.from && pos < e.to);
      if (!issue) return false;
      showMenu(view, event, issue, api, {
        add: (word) => proof.add(word),
        ignore: (item) => proof.ignore(item),
      });
      return true;
    },
  });

  return [autocorrectFilter(api), plugin, menu];
}
