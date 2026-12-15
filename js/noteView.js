/**
 * Note view for Markdown and plain-text files: the pop-out note window, a note opened in the main
 * window, and the side pane all render through this. Obsidian rendering, images and embeds from
 * the vault, a heading outline, link following, and a re-render when the file changes on disk.
 *
 * With `editable`, the view is also the editor. .txt opens straight into a text box. .md has four
 * modes: Reading (the rendered note) and three editing levels over the same text (Live: formatted,
 * markup shows where the caret is; Word: formatted, markup stays hidden; Source: plain Markdown).
 * Edits autosave (atomic write with an mtime check, so a change made elsewhere is a conflict to
 * resolve, never silently overwritten). Line endings are kept as the file had them.
 */

import { enhanceObsidian, followFootnote, headingKey, renderObsidianHtml, scrollToSubpath } from "./core/obsidianMarkdown.js";
import { describeTidy, tidyMarkdown } from "./core/mdTidy.js";
import { autocorrectInput } from "./editor/proof.js";
import { writeToFileHandle } from "./core/fileAccess.js";
import { parseMarkdownMeta, splitFrontmatter } from "./home/homeModel.js";
import { createCodeMirrorFind, createDomFind, createTextareaFind } from "./find/noteFind.js";
import { registerLiveNoteView } from "./mcp/rendererInvoke.js";
import { insertLineAfterHeading as insertLineAfterHeadingText } from "./core/recorderAnchor.js";
import { listHeadings, nextHeading, prevHeading } from "./core/headingNav.js";
import { blockSeconds, createNotePlayer, firstAudioEmbed, wireStamps } from "./notePlayer.js";
import { drawingBounds, loadNoteInk, newInkId, saveNoteInk } from "./noteInk.js";
import {
  normalizePressure,
  notePenActivity,
  notePenPointerDown,
  notePenPointerUp,
  shouldAcceptInkPointer,
} from "./core/stylus.js";

const WATCH_MS = 2000;
const HISTORY_MAX = 50;
const AUTOSAVE_MS = 1000;
const LEVEL_KEY = "noteEditor.level";
const MD_MODE_KEY = "noteView.mdMode";
const MODE_BY_PATH_KEY = "noteView.modeByPath.v1";
const MODE_BY_PATH_MAX = 200;
const TXT_FONT_KEY = "noteView.txtFont";
const OUTLINE_HIDDEN_KEY = "noteView.outlineHidden";

/** The .md modes, in switch order. "edit" is the .txt text box. */
export const MD_MODES = [
  { mode: "preview", label: "Reading", title: "The rendered note (Ctrl+E switches to editing)" },
  { mode: "word", label: "Edit", title: "Looks just like Reading, but you can type. Ctrl+click (Cmd+click on Mac) opens a link" },
  { mode: "source", label: "Source", title: "Edit the Markdown text itself" },
];
/** Live was folded into Edit (word); old saved choices still say "live". */
const normMode = (m) => (m === "live" ? "word" : m);
const isMdLevel = (m) => m === "live" || m === "word" || m === "source";

function recall(key, fallback) {
  try {
    return localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}

function remember(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode */
  }
}

function pathModeKey(p) {
  return String(p || "")
    .replace(/\//g, "\\")
    .replace(/\\+$/, "")
    .toLowerCase();
}

function loadModeByPath() {
  try {
    const raw = JSON.parse(localStorage.getItem(MODE_BY_PATH_KEY) || "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

/** Last Reading/Live/Word/Source for this file (survives switching notes/tabs). */
function recallPathMode(notePath) {
  if (!notePath) return null;
  const mode = normMode(loadModeByPath()[pathModeKey(notePath)]);
  if (mode === "preview" || mode === "edit" || isMdLevel(mode)) return mode;
  return null;
}

function rememberPathMode(notePath, mode) {
  if (!notePath || !(mode === "preview" || mode === "edit" || isMdLevel(mode))) return;
  const map = loadModeByPath();
  map[pathModeKey(notePath)] = mode;
  const keys = Object.keys(map);
  if (keys.length > MODE_BY_PATH_MAX) {
    for (const key of keys.slice(0, keys.length - MODE_BY_PATH_MAX)) delete map[key];
  }
  remember(MODE_BY_PATH_KEY, JSON.stringify(map));
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "text") node.textContent = v;
    else if (v != null) node.setAttribute(k, v);
  }
  node.append(...children.filter(Boolean));
  return node;
}

export function baseName(p) {
  return String(p || "").replace(/^.*[\\/]/, "");
}

export function isPlainTextName(name) {
  return /\.(txt|json|ya?ml|toml|csv)$/i.test(String(name || ""));
}

export function isHtmlName(name) {
  return /\.html?$/i.test(String(name || ""));
}

/**
 * Fills a header's mode-switch box with the Reading / Edit / Source buttons and wires them
 * and the .txt font toggle to whichever view `getView` returns.
 * @param {{ modeSwitch?: HTMLElement | null, fontBtn?: HTMLElement | null }} els
 * @param {() => ReturnType<typeof createNoteView> | null} getView
 */
export function wireNoteHeader({ modeSwitch = null, fontBtn = null }, getView) {
  if (modeSwitch) {
    modeSwitch.replaceChildren(
      ...MD_MODES.map(({ mode, label, title }) => {
        const btn = el("button", { type: "button", class: "noteModeBtn", "data-mode": mode, title, "aria-pressed": "false", text: label });
        btn.addEventListener("click", () => getView()?.setMode(mode));
        return btn;
      }),
    );
  }
  fontBtn?.addEventListener("click", () => getView()?.toggleTxtFont());
}

/**
 * The save-state pill, mode switch, .txt font toggle and Tidy / AI buttons in a note's header,
 * from an `onState` state.
 * @param {{ pill: HTMLElement, modeSwitch?: HTMLElement | null, fontBtn?: HTMLElement | null, tidyBtn?: HTMLElement | null, aiBtn?: HTMLElement | null }} els
 */
export function showSaveState({ pill, modeSwitch = null, fontBtn = null, tidyBtn = null, aiBtn = null, onGoLive = null }, s) {
  let text = "";
  let state = "";
  if (s.lock) [text, state] = ["Read-only", "lock"];
  else if (s.conflict) [text, state] = ["Changed on disk", "error"];
  else if (s.error) [text, state] = ["Couldn't save", "error"];
  else if (s.saving) [text, state] = ["Saving…", "saving"];
  else if (s.dirty) [text, state] = [s.inPlace ? "Unsaved" : "Not saved · Ctrl+S downloads", "dirty"];
  else if (s.savedAt) [text, state] = ["Saved", "saved"];
  if (s.collab === "live") {
    const peer = s.collabPeer ? ` with ${s.collabPeer}` : "";
    text = text ? `${text} · Live${peer}` : `Live${peer}`;
    if (!state) state = "saved";
  } else if (s.collab === "catching-up") {
    text = text ? `${text} · Catching up…` : "Catching up…";
    if (!state || state === "saved") state = "saving";
  } else if (s.collab === "offline" && s.collabActive) {
    text = text ? `${text} · Only on this device` : "Only on this device";
  } else if (s.collabActive && s.collab === "synced") {
    text = text ? `${text} · Synced` : "Synced";
  } else if (!s.collabActive && s.kind === "md" && s.canWrite && typeof onGoLive === "function") {
    if (!text) {
      text = "Synced";
      state = "saved";
    }
  }
  pill.textContent = text;
  pill.dataset.state = state;
  const canGoLive = !s.collabActive && s.kind === "md" && s.canWrite && typeof onGoLive === "function";
  pill.style.cursor = canGoLive ? "pointer" : "";
  pill.onclick = canGoLive ? () => onGoLive() : null;
  pill.title =
    s.error ||
    s.lock ||
    (s.collabActive
      ? `Live = same moment on your devices. Synced = files copy between devices. (${s.collab || "offline"})`
      : canGoLive
        ? "Synced as a file. Click to go live with your phone."
        : "");
  const mdWritable = s.editable && s.kind === "md" && s.canWrite;
  const htmlWritable = s.editable && s.kind === "html" && s.canWrite;
  const mdEditing = mdWritable && isMdLevel(s.mode);
  if (tidyBtn) tidyBtn.hidden = !mdEditing;
  if (aiBtn) {
    aiBtn.hidden = !(mdEditing || (mdWritable && s.ai));
    aiBtn.classList.toggle("running", Boolean(s.ai));
    const step = aiBtn.querySelector(".noteAiStep");
    if (step) step.textContent = s.ai?.total > 1 ? `${s.ai.step}/${s.ai.total}` : "";
    aiBtn.setAttribute("aria-label", s.ai ? "Stop AI format" : "AI format");
    aiBtn.title = s.ai
      ? `${s.ai.message || "Formatting the note…"} Click to stop.`
      : "AI format: a local model regroups paragraphs and bolds labels and key terms. Every word stays as written.";
  }
  if (modeSwitch) {
    modeSwitch.hidden = !(mdWritable || htmlWritable);
    for (const btn of modeSwitch.querySelectorAll("[data-mode]")) {
      const m = btn.dataset.mode;
      if (s.kind === "html" && (m === "live" || m === "word")) btn.hidden = true;
      else btn.hidden = false;
      let pressed = m === s.mode;
      if (s.kind === "html" && m === "source") pressed = s.mode === "edit";
      btn.setAttribute("aria-pressed", String(pressed));
    }
  }
  if (fontBtn) {
    fontBtn.hidden = s.kind !== "txt";
    fontBtn.setAttribute("aria-pressed", String(s.txtFont === "mono"));
    fontBtn.title = s.txtFont === "mono" ? "Show in a reading font" : "Show in a fixed-width font";
  }
}

/** A heading's visible text: KaTeX's hidden MathML copy and footnote markers left out. */
function headingText(h) {
  const copy = h.cloneNode(true);
  for (const n of copy.querySelectorAll(".katex-mathml, .obsFnRef")) n.remove();
  return copy.textContent.replace(/\s+/g, " ").trim();
}

/** Headings worth listing (h1–h4) from a rendered note; an embedded note's headings aren't this note's. */
export function outlineEntries(container) {
  return [...container.querySelectorAll("h1, h2, h3, h4")]
    .filter((h) => !h.closest(".obsEmbedNote"))
    .map((h) => ({ level: Number(h.tagName[1]), text: headingText(h), node: h }))
    .filter((h) => h.text);
}

/** Flat outline entries → a tree: each heading holds the deeper headings that follow it. */
export function outlineTree(entries) {
  const roots = [];
  const stack = [];
  for (const entry of entries) {
    const node = { ...entry, items: [] };
    while (stack.length && stack[stack.length - 1].level >= entry.level) stack.pop();
    (stack.length ? stack[stack.length - 1].items : roots).push(node);
    stack.push(node);
  }
  return roots;
}

const OUTLINE_ICON =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/></svg>';
const foldIcon = (d) =>
  `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const COLLAPSE_ALL_ICON = foldIcon("M7 4l5 5 5-5M7 20l5-5 5 5");
const EXPAND_ALL_ICON = foldIcon("M7 9l5-5 5 5M7 15l5 5 5-5");

/** `L42` (a search hit's line, 1-based) → 42, else 0. */
export function lineOfSubpath(subpath) {
  const m = /^L(\d+)$/.exec(String(subpath || "").trim());
  return m ? Number(m[1]) : 0;
}

/**
 * The heading a line sits under, as a subpath (`Heading`), for views that can only scroll to
 * headings (Reading). "" when the line comes before any heading.
 */
export function headingSubpathForLine(text, line) {
  const lines = String(text || "").split("\n");
  let fence = false;
  let found = "";
  for (let i = 0; i < Math.min(line, lines.length); i += 1) {
    if (/^(```|~~~)/.test(lines[i])) fence = !fence;
    const h = !fence && /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(lines[i]);
    if (h) found = h[2];
  }
  return found;
}

/** Where `#Heading`, `#^block` or `#L42` (a line) starts in a note's text, or -1. */
export function subpathOffset(text, subpath) {
  const sub = String(subpath || "").trim();
  if (!sub) return -1;
  const lines = String(text || "").split("\n");
  let at = 0;
  const lineNo = lineOfSubpath(sub);
  if (lineNo) {
    if (lineNo > lines.length) return -1;
    for (let i = 0; i < lineNo - 1; i += 1) at += lines[i].length + 1;
    return at;
  }
  if (sub.startsWith("^")) {
    const re = new RegExp(`\\s\\^${sub.slice(1).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`);
    for (const line of lines) {
      if (re.test(line)) return at;
      at += line.length + 1;
    }
    return -1;
  }
  const want = headingKey(sub.split("#").pop());
  let fence = false;
  for (const line of lines) {
    if (/^(```|~~~)/.test(line)) fence = !fence;
    const h = !fence && /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (h && headingKey(h[2]) === want) return at;
    at += line.length + 1;
  }
  return -1;
}

function scrollRatio(node) {
  const room = node.scrollHeight - node.clientHeight;
  return room > 0 ? node.scrollTop / room : 0;
}

function applyScrollRatio(node, ratio) {
  node.scrollTop = Math.round(ratio * Math.max(0, node.scrollHeight - node.clientHeight));
}

/**
 * @param {{
 *   host: HTMLElement,
 *   api?: object,                                   // window.electronAPI
 *   outline?: boolean,
 *   editable?: boolean,
 *   onTitle?: (title: string, path: string) => void,
 *   onState?: (state: object) => void,              // save / mode state for the surrounding chrome
 *   onContentChange?: () => void,                   // what's on screen changed (re-run Find)
 *   onOpenPdf?: (pdfPath: string, page: number) => void,
 *   onOpenInNewWindow?: (notePath: string, subpath: string) => void,
 *   onNavigateToNote?: (info: { fromPath: string, toPath: string }) => void,
 *   onModeChange?: (mode: string) => void,
 *   openExternal?: (url: string) => void,
 *   status?: (message: string) => void,
 * }} opts
 */
/** Appended to an HTML file's preview: reports link clicks to Kula instead of navigating the frame. */
const HTML_LINK_SHIM =
  '<script>document.addEventListener("click",function(e){var a=e.target&&e.target.closest&&e.target.closest("a[href]");if(!a)return;var h=a.getAttribute("href")||"";if(!h||h.charAt(0)==="#"||/^javascript:/i.test(h))return;e.preventDefault();parent.postMessage({kulaHtmlLink:h},"*");},true);</script>';

/** An href inside an HTML file → absolute local path (null for web links and anchors). */
export function resolveHtmlLinkPath(basePath, href) {
  let h = String(href || "").split("#")[0].split("?")[0];
  if (!h) return null;
  if (/^file:\/\//i.test(h)) {
    try {
      h = decodeURIComponent(new URL(h).pathname).replace(/^\/(?=[A-Za-z]:)/, "");
    } catch {
      return null;
    }
    return h;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(h) && !/^[A-Za-z]:[\\/]/.test(h)) return null;
  try {
    h = decodeURIComponent(h);
  } catch {
    /* keep as written */
  }
  if (/^([A-Za-z]:[\\/]|\/|\\\\)/.test(h)) return h;
  if (!basePath) return null;
  const sep = basePath.includes("\\") ? "\\" : "/";
  const parts = basePath.split(/[\\/]/);
  parts.pop();
  for (const seg of h.split(/[\\/]/)) {
    if (seg === "..") parts.pop();
    else if (seg && seg !== ".") parts.push(seg);
  }
  return parts.join(sep);
}

export function createNoteView(opts) {
  const api = opts.api || (typeof window !== "undefined" ? window.electronAPI : null) || {};
  const status = opts.status || (() => {});
  const editable = Boolean(opts.editable);
  const outlineToggle = el("button", { type: "button", class: "noteOutlineBtn noteOutlineToggle" });
  outlineToggle.innerHTML = OUTLINE_ICON;
  const outlineFold = el("button", { type: "button", class: "noteOutlineBtn noteOutlineFold" });
  const outlineList = el("div", { class: "noteOutlineList", role: "tree" });
  const outlineEl = el(
    "nav",
    { class: "noteOutline", "aria-label": "Outline" },
    el("div", { class: "noteOutlineHead" }, el("span", { class: "noteOutlineLabel", text: "Outline" }), outlineFold, outlineToggle),
    outlineList,
  );
  const tagsEl = el("div", { class: "homeNoteTags noteTags" });
  const body = el("div", { class: "homeQLNoteBody obsMd noteBody" });
  const notice = el("p", { class: "noteNotice", hidden: "" });
  const playerDock = el("div", { class: "notePlayerDock", hidden: "" });
  const inkSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  inkSvg.setAttribute("class", "noteInkSvg");
  inkSvg.setAttribute("aria-hidden", "true");
  const inkLayer = el("div", { class: "noteInkLayer", hidden: "" });
  inkLayer.appendChild(inkSvg);
  const inkBar = el("div", { class: "noteInkBar", hidden: "", role: "toolbar", "aria-label": "Note ink" });
  for (const [modeName, label] of [
    ["off", "Off"],
    ["show", "Show"],
    ["draw", "Draw"],
  ]) {
    const btn = el("button", { type: "button", class: "noteInkBtn", "data-ink": modeName, text: label });
    btn.addEventListener("click", () => setInkMode(modeName));
    inkBar.appendChild(btn);
  }
  // Hosts with a View menu (the main window) drive ink from there; the floating pill would cover text.
  const article = el("article", { class: "noteArticle" }, opts.inkBar === false ? null : inkBar, tagsEl, body, notice, playerDock, inkLayer);
  const scroller = el("div", { class: "noteScroll", tabindex: "-1" }, article);
  const conflictMsg = el("span");
  const keepMineBtn = el("button", { type: "button", class: "primary", text: "Keep my version" });
  const useDiskBtn = el("button", { type: "button", text: "Use the version on disk" });
  const conflictEl = el("div", { class: "noteConflict", role: "alert", hidden: "" }, conflictMsg, keepMineBtn, useDiskBtn);
  const backdrop = el("div", { class: "noteEditorBackdrop", "aria-hidden": "true", hidden: "" });
  const textarea = el("textarea", { class: "noteEditorText", spellcheck: "true", "aria-label": "Note text" });
  const mdToolbarHost = el("div", { class: "noteToolbarHost" });
  const mdHost = el("div", { class: "noteCmHost" });
  const editorEl = el(
    "div",
    { class: "noteEditor" },
    conflictEl,
    el("div", { class: "noteEditorField" }, backdrop, textarea),
    el("div", { class: "noteMdField" }, mdToolbarHost, mdHost),
  );
  const root = el("div", { class: "noteView" }, opts.outline === false ? null : outlineEl, scroller, editable ? editorEl : null);
  opts.host.replaceChildren(root);

  const domFind = createDomFind({ getRoot: () => article, getScroller: () => scroller });
  const textFind = createTextareaFind({ textarea, backdrop });
  const cmFind = createCodeMirrorFind({ getEditor: () => mdEditor?.find || null });

  let current = { path: "", name: "", kind: "md", text: "", eol: "\n", mtime: 0, handle: null, lock: "", canWrite: false };
  let mode = "preview";
  let editLevel = normMode(recall(LEVEL_KEY, "word"));
  if (!isMdLevel(editLevel)) editLevel = "word";
  let txtFont = recall(TXT_FONT_KEY, "sans") === "mono" ? "mono" : "sans";
  let outlineHidden = recall(OUTLINE_HIDDEN_KEY, "0") === "1";
  /** note path → (outline section key → open) */
  const outlineOpen = new Map();
  let modeToken = 0;
  let mdEditor = null;
  let mdEditorLoading = null;
  let editorImages = new Map();
  let destroyed = false;
  let renderedText = null;
  let history = [];
  let urls = [];
  let token = 0;
  /** Active kulafolder:// session for on-disk HTML apps. */
  let folderApp = null;
  let folderBridgeListening = false;
  let watchTimer = 0;
  let checking = false;
  let dirty = false;
  let conflict = false;
  let saveError = "";
  let saving = null;
  let saveTimer = 0;
  let savedAt = 0;
  let aiJob = null;
  let aiProgress = null;
  /** The reading view's player for the note's embedded recording (notePlayer.js). */
  let player = null;
  /** W3 Sync Kit Yjs session for shared workspace notes or personal vault Live. */
  let collabSession = null;
  let collabStatus = "";
  let collabRelPath = "";
  let collabPeer = "";
  let collabSessionInfo = null;
  /** Kula-only Reading ink: "off" | "show" | "draw" (never written into the .md). */
  let inkMode = "show";
  let inkItems = [];
  let inkKey = "";
  let inkSaveTimer = 0;
  let inkPointerId = null;
  let inkStroke = null;
  let inkHl = false;
  let inkLayoutTimer = 0;
  let inkLayoutRaf = 0;
  let inkResizeObs = null;

  async function dropCollab() {
    const s = collabSession;
    const rel = collabRelPath;
    const notePath = current.path;
    let flushText = "";
    if (s) {
      try {
        flushText = typeof s.getText === "function" ? s.getText() : current.text;
      } catch {
        flushText = current.text;
      }
    }
    collabSession = null;
    collabStatus = "";
    collabRelPath = "";
    collabPeer = "";
    collabSessionInfo = null;
    mdEditor?.setCollab?.(null);
    // Writer rule: only the leave/flush path may write the vault file while (and right after) Live.
    if (s && notePath && typeof flushText === "string" && api.writeTextFile) {
      try {
        current.text = flushText;
        await api.writeTextFile(notePath, toDisk(flushText), null, {
          reason: "live flush",
          client: "live-flush",
        });
        dirty = false;
        savedAt = Date.now();
      } catch {
        /* keep soft lock window even if flush fails */
      }
    }
    if (rel) {
      try {
        await api.syncKitLiveLock?.({ relPath: rel, on: false });
      } catch {
        /* */
      }
      try {
        await api.syncKitQuarantineLiveConflicts?.(notePath || undefined);
      } catch {
        /* */
      }
    }
    if (s) await s.destroy().catch(() => {});
    emitState();
  }

  async function relayYdocFetch(session, method, box) {
    if (!session?.relayHttpUrl || !session.remoteWorkspaceId || !session.fileId) return null;
    const base = String(session.relayHttpUrl).replace(/\/+$/, "");
    const url = `${base}/v1/workspaces/${encodeURIComponent(session.remoteWorkspaceId)}/ydocs/${encodeURIComponent(session.fileId)}`;
    const headers = {
      ...(session.relayToken ? { authorization: `Bearer ${session.relayToken}` } : {}),
      ...(box ? { "content-type": "application/json" } : {}),
    };
    const res = await fetch(url, {
      method,
      headers,
      body: box ? JSON.stringify(box) : undefined,
    });
    if (method === "GET" && res.status === 404) return null;
    if (!res.ok) throw new Error(`Relay ydoc ${res.status}`);
    if (method === "GET") return res.json();
    return true;
  }

  async function probePersonalPeers(sessionInfo) {
    if (!sessionInfo?.relayWsUrl) return 0;
    return await new Promise((resolve) => {
      let settled = false;
      const done = (n) => {
        if (settled) return;
        settled = true;
        try {
          ws.close();
        } catch {
          /* */
        }
        resolve(n);
      };
      let ws;
      try {
        ws = new WebSocket(sessionInfo.relayWsUrl);
      } catch {
        resolve(0);
        return;
      }
      const t = setTimeout(() => done(0), 2200);
      ws.addEventListener("message", (ev) => {
        try {
          const msg = JSON.parse(typeof ev.data === "string" ? ev.data : "");
          if (msg.t === "ready") {
            clearTimeout(t);
            done(Number(msg.peers) || 0);
          }
        } catch {
          /* */
        }
      });
      ws.addEventListener("error", () => {
        clearTimeout(t);
        done(0);
      });
      ws.addEventListener("close", () => {
        clearTimeout(t);
        if (!settled) done(0);
      });
    });
  }

  /** @param {{ force?: boolean }} [opts] force=true = user tapped Go live */
  async function ensureCollab(notePath, seedText, opts = {}) {
    await dropCollab();
    if (!notePath || !api.syncKitCollabSession) return null;
    let sessionInfo = null;
    try {
      sessionInfo = await api.syncKitCollabSession({ notePath });
    } catch {
      return null;
    }
    if (!sessionInfo?.keyB64) return null;
    // Personal vault: alone → Synced; peer already Live → auto-join. Workspace share stays always-on.
    if (sessionInfo.collabMode === "personal" && !opts.force) {
      const peers = await probePersonalPeers(sessionInfo);
      if (peers < 1) return null;
      collabPeer = "your phone";
    }
    collabSessionInfo = sessionInfo;
    collabRelPath = sessionInfo.relPath || "";
    if (collabRelPath) {
      try {
        await api.syncKitLiveLock?.({
          relPath: collabRelPath,
          workspaceId: sessionInfo.workspaceId,
          fileId: sessionInfo.fileId,
          on: true,
        });
      } catch {
        /* */
      }
    }
    const { createYDocSession } = await import("./syncKit/yDocSession.js");
    const session = await createYDocSession({
      session: sessionInfo,
      seedText,
      onStatus: (st) => {
        collabStatus = st;
        emitState();
      },
      onRemoteText: (text) => {
        if (destroyed || current.path !== notePath) return;
        if (text === current.text) return;
        current.text = text;
        dirty = true;
        emitState();
        if (!saveTimer) saveTimer = setTimeout(() => save(), AUTOSAVE_MS);
      },
      persist: (updateB64) =>
        api.syncKitYdocSave?.({
          workspaceId: sessionInfo.workspaceId,
          fileId: sessionInfo.fileId,
          updateB64,
          workspacePath: sessionInfo.workspacePath,
        }),
      getRelayYdoc: () => relayYdocFetch(sessionInfo, "GET"),
      putRelayYdoc: (box) => relayYdocFetch(sessionInfo, "PUT", box),
    });
    collabSession = session;
    collabStatus = session.status || "offline";
    if (!collabPeer && sessionInfo.collabMode === "personal") collabPeer = "your phone";
    await ensureMdEditor();
    mdEditor?.setCollab?.({
      ytext: session.ytext,
      awareness: session.awareness,
      undoManager: session.undoManager,
    });
    const merged = session.getText();
    if (merged !== current.text) {
      current.text = merged;
      dirty = true;
      if (!saveTimer) saveTimer = setTimeout(() => save(), AUTOSAVE_MS);
    }
    emitState();
    return session;
  }

  /** Stops the player; returns where it was, so a re-render of the same note can carry on. */
  function dropPlayer() {
    if (!player) return null;
    const a = player.audio;
    const was = { path: current.path, name: player.name, time: a.currentTime, rate: a.playbackRate, playing: !a.paused };
    player.destroy();
    player = null;
    return was;
  }

  function hidePlayerDock() {
    playerDock.hidden = true;
    playerDock.replaceChildren();
  }

  /** Jumps the recording to a transcript block id (`^t1230`). */
  function seekFromSubpath(subpath) {
    const raw = String(subpath || "").replace(/^\^/, "");
    const sec = blockSeconds(raw);
    if (sec == null || !player) return false;
    player.seekTo(sec);
    return true;
  }

  /** Reading view: load `![[x.webm]]`, show the bar, wire timestamp stamps. */
  async function attachPlayer(text, container, resume) {
    const audioName = firstAudioEmbed(text);
    if (!audioName || !current.path || !api.readNoteMedia || mode !== "preview") {
      hidePlayerDock();
      if (player) dropPlayer();
      return;
    }
    const my = token;
    if (player?.name === audioName) {
      playerDock.replaceChildren(player.el);
      playerDock.hidden = false;
      for (const node of container.querySelectorAll(".obsEmbedAudio[data-audio]")) {
        if (node.dataset.audio === audioName) node.hidden = true;
      }
      wireStamps(container, player);
      return;
    }
    const was = resume ?? dropPlayer();
    const read = await api.readNoteMedia(current.path, audioName).catch(() => null);
    if (my !== token) return;
    if (!read?.buffer) {
      hidePlayerDock();
      return;
    }
    const url = URL.createObjectURL(new Blob([read.buffer], { type: read.mime || "audio/webm" }));
    urls.push(url);
    player = createNotePlayer(url, audioName);
    if (was?.path === current.path && was.name === audioName) {
      player.seekTo(was.time, was.playing);
      if (was.rate !== 1) player.setRate(was.rate);
    }
    playerDock.replaceChildren(player.el);
    playerDock.hidden = false;
    for (const node of container.querySelectorAll(".obsEmbedAudio[data-audio]")) {
      if (node.dataset.audio === audioName) node.hidden = true;
    }
    wireStamps(container, player);
  }

  function emitState() {
    opts.onState?.({
      kind: current.kind,
      mode,
      level: editLevel,
      txtFont,
      editable,
      canWrite: current.canWrite,
      inPlace: Boolean(current.path || current.handle),
      lock: current.lock,
      dirty,
      saving: Boolean(saving),
      conflict,
      error: saveError,
      savedAt,
      collab: collabStatus || "",
      collabActive: Boolean(collabSession),
      collabPeer,
      ai: aiJob ? aiProgress || { step: 0, total: 0, message: "" } : null,
      inkMode,
    });
  }

  function applyRootClasses() {
    root.classList.toggle("editing", mode !== "preview");
    root.classList.toggle("mdEditing", isMdLevel(mode));
    root.classList.toggle("txtNote", current.kind === "txt");
    root.classList.toggle("htmlNote", current.kind === "html");
    root.classList.toggle("txtMono", txtFont === "mono");
    syncInkUi();
  }

  function inkStorageKey() {
    return current.path || (current.name ? `name:${current.name}` : "");
  }

  function syncInkUi() {
    const reading = mode === "preview" && (current.kind === "md" || current.kind === "txt");
    inkBar.hidden = !reading;
    const showLayer = reading && inkMode !== "off";
    inkLayer.hidden = !showLayer;
    inkLayer.classList.toggle("drawing", inkMode === "draw");
    inkLayer.style.pointerEvents = inkMode === "draw" ? "auto" : "none";
    for (const btn of inkBar.querySelectorAll("[data-ink]")) {
      btn.setAttribute("aria-pressed", btn.dataset.ink === inkMode ? "true" : "false");
    }
  }

  /** Resolved ink / highlighter colour from the live look tokens (no raw hex). */
  function noteInkColor(highlighter = false) {
    const cs = getComputedStyle(document.documentElement);
    if (highlighter) return cs.getPropertyValue("--hl-yellow").trim() || cs.getPropertyValue("--color-find-hit").trim();
    return cs.getPropertyValue("--ink").trim() || cs.getPropertyValue("--color-text").trim();
  }

  function paintInk(extra = null) {
    const list = extra ? inkItems.concat([extra]) : inkItems;
    while (inkSvg.firstChild) inkSvg.removeChild(inkSvg.firstChild);
    for (const ann of list) {
      if (!ann || ann.type !== "drawing" || !Array.isArray(ann.points) || ann.points.length < 2) continue;
      const d = ann.points.map((p, i) => `${i ? "L" : "M"}${Number(p.x).toFixed(1)},${Number(p.y).toFixed(1)}`).join(" ");
      const stroke = Number(ann.stroke) || 2;
      const op = ann.highlighter ? Number(ann.opacity) || 0.38 : 1;
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", d);
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", ann.color || noteInkColor(false));
      path.setAttribute("stroke-width", String(stroke));
      path.setAttribute("stroke-linecap", "round");
      path.setAttribute("stroke-linejoin", "round");
      path.setAttribute("opacity", String(op));
      inkSvg.appendChild(path);
    }
    const h = Math.max(article.clientHeight, body.offsetHeight, 1);
    const w = Math.max(article.clientWidth, body.clientWidth, 1);
    inkSvg.setAttribute("width", String(w));
    inkSvg.setAttribute("height", String(h));
    inkSvg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  }

  function scheduleInkLayoutPaint() {
    if (destroyed) return;
    if (inkLayoutRaf) cancelAnimationFrame(inkLayoutRaf);
    inkLayoutRaf = requestAnimationFrame(() => {
      inkLayoutRaf = 0;
      clearTimeout(inkLayoutTimer);
      inkLayoutTimer = setTimeout(() => {
        inkLayoutTimer = 0;
        if (destroyed) return;
        if (inkStroke?.length >= 2) {
          paintInk({
            type: "drawing",
            points: inkStroke,
            color: noteInkColor(inkHl),
            stroke: inkHl ? 8 : 2,
            highlighter: inkHl,
            opacity: inkHl ? 0.38 : 1,
          });
        } else {
          paintInk();
        }
      }, 80);
    });
  }

  function ensureInkLayoutObserver() {
    if (inkResizeObs || typeof ResizeObserver !== "function") return;
    inkResizeObs = new ResizeObserver(() => scheduleInkLayoutPaint());
    inkResizeObs.observe(article);
    inkResizeObs.observe(body);
  }

  function dropInkLayoutObserver() {
    if (inkLayoutRaf) cancelAnimationFrame(inkLayoutRaf);
    inkLayoutRaf = 0;
    clearTimeout(inkLayoutTimer);
    inkLayoutTimer = 0;
    inkResizeObs?.disconnect();
    inkResizeObs = null;
  }

  ensureInkLayoutObserver();

  function scheduleInkSave() {
    const key = inkKey;
    if (!key) return;
    clearTimeout(inkSaveTimer);
    inkSaveTimer = setTimeout(() => {
      void saveNoteInk(key, { inkVisible: inkMode !== "off", items: inkItems });
    }, 400);
  }

  function flushInk() {
    clearTimeout(inkSaveTimer);
    inkSaveTimer = 0;
    if (inkKey) void saveNoteInk(inkKey, { inkVisible: inkMode !== "off", items: inkItems });
  }

  async function refreshInk() {
    const key = inkStorageKey();
    flushInk();
    inkKey = key;
    inkItems = [];
    inkMode = "show";
    if (!key) {
      paintInk();
      syncInkUi();
      return;
    }
    const doc = await loadNoteInk(key);
    if (inkStorageKey() !== key) return;
    inkItems = doc.items || [];
    inkMode = doc.inkVisible === false ? "off" : "show";
    paintInk();
    syncInkUi();
    emitState();
  }

  function setInkMode(next) {
    if (next !== "off" && next !== "show" && next !== "draw") return;
    inkMode = next;
    syncInkUi();
    scheduleInkSave();
    emitState();
  }

  function articlePoint(event) {
    const r = article.getBoundingClientRect();
    return {
      x: event.clientX - r.left,
      y: event.clientY - r.top,
      p: normalizePressure(event),
    };
  }

  function onInkPointerDown(event) {
    if (inkMode !== "draw") return;
    if (!shouldAcceptInkPointer(event, { activePointerId: inkPointerId })) return;
    if (event.pointerType === "touch") return;
    if (event.pointerType === "pen") notePenPointerDown(event.pointerId);
    event.preventDefault();
    inkLayer.setPointerCapture?.(event.pointerId);
    inkPointerId = event.pointerId;
    inkHl = event.shiftKey || event.button === 2;
    inkStroke = [articlePoint(event)];
    paintInk({ type: "drawing", points: inkStroke, color: noteInkColor(inkHl), stroke: inkHl ? 8 : 2, highlighter: inkHl, opacity: inkHl ? 0.38 : 1 });
  }

  function onInkPointerMove(event) {
    if (inkPointerId == null || event.pointerId !== inkPointerId || !inkStroke) return;
    if (!shouldAcceptInkPointer(event, { activePointerId: inkPointerId })) return;
    if (event.pointerType === "pen") notePenActivity();
    event.preventDefault();
    inkStroke.push(articlePoint(event));
    paintInk({ type: "drawing", points: inkStroke, color: noteInkColor(inkHl), stroke: inkHl ? 8 : 2, highlighter: inkHl, opacity: inkHl ? 0.38 : 1 });
  }

  function onInkPointerUp(event) {
    if (inkPointerId == null || event.pointerId !== inkPointerId) return;
    if (event.pointerType === "pen") notePenPointerUp(event.pointerId);
    event.preventDefault();
    try {
      inkLayer.releasePointerCapture?.(event.pointerId);
    } catch {
      /* already released */
    }
    inkPointerId = null;
    if (inkStroke?.length >= 2) {
      const stroke = inkHl ? 8 : 2;
      const b = drawingBounds(inkStroke, stroke);
      inkItems = inkItems.concat([
        {
          id: newInkId(),
          type: "drawing",
          x: b.x,
          y: b.y,
          w: b.w,
          h: b.h,
          color: noteInkColor(inkHl),
          stroke,
          highlighter: inkHl || undefined,
          opacity: inkHl ? 0.38 : undefined,
          points: inkStroke,
        },
      ]);
      scheduleInkSave();
    }
    inkStroke = null;
    paintInk();
  }

  inkLayer.addEventListener("pointerdown", onInkPointerDown);
  inkLayer.addEventListener("pointermove", onInkPointerMove);
  inkLayer.addEventListener("pointerup", onInkPointerUp);
  inkLayer.addEventListener("pointercancel", onInkPointerUp);
  inkLayer.addEventListener("contextmenu", (e) => {
    if (inkMode === "draw") e.preventDefault();
  });

  function revokeUrls() {
    for (const u of urls) URL.revokeObjectURL(u);
    urls = [];
  }

  async function releaseFolderApp() {
    const sess = folderApp;
    folderApp = null;
    if (sess?.token && api.releaseFolderApp) {
      try {
        await api.releaseFolderApp(sess.token);
      } catch {
        /* best-effort */
      }
    }
  }

  async function onFolderBridgeMessage(event) {
    const d = event?.data;
    if (!d || d.source !== "kula-folder-bridge") return;
    if (!folderApp?.token || d.token !== folderApp.token) return;
    const reply = (payload) => {
      try {
        event.source?.postMessage({ source: "kula-folder-bridge-reply", id: d.id, ...payload }, "*");
      } catch {
        /* iframe gone */
      }
    };
    if (!api.folderAppBridge) {
      reply({ ok: false, error: "Folder bridge unavailable." });
      return;
    }
    const res = await api.folderAppBridge(folderApp.token, d.op, d.args || {});
    if (!res?.ok) {
      reply({ ok: false, error: res?.error || "bridge failed" });
      return;
    }
    if (d.op === "open" && res.result?.absPath) {
      if (opts.onOpenPath) opts.onOpenPath(res.result.absPath);
      else if (opts.onOpenPdf && /\.pdf$/i.test(res.result.absPath)) opts.onOpenPdf(res.result.absPath, 0);
    }
    if (d.op === "studyOpen" && Array.isArray(res.result?.paths) && opts.onStudyNotes) opts.onStudyNotes(res.result.paths, Boolean(res.result.replace));
    reply({ ok: true, result: res.result });
  }

  function ensureFolderBridgeListener() {
    if (folderBridgeListening) return;
    folderBridgeListening = true;
    window.addEventListener("message", onFolderBridgeMessage);
  }

  async function htmlFolderSrc(filePath) {
    if (!filePath || !api.registerFolderApp) return "";
    const s = String(filePath);
    const cut = Math.max(s.lastIndexOf("/"), s.lastIndexOf("\\"));
    if (cut < 0) return "";
    const folder = s.slice(0, cut);
    const name = s.slice(cut + 1);
    if (!folder || !name) return "";
    const sameFolder =
      folderApp?.root &&
      String(folderApp.root).replace(/\\/g, "/").toLowerCase() === folder.replace(/\\/g, "/").toLowerCase();
    if (!sameFolder) {
      await releaseFolderApp();
      const reg = await api.registerFolderApp(folder);
      if (!reg?.token || !reg?.baseUrl) return "";
      folderApp = reg;
    }
    ensureFolderBridgeListener();
    return `${folderApp.baseUrl}${name.split("/").map(encodeURIComponent).join("/")}`;
  }

  function revokeEditorImages() {
    for (const p of editorImages.values()) p.then((u) => u && URL.revokeObjectURL(u));
    editorImages = new Map();
  }

  function titleOf() {
    if (current.kind === "txt") return current.name;
    if (current.kind === "html") return current.name.replace(/\.html?$/i, "");
    return parseMarkdownMeta(current.text, current.name).title || current.name.replace(/\.(md|markdown)$/i, "");
  }

  function syncOutlineToggle() {
    root.classList.toggle("outlineHidden", outlineHidden);
    outlineToggle.setAttribute("aria-expanded", String(!outlineHidden));
    outlineToggle.title = outlineHidden ? "Show outline" : "Hide outline";
    outlineToggle.setAttribute("aria-label", outlineToggle.title);
  }

  /** Which sections are folded open, per note, so a re-render (file changed on disk) keeps them. */
  function openStateFor(notePath) {
    const key = notePath || "\u0000unsaved";
    if (!outlineOpen.has(key)) outlineOpen.set(key, new Map());
    return outlineOpen.get(key);
  }

  function syncOutlineFold() {
    const twists = [...outlineList.querySelectorAll(".noteOutlineTwist:not(.is-leaf)")];
    outlineFold.hidden = !twists.length;
    const anyOpen = twists.some((t) => t.getAttribute("aria-expanded") === "true");
    outlineFold.dataset.action = anyOpen ? "collapse" : "expand";
    outlineFold.innerHTML = anyOpen ? COLLAPSE_ALL_ICON : EXPAND_ALL_ICON;
    outlineFold.title = anyOpen ? "Collapse all" : "Expand all";
    outlineFold.setAttribute("aria-label", outlineFold.title);
  }

  function setSectionOpen(row, open) {
    const twist = row.querySelector(".noteOutlineTwist");
    const kids = row.nextElementSibling;
    if (!twist || twist.classList.contains("is-leaf") || !kids?.classList.contains("noteOutlineKids")) return;
    kids.hidden = !open;
    twist.setAttribute("aria-expanded", String(open));
    twist.textContent = open ? "▾" : "▸";
    twist.setAttribute("aria-label", open ? "Collapse" : "Expand");
    row.setAttribute("aria-expanded", String(open));
    openStateFor(current.path).set(row.dataset.key, open);
  }

  function visibleOutlineItems() {
    return [...outlineList.querySelectorAll(".noteOutlineItem")].filter((b) => b.offsetParent);
  }

  /** Highlight the heading nearest the top of the reading pane; if it's folded away, its open ancestor. */
  function markCurrent() {
    if (outlineHidden || outlineEl.hidden || mode !== "preview") return;
    const entries = current.kind === "md" ? outlineEntries(body) : [];
    if (!entries.length) return;
    const y = scroller.getBoundingClientRect().top + 28;
    let idx = 0;
    for (let i = 0; i < entries.length; i += 1) {
      if (entries[i].node.getBoundingClientRect().top <= y) idx = i;
      else break;
    }
    let currentItem = outlineList.querySelector(`.noteOutlineItem[data-i="${idx}"]`);
    if (currentItem && !currentItem.offsetParent) {
      const wrap = currentItem.closest(".noteOutlineKids");
      currentItem = wrap?.previousElementSibling?.querySelector(".noteOutlineItem") || currentItem;
      while (currentItem && !currentItem.offsetParent) {
        const up = currentItem.closest(".noteOutlineKids")?.previousElementSibling?.querySelector(".noteOutlineItem");
        if (!up || up === currentItem) break;
        currentItem = up;
      }
    }
    for (const item of outlineList.querySelectorAll(".noteOutlineItem")) {
      const on = item === currentItem;
      item.classList.toggle("is-current", on);
      item.parentElement?.classList.toggle("is-current", on);
      if (on) item.setAttribute("aria-current", "true");
      else item.removeAttribute("aria-current");
    }
  }

  let currentRaf = 0;
  function requestMarkCurrent() {
    if (currentRaf) return;
    currentRaf = requestAnimationFrame(() => {
      currentRaf = 0;
      markCurrent();
    });
  }

  function buildOutline() {
    const entries = current.kind === "md" ? outlineEntries(body) : [];
    const listed = entries.length > 1;
    const scroll = outlineList.scrollTop;
    const opened = openStateFor(current.path);
    const roots = outlineTree(entries);
    // Same idea as the PDF outline: the top of the tree starts open, deeper sections start folded.
    const startsOpen = (depth) => depth === 0 && roots.length === 1;
    let index = 0;

    const addNodes = (parent, nodes, depth, prefix) => {
      nodes.forEach((node, i) => {
        const key = `${prefix}\u0001${i}:${node.level}:${node.text}`;
        const hasKids = node.items.length > 0;
        const row = el("div", { class: "noteOutlineRow", role: "treeitem", "aria-level": String(depth + 1), "data-key": key });
        row.style.paddingLeft = `${depth * 12}px`;
        const twist = el("button", { type: "button", class: "noteOutlineTwist", tabindex: "-1" });
        const item = el("button", { type: "button", class: `noteOutlineItem lvl${node.level}`, title: node.text, "data-i": String(index), text: node.text });
        index += 1;
        if (!hasKids) {
          twist.classList.add("is-leaf");
          twist.disabled = true;
          twist.setAttribute("aria-hidden", "true");
        } else {
          twist.textContent = "▸";
          twist.setAttribute("aria-expanded", "false");
          twist.setAttribute("aria-label", "Expand");
          row.setAttribute("aria-expanded", "false");
        }
        item.addEventListener("click", () => {
          node.node.scrollIntoView({ block: "start", behavior: "smooth" });
          requestMarkCurrent();
        });
        row.append(twist, item);
        parent.append(row);
        if (!hasKids) return;
        const kids = el("div", { class: "noteOutlineKids", role: "group" });
        kids.hidden = true;
        parent.append(kids);
        addNodes(kids, node.items, depth + 1, key);
        setSectionOpen(row, opened.has(key) ? opened.get(key) : startsOpen(depth));
      });
    };

    outlineList.replaceChildren();
    if (listed) addNodes(outlineList, roots, 0, "");
    outlineList.scrollTop = scroll;
    outlineEl.hidden = !listed;
    root.classList.toggle("noOutline", !listed);
    syncOutlineFold();
    markCurrent();
  }

  outlineToggle.addEventListener("click", () => {
    outlineHidden = !outlineHidden;
    remember(OUTLINE_HIDDEN_KEY, outlineHidden ? "1" : "0");
    syncOutlineToggle();
  });
  outlineFold.addEventListener("click", () => {
    const open = outlineFold.dataset.action === "expand";
    for (const row of outlineList.querySelectorAll(".noteOutlineRow")) setSectionOpen(row, open);
    syncOutlineFold();
    markCurrent();
  });
  outlineList.addEventListener("click", (event) => {
    const twist = event.target.closest?.(".noteOutlineTwist");
    if (!twist || twist.classList.contains("is-leaf")) return;
    event.preventDefault();
    event.stopPropagation();
    setSectionOpen(twist.parentElement, twist.getAttribute("aria-expanded") !== "true");
    syncOutlineFold();
    markCurrent();
  });
  // Tree keys: Right opens a section (or steps into it), Left folds it (or steps out to its parent).
  outlineList.addEventListener("keydown", (event) => {
    const item = event.target.closest?.(".noteOutlineItem");
    if (!item || (event.key !== "ArrowRight" && event.key !== "ArrowLeft" && event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
    event.preventDefault();
    const row = item.parentElement;
    const twist = row.querySelector(".noteOutlineTwist");
    const open = twist.getAttribute("aria-expanded") === "true";
    const visible = visibleOutlineItems();
    const at = visible.indexOf(item);
    if (event.key === "ArrowDown") visible[at + 1]?.focus();
    else if (event.key === "ArrowUp") visible[at - 1]?.focus();
    else if (event.key === "ArrowRight") {
      if (twist.classList.contains("is-leaf")) return;
      if (!open) setSectionOpen(row, true);
      else row.nextElementSibling?.querySelector(".noteOutlineItem")?.focus();
    } else if (open) setSectionOpen(row, false);
    else row.parentElement.closest(".noteOutlineKids")?.previousElementSibling?.querySelector(".noteOutlineItem")?.focus();
    syncOutlineFold();
    markCurrent();
  });
  scroller.addEventListener("scroll", requestMarkCurrent, { passive: true });

  /** Embedded notes for `![[Note]]` / `![[#Heading]]`, shared by the reading view and the editor. */
  async function loadNote(notePath, target) {
    const hit = target ? await api.resolveNoteLink(notePath, target) : { path: notePath, kind: "md" };
    if (hit?.kind !== "md") return null;
    return api.readTextFile(hit.path);
  }

  if (typeof window !== "undefined") {
    window.addEventListener("message", (event) => {
      const href = event.data?.kulaHtmlLink;
      const frame = body.querySelector("iframe.noteHtmlPreview");
      if (typeof href !== "string" || !frame || event.source !== frame.contentWindow || current.kind !== "html") return;
      const target = resolveHtmlLinkPath(current.path, href);
      if (target && api.openFileInNewWindow) api.openFileInNewWindow(target).catch(() => {});
      else if (/^https?:/i.test(href)) opts.openExternal?.(href);
    });
  }

  async function render(text, { subpath = "", keepScroll = false } = {}) {
    const my = ++token;
    const top = scroller.scrollTop;
    const resume = dropPlayer();
    renderedText = text;
    if (current.kind === "txt") {
      revokeUrls();
      hidePlayerDock();
      body.replaceChildren(el("pre", { class: "notePlain", text }));
      tagsEl.hidden = true;
      buildOutline();
      opts.onTitle?.(titleOf(), current.path);
      scroller.scrollTop = keepScroll ? top : 0;
      opts.onContentChange?.();
      return;
    }
    if (current.kind === "html") {
      revokeUrls();
      hidePlayerDock();
      tagsEl.hidden = true;
      buildOutline();
      opts.onTitle?.(titleOf(), current.path);
      scroller.scrollTop = keepScroll ? top : 0;
      const src = current.path ? await htmlFolderSrc(current.path).catch(() => "") : "";
      if (my !== token) return;
      if (src) {
        body.replaceChildren(
          el("iframe", {
            class: "noteHtmlPreview",
            sandbox: "allow-scripts allow-forms allow-same-origin",
            src,
            title: titleOf(),
          }),
        );
      } else {
        await releaseFolderApp();
        body.replaceChildren(el("iframe", { class: "noteHtmlPreview", sandbox: "allow-scripts allow-forms", srcdoc: text + HTML_LINK_SHIM }));
      }
      opts.onContentChange?.();
      return;
    }
    const meta = parseMarkdownMeta(text, current.name);
    const { html } = await renderObsidianHtml(tidyMarkdown(splitFrontmatter(text).body).text, { breaks: true });
    if (my !== token) return;
    revokeUrls();
    body.innerHTML = html;
    tagsEl.replaceChildren(...meta.tags.map((t) => el("span", { class: "homeNoteTag", text: `#${t}` })));
    tagsEl.hidden = !meta.tags.length;
    const notePath = current.path;
    if (notePath || current.name) body.dataset.noteKey = notePath || current.name;
    const audioName = firstAudioEmbed(text);
    await enhanceObsidian(body, {
      loadImage: notePath && api.readNoteImage
        ? async (src) => {
            const read = await api.readNoteImage(notePath, src).catch(() => null);
            if (!read?.buffer || my !== token) return null;
            const url = URL.createObjectURL(new Blob([read.buffer], { type: read.mime || "image/png" }));
            urls.push(url);
            return url;
          }
        : null,
      loadNote: notePath && api.resolveNoteLink ? (target) => loadNote(notePath, target) : null,
      mountAudio:
        audioName && notePath && api.readNoteMedia
          ? async (node, target) => {
              if (target === audioName) node.hidden = true;
            }
          : undefined,
    });
    if (my !== token) return;
    await attachPlayer(text, body, resume);
    if (my !== token) return;
    buildOutline();
    opts.onTitle?.(meta.title || current.name.replace(/\.(md|markdown)$/i, ""), notePath);
    if (keepScroll) scroller.scrollTop = top;
    else {
      scroller.scrollTop = 0;
      if (subpath) scrollToSubpath(body, readingSubpath(subpath));
    }
    paintInk();
    syncInkUi();
    opts.onContentChange?.();
  }

  // ---------- the Markdown editor (loaded the first time a note is edited) ----------

  const editorHooks = {
    loadImage: (src) => {
      const notePath = current.path;
      if (!notePath || !api.readNoteImage) return Promise.resolve(null);
      const key = `${notePath}\n${src}`;
      if (!editorImages.has(key)) {
        editorImages.set(
          key,
          api
            .readNoteImage(notePath, src)
            .then((read) => (read?.buffer ? URL.createObjectURL(new Blob([read.buffer], { type: read.mime || "image/png" })) : null))
            .catch(() => null),
        );
      }
      return editorImages.get(key);
    },
    loadNote: (target) => (current.path && api.resolveNoteLink ? loadNote(current.path, target) : Promise.resolve(null)),
  };

  function ensureMdEditor() {
    if (mdEditor) return Promise.resolve(mdEditor);
    mdEditorLoading ||= import("./editor/noteEditor.js")
      .then(({ createNoteEditor }) => {
        if (destroyed) throw new Error("The note was closed.");
        mdEditor = createNoteEditor({
          parent: mdHost,
          text: current.text,
          level: editLevel,
          readOnly: !current.canWrite,
          hooks: editorHooks,
          onChange: (text) => onEdit(text),
          onDirty: () => markEdited(),
          onFollow: followFromEditor,
          listNoteNames: () => opts.listNoteNames?.() ?? [],
          listTags: () => opts.listTags?.() ?? [],
          listTypes: () => opts.listTypes?.() ?? [],
          onCreateWikilinkNote: opts.onCreateWikilinkNote
            ? (name) => opts.onCreateWikilinkNote({ view, name })
            : null,
          onSplitHeading: opts.onSplitHeading
            ? (headingOffset) => opts.onSplitHeading({ view, headingOffset })
            : null,
        });
        mdToolbarHost.replaceChildren(mdEditor.toolbar);
        return mdEditor;
      })
      .catch((error) => {
        mdEditorLoading = null;
        throw error;
      });
    return mdEditorLoading;
  }

  /** `#Heading` / `#^block` in the note being edited: caret there, scrolled to the top. */
  /** Reading can only scroll to headings and blocks: a line becomes the heading above it. */
  function readingSubpath(subpath) {
    const line = lineOfSubpath(subpath);
    return line ? headingSubpathForLine(current.text, line) : subpath;
  }

  function revealInEditor(subpath) {
    const at = subpathOffset(current.text, subpath);
    if (at < 0) return false;
    mdEditor.revealPos(at);
    return true;
  }

  function matchingPreviewHeading(heading, headings = listHeadings(current.text)) {
    const wanted = headingKey(heading.text);
    const occurrence = headings.slice(0, headings.indexOf(heading) + 1).filter((h) => h.level === heading.level && headingKey(h.text) === wanted).length;
    let seen = 0;
    for (const entry of outlineEntries(body)) {
      if (entry.level !== heading.level || headingKey(entry.text) !== wanted) continue;
      seen += 1;
      if (seen === occurrence) return entry;
    }
    return null;
  }

  /** Markdown offset represented by the heading nearest the top of Reading mode. */
  function previewCaretOffset(headings) {
    const entries = outlineEntries(body).filter((entry) => entry.level <= 3);
    if (!entries.length) return 0;
    const top = scroller.getBoundingClientRect().top;
    const entry = entries.find((item) => item.node.getBoundingClientRect().top >= top - 2) || entries[entries.length - 1];
    const wanted = headingKey(entry.text);
    const occurrence = entries.slice(0, entries.indexOf(entry) + 1).filter((item) => item.level === entry.level && headingKey(item.text) === wanted).length;
    let seen = 0;
    for (const heading of headings) {
      if (heading.level !== entry.level || headingKey(heading.text) !== wanted) continue;
      seen += 1;
      if (seen === occurrence) return heading.offset;
    }
    return headings[Math.min(entries.indexOf(entry), headings.length - 1)]?.offset || 0;
  }

  /** Move to the next/previous h1–h3 from the caret or Reading scroll position. */
  function navigateHeading(direction) {
    const headings = current.kind === "md" ? listHeadings(current.text) : [];
    const caret =
      current.kind !== "md"
        ? 0
        : isMdLevel(mode) && mdEditor
          ? mdEditor.view.state.selection.main.from
          : mode === "edit"
            ? textarea.selectionStart
            : previewCaretOffset(headings);
    const result = direction === "prev" ? prevHeading(headings, caret) : nextHeading(headings, caret);
    if (!result.ok) {
      status(result.message);
      return result;
    }
    if (mode === "preview") {
      const entry = matchingPreviewHeading(result.heading, headings);
      if (entry) entry.node.scrollIntoView({ block: "start" });
      else scrollToSubpath(body, result.heading.text);
      requestMarkCurrent();
    } else if (isMdLevel(mode) && mdEditor) {
      mdEditor.revealPos(result.heading.offset);
    }
    return result;
  }

  function followFromEditor(link, newWindow) {
    if (link.wikilink != null) {
      follow(link.wikilink, link.subpath || "", newWindow);
      return;
    }
    const href = link.href || "";
    if (/^(https?:|mailto:)/i.test(href)) opts.openExternal?.(href);
    else if (href.startsWith("#")) follow("", decodeURIComponent(href.slice(1)), false);
    else if (href) {
      const [target, sub = ""] = href.split("#");
      follow(decodeURIComponent(target), decodeURIComponent(sub), newWindow);
    }
  }

  // ---------- loading ----------

  function adopt({ path = "", name = "", raw = "", mtime = 0, truncated = false, handle = null }) {
    void dropCollab();
    const text = String(raw).replace(/\r\n?/g, "\n");
    let lock = "";
    if (truncated) lock = "This file is over 2 MB. Only the start is shown, and editing is off.";
    else if (text.includes("\uFFFD")) lock = "This file isn't UTF-8 text, so editing is off to keep it intact.";
    const kind = isHtmlName(name) ? "html" : isPlainTextName(name) ? "txt" : "md";
    const writer = path ? Boolean(api.writeTextFile) : true;
    current = { path, name, kind, text, eol: /\r\n/.test(raw) ? "\r\n" : "\n", mtime, handle, lock, canWrite: editable && !lock && writer };
    dirty = false;
    conflict = false;
    saveError = "";
    savedAt = 0;
    conflictEl.hidden = true;
    notice.hidden = !lock;
    notice.textContent = lock;
    textarea.value = kind === "txt" || kind === "html" ? text : "";
    textarea.readOnly = !current.canWrite;
    textarea.scrollTop = 0;
    textFind.clear();
    cmFind.clear();
    revokeEditorImages();
    mdEditor?.load(kind === "md" ? text : "", !current.canWrite);
    if (kind === "md" && path && current.canWrite) {
      void ensureCollab(path, text).catch(() => {});
    }
  }

  async function show({ subpath = "" } = {}) {
    const my = ++modeToken;
    let want = "preview";
    if (current.kind === "txt" && current.canWrite) want = "edit";
    else if (current.kind === "html" && current.canWrite) {
      const forPath = recallPathMode(current.path);
      if (forPath === "edit" || forPath === "preview") want = forPath;
    } else if (current.kind === "md" && current.canWrite) {
      const forPath = recallPathMode(current.path);
      if (forPath) want = forPath;
      else if (recall(MD_MODE_KEY, "preview") === "edit") want = editLevel;
    }
    if (isMdLevel(want)) {
      try {
        await ensureMdEditor();
      } catch (error) {
        status(`The editor couldn't load (${error?.message || error}).`);
        want = "preview";
      }
      if (my !== modeToken) return;
    }
    mode = want;
    if ((current.kind === "md" || current.kind === "html") && current.path) rememberPathMode(current.path, mode);
    applyRootClasses();
    opts.onModeChange?.(mode);
    if (mode === "preview") {
      await render(current.text, { subpath });
    } else {
      renderedText = null;
      if (isMdLevel(mode)) {
        mdEditor.setLevel(mode);
        if (!subpath || !revealInEditor(subpath)) mdEditor.view.scrollDOM.scrollTop = 0;
      }
      opts.onTitle?.(titleOf(), current.path);
      opts.onContentChange?.();
    }
    emitState();
  }

  /** Unsaved edits are written (or, if that fails, given up only with a yes) before leaving them. */
  async function settle() {
    if (!dirty) return true;
    const res = await save();
    if (res.ok) return true;
    return window.confirm(`Your changes to “${current.name}” couldn't be saved (${res.message || "unknown error"}).\n\nOK = discard them · Cancel = stay`);
  }

  async function open(filePath, subpath = "", { push = true, resetTrail = false } = {}) {
    if (!filePath) return false;
    if (!api.readTextFile) throw new Error("Opening notes needs the desktop app.");
    if (!(await settle())) return false;
    const isHtml = /\.html?$/i.test(filePath);
    // Folder-hosted HTML: skip reading the file body and ink — the iframe loads via kulafolder://.
    const folderHost = isHtml && Boolean(api.registerFolderApp);
    const read = folderHost
      ? { text: "", mtimeMs: 0, truncated: false }
      : await api.readTextFile(filePath);
    const st = folderHost || read.mtimeMs ? null : await api.noteStat?.(filePath).catch(() => null);
    // Back follows the trail of links you clicked. Side-steps (next/previous file, Home, search) don't add to it.
    if (resetTrail) history = [];
    else if (!push && history.length && history[history.length - 1].path === filePath) history.pop();
    if (push && current.path && current.path !== filePath) {
      history.push({ path: current.path, scroll: scroller.scrollTop });
      if (history.length > HISTORY_MAX) history.shift();
    }
    adopt({ path: filePath, name: baseName(filePath), raw: read.text, mtime: read.mtimeMs || st?.mtimeMs || 0, truncated: read.truncated });
    if (!folderHost) await refreshInk();
    await show({ subpath });
    if (!folderHost) startWatch();
    else stopWatch();
    return true;
  }

  /** A file with no path behind it (opened in the browser): links to other notes can't resolve. */
  async function openText(text, name = "Note.md", { handle = null } = {}) {
    if (!(await settle())) return false;
    adopt({ name, raw: String(text || ""), handle });
    history = [];
    stopWatch();
    await refreshInk();
    await show();
    return true;
  }

  async function back() {
    const prev = history[history.length - 1];
    if (!prev) return false;
    if (!(await open(prev.path, "", { push: false }))) return false; // open() drops this trail entry
    scroller.scrollTop = prev.scroll || 0;
    return true;
  }

  // ---------- editing ----------

  function screenRatio() {
    if (mode === "edit") return scrollRatio(textarea);
    if (isMdLevel(mode) && mdEditor) return mdEditor.scrollRatio();
    return scrollRatio(scroller);
  }

  /**
   * "preview", "edit" (.txt text box, or the last editing level for .md), or an .md level:
   * "live", "word", "source".
   */
  async function setMode(next) {
    next = normMode(next);
    if (!editable) return;
    if (current.kind === "html") {
      if (next === "source") next = "edit";
      if (next === "live" || next === "word") return;
    }
    if (next === "edit" && current.kind === "md") next = editLevel;
    if (next === mode) return;
    const textLike = current.kind === "txt" || current.kind === "html";
    if (textLike ? next !== "edit" && next !== "preview" : next === "edit") return;
    if (next === "preview" && current.kind === "txt" && current.canWrite) return;
    if (next !== "preview" && !current.canWrite) {
      status(current.lock || "This note can't be edited here.");
      return;
    }
    const my = ++modeToken;
    const ratio = screenRatio();
    const prev = mode;
    if (isMdLevel(next)) {
      editLevel = next;
      remember(LEVEL_KEY, next);
      try {
        await ensureMdEditor();
      } catch (error) {
        status(`The editor couldn't load (${error?.message || error}).`);
        return;
      }
      if (my !== modeToken) return;
    }
    mode = next;
    if (current.kind === "md") {
      remember(MD_MODE_KEY, isMdLevel(mode) ? "edit" : "preview");
      rememberPathMode(current.path, mode);
    } else if (current.kind === "html") {
      rememberPathMode(current.path, mode);
    }
    if (prev === "preview" && mode !== "preview") {
      dropPlayer();
      hidePlayerDock();
    }
    applyRootClasses();
    opts.onModeChange?.(mode);
    if (mode === "edit") {
      if (textarea.value !== current.text) textarea.value = current.text;
      applyScrollRatio(textarea, ratio);
      textarea.focus({ preventScroll: true });
      opts.onContentChange?.();
    } else if (isMdLevel(mode)) {
      mdEditor.setLevel(mode);
      if (!isMdLevel(prev)) mdEditor.applyScrollRatio(ratio);
      mdEditor.focus();
      opts.onContentChange?.();
    } else if (renderedText !== current.text) {
      render(current.text, { keepScroll: true }).then(() => applyScrollRatio(scroller, ratio));
    } else {
      applyScrollRatio(scroller, ratio);
      if (mode === "preview") await attachPlayer(current.text, body, null);
      scroller.focus({ preventScroll: true });
      opts.onContentChange?.();
    }
    emitState();
  }

  /** Ctrl+E: the rendered note and the last editing level. */
  function toggleMode() {
    return setMode(mode === "preview" ? "edit" : "preview");
  }

  function toggleTxtFont() {
    txtFont = txtFont === "mono" ? "sans" : "mono";
    remember(TXT_FONT_KEY, txtFont);
    applyRootClasses();
    emitState();
  }

  function toDisk(text) {
    return current.eol === "\r\n" ? text.replace(/\n/g, "\r\n") : text;
  }

  function download() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([toDisk(current.text)], { type: "text/plain;charset=utf-8" }));
    a.download = current.name || "Note.md";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  function showConflict() {
    conflict = true;
    conflictMsg.textContent = `“${current.name}” changed on disk while you were editing it.`;
    conflictEl.hidden = false;
    if (mode === "preview") setMode("edit");
    emitState();
  }

  /**
   * @param {{ force?: boolean, manual?: boolean }} [o] force: overwrite even if the file changed
   *   on disk. manual: Ctrl+S; with nowhere to write, it downloads a copy.
   * @returns {Promise<{ ok: boolean, message?: string, conflict?: boolean }>}
   */
  async function save({ force = false, manual = false } = {}) {
    clearTimeout(saveTimer);
    saveTimer = 0;
    while (saving) await saving;
    // Editor onChange is coalesced per frame; pull the live doc so Ctrl+S never races it.
    if (mdEditor && isMdLevel(mode)) current.text = mdEditor.getText();
    else if (mode === "edit" && current.kind === "txt") current.text = textarea.value;
    if (!dirty && !force) return { ok: true };
    if (!current.canWrite) return { ok: false, message: current.lock || "this file is read-only" };
    if (!current.path && !current.handle) {
      if (!manual) return { ok: false, message: "there's no file to write to; Ctrl+S downloads a copy" };
      download();
      dirty = false;
      savedAt = Date.now();
      emitState();
      return { ok: true };
    }
    if (conflict && !force) return { ok: false, conflict: true, message: "the file changed on disk" };
    // While Live, Yjs is source of truth — disk writes wait for leave/flush.
    if (collabSession && !force) {
      dirty = false;
      savedAt = Date.now();
      emitState();
      return { ok: true };
    }
    const target = current;
    const text = current.text;
    const job = (async () => {
      try {
        if (target.path) {
          const res = await api.writeTextFile(
            target.path,
            toDisk(text),
            force ? null : target.mtime,
            collabSession ? { reason: "live flush", client: "live-flush" } : undefined,
          );
          if (res?.conflict) {
            if (target === current) showConflict();
            return { ok: false, conflict: true, message: "the file changed on disk" };
          }
          target.mtime = res?.mtimeMs || target.mtime;
        } else {
          await writeToFileHandle(target.handle, new Blob([toDisk(text)], { type: "text/plain;charset=utf-8" }));
        }
        if (target !== current) return { ok: true };
        saveError = "";
        conflict = false;
        conflictEl.hidden = true;
        savedAt = Date.now();
        if (current.text === text) dirty = false;
        else saveTimer = setTimeout(() => save(), AUTOSAVE_MS);
        return { ok: true };
      } catch (error) {
        const message = error?.message || String(error);
        if (target === current) saveError = message;
        return { ok: false, message };
      }
    })();
    saving = job;
    emitState();
    const res = await job;
    if (saving === job) saving = null;
    emitState();
    return res;
  }

  function onEdit(text) {
    current.text = text;
    markEdited();
  }

  /** Dirty bookkeeping for an edit; save() reads the live editor text, so this needs no text. */
  function markEdited() {
    const wasDirty = dirty;
    const hadError = Boolean(saveError);
    dirty = true;
    saveError = "";
    clearTimeout(saveTimer);
    if (!conflict && (current.path || current.handle)) saveTimer = setTimeout(() => save(), AUTOSAVE_MS);
    // Chrome only needs a tick when dirty/error first flips — not on every key.
    if (!wasDirty || hadError) emitState();
  }

  /** Writes the cleanup the preview shows into the file, through the editor so Ctrl+Z undoes it. */
  async function tidy() {
    if (current.kind !== "md" || !current.canWrite) return;
    const { body } = splitFrontmatter(current.text);
    const result = tidyMarkdown(body);
    if (!result.changes.total) {
      status("This note is already tidy.");
      return;
    }
    const summary = describeTidy(result.changes);
    if (!window.confirm(`Tidy “${current.name}”?\n\n${summary}.\n\nThe preview already shows it this way; tidying writes it into the file so Obsidian shows it too. Ctrl+Z undoes it.`)) return;
    if (await replaceBody(body, result.text)) status(`Tidied: ${summary}.`);
  }

  /** Swaps in a new note body through the editor (one Ctrl+Z step), keeping frontmatter and mode. */
  async function replaceBody(oldBody, newBody) {
    const next = current.text.slice(0, current.text.length - oldBody.length) + newBody;
    let editor;
    try {
      editor = await ensureMdEditor();
    } catch (error) {
      status(`The editor couldn't load (${error?.message || error}).`);
      return false;
    }
    editor.replaceAll(next);
    if (mode === "preview") await render(current.text, { keepScroll: true });
    return true;
  }

  /** Local AI regroups paragraphs and bolds short labels and key terms; a second click stops it. */
  async function aiParagraphs() {
    if (aiJob) {
      aiJob.abort();
      return;
    }
    if (current.kind !== "md" || !current.canWrite) return;
    const { canRegroup, pickLocalEngine, regroupParagraphs } = await import("./core/aiParagraphs.js");
    const { getRuntimeConfig } = await import("./core/runtimeConfig.js");
    const target = current;
    const startText = current.text;
    const { body } = splitFrontmatter(startText);
    if (!canRegroup(body)) {
      status("There is no plain text here to format.");
      return;
    }
    const job = new AbortController();
    aiJob = job;
    aiProgress = { step: 0, total: 0, message: "Looking for a local AI model…" };
    emitState();
    try {
      const picked = await pickLocalEngine(getRuntimeConfig(), (p) => {
        aiProgress = { step: 0, total: 0, message: p.message };
        emitState();
      });
      if (!picked.engine) {
        status(picked.error);
        return;
      }
      if (job.signal.aborted) return;
      const ok = window.confirm(
        `Format “${current.name}” with ${picked.label}?\n\nThe AI regroups paragraphs, bolds short labels and key terms, and clears bold that wraps a whole clause. Every word stays as written. Headings, lists, and code stay where they are. It runs on this computer; nothing is sent online.\n\nTo undo afterwards: switch to editing, then Ctrl+Z.`,
      );
      if (!ok) return;
      const result = await regroupParagraphs(body, {
        engine: picked.engine,
        signal: job.signal,
        onProgress: (p) => {
          aiProgress = p;
          emitState();
        },
      });
      if (target !== current || current.text !== startText) {
        status("The note changed while the AI was working, so nothing was applied.");
        return;
      }
      if (!result.changed) {
        status("The AI kept the paragraphs and formatting as they were.");
        return;
      }
      if (!(await replaceBody(body, result.text))) return;
      const parts = [];
      if (result.before !== result.after) parts.push(`Paragraphs regrouped: ${result.before} → ${result.after}.`);
      if (result.bolds) parts.push(`Bolded ${result.bolds} ${result.bolds === 1 ? "phrase" : "phrases"}.`);
      if (result.unwrapped) parts.push(`Cleared ${result.unwrapped} ${result.unwrapped === 1 ? "long bold span" : "long bold spans"}.`);
      if (result.tightened) parts.push(`Cleaned ${result.tightened} ${result.tightened === 1 ? "bold marker" : "bold markers"}.`);
      const left = result.skipped ? ` ${result.skipped} section${result.skipped === 1 ? "" : "s"} kept as they were (the model's answer wasn't usable).` : "";
      const summary = parts.length ? parts.join(" ") : "Updated the formatting.";
      status(`${summary}${left} To undo: switch to editing, then Ctrl+Z.`);
    } catch (error) {
      if (job.signal.aborted || error?.name === "AbortError") status("Stopped. Nothing was changed.");
      else status(`AI format failed: ${error?.message || error}`);
    } finally {
      if (aiJob === job) {
        aiJob = null;
        aiProgress = null;
        emitState();
      }
    }
  }

  async function useDiskVersion() {
    if (!current.path) return;
    const read = await api.readTextFile(current.path).catch(() => null);
    if (!read) return;
    const keep = { mode, scroll: textarea.scrollTop, ratio: screenRatio() };
    adopt({ path: current.path, name: current.name, raw: read.text, mtime: read.mtimeMs || 0, truncated: read.truncated });
    if (keep.mode !== "preview" && current.canWrite) {
      mode = keep.mode;
      applyRootClasses();
      if (mode === "edit") textarea.scrollTop = keep.scroll;
      else mdEditor?.applyScrollRatio(keep.ratio);
      renderedText = null;
      opts.onContentChange?.();
    } else {
      await show();
    }
    emitState();
  }

  // ---------- watching the file ----------

  async function checkDisk() {
    if (checking || saving || conflict || !current.path || !api.noteStat || document.visibilityState === "hidden") return;
    checking = true;
    try {
      const st = await api.noteStat(current.path);
      if (!st || !st.mtimeMs || Math.abs(st.mtimeMs - current.mtime) <= 1 || saving) return;
      if (dirty && !collabSession) {
        showConflict();
        return;
      }
      const read = await api.readTextFile(current.path);
      current.mtime = read.mtimeMs || st.mtimeMs;
      const text = read.text.replace(/\r\n?/g, "\n");
      if (text === current.text) return;
      // Shared notes: fold outside edits (Obsidian / Claude) into Y.Text instead of a conflict bar.
      if (collabSession) {
        collabSession.replaceText(text);
        current.text = collabSession.getText();
        dirty = false;
        if (mode === "preview") await render(current.text, { keepScroll: true });
        else opts.onContentChange?.();
        emitState();
        return;
      }
      current.text = text;
      if (current.kind === "md") mdEditor?.setText(text);
      if (mode === "edit") {
        const { selectionStart, selectionEnd, scrollTop } = textarea;
        textarea.value = text;
        textarea.setSelectionRange(Math.min(selectionStart, text.length), Math.min(selectionEnd, text.length));
        textarea.scrollTop = scrollTop;
      }
      if (mode === "preview") {
        await render(text, { keepScroll: true });
      } else {
        renderedText = null;
        opts.onContentChange?.();
      }
    } catch {
      /* the file may be mid-save; next tick tries again */
    } finally {
      checking = false;
    }
  }

  function startWatch() {
    stopWatch();
    if (current.path && api.noteStat) watchTimer = setInterval(checkDisk, WATCH_MS);
  }

  function stopWatch() {
    clearInterval(watchTimer);
    watchTimer = 0;
  }

  // ---------- links ----------

  function revealHere(subpath) {
    if (subpath) seekFromSubpath(subpath);
    if (isMdLevel(mode) && mdEditor) return revealInEditor(subpath);
    return scrollToSubpath(body, readingSubpath(subpath)) || Boolean(subpath && player);
  }

  async function follow(target, subpath, newWindow) {
    if (!target) {
      if (!revealHere(subpath)) status(`No “${String(subpath || "").replace(/^\^/, "")}” in this note.`);
      return;
    }
    if (!current.path || !api.resolveNoteLink) {
      status("Links to other notes work when the note is opened from a file.");
      return;
    }
    const hit = await api.resolveNoteLink(current.path, target).catch(() => null);
    if (!hit) {
      status(`No note called “${target}” in this vault.`);
      return;
    }
    if (hit.kind === "pdf") {
      const page = Number(/page=(\d+)/.exec(subpath || "")?.[1]) || 0;
      opts.onOpenPdf?.(hit.path, page);
      return;
    }
    if (hit.kind !== "md") {
      status(`“${baseName(hit.path)}” isn't a note or a PDF.`);
      return;
    }
    if (newWindow) {
      if (opts.onOpenInNewWindow) opts.onOpenInNewWindow(hit.path, subpath || "");
      else api.openNoteWindow?.(hit.path, subpath || "");
      return;
    }
    if (hit.path === current.path) revealHere(subpath);
    else {
      if (current.path) opts.onNavigateToNote?.({ fromPath: current.path, toPath: hit.path });
      await open(hit.path, subpath).catch((error) => status(error?.message || String(error)));
    }
  }

  function onClick(event) {
    const link = event.target.closest?.("a");
    if (!link || !body.contains(link)) return;
    event.preventDefault();
    const newWindow = event.ctrlKey || event.metaKey || event.button === 1;
    if (link.dataset.footnote) {
      followFootnote(body, link);
      return;
    }
    if (link.classList.contains("qlWikilink")) {
      follow(link.dataset.wikilink || "", link.dataset.subpath || "", newWindow);
      return;
    }
    const href = link.getAttribute("href") || "";
    if (/^(https?:|mailto:)/i.test(href)) {
      opts.openExternal?.(href);
      return;
    }
    if (!href) return;
    const decode = (s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    };
    if (href.startsWith("#")) {
      follow("", decode(href.slice(1)), false);
      return;
    }
    const [target, sub = ""] = href.split("#");
    follow(target, decode(sub), newWindow);
  }

  body.addEventListener("click", onClick);
  body.addEventListener("auxclick", (event) => {
    if (event.button === 1) onClick(event);
  });
  root.addEventListener("keydown", (event) => {
    if (event.altKey && event.key === "ArrowLeft" && event.target !== textarea && !event.target.closest?.(".cm-editor")) {
      event.preventDefault();
      back();
    }
  });
  textarea.addEventListener("input", () => {
    if (textarea.dataset.fixing !== "1") {
      textarea.dataset.fixing = "1";
      autocorrectInput(textarea);
      delete textarea.dataset.fixing;
    }
    onEdit(textarea.value);
  });
  textarea.addEventListener("keydown", (event) => {
    if (event.key === "Tab" && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey && !textarea.readOnly) {
      event.preventDefault();
      document.execCommand("insertText", false, "\t");
    }
  });
  // A pasted picture goes into the vault's attachment folder (Obsidian's setting) as ![[name.png]].
  editorEl.addEventListener(
    "paste",
    (event) => {
      if (current.kind !== "md" || !current.canWrite || !current.path || !api.writeNoteAttachment) return;
      const file = [...(event.clipboardData?.items || [])].find((it) => it.kind === "file" && it.type.startsWith("image/"))?.getAsFile();
      if (!file) return;
      event.preventDefault();
      event.stopPropagation();
      pasteImage(file).catch((error) => status(String(error?.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, "")));
    },
    true,
  );
  keepMineBtn.addEventListener("click", () => save({ force: true }));
  useDiskBtn.addEventListener("click", () => useDiskVersion());
  // Coming back to the window: pick up a save made in another window without waiting for the poll.
  const onWake = () => {
    if (watchTimer) checkDisk();
  };
  document.addEventListener("visibilitychange", onWake);
  window.addEventListener("focus", onWake);
  applyRootClasses();
  syncOutlineToggle();

  const mdFocused = () => Boolean(isMdLevel(mode) && mdEditor?.hasFocus);

  /** Replace only the part that differs, so the caret and Ctrl+Z history stay useful. */
  function spliceText(next) {
    const prev = current.text;
    let start = 0;
    while (start < prev.length && start < next.length && prev[start] === next[start]) start += 1;
    let endPrev = prev.length;
    let endNext = next.length;
    while (endPrev > start && endNext > start && prev[endPrev - 1] === next[endNext - 1]) {
      endPrev -= 1;
      endNext -= 1;
    }
    if (current.kind === "md" && mdEditor) {
      mdEditor.view.dispatch({ changes: { from: start, to: endPrev, insert: next.slice(start, endNext) }, userEvent: "input.ai" });
    }
    if (mode === "edit") {
      const { selectionStart, selectionEnd, scrollTop } = textarea;
      textarea.value = next;
      textarea.setSelectionRange(Math.min(selectionStart, next.length), Math.min(selectionEnd, next.length));
      textarea.scrollTop = scrollTop;
    }
    if (current.text !== next) onEdit(next);
  }

  /** An AI change to the note while it has unsaved edits: applied here, then saved. */
  async function applyExternalText(text) {
    if (!current.canWrite) throw new Error(current.lock || "This note can't be edited here.");
    const next = String(text ?? "").replace(/\r\n?/g, "\n");
    if (next !== current.text) spliceText(next);
    if (mode === "preview") await render(current.text, { keepScroll: true });
    const res = await save();
    if (!res.ok) throw new Error(`The note couldn't be saved (${res.message || "unknown error"}).`);
    return { ok: true, mtimeMs: current.mtime };
  }

  /** One line under the note's first heading (the recorder's link), then saved. */
  async function insertLineAfterHeading(line) {
    if (!current.canWrite) throw new Error(current.lock || "This note can't be edited here.");
    const next = insertLineAfterHeadingText(current.text, line);
    if (next === current.text) return { ok: true, already: true };
    spliceText(next);
    if (mode === "preview") await render(current.text, { keepScroll: true });
    const res = await save();
    if (!res.ok) throw new Error(`The note couldn't be saved (${res.message || "unknown error"}).`);
    return { ok: true };
  }

  /** Text at the caret (the editor), or at the end of the note (reading view). */
  async function insertAtCursor(text) {
    if (!current.canWrite) {
      status(current.lock || "This note can't be edited here.");
      return false;
    }
    const add = String(text || "");
    if (!add) return false;
    if (current.kind === "md" && isMdLevel(mode) && mdEditor) {
      mdEditor.view.dispatch(mdEditor.view.state.replaceSelection(add));
      mdEditor.focus();
      return true;
    }
    if (mode === "edit") {
      textarea.focus({ preventScroll: true });
      document.execCommand("insertText", false, add);
      return true;
    }
    const base = current.text.replace(/\s+$/, "");
    spliceText(`${base}${base ? "\n\n" : ""}${add.trim()}\n`);
    await render(current.text, { keepScroll: true });
    return true;
  }

  async function pngBytes(blob) {
    if (blob.type === "image/png") return new Uint8Array(await blob.arrayBuffer());
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d").drawImage(bitmap, 0, 0);
    bitmap.close?.();
    const png = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!png) throw new Error("That picture couldn't be converted to PNG.");
    return new Uint8Array(await png.arrayBuffer());
  }

  async function pasteImage(blob) {
    const notePath = current.path;
    const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
    const saved = await api.writeNoteAttachment(notePath, `Pasted image ${stamp}`, await pngBytes(blob));
    if (current.path !== notePath) return;
    await insertAtCursor(saved.embed);
    status(`Saved ${saved.name} next to your notes.`);
  }

  /** Save PNG bytes as this note's attachment and put the embed (plus optional text) at the caret. */
  async function insertImage(bytes, stem, after = "") {
    if (current.kind !== "md" || !current.path || !api.writeNoteAttachment) throw new Error("Open a saved .md note to add pictures to it.");
    if (!current.canWrite) throw new Error(current.lock || "This note can't be edited here.");
    const notePath = current.path;
    const saved = await api.writeNoteAttachment(notePath, stem, bytes);
    if (current.path !== notePath) throw new Error("The note changed before the picture could be added.");
    await insertAtCursor(`${saved.embed}${after ? `\n${after}` : ""}\n`);
    return saved;
  }

  const view = {
    open,
    openText,
    back,
    save,
    setMode,
    tidy,
    aiParagraphs,
    toggleMode,
    toggleTxtFont,
    navigateHeading,
    reload: () => (current.path ? open(current.path, "", { push: false }) : Promise.resolve(false)),
    focus: () => {
      if (isMdLevel(mode) && mdEditor) mdEditor.focus();
      else (mode === "edit" ? textarea : scroller).focus({ preventScroll: true });
    },
    /** The Find provider for what's on screen: the rendered note or the editor. */
    findProvider: () => (mode === "edit" ? textFind : isMdLevel(mode) ? cmFind : domFind),
    /** Text selected in the note, to seed Find. */
    selectedText: () => {
      if (mode === "edit" && document.activeElement === textarea) return textarea.value.slice(textarea.selectionStart, textarea.selectionEnd);
      if (mdFocused()) return mdEditor.selectedText();
      return String(window.getSelection?.() || "");
    },
    get path() {
      return current.path;
    },
    get kind() {
      return current.kind;
    },
    get mode() {
      return mode;
    },
    /** The editing level Ctrl+E goes to for .md. */
    get level() {
      return editLevel;
    },
    get title() {
      return titleOf();
    },
    get canGoBack() {
      return history.length > 0;
    },
    get dirty() {
      return dirty;
    },
    get canWrite() {
      return current.canWrite;
    },
    liveText: () => current.text,
    /** Force personal Live even when no peer is in the room yet. */
    goLive: () => {
      if (!current.path || current.kind !== "md") return Promise.resolve(null);
      return ensureCollab(current.path, current.text, { force: true });
    },
    /** Scroll to `Heading`, `^block` or `L42` in the note as it is (no reload). */
    reveal: (subpath) => revealHere(subpath),
    applyExternalText,
    insertAtCursor,
    insertLineAfterHeading,
    insertImage,
    get editorFocused() {
      return document.activeElement === textarea || mdFocused();
    },
    /** The CodeMirror editor once it has loaded (tests). */
    get mdEditor() {
      return mdEditor;
    },
    invalidateWikilinkNames() {
      mdEditor?.invalidateWikilinkNames?.();
    },
    setInkMode,
    getInkMode: () => inkMode,
    /** True while ink applies: reading a Markdown or text note. */
    inkAvailable: () => mode === "preview" && (current.kind === "md" || current.kind === "txt"),
    destroy() {
      destroyed = true;
      unregisterLive();
      aiJob?.abort();
      token += 1;
      modeToken += 1;
      stopWatch();
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("focus", onWake);
      if (folderBridgeListening) {
        window.removeEventListener("message", onFolderBridgeMessage);
        folderBridgeListening = false;
      }
      void releaseFolderApp();
      dropPlayer();
      hidePlayerDock();
      void dropCollab();
      flushInk();
      dropInkLayoutObserver();
      revokeUrls();
      revokeEditorImages();
      if (currentRaf) cancelAnimationFrame(currentRaf);
      currentRaf = 0;
      clearTimeout(saveTimer);
      clearTimeout(inkSaveTimer);
      domFind.clear();
      textFind.clear();
      cmFind.clear();
      mdEditor?.destroy();
      mdEditor = null;
      opts.host.replaceChildren();
    },
  };
  const unregisterLive = registerLiveNoteView(view);
  return view;
}
