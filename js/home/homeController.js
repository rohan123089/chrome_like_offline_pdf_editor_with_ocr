/**
 * Home browser: one folder at a time from the user's real folders, plus
 * Recent / Drive / Boards places. Owns UI state and rendering; the editor
 * supplies open/sync actions through `hooks` (see initHome in app.js).
 */

import * as model from "./homeModel.js";
import { detectRenames } from "./renameDetect.js";
import {
  el,
  icons,
  iconSpan,
  tintStyle,
  showMenu,
  closeMenu,
  fileCard,
  fileRow,
  folderTile,
  mapCell,
  mapFileTile,
  itemCard,
  skeletonCards,
  notePaperContent,
  showStylePicker,
  showArrangeSheet,
  refreshArrangeSheet,
  statusDots,
  textHitRow,
  showFolderPicker,
  showFilePicker,
} from "./homeView.js";
import {
  listRoots,
  getRoot,
  rootTagId,
  rootForTagId,
  addRoot,
  addRootPath,
  removeRoot,
  scanRoot,
  loadCachedScan,
  readRootFile,
  readRootText,
  preloadFile,
  clearPreloaded,
  canPickFolders,
  canShowInFolder,
  canOpenTerminal,
  openTerminal,
  canOpenWithDefaultApp,
  openWithDefaultApp,
  canOpenInObsidian,
  openInObsidian,
  openExternalUrl,
  showInFolder,
  absPathFor,
  watchRoots,
  startWatching,
  statRootFile,
  FolderPermissionError,
  readNoteImage,
  vaultIndexRawFor,
  openVaultNoteInObsidian,
  canChangeFiles,
  canChangeFolders,
  canMakeFolders,
  makeRootFolder,
  canRenameEntries,
  renameRootEntry,
  duplicateRootEntry,
  relinkAfterRename,
  relinkMoves,
  canMoveBetween,
  moveRootEntries,
  deleteRootEntries,
  rootEntryInfo,
  writeNewRootFile,
  listFolderRoots,
  listWorkspaceRoots,
} from "./folderSources.js";
import { buildVaultIndex, resolveInIndex } from "../core/vaultLinks.js";
import { studyFileName } from "../core/studyDeck.js";
import { quickStudyCounts } from "../studyStore.js";
import { thumbKey, peekThumb, requestThumb, cancelThumb, peekNoteMeta, requestNoteMeta, preloadThumbMemo, renameThumbKeys, dropThumbKeys } from "./thumbnails.js";
import { reconcileChildren, keyed, carryThumbnail } from "./reconcile.js";
import { createQuickLook } from "./quickLook.js";
import { createQuickOpen } from "./quickOpen.js";
import { loadStats, getStats, onStatsChange, noteFingerprint, localFingerprints, allStats, updateStats, movedRel, renameStatsKeys, dropStatsKeys } from "./fileStats.js";
import { configureTextIndex, syncRootText, searchText, scannedDocs, ocrDocuments, onTextIndexChange, textIndexProgress, renameTextKeys, dropTextKeys, documentPages, probeOcrHub, ocrHubReachable } from "./textIndex.js";
import { createQuestionMaker } from "./questionMaker.js";
import { notePages } from "../core/questionSet.js";
import { ocrAvailable } from "../ocr.js";
import { isHomeAskMode, setHomeAskMode, runHomeAsk, citationActions } from "./homeAsk.js";
import { readSourceTag } from "../core/driveSourceTag.js";
import { canUseBundles, exportNoteBundle, importNoteBundle } from "./bundleActions.js";
import { canSendToDevice, canSendToNook, canSendToTablet, isSendableToNookName, sendFileToNook, sendFileToTablet } from "./nookActions.js";
import { openEpubPreview } from "./epubPreview.js";
import { pickCaptureRoot } from "../capture/captureFormat.js";
import { openQuickCapture } from "../capture/quickCapture.js";
import { closeInboxScreen, openInboxScreen } from "../inbox/inboxScreen.js";
import { closeClipboardScreen, openClipboardScreen } from "../clipboard/clipboardScreen.js";
import { getRuntimeConfig } from "../core/runtimeConfig.js";
import { closeOnlineScreen, confirmBox, menu as onlineMenu, nameBox, online, onlineEvent, openOnlineScreen } from "../online/onlineScreen.js";
import { setVaultFilesProvider } from "../capture/vaultFiles.js";
import { activeTool, closeActiveTool, onToolChange, openTool, registerTool } from "../ui/tools.js";
import {
  countNewInboxCaptures,
  inboxCaptureFiles,
  markInboxLooked,
  readInboxLookAt,
} from "../capture/inboxSeen.js";
import {
  canUseWorkspaces,
  createWorkspace as createWorkspaceOnDisk,
  addFileToWorkspace,
  addNoteWithLinksToWorkspace,
  applyWorkspaceMoves,
  removeWorkspacePaths,
  adoptWorkspaceFiles,
  pickLinkedDepth,
} from "./workspaceActions.js";
import {
  canUseSyncKit,
  canUseLocalPack,
  shareWorkspace,
  joinWorkspaceInvite,
  exportWorkspacePack,
  importWorkspacePack,
} from "./shareActions.js";
import {
  blankNoteText,
  listNoteTemplates,
  mergeVaultTemplates,
  noteFilenameStem,
  parseTemplateFile,
  planNoteText,
  templateBody,
} from "./newNote.js";
import {
  spaceMdRel,
  viewAbsRel,
  parseSpaceMd,
  buildSpaceMd,
  patchSpaceMd,
  clearSpaceView,
  fingerprintEntry,
  isSpaceSuggestDismissed,
} from "./spaceApps.js";

const UI_KEY = "chromeLikePdf.home.ui";
const STYLES_KEY = "chromeLikePdf.home.folderStyles";
/** Folder → start file (HTML app, etc.): localStorage map "rootId:folderRel" → file rel. */
const OPEN_AS_KEY = "chromeLikePdf.home.folderOpenAs";
const DRIVE_CAP_BYTES = 5 * 1024 ** 3;
const DRIVE_MAX_AGE_DAYS = 60;
const AUTO_EVICT_KEY = "chromeLikePdf.home.driveAutoEvictAt";
const AUTO_EVICT_EVERY_MS = 86_400_000;

/** Chosen folder colors / emoji, keyed "rootId:rel" (rel "" is the pinned folder itself). */
function loadStyles() {
  try {
    const raw = JSON.parse(localStorage.getItem(STYLES_KEY) || "{}");
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

function loadOpenAs() {
  try {
    const raw = JSON.parse(localStorage.getItem(OPEN_AS_KEY) || "{}");
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}
const RESCAN_MIN_MS = 15000;
const WIDE_MIN = 1100;
const MEDIUM_MIN = 700;
const PRELOAD_DELAY_MS = 150;
const JUMP_RESET_MS = 800;
const DRAG_TYPE = "application/x-pdf-editor-home-file";
const NAV_ITEM_SEL = ".homeJump[data-rel], .homeJump[data-recent], .homeFolder[data-rel], .homeMapFolder[data-rel], .homeMapFile[data-rel], .homeCard[data-rel], .homeRow[data-rel], .homeHit[data-rel], .homeItemCard, .homeContinue";
/** Seconds of Tesseract per scanned page, for the "this will take about…" estimate. */
const OCR_SECONDS_PER_PAGE = 4;
const FILE_ITEM_SEL = ".homeCard[data-rel], .homeRow[data-rel], .homeMapFile[data-rel]";
const MAP_BOX_W = 1000;
const MAP_BOX_H = 640;

function loadUi() {
  try {
    const raw = JSON.parse(localStorage.getItem(UI_KEY) || "{}");
    return {
      place: typeof raw.place === "string" ? raw.place : "",
      locations: raw.locations && typeof raw.locations === "object" ? raw.locations : {},
      views: raw.views && typeof raw.views === "object" ? raw.views : {},
      sort: raw.sort === "time" ? "time" : "az",
      deep: Boolean(raw.deep),
      mapMetric: raw.mapMetric === "recency" ? "recency" : "size",
      // The PDF / Notes / Other filter is per session: Home always opens showing everything.
      kind: "all",
    };
  } catch {
    return { place: "", locations: {}, views: {}, sort: "az", deep: false, mapMetric: "size", kind: "all" };
  }
}

function inTextField(target) {
  return Boolean(target?.closest?.("input, textarea, select, [contenteditable]:not([contenteditable=false])"));
}

/**
 * @param {{
 *   openLocalFile: (root: object, file: object) => Promise<void>,
 *   openRecent: (item: object) => Promise<void>,
 *   openDriveDoc: (doc: object) => Promise<void>,
 *   openDriveBoard: (board: object) => Promise<void>,
 *   continueEditing: () => Promise<void>,
 *   canContinue: () => ({ title: string, kind: "pdf"|"board" }|null),
 *   newBoard: () => void,
 *   openFilePicker: () => void,
 *   openAccount: () => void,
 *   listRecent: () => object[],
 *   getDriveState: () => { connected: boolean, available: boolean, docs: object[], boards: object[], statusText: string, email?: string },
 *   refreshDrive: () => Promise<unknown>,
 *   handleError: (error: unknown, message: string) => void,
 *   status: (message: string) => void,
 *   addToBoard: (root: object, file: object) => Promise<unknown>,
 *   isModalOpen: () => boolean,
 *   beforeFileOps?: (paths: string[]) => Promise<void>,
 *   fileMoved?: (move: { fromPath: string, toPath: string, isDir: boolean, toRoot: object, toRel: string, handle?: object }) => void,
 *   fileDeleted?: (gone: { path: string, isDir: boolean }) => void,
 *   onVaultFilesChanged?: () => void,
 * }} hooks
 *   `beforeFileOps` saves open documents under those paths before Home moves or deletes them.
 *   `onVaultFilesChanged` fires after a scan/remerge so note `[[` autocomplete can drop its name cache.
 */
export function initHome(hooks) {
  const $ = (id) => document.getElementById(id);
  const rootEl = $("homeBrowser");
  if (!rootEl) return null;
  const placesList = $("homePlacesList");
  const addFolderBtn = $("homeAddFolderBtn");
  const titleEl = $("homeTitle");
  const searchEl = $("homeSearch");
  const askToggle = $("homeAskToggle");
  const pathRow = $("homePathRow");
  const pathBar = $("homePathBar");
  const upBtn = $("homeUpBtn");
  const toolsEl = $("homeViewTools");
  const content = $("homeContent");
  const scrubber = $("homeScrubber");
  const preview = $("homePreview");
  const subtitleEl = $("homeSubtitle");
  const statusLine = $("homeStatus");
  const newBtn = $("homeNewBtn");
  const placesToggle = $("homePlacesToggle");

  const ui = loadUi();
  /** @type {Map<string, { tree: object|null, index: Map|null, scannedAt: number, truncated: boolean, scanning: Promise|null, error: unknown }>} */
  const trees = new Map();
  /** thumbKey → { root, file } for cards currently on screen */
  const thumbTargets = new Map();
  let selectedRel = null;
  /** Extra files picked with Ctrl/Shift-click; `selectedRel` (the previewed one) counts as picked too. */
  const picked = new Set();
  let pickAnchor = null;
  let modifierPress = false;
  /** What's being dragged out of Home: { rootId, rels, dirs } */
  let dragging = null;
  let fileOpBusy = false;
  let query = "";
  let layout = "wide";
  let visible = false;
  let lastContentKey = "";
  let renderedGroups = [];
  let searchTimer = 0;
  let preloadTimer = 0;
  let jumpBuffer = "";
  let jumpAt = 0;
  /** rootId → { scannedAt, files } flat file list for wikilink lookups */
  const flatFiles = new Map();
  const styles = loadStyles();
  const openAsMap = loadOpenAs();
  /** Drive docs last merged into the trees, and what they became: rootId → copies, plus docs with no pinned folder here. */
  let mergedDocs = null;
  let mergedRemoteRoots = null;
  let mergedRootsSig = "";
  let driveCopies = new Map();
  let otherDriveDocs = [];
  let statsRenderTimer = 0;
  /** Last "Inside files" search for folder search, reused across re-renders. */
  let textHits = { key: "", data: null };
  let textSearchToken = 0;
  let textSectionCtx = null;
  let indexUiTimer = 0;
  let indexedDocs = 0;
  /** Running "make scanned PDFs searchable" job: { rootId, cancelled, text } */
  let batchOcr = null;
  /** Times the file area was actually rebuilt (tests count these). */
  let contentRenders = 0;
  let scanCount = 0;
  let lastContentSig = "";
  let statsRev = 0;
  let styleRev = 0;
  /** Coalesce localStorage writes so folder clicks aren't blocked on stringify. */
  let saveUiTimer = 0;
  /** Cancels a pending rAF content paint when the user clicks another folder quickly. */
  let navToken = 0;
  let askBusy = false;
  let askController = null;
  /** @type {{ question: string, answer: string, citations: object[], meta: string, found: boolean }|null} */
  let askCard = null;

  /* ---------- folder colors ---------- */

  function styleFor(rootId, rel) {
    return styles[`${rootId}:${rel || ""}`] || null;
  }

  function setStyle(rootId, rel, style) {
    const key = `${rootId}:${rel || ""}`;
    const clean = {};
    if (Number.isFinite(style?.hue)) clean.hue = style.hue;
    if (style?.emoji) clean.emoji = style.emoji;
    if (Object.keys(clean).length) styles[key] = clean;
    else delete styles[key];
    try {
      localStorage.setItem(STYLES_KEY, JSON.stringify(styles));
    } catch {
      /* best-effort */
    }
    styleRev += 1;
    render();
  }

  function pickStyle(anchor, root, rel) {
    const name = rel ? model.baseName(rel) : root.name;
    showStylePicker(anchor, { name, style: styleFor(root.id, rel), onPick: (style) => setStyle(root.id, rel, style) });
  }

  /* ---------- folder → space.md / start file (open HTML app instead of browsing) ---------- */

  function openAsFor(rootId, folderRel) {
    const rel = openAsMap[`${rootId}:${folderRel || ""}`];
    return typeof rel === "string" && rel ? rel : "";
  }

  function setOpenAs(rootId, folderRel, fileRel) {
    const key = `${rootId}:${folderRel || ""}`;
    if (fileRel) openAsMap[key] = fileRel;
    else delete openAsMap[key];
    try {
      localStorage.setItem(OPEN_AS_KEY, JSON.stringify(openAsMap));
    } catch {
      /* best-effort */
    }
  }

  function filesForOpenAsPicker(root, folderRel) {
    const prefix = folderRel ? `${folderRel}/` : "";
    return allFilesOf(root)
      .filter((f) => !f.cloud && (!prefix || f.rel.startsWith(prefix) || f.rel === folderRel))
      .map((f) => ({
        rel: f.rel,
        name: f.name,
        path: f.rel,
        sub: model.parentRel(f.rel) === (folderRel || "") ? "" : model.parentRel(f.rel).replace(prefix, "") || "",
      }));
  }

  function htmlFilesForPicker(root, folderRel) {
    const all = filesForOpenAsPicker(root, folderRel);
    const html = all.filter((f) => model.isHtmlName(f.name));
    return html.length ? html : all;
  }

  async function readSpaceView(root, folderRel) {
    const rel = spaceMdRel(folderRel);
    try {
      const { text } = await readRootText(root, rel, { maxBytes: 64 * 1024 });
      const parsed = parseSpaceMd(text);
      if (!parsed?.view) return { rel, text, viewRel: "" };
      return { rel, text, viewRel: viewAbsRel(folderRel, parsed.view) };
    } catch {
      return { rel, text: "", viewRel: "" };
    }
  }

  async function writeSpaceView(root, folderRel, fileRel) {
    const spaceRel = spaceMdRel(folderRel);
    const view = folderRel && fileRel.startsWith(`${folderRel}/`) ? fileRel.slice(folderRel.length + 1) : fileRel;
    let existing = "";
    try {
      existing = (await readRootText(root, spaceRel, { maxBytes: 64 * 1024 })).text;
    } catch {
      existing = "";
    }
    const next = existing ? patchSpaceMd(existing, view) : buildSpaceMd(view);
    if (existing) {
      const abs = absPathFor(root, spaceRel);
      if (window.electronAPI?.writeTextFile) await window.electronAPI.writeTextFile(abs, next, null);
      else throw new Error("Saving space.md needs the desktop app.");
    } else {
      await writeNewRootFile(root, spaceRel, new TextEncoder().encode(next));
    }
    setOpenAs(root.id, folderRel, fileRel);
    await ensureTree(root, { force: true }).catch(() => {});
  }

  async function clearSpaceApp(root, folderRel) {
    const spaceRel = spaceMdRel(folderRel);
    let existing = "";
    try {
      existing = (await readRootText(root, spaceRel, { maxBytes: 64 * 1024 })).text;
    } catch {
      existing = "";
    }
    if (existing) {
      const next = clearSpaceView(existing);
      const abs = absPathFor(root, spaceRel);
      if (next) {
        if (window.electronAPI?.writeTextFile) await window.electronAPI.writeTextFile(abs, next, null);
      } else if (window.electronAPI?.writeTextFile) {
        // Leave an empty-ish space.md removed by writing a stub clear — delete via home if available.
        await window.electronAPI.writeTextFile(abs, "---\ntype: space\n---\n", null);
      }
    }
    setOpenAs(root.id, folderRel, "");
  }

  /** Remember which folder should Browse on HTML Back (space auto-open). */
  function markHtmlBrowseBack(root, folderRel) {
    try {
      sessionStorage.setItem(
        "chromeLikePdf.htmlBrowseBack",
        JSON.stringify({ rootId: root.id, folderRel: folderRel || "", at: Date.now() }),
      );
    } catch {
      /* best-effort */
    }
  }

  async function pickOpenAsFile(root, folderRel, { makeApp = true } = {}) {
    await ensureTree(root).catch(() => {});
    const files = htmlFilesForPicker(root, folderRel);
    if (!files.length) {
      hooks.status("No files in this folder to open with.");
      return;
    }
    const folderName = folderRel ? model.baseName(folderRel) : root.name;
    const space = await readSpaceView(root, folderRel);
    const pick = await showFilePicker({
      title: makeApp ? `Make “${folderName}” an app…` : `Open “${folderName}” with…`,
      files,
      placeholder: "Type to find a file (HTML apps first)…",
      actionLabel: makeApp ? "Use as app" : "Use this file",
      startRel: space.viewRel || openAsFor(root.id, folderRel),
    });
    if (!pick) return;
    try {
      if (makeApp && root.kind === "electron") await writeSpaceView(root, folderRel, pick.rel);
      else setOpenAs(root.id, folderRel, pick.rel);
      hooks.status(
        `“${folderName}” opens “${pick.name}” instead of the file list. Right-click → Browse folder to see files.`,
      );
      openLocal(root, findFile(trees.get(root.id), pick.rel) || { name: pick.name, rel: pick.rel });
      markHtmlBrowseBack(root, folderRel);
    } catch (error) {
      hooks.handleError(error, "Couldn't save space.md for that folder.");
    }
  }

  function maybeSuggestSpace(root, folderRel) {
    if (isSpaceSuggestDismissed(root.id, folderRel)) return;
    const hit = fingerprintEntry(folderRel, allFilesOf(root).filter((f) => !f.cloud));
    if (!hit) return;
    const name = model.baseName(hit);
    hooks.status(`Make “${folderRel ? model.baseName(folderRel) : root.name}” an app with ${name}? Right-click → Make this an app…`);
  }

  function canPinSubfolder(root) {
    return root?.kind === "electron" && Boolean(root.path) && canPickFolders();
  }

  /** Pin a folder from inside a pinned one: it gets its own sidebar entry and opens as an app when it has a space.md. */
  function pinSubfolder(root, rel) {
    try {
      const pinned = addRootPath(absPathFor(root, rel));
      startWatching(pinned);
      hooks.status(`Pinned “${pinned.name}”.`);
      goPlace(`root:${pinned.id}`);
    } catch (error) {
      hooks.handleError(error, "Couldn't pin that folder.");
    }
  }

  /** Enter a folder: space.md → localStorage start file → file list (+ optional suggest). */
  function openFolder(rel, { browse = false } = {}) {
    const root = currentRoot();
    if (!root) return;
    const folderRel = rel || "";
    if (browse) {
      navigate(folderRel);
      return;
    }
    void (async () => {
      // Fast path: space.md / start-file → open the HTML without waiting on a full tree scan.
      const cachedStart = openAsFor(root.id, folderRel);
      const spacePromise = readSpaceView(root, folderRel);
      const space = await spacePromise;
      if (currentRootId() !== root.id) return;
      let startRel = space.viewRel || cachedStart;
      if (space.rel && space.text && !space.viewRel) {
        await ensureTree(root).catch(() => {});
        hooks.status(`space.md has no view — showing the folder.`);
        navigate(folderRel);
        maybeSuggestSpace(root, folderRel);
        return;
      }
      if (startRel) {
        if (space.viewRel) setOpenAs(root.id, folderRel, space.viewRel);
        markHtmlBrowseBack(root, folderRel);
        const known = findFile(trees.get(root.id), startRel);
        openLocal(root, known || { name: model.baseName(startRel), rel: startRel });
        void ensureTree(root).catch(() => {});
        return;
      }
      await ensureTree(root).catch(() => {});
      if (currentRootId() !== root.id) return;
      navigate(folderRel);
      maybeSuggestSpace(root, folderRel);
    })();
  }

  /* ---------- stats ---------- */

  function statsOf(root, file) {
    return file?.cloud ? null : getStats(root.id, file.rel, file);
  }

  /* ---------- Drive copies merged into the trees ---------- */

  /** Drive tag root id → canonical id, from roots.json aliases (a folder linked after it had uploads). */
  function tagAliases(remoteRoots) {
    const map = new Map();
    for (const r of remoteRoots || []) for (const alias of r.aliases || []) map.set(alias, r.id);
    return map;
  }

  /** Re-sort Drive docs by pinned folder when the listing changed; true when it did. */
  function syncDriveCopies() {
    const drive = hooks.getDriveState();
    const docs = drive.docs || [];
    const rootsSig = listRoots()
      .map((r) => `${r.id}:${r.linkId || ""}`)
      .join("|");
    if (docs === mergedDocs && drive.remoteRoots === mergedRemoteRoots && rootsSig === mergedRootsSig) return false;
    mergedDocs = docs;
    mergedRemoteRoots = drive.remoteRoots;
    mergedRootsSig = rootsSig;
    const aliases = tagAliases(drive.remoteRoots);
    const byRoot = new Map();
    const other = [];
    for (const doc of docs) {
      const tag = readSourceTag(doc.appProperties);
      const root = tag && (rootForTagId(aliases.get(tag.rootId) || tag.rootId) || rootForTagId(tag.rootId));
      if (!root) {
        other.push({ doc, tag });
        continue;
      }
      if (!byRoot.has(root.id)) byRoot.set(root.id, []);
      byRoot.get(root.id).push({
        rel: tag.rel,
        size: Number(doc.size) || 0,
        mtime: Date.parse(doc.modifiedTime || "") || 0,
        fingerprint: doc.appProperties?.fingerprint || "",
        doc,
      });
    }
    driveCopies = byRoot;
    otherDriveDocs = other;
    for (const [rootId, entry] of trees) {
      const root = getRoot(rootId);
      if (root && entry.base) remerge(root, entry);
    }
    if (docs.length) setTimeout(() => maybeAutoEvict(), 0);
    return true;
  }

  function remerge(root, entry) {
    const merged = model.mergeDriveCopies(entry.base, driveCopies.get(root.id) || [], { localFps: localFingerprints() });
    entry.tree = merged.tree;
    entry.index = model.indexTree(entry.tree);
    entry.cloudCount = merged.cloudCount;
    entry.rev = (entry.rev || 0) + 1;
    flatFiles.delete(root.id);
    try {
      hooks.onVaultFilesChanged?.();
    } catch {
      /* host cache invalidation is best-effort */
    }
  }

  /** Cheap fingerprint of what a scan found (names, sizes, dates), to skip no-op re-renders. */
  function treeStamp(node) {
    if (!node) return "";
    let h = 0;
    const mix = (s) => {
      for (let i = 0; i < s.length; i += 1) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
    };
    (function walk(n) {
      mix(`d${n.rel || ""}`);
      for (const f of n.files || []) mix(`${f.rel}|${f.size}|${f.mtime}`);
      for (const d of n.dirs || []) walk(d);
    })(node);
    return String(h);
  }

  function countsOf(node) {
    return model.kindCounts(node, ui.kind);
  }

  function countOf(node) {
    const c = countsOf(node);
    return c.pdfCount + c.mdCount + (c.otherCount || 0);
  }

  function countText(node) {
    const c = countsOf(node);
    return model.countLabel(c.pdfCount, c.mdCount, c.otherCount || 0);
  }

  function saveUi() {
    clearTimeout(saveUiTimer);
    saveUiTimer = 0;
    try {
      localStorage.setItem(UI_KEY, JSON.stringify(ui));
    } catch {
      /* quota: UI prefs are best-effort */
    }
  }

  /** Folder clicks fire this a lot — write after paint so nav stays snappy. */
  function scheduleSaveUi() {
    clearTimeout(saveUiTimer);
    saveUiTimer = setTimeout(() => {
      saveUiTimer = 0;
      saveUi();
    }, 280);
  }

  function currentRootId() {
    return ui.place.startsWith("root:") ? ui.place.slice(5) : null;
  }

  function currentRoot() {
    const id = currentRootId();
    return id ? getRoot(id) : null;
  }

  function validatePlace() {
    const roots = listRoots();
    const id = currentRootId();
    if (id && roots.some((r) => r.id === id)) return;
    if (["recent", "drive", "boards"].includes(ui.place)) return;
    ui.place = roots.length ? `root:${roots[0].id}` : "recent";
  }

  function currentLocation(root) {
    const entry = trees.get(root.id);
    const remembered = ui.locations[root.id] || "";
    if (!entry?.index) return remembered;
    return model.resolveLocation(entry.index, remembered);
  }

  /* ---------- scanning ---------- */

  /* Renames and moves made outside Kula: offer to fix the links that used the old places. */
  const selfMoved = new Map();
  function selfMovedRels(rootId) {
    if (!selfMoved.has(rootId)) selfMoved.set(rootId, new Set());
    return selfMoved.get(rootId);
  }
  const outsideMoves = [];
  let outsideTimer = 0;
  function noticeOutsideRenames(root, before, after) {
    const ignore = selfMovedRels(root.id);
    const pairs = detectRenames(before, after, { ignore });
    // Folders whose files Kula moved itself: forget them once the scan has seen the result.
    for (const f of after) ignore.delete(String(f.rel).toLowerCase());
    if (!pairs.length) return;
    for (const p of pairs) {
      const oldPath = absPathFor(root, p.fromRel);
      const newPath = absPathFor(root, p.toRel);
      if (oldPath && newPath) outsideMoves.push({ oldPath, newPath });
    }
    clearTimeout(outsideTimer);
    // Wait for a burst (a whole folder synced or moved) to settle, then ask once.
    outsideTimer = setTimeout(() => {
      const moves = outsideMoves.splice(0);
      if (moves.length) void offerRelinkMoves(moves, { tool: "outside_rename_relink", outside: true });
    }, 1500);
  }

  function applyScan(root, entry, record) {
    entry.base = model.prepareTree(record.tree, { kinds: ["pdf", "md", "other"] });
    entry.baseIndex = model.indexTree(entry.base);
    entry.scannedAt = record.scannedAt || Date.now();
    entry.truncated = Boolean(record.truncated);
    remerge(root, entry);
    // Text indexing walks every file; run it after the page has painted, not in the same tick.
    setTimeout(() => {
      if (trees.get(root.id) === entry) syncRootText(root, allFilesOf(root)).catch(() => {});
    }, 250);
  }

  async function loadCache(root) {
    let entry = trees.get(root.id);
    if (entry) return entry;
    entry = { base: null, baseIndex: null, tree: null, index: null, cloudCount: 0, scannedAt: 0, truncated: false, scanning: null, error: null };
    trees.set(root.id, entry);
    const cached = await loadCachedScan(root.id);
    if (cached?.tree && !entry.tree) applyScan(root, entry, cached);
    return entry;
  }

  async function ensureTree(root, { force = false, interactive = false } = {}) {
    const entry = await loadCache(root);
    if (entry.scanning) return entry.scanning;
    const fresh = entry.tree && Date.now() - entry.scannedAt < RESCAN_MIN_MS;
    if (fresh && !force && !(entry.error && interactive)) return undefined;
    const before = `${treeStamp(entry.base)}|${entry.error ? String(entry.error?.message || entry.error) : ""}`;
    scanCount += 1;
    // What the folder looked like before this scan, to notice renames made outside Kula.
    const previous = root.kind === "electron" && entry.base ? model.collectDeep(entry.base) : null;
    entry.scanning = (async () => {
      try {
        const record = await scanRoot(root, { interactive });
        // Let the page paint and handle input before the big tree processing starts.
        await new Promise((resolve) => setTimeout(resolve, 0));
        applyScan(root, entry, record);
        if (previous) noticeOutsideRenames(root, previous, model.collectDeep(entry.base));
        entry.error = null;
        clearPreloaded(root.id);
      } catch (error) {
        entry.error = error;
      } finally {
        entry.scanning = null;
        const after = `${treeStamp(entry.base)}|${entry.error ? String(entry.error?.message || entry.error) : ""}`;
        if (after !== before) {
          if (currentRootId() === root.id) renderMain();
          renderPlaces();
        } else if (currentRootId() === root.id && visible) {
          renderHeader();
          renderStatus();
        }
        if (currentRootId() === root.id && visible && !entry.error) {
          hooks.status(`Updated “${root.name}”.`);
        }
      }
    })();
    if (currentRootId() === root.id) {
      hooks.status(`Updating “${root.name}”…`);
      if (visible) renderHeader();
      renderStatus();
    }
    return entry.scanning;
  }

  /**
   * Files whose contents changed (size/date) without anything being added or removed: update
   * them in the tree and redraw just their cards. Falls back to a rescan when a file is new or
   * gone. `updates`: [{ rel, size, mtime }] — size/mtime omitted = look them up.
   */
  async function patchFiles(root, updates) {
    const entry = trees.get(root.id);
    if (!entry?.base || !entry.baseIndex) return;
    const changed = [];
    for (const u of updates) {
      const folder = entry.baseIndex.get(model.parentRel(u.rel));
      const file = folder?.files.find((f) => f.rel === u.rel);
      const info = u.size != null && u.mtime != null ? u : await statRootFile(root, u.rel);
      if (!file || !info) {
        ensureTree(root, { force: true });
        return;
      }
      if (file.size === info.size && file.mtime === info.mtime) continue;
      file.size = info.size;
      file.mtime = info.mtime;
      changed.push(u.rel);
    }
    if (!changed.length) return;
    remerge(root, entry);
    if (visible && currentRootId() === root.id) refreshFileItems(root, changed);
  }

  /** Redraw the cards/rows of these files in place (their thumbnail stays until the new one is ready). */
  function refreshFileItems(root, rels) {
    const entry = trees.get(root.id);
    for (const rel of rels) {
      const file = findFile(entry, rel);
      const old = fileNodeFor(rel);
      if (!file || !old) continue;
      const oldKey = old.querySelector(".homeThumb[data-key]")?.dataset.key || "";
      const target = thumbTargets.get(oldKey);
      const showFolder = Boolean(target?.showFolder);
      const placed = { ...file, dirRel: target?.file?.dirRel || "" };
      const key = thumbKey(root.id, placed);
      const opts = {
        thumbKey: key,
        thumb: peekThumb(key),
        noteMeta: model.isNoteName(file.name) ? peekNoteMeta(key) : null,
        selected: isSelected(rel),
        showFolder,
        tintName: null,
        stats: statsOf(root, file),
      };
      const next = keyed(old.classList.contains("homeRow") ? fileRow(placed, opts) : fileCard(placed, opts), old.dataset.rkey || `file:${root.id}|${rel}`);
      const badge = old.querySelector(".homeStudyBadge");
      if (badge) next.querySelector(".homeCardMeta, .homeRowNameLine")?.append(" ", badge);
      carryThumbnail(old, next);
      const hadFocus = old.contains(document.activeElement);
      old.replaceWith(next);
      if (hadFocus) next.focus({ preventScroll: true });
      thumbTargets.delete(oldKey);
      thumbTargets.set(key, { root, file: placed, showFolder });
      const box = next.querySelector(".homeThumb[data-key]:not(.loaded):not(.noimg)");
      if (box && thumbObserver) thumbObserver.observe(box);
    }
    if (selectedRel && rels.includes(selectedRel)) renderPreview();
  }

  /* ---------- thumbnails ---------- */

  /** Swap a thumbnail in once it's decoded; fade only when the card had no picture yet. */
  function showThumbImage(box, url) {
    const img = el("img", { src: url, alt: "", draggable: "false" });
    const swap = () => {
      if (!box.isConnected && !box.parentNode) return;
      const hadPicture = Boolean(box.querySelector("img"));
      if (!hadPicture) img.classList.add("fadeIn");
      box.replaceChildren(img);
      delete box.dataset.staleImg;
      box.classList.add("loaded");
    };
    if (typeof img.decode === "function") img.decode().then(swap, swap);
    else swap();
  }

  function applyThumb(key, thumb) {
    const target = thumbTargets.get(key);
    for (const box of rootEl.querySelectorAll(`.homeThumb[data-key="${CSS.escape(key)}"]`)) {
      delete box.dataset.loading;
      if (!thumb) continue;
      if (thumb.url) {
        box.classList.add("loaded");
        showThumbImage(box, thumb.url);
      } else {
        box.replaceChildren(iconSpan("doc", "homeThumbIco"));
        delete box.dataset.staleImg;
        box.classList.add("noimg");
      }
      const card = box.closest(".homeCard");
      const meta = card?.querySelector(".homeCardMeta");
      if (meta && target && thumb.pages) {
        const pagesText = `${thumb.pages} page${thumb.pages === 1 ? "" : "s"}`;
        if (!meta.textContent.includes(pagesText)) {
          meta.textContent = [target.showFolder && target.file.dirRel ? target.file.dirRel.split("/").join(" / ") : "", pagesText, model.formatWhen(target.file.mtime), model.formatFileSize(target.file.size)].filter(Boolean).join(" · ");
        }
      }
      const rowPages = box.closest(".homeRow")?.querySelector(".homeRowPages");
      if (rowPages && thumb.pages) rowPages.textContent = `${thumb.pages} p`;
    }
    if (thumb?.pages && preview.dataset.key === key) {
      const pagesEl = preview.querySelector("[data-pages]");
      if (pagesEl) pagesEl.textContent = `${thumb.pages} page${thumb.pages === 1 ? "" : "s"}`;
    }
  }

  function applyNote(key, meta) {
    for (const box of rootEl.querySelectorAll(`.homeThumb[data-key="${CSS.escape(key)}"]`)) {
      delete box.dataset.loading;
      if (!meta) {
        box.classList.add("noimg");
        continue;
      }
      box.replaceChildren(...notePaperContent(meta).filter(Boolean));
      box.classList.add("loaded");
      const name = box.closest(".homeCard")?.querySelector(".homeCardName");
      if (name) name.textContent = meta.title;
    }
    for (const row of content.querySelectorAll(`.homeNoteRow[data-rel]`)) {
      const target = thumbTargets.get(key);
      if (target && row.dataset.rel === target.file.rel && meta) row.querySelector(".homeRowName").textContent = meta.title;
    }
  }

  function loadNoteMeta(root, file, key) {
    return requestNoteMeta(
      key,
      (maxBytes) => readRootText(root, file.rel, { maxBytes }),
      (text) => model.parseMarkdownMeta(text, file.name),
    );
  }

  function loadThumb(key) {
    const target = thumbTargets.get(key);
    if (!target || target.file.cloud || model.isOtherName(target.file.name)) return;
    if (model.isNoteName(target.file.name)) {
      loadNoteMeta(target.root, target.file, key).then((meta) => applyNote(key, meta));
      return;
    }
    const { root, file } = target;
    requestThumb(key, () => readRootFile(root, file.rel), { size: file.size }).then((thumb) => {
      if (thumb?.fp) noteFingerprint(root.id, file.rel, thumb.fp, { size: file.size, pageCount: thumb.pages });
      applyThumb(key, thumb);
    });
  }

  const thumbObserver = typeof IntersectionObserver === "function"
    ? new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            const box = entry.target;
            const key = box.dataset.key;
            if (!key || box.classList.contains("loaded") || box.classList.contains("noimg")) continue;
            if (entry.isIntersecting) {
              if (box.dataset.loading) continue;
              box.dataset.loading = "1";
              loadThumb(key);
            } else if (box.dataset.loading) {
              delete box.dataset.loading;
              cancelThumb(key);
            }
          }
        },
        { root: content, rootMargin: "600px 0px" },
      )
    : null;

  const studyCounts = new Map();

  /** "Study 5/12" on a PDF whose "- Study.md" sits next to it (counts come from the note's frontmatter). */
  function addStudyBadge(item, root, study) {
    const host = item.querySelector(".homeCardMeta, .homeRowNameLine");
    if (!host) return;
    const badge = el("span", { class: "homeStudyBadge", text: "Study", title: study.name });
    host.append(" ", badge);
    const key = `${root.id}:${study.rel}:${study.mtime || 0}`;
    const show = (counts) => {
      if (counts) badge.textContent = `Study ${counts.mastered}/${counts.total}`;
      if (counts) badge.title = `${counts.mastered} of ${counts.total} questions mastered · ${study.name}`;
    };
    if (studyCounts.has(key)) return show(studyCounts.get(key));
    readRootText(root, study.rel, { maxBytes: 2048 })
      .then((r) => {
        const counts = quickStudyCounts(r.text);
        studyCounts.set(key, counts);
        show(counts);
      })
      .catch(() => {});
  }

  function observeThumbs() {
    if (!thumbObserver) return;
    // Don't disconnect: detached nodes drop out of the observer; re-observing is cheap.
    for (const box of content.querySelectorAll(".homeThumb[data-key]:not(.loaded):not(.noimg)")) thumbObserver.observe(box);
  }

  /* ---------- opening ---------- */

  function obsidianFor(root, file) {
    return model.isMdName(file.name) && canOpenInObsidian(root);
  }

  /** Notes open in the app's note view; Obsidian is the fallback, then Quick Look. */
  async function openNote(root, file) {
    if (canViewInApp(root)) {
      await viewNote(root, file);
      return;
    }
    if (!obsidianFor(root, file)) {
      hooks.status("Notes open in the desktop app — showing a preview instead.");
      openQuickLook(root, file, null);
      return;
    }
    await openNoteInObsidian(root, file);
  }

  async function openNoteInObsidian(root, file) {
    try {
      const via = await openInObsidian(root, file.rel);
      hooks.status(via === "obsidian" ? `Opened “${model.displayName(file.name)}” in Obsidian.` : `Obsidian isn't installed — opened “${file.name}” with the default app.`);
    } catch (error) {
      hooks.handleError(error, `Could not open ${file.name}.`);
    }
  }

  function canViewInApp(root) {
    return Boolean(hooks.viewNote) && (root.kind === "electron" || root.kind === "handle");
  }

  /** Read a note in the app's own note view (outline, links, images) instead of Obsidian. */
  async function viewNote(root, file) {
    try {
      if (root.kind === "electron") await hooks.viewNote({ path: absPathFor(root, file.rel), name: file.name });
      else {
        const read = await readRootText(root, file.rel, { interactive: true });
        await hooks.viewNote({ text: read.text, name: file.name });
      }
    } catch (error) {
      hooks.handleError(error, `Could not open ${file.name}.`);
    }
  }

  function openOther(root, file) {
    if (file.cloud) {
      hooks.status("This file is only on Drive. Download it into the folder first.");
      return;
    }
    openWithDefaultApp(root, file.rel).catch((error) => hooks.handleError(error, `Could not open ${file.name}.`));
  }

  /** Word → Markdown note tab (Studio locked v1). Falls back to Quick Look if the shell hook is missing. */
  async function openDocx(root, file) {
    try {
      if (!hooks.openDocxBytes) {
        openQuickLook(root, file, null);
        return;
      }
      const bytes = await readFileBytes(root, file);
      await hooks.openDocxBytes(file.name, bytes, root.kind === "electron" && !file.cloud ? absPathFor(root, file.rel) : "");
    } catch (error) {
      hooks.handleError(error, `Could not open ${file.name}.`);
    }
  }

  /** Media / slides / sheets / images → in-app file viewer (P5). */
  async function openViewerFile(root, file, kind) {
    try {
      if (!hooks.openViewerBytes) {
        openOther(root, file);
        return;
      }
      const bytes = await readFileBytes(root, file);
      const path = root.kind === "electron" ? absPathFor(root, file.rel) : "";
      await hooks.openViewerBytes(file.name, bytes, { path, kind });
    } catch (error) {
      hooks.handleError(error, `Could not open ${file.name}.`);
    }
  }

  function openLocal(root, file) {
    if (model.isNoteName(file.name)) {
      openNote(root, file);
      return;
    }
    if (/\.epub$/i.test(file.name)) {
      openEpubPreview({
        absPath: absPathFor(root, file.rel),
        name: file.name,
        status: hooks.status,
      }).catch((error) => hooks.handleError(error, `Could not open ${file.name}.`));
      return;
    }
    if (/\.docx$/i.test(file.name)) {
      openDocx(root, file);
      return;
    }
    const viewerKind =
      /\.pptx$/i.test(file.name)
        ? "pptx"
        : /\.(xlsx|xls|ods)$/i.test(file.name)
          ? "sheet"
          : /\.(mp3|mp4|m4a|wav|webm|ogg|oga|aac|flac|mov)$/i.test(file.name)
            ? "media"
            : /\.(png|jpe?g|webp|gif|svg|bmp|ico)$/i.test(file.name)
              ? "image"
              : "";
    if (viewerKind) {
      openViewerFile(root, file, viewerKind);
      return;
    }
    if (model.isOtherName(file.name)) {
      openOther(root, file);
      return;
    }
    if (file.cloud) {
      hooks.openCloudFile(root, file).catch((error) => hooks.handleError(error, `Could not download ${file.name} from Drive.`));
      return;
    }
    hooks.openLocalFile(root, file).catch((error) => hooks.handleError(error, `Could not open ${file.name}.`));
  }

  /** Bytes of a file for Quick Look: from disk, or from Drive for a cloud-only file. */
  function readFileBytes(root, file) {
    return file.cloud ? hooks.downloadDrive(file.cloud) : readRootFile(root, file.rel, { interactive: true });
  }

  function openLabel(root, file) {
    if (file.cloud) return "Download and open";
    if (!model.isNoteName(file.name)) return "Open";
    return canViewInApp(root) ? "Open" : obsidianFor(root, file) ? "Open in Obsidian" : "Close";
  }

  function addToBoard(root, file) {
    if (!model.isPdfName(file.name)) {
      hooks.status("Only PDFs can go on a board.");
      return;
    }
    hooks.addToBoard(root, file).catch((error) => hooks.handleError(error, `Could not add ${file.name} to the board.`));
  }

  function findFile(entry, rel) {
    if (!entry?.index || !rel) return null;
    const folder = entry.index.get(model.parentRel(rel));
    return folder?.files.find((f) => f.rel === rel) || null;
  }

  function allFilesOf(root) {
    const entry = trees.get(root.id);
    if (!entry?.tree) return [];
    const cached = flatFiles.get(root.id);
    if (cached && cached.scannedAt === entry.scannedAt) return cached.files;
    const files = model.collectDeep(entry.tree);
    flatFiles.set(root.id, { scannedAt: entry.scannedAt, files });
    return files;
  }

  function schedulePreload(root, file) {
    clearTimeout(preloadTimer);
    if (!model.isPdfName(file.name) || file.cloud) return;
    preloadTimer = setTimeout(() => preloadFile(root, file.rel), PRELOAD_DELAY_MS);
  }

  /* ---------- Quick Look ---------- */

  function fileNodeFor(rel) {
    for (const node of content.querySelectorAll(FILE_ITEM_SEL)) {
      if (node.dataset.rel === rel) return node;
    }
    return null;
  }

  function highlightFile(root, file, { focus = true } = {}) {
    if (currentRootId() !== root.id) return;
    const node = fileNodeFor(file.rel);
    if (node && focus) {
      node.focus({ preventScroll: true });
      node.scrollIntoView({ block: "nearest" });
    }
    if (layout === "wide" && selectedRel !== file.rel) select(file.rel);
  }

  const quickLook = createQuickLook({
    readPdf: readFileBytes,
    // Word file → a Markdown note next to it (never overwrites: "Name 2.md" if taken), then open it.
    saveDocxAsNote: async (root, file, markdown) => {
      try {
        const parent = model.parentRel(file.rel);
        const stem = noteFilenameStem(file.name.replace(/\.docx$/i, "")) || "Document";
        const head = `---\ntype: note\ndate: ${new Date().toISOString().slice(0, 10)}\nsource: ${JSON.stringify(file.name)}\ntags: [type/note]\n---\n\n`;
        const made = await saveNewNote(root, `${parent ? `${parent}/` : ""}${stem}.md`, head + markdown);
        await ensureTree(root, { force: true }).catch(() => {});
        quickLook.close();
        hooks.status(`Saved “${made.name}”.`);
        const saved = findFile(trees.get(root.id), made.rel);
        if (saved) openLocal(root, saved);
      } catch (error) {
        hooks.handleError(error, "Couldn't save the note.");
      }
    },
    readText: (root, file) => readRootText(root, file.rel, { interactive: true }),
    resolveLink: (root, target, fromRel) => {
      const rel = model.resolveWikilink(target, allFilesOf(root), fromRel);
      return rel ? findFile(trees.get(root.id), rel) : null;
    },
    resolveOutside: async (root, target, fromRel) => {
      const raw = await vaultIndexRawFor(root, fromRel).catch(() => null);
      if (!raw) return false;
      const index = buildVaultIndex(raw);
      const note = resolveInIndex(index, target, model.parentRel(raw.pdfRel));
      if (!note) return false;
      const rootAbs = absPathFor(root, "").replace(/\\/g, "/").toLowerCase();
      const noteAbs = `${raw.vaultRoot.replace(/\\/g, "/")}/${note.path}`;
      if (noteAbs.toLowerCase().startsWith(`${rootAbs}/`)) {
        const inRoot = findFile(trees.get(root.id), noteAbs.slice(rootAbs.length + 1));
        if (inRoot) return inRoot;
      }
      const via = await openVaultNoteInObsidian(raw.vaultRoot, note.path);
      hooks.status(via === "obsidian" ? `Opened “${note.title}” in Obsidian.` : `Opened “${note.title}” with the default app.`);
      return true;
    },
    readImage: (root, noteRel, src) => readNoteImage(root, noteRel, src),
    openFile: (root, file) => {
      if (model.isNoteName(file.name) && !obsidianFor(root, file) && !canViewInApp(root)) return;
      openLocal(root, file);
    },
    openPdfAt: (root, file, page) => openHit(root, file, page, ""),
    addToBoard,
    openLabel,
    openExternal: (url) => openExternalUrl(url).catch(() => hooks.status("Couldn't open that link.")),
    onStep: (root, file) => {
      highlightFile(root, file);
      schedulePreload(root, file);
    },
    onClose: (root, file) => highlightFile(root, file),
    status: (msg) => hooks.status(msg),
  });

  function openQuickLook(root, file, originEl) {
    // Slides / sheets / media / images: Space opens the in-app viewer (same as Enter).
    if (
      /\.(pptx|xlsx|xls|ods|mp3|mp4|m4a|wav|webm|ogg|oga|aac|flac|mov|png|jpe?g|webp|gif|svg|bmp|ico)$/i.test(
        file.name,
      )
    ) {
      openLocal(root, file);
      return;
    }
    // Quick Look knows PDFs, notes and Word files; anything else opens in its own app.
    const previewable = (f) => !model.isOtherName(f.name) || /\.docx$/i.test(f.name);
    if (!previewable(file)) {
      openOther(root, file);
      return;
    }
    const entry = trees.get(root.id);
    const files = [...content.querySelectorAll(FILE_ITEM_SEL)].map((n) => findFile(entry, n.dataset.rel)).filter((f) => f && previewable(f));
    let index = files.findIndex((f) => f.rel === file.rel);
    if (index < 0) {
      files.unshift(file);
      index = 0;
    }
    const origin = originEl?.querySelector(".homeThumb") || originEl;
    quickLook.open({ root, list: files, index, originRect: origin?.getBoundingClientRect() });
  }

  /* ---------- quick open ---------- */

  function quickOpenItems() {
    syncDriveCopies();
    const now = Date.now();
    const out = [];
    for (const root of listRoots()) {
      const entry = trees.get(root.id);
      if (!entry?.tree) continue;
      (function walk(node) {
        const dirPath = node.rel ? `${root.name}/${node.rel}` : root.name;
        const dirSub = node.rel ? `${root.name} / ${node.rel.split("/").join(" / ")}` : root.name;
        if (node.rel) {
          const parentPath = model.parentRel(node.rel);
          out.push({
            id: `d|${root.id}|${node.rel}`,
            type: "folder",
            name: node.name,
            path: parentPath ? `${root.name}/${parentPath}` : root.name,
            sub: `${parentPath ? `${root.name} / ${parentPath.split("/").join(" / ")}` : root.name} · ${model.countLabel(node.pdfCount, node.mdCount)}`,
            tint: node.name,
            tintStyle: styleFor(root.id, node.rel),
            rootId: root.id,
            rel: node.rel,
            boost: 4,
          });
        }
        for (const f of node.files) {
          const isNote = model.isNoteName(f.name);
          const meta = isNote ? peekNoteMeta(thumbKey(root.id, f)) : null;
          const stats = statsOf(root, f);
          const used = model.frecencyScore(stats?.opens, now);
          out.push({
            id: `f|${root.id}|${f.rel}`,
            type: "file",
            name: f.name,
            label: meta?.title || model.displayName(f.name),
            path: dirPath,
            sub: f.cloud ? `${dirSub} · on Drive` : dirSub,
            isPdf: !isNote,
            isNote,
            cloud: Boolean(f.cloud),
            fingerprint: f.cloud ? f.cloud.appProperties?.fingerprint || "" : stats?.fingerprint || "",
            rootId: root.id,
            rel: f.rel,
            file: f,
            boost: used ? Math.min(30, Math.round(used / 10)) : 0,
          });
        }
        for (const d of node.dirs) walk(d);
      })(entry.tree);
    }
    const files = model.collapseCopies(out);
    for (const item of recentQuickItems()) files.push({ ...item, boost: 12 });
    return files;
  }

  function recentQuickItems() {
    return hooks.listRecent().map((item, i) => ({
      id: `r|${i}|${item.pdfName || ""}`,
      type: "recent",
      name: item.pdfName || "Untitled.pdf",
      label: model.displayName(item.pdfName || "Untitled.pdf"),
      path: "Recent",
      sub: `Recent · ${model.formatWhen(Date.parse(item.lastEditedAt || item.lastOpenedAt || 0))}`,
      recent: item,
    }));
  }

  function chooseQuickItem(item, { toBoard }) {
    if (item.type === "recent") {
      hooks.openRecent(item.recent).catch((error) => hooks.handleError(error, "Could not reopen recent file."));
      return;
    }
    const root = getRoot(item.rootId);
    if (!root) return;
    if (item.type === "folder") {
      if (currentRootId() !== root.id) goPlace(`root:${root.id}`);
      navigate(item.rel);
      focusFirstItem();
      return;
    }
    if (toBoard) addToBoard(root, item.file);
    else if (item.type === "hit") openHit(root, item.file, item.page, item.query);
    else openLocal(root, item.file);
  }

  /** Words found inside files, as quick-open rows (one per file, at its best page). */
  async function quickTextItems(q) {
    const { results } = await searchText(q, { boostOf: textBoost, limit: 15 });
    const out = [];
    for (const r of results) {
      const root = getRoot(r.rootId);
      const file = root && findFile(trees.get(root.id), r.rel);
      if (!file) continue;
      const dir = model.parentRel(r.rel);
      const isNote = r.kind === "md";
      out.push({
        id: `h|${r.key}`,
        type: "hit",
        kind: r.kind,
        name: file.name,
        label: (isNote && peekNoteMeta(thumbKey(root.id, file))?.title) || model.displayName(file.name),
        sub: dir ? `${root.name} / ${dir.split("/").join(" / ")}` : root.name,
        segments: r.hits[0].segments,
        page: r.hits[0].page,
        more: Math.max(0, r.pageCount - 1),
        query: q,
        isPdf: !isNote,
        isNote,
        cloud: Boolean(file.cloud),
        rootId: root.id,
        rel: file.rel,
        file,
      });
    }
    return out;
  }

  const quickOpen = createQuickOpen({
    getItems: quickOpenItems,
    recentItems: recentQuickItems,
    choose: chooseQuickItem,
    peekThumb: (item) => (item.file && !item.cloud ? peekThumb(thumbKey(item.rootId, item.file)) : null),
    thumbFor: (item) => {
      const root = item.file && !item.cloud && getRoot(item.rootId);
      if (!root) return null;
      return requestThumb(thumbKey(root.id, item.file), () => readRootFile(root, item.file.rel), { size: item.file.size });
    },
    searchText: quickTextItems,
  });

  /* ---------- questions from several files ---------- */

  const asPick = (root, f) => ({ rootId: root.id, rootName: root.name, rel: f.rel, name: f.name, size: f.size, mtime: f.mtime, cloud: Boolean(f.cloud) });

  /** Every file, or every file under `rel`, of one pinned folder as the question maker lists them. */
  function pickableFiles(root, rel = "") {
    const files = allFilesOf(root);
    const prefix = rel ? `${rel}/` : "";
    return files.filter((f) => !prefix || f.rel.startsWith(prefix)).map((f) => asPick(root, f));
  }

  async function saveNewNote(root, rel, text) {
    const bytes = new TextEncoder().encode(text);
    const dot = rel.lastIndexOf(".");
    for (let n = 1; n < 100; n += 1) {
      const tryRel = n === 1 ? rel : `${rel.slice(0, dot)} ${n}${rel.slice(dot)}`;
      try {
        await writeNewRootFile(root, tryRel, bytes);
        ensureTree(root, { force: true }).catch(() => {});
        return { rel: tryRel, name: model.baseName(tryRel) };
      } catch (error) {
        if (error?.name !== "FileExistsError") throw error;
      }
    }
    throw new Error("Couldn't find a free file name for the questions.");
  }

  /**
   * Asks for text in a small dialog. window.prompt is unavailable in the desktop app
   * (Electron returns null immediately), so every typed prompt must use this.
   * @returns {Promise<string|null>}
   */
  function askText({ title, defaultValue = "", okLabel = "OK", placeholder = "" } = {}) {
    return new Promise((resolve) => {
      const shade = document.createElement("div");
      shade.style.cssText = "position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.4);display:flex;align-items:center;justify-content:center";
      const box = document.createElement("form");
      box.style.cssText = "background:var(--color-surface,#fff);color:inherit;border-radius:12px;padding:18px;width:min(420px,90vw);box-shadow:0 10px 40px rgba(0,0,0,.3);display:grid;gap:10px";
      const heading = document.createElement("div");
      heading.textContent = title || "Enter a value";
      heading.style.fontWeight = "600";
      const input = document.createElement("input");
      input.type = "text";
      input.value = defaultValue;
      if (placeholder) input.placeholder = placeholder;
      input.style.cssText = "padding:8px;border:1px solid var(--color-divider,#ccc);border-radius:8px;font:inherit;background:transparent;color:inherit";
      const row = document.createElement("div");
      row.style.cssText = "display:flex;gap:8px;justify-content:flex-end";
      const cancel = Object.assign(document.createElement("button"), { type: "button", textContent: "Cancel" });
      const ok = Object.assign(document.createElement("button"), { type: "submit", textContent: okLabel });
      row.append(cancel, ok);
      box.append(heading, input, row);
      shade.append(box);
      const done = (value) => {
        shade.remove();
        resolve(value);
      };
      cancel.addEventListener("click", () => done(null));
      shade.addEventListener("mousedown", (event) => event.target === shade && done(null));
      box.addEventListener("keydown", (event) => event.key === "Escape" && done(null));
      box.addEventListener("submit", (event) => {
        event.preventDefault();
        done(input.value);
      });
      document.body.append(shade);
      input.focus();
      input.select();
    });
  }

  /** Asks for a name in a small dialog (window.prompt is unavailable in the desktop app). */
  function askNoteName(folderLabel, kind = "note", defaultValue = "Untitled") {
    return askText({ title: `New ${kind} in ${folderLabel}`, defaultValue, okLabel: "Create" });
  }

  /** Vault `_templates/*.md` files across pinned folders (best-effort; empty when none scanned). */
  async function loadVaultTemplates() {
    const out = [];
    for (const root of listRoots()) {
      for (const file of allFilesOf(root)) {
        if (file.cloud || !/\.md$/i.test(file.name || "")) continue;
        const rel = String(file.rel || "").replace(/\\/g, "/");
        if (!/(^|\/)_templates\//i.test(`/${rel}`)) continue;
        try {
          const { text } = await readRootText(root, file.rel);
          out.push(parseTemplateFile(file.name, text));
        } catch {
          /* skip unreadable template */
        }
      }
    }
    return out;
  }

  /** App templates with vault `_templates/` overlay (same id → vault wins body/label). */
  async function resolvedNoteTemplates() {
    const vault = await loadVaultTemplates();
    return mergeVaultTemplates(listNoteTemplates(), vault);
  }

  /** Pick one of the merged note templates. Resolves to the template id, or null. */
  async function askNoteTemplate() {
    const templates = await resolvedNoteTemplates();
    return new Promise((resolve) => {
      const shade = document.createElement("div");
      shade.style.cssText = "position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.4);display:flex;align-items:center;justify-content:center";
      const box = document.createElement("form");
      box.style.cssText = "background:var(--color-surface,#fff);color:inherit;border-radius:12px;padding:18px;width:min(420px,90vw);box-shadow:0 10px 40px rgba(0,0,0,.3);display:grid;gap:10px";
      const title = document.createElement("div");
      title.textContent = "New from template";
      title.style.fontWeight = "600";
      const select = document.createElement("select");
      select.style.cssText = "padding:8px;border:1px solid var(--color-divider,#ccc);border-radius:8px;font:inherit;background:var(--color-surface,#fff);color:inherit";
      for (const template of templates) {
        const option = document.createElement("option");
        option.value = template.id;
        option.textContent = template.description
          ? `${template.label} — ${template.description}`
          : template.label;
        select.append(option);
      }
      const row = document.createElement("div");
      row.style.cssText = "display:flex;gap:8px;justify-content:flex-end";
      const cancel = Object.assign(document.createElement("button"), { type: "button", textContent: "Cancel" });
      const next = Object.assign(document.createElement("button"), { type: "submit", textContent: "Next" });
      row.append(cancel, next);
      box.append(title, select, row);
      shade.append(box);
      const done = (value) => {
        shade.remove();
        resolve(value);
      };
      cancel.addEventListener("click", () => done(null));
      shade.addEventListener("mousedown", (event) => event.target === shade && done(null));
      box.addEventListener("keydown", (event) => event.key === "Escape" && done(null));
      box.addEventListener("submit", (event) => {
        event.preventDefault();
        done(select.value);
      });
      document.body.append(shade);
      select.focus();
    });
  }

  function currentNoteDestination() {
    const root = currentRoot();
    if (!root) {
      hooks.status("Open one of your folders on Home first, then create the note there.");
      return null;
    }
    const folder = currentLocation(root) || "";
    return { root, folder, label: folder ? `${root.name}/${folder}` : root.name };
  }

  async function createNamedNote({ templateId = "", kind = "note", destination = null, templateBodyText = "" } = {}) {
    const target = destination || currentNoteDestination();
    if (!target) return;
    const { root, folder, label } = target;
    const raw = await askNoteName(label, kind);
    if (raw == null) return;
    const stem = noteFilenameStem(raw);
    if (!stem) {
      hooks.status("Give the note a name.");
      return;
    }
    try {
      let text = blankNoteText();
      if (templateBodyText) {
        text = String(templateBodyText).replace(/\{\{title\}\}/gi, raw);
      } else if (templateId) {
        text = templateId === "plan" ? planNoteText({ title: raw }) : templateBody(templateId, { title: raw });
      }
      const made = await saveNewNote(root, `${folder ? `${folder}/` : ""}${stem}.md`, text);
      await ensureTree(root, { force: true }).catch(() => {});
      const file = findFile(trees.get(root.id), made.rel) || { name: made.name, rel: made.rel, size: 0 };
      openLocal(root, file);
    } catch (error) {
      hooks.handleError(error, "Couldn't create the note.");
    }
  }

  /**
   * Asks for a name and creates an empty folder inside `parentRel` (default: the folder
   * being browsed), then shows it. Empty folders stay visible on Home.
   */
  async function newFolder(parentRel = null) {
    const root = currentRoot();
    if (!root) {
      hooks.status("Open one of your folders on Home first, then make the folder there.");
      return;
    }
    if (!canMakeFolders(root)) {
      hooks.status("New folders can't be made in this folder here.");
      return;
    }
    const parent = parentRel == null ? currentLocation(root) || "" : parentRel;
    const label = parent ? `${root.name}/${parent}` : root.name;
    const raw = await askNoteName(label, "folder", "New folder");
    if (raw == null) return;
    try {
      const made = await makeRootFolder(root, parent, raw);
      await ensureTree(root, { force: true }).catch(() => {});
      navigate(made.rel);
      hooks.status(`Made “${made.name}”.`);
    } catch (error) {
      hooks.handleError(error, "Couldn't create the folder.");
    }
  }

  /** Creates a minimally typed .md note in the folder being browsed and opens it. */
  async function newNote() {
    return createNamedNote();
  }

  async function newPlan() {
    return createNamedNote({ templateId: "plan", kind: "plan" });
  }

  async function newFromTemplate() {
    const destination = currentNoteDestination();
    if (!destination) return;
    const templates = await resolvedNoteTemplates();
    const templateId = await askNoteTemplate();
    if (!templateId) return;
    const template = templates.find(({ id }) => id === templateId);
    return createNamedNote({
      templateId: template?.body ? "" : templateId,
      templateBodyText: template?.body || "",
      kind: template?.label.toLowerCase() || "note",
      destination,
    });
  }

  /** Basenames of scanned `.md` notes (no extension) for `[[` autocomplete. */
  function listNoteNames() {
    const names = [];
    const seen = new Set();
    for (const root of listRoots()) {
      for (const file of allFilesOf(root)) {
        if (file.cloud || !/\.md$/i.test(file.name || "")) continue;
        const stem = String(file.name).replace(/\.md$/i, "");
        if (!stem || seen.has(stem.toLowerCase())) continue;
        seen.add(stem.toLowerCase());
        names.push(stem);
      }
    }
    return names;
  }

  /**
   * Tags used across scanned notes (the `tags:` property), most used first, for `#` autocomplete.
   * Uses the card-metadata cache (memory, then IndexedDB); notes never shown on Home are read
   * once, a few at a time, up to TAG_SCAN_MAX. Overlapping pinned folders count a note once.
   */
  const TAG_SCAN_MAX = 3000;
  async function listTags() {
    const files = [];
    const seen = new Set();
    for (const root of listRoots()) {
      for (const file of allFilesOf(root)) {
        if (file.cloud || !model.isNoteName(file.name)) continue;
        const id = (absPathFor(root, file.rel) || `${root.id}|${file.rel}`).toLowerCase();
        if (seen.has(id)) continue;
        seen.add(id);
        files.push({ root, file });
        if (files.length >= TAG_SCAN_MAX) break;
      }
    }
    const counts = new Map();
    const add = (meta) => {
      for (const raw of meta?.tags || []) {
        const tag = String(raw).replace(/^#/, "").trim();
        if (!tag) continue;
        const key = tag.toLowerCase();
        const hit = counts.get(key);
        if (hit) hit.count += 1;
        else counts.set(key, { tag, count: 1 });
      }
    };
    let next = 0;
    const worker = async () => {
      while (next < files.length) {
        const { root, file } = files[next++];
        const key = thumbKey(root.id, file);
        add(peekNoteMeta(key) || (await loadNoteMeta(root, file, key).catch(() => null)));
      }
    };
    await Promise.all(Array.from({ length: 12 }, worker));
    return [...counts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  }

  /** Note types (`type:`) used by notes Home has already read, with counts, for `type:` autocomplete. */
  function listNoteTypes() {
    const counts = new Map();
    const seen = new Set();
    for (const root of listRoots()) {
      for (const file of allFilesOf(root)) {
        if (file.cloud || !model.isNoteName(file.name)) continue;
        const id = (absPathFor(root, file.rel) || `${root.id}|${file.rel}`).toLowerCase();
        if (seen.has(id)) continue;
        seen.add(id);
        const type = peekNoteMeta(thumbKey(root.id, file))?.type;
        if (type) counts.set(type, (counts.get(type) || 0) + 1);
      }
    }
    return [...counts].map(([type, count]) => ({ type, count }));
  }

  /**
   * Write a new note next to `besideRel` (same folder) without opening the name dialog.
   * @returns {Promise<{ root: object, rel: string, name: string, absPath: string }|null>}
   */
  async function saveSiblingNote(rootId, besideRel, stem, text) {
    const root = getRoot(rootId);
    if (!root) return null;
    const parent = model.parentRel(besideRel);
    const rel = `${parent ? `${parent}/` : ""}${noteFilenameStem(stem) || "Untitled"}.md`;
    const made = await saveNewNote(root, rel, text);
    await ensureTree(root, { force: true }).catch(() => {});
    const absPath = absPathFor(root, made.rel);
    return { root, rel: made.rel, name: made.name, absPath };
  }

  const questionMaker = createQuestionMaker({
    listFiles: () => listRoots().flatMap((r) => pickableFiles(r)),
    folderFiles: (rootId, rel) => {
      const root = getRoot(rootId);
      return root ? pickableFiles(root, rel) : [];
    },
    pickFolder: async ({ title, start, actionLabel }) => {
      const roots = listRoots();
      for (const r of roots) if (!trees.get(r.id)?.base) await ensureTree(r).catch(() => {});
      return showFolderPicker({
        title,
        start,
        actionLabel,
        groups: roots.map((r) => ({ rootId: r.id, name: r.name, dirs: folderList(r) })),
        whyNot: () => "",
      });
    },
    readSource: async (item) => {
      const root = getRoot(item.rootId);
      if (!root) throw new Error("its folder is no longer pinned");
      const file = findFile(trees.get(root.id), item.rel) || { name: item.name, rel: item.rel, size: item.size, mtime: item.mtime };
      if (model.isPdfName(item.name)) return documentPages(root, file);
      return notePages((await readRootText(root, item.rel)).text);
    },
    saveFile: async (rootId, rel, text) => {
      const root = getRoot(rootId);
      if (!root) throw new Error("That folder is no longer pinned on Home.");
      return saveNewNote(root, rel, text);
    },
    openResult: async (rootId, rel) => {
      const root = getRoot(rootId);
      if (!root) return;
      await ensureTree(root, { force: true }).catch(() => {});
      const file = findFile(trees.get(root.id), rel) || { name: model.baseName(rel), rel, size: 0 };
      openLocal(root, file);
    },
    studyResult: hooks.studyNotes
      ? async (rootId, rel) => {
          const root = getRoot(rootId);
          if (root) await ensureTree(root, { force: true }).catch(() => {});
          await hooks.studyNotes([{ kind: "note", entry: { rootId, rel }, label: model.baseName(rel).replace(/\.md$/i, "") }]);
        }
      : null,
    showInFolder: canShowInFolder() ? (rootId, rel) => {
      const root = getRoot(rootId);
      if (root) showInFolder(root, rel);
    } : null,
    rootName: (rootId) => getRoot(rootId)?.name || "",
    ai: hooks.ai,
    runTask: hooks.runTask,
    status: hooks.status,
  });

  /* ---------- notes for Study's "Questions from…" ---------- */

  const isNoteFile = (f) => /\.md$/i.test(f?.name || "") && !/\s-\s(Study|Questions)\.md$/i.test(f.name);
  const noteEntry = (root, f) => ({ rootId: root.id, rootName: root.name, rel: f.rel, name: f.name });

  /** Every note (or every note under `rel`) of a pinned folder, once the folder has been scanned. */
  function quizNotesIn(root, rel = "") {
    const prefix = rel ? `${rel}/` : "";
    return allFilesOf(root)
      .filter((f) => isNoteFile(f) && !f.cloud && (!prefix || f.rel.startsWith(prefix)))
      .map((f) => noteEntry(root, f));
  }

  async function quizScanAll() {
    const roots = listRoots();
    await Promise.all(roots.map((r) => loadCache(r).catch(() => null)));
    await Promise.all(roots.map((r) => (trees.get(r.id)?.tree ? null : ensureTree(r).catch(() => null))));
    return roots;
  }

  /**
   * One row per real file. Overlapping pinned folders (vault + a subfolder) would otherwise list
   * the same note several times in Study's search; keep the hit under the most specific root.
   */
  function dedupeQuizNotes(notes) {
    const seen = new Map();
    for (const n of notes) {
      const root = getRoot(n.rootId);
      const abs = root ? absPathFor(root, n.rel) : "";
      const key = abs ? abs.replace(/\//g, "\\").toLowerCase() : `r:${n.rootId || ""}:${String(n.rel || "").toLowerCase()}`;
      const rootLen = String(root?.path || "").length;
      const prev = seen.get(key);
      if (!prev || rootLen > prev.rootLen) seen.set(key, { note: n, rootLen });
    }
    return [...seen.values()].map((x) => x.note);
  }

  /** What Study needs from Home to find, list and pick notes. */
  const quizFiles = {
    listNotes: async () => dedupeQuizNotes((await quizScanAll()).flatMap((r) => quizNotesIn(r))),
    folderNotes: async (entry) => {
      await quizScanAll();
      const root = getRoot(entry?.rootId);
      return root ? quizNotesIn(root, entry.rel || "") : [];
    },
    /** A note by its name, like an Obsidian [[link]]: same folder first, then anywhere in the pinned folders. */
    findByTitle: async (title, from = null) => {
      await quizScanAll();
      const want = String(title || "").replace(/\.md$/i, "").trim().toLowerCase();
      if (!want) return null;
      const pathLike = want.includes("/");
      const hits = [];
      for (const r of listRoots()) {
        for (const f of allFilesOf(r)) {
          if (!isNoteFile(f) || f.cloud) continue;
          const stem = f.rel.replace(/\.md$/i, "").toLowerCase();
          if (pathLike ? stem === want || stem.endsWith(`/${want}`) : f.name.replace(/\.md$/i, "").toLowerCase() === want) hits.push(noteEntry(r, f));
        }
      }
      if (!hits.length) return null;
      const dirOf = (rel) => String(rel || "").split("/").slice(0, -1);
      const near = (h) => {
        if (!from || h.rootId !== from.rootId) return 0;
        const a = dirOf(h.rel);
        const b = dirOf(from.rel);
        let i = 0;
        while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
        return i + 1;
      };
      return hits.sort((x, y) => near(y) - near(x) || x.rel.length - y.rel.length)[0];
    },
    pickFolder: async () => {
      const roots = await quizScanAll();
      const pick = await showFolderPicker({
        title: "Pull questions from every note in…",
        actionLabel: "Use this folder",
        groups: roots.map((r) => ({ rootId: r.id, name: r.name, dirs: folderList(r) })),
        whyNot: () => "",
      });
      if (!pick) return null;
      const root = getRoot(pick.rootId);
      return { rootId: pick.rootId, rel: pick.rel || "", rootName: root?.name || "", name: pick.rel ? pick.rel.split("/").pop() : root?.name || "Folder" };
    },
  };

  /** Open "Make questions" with these files (Home file entries or { rootId, rel }) already picked. */
  async function openQuestionMaker(files = []) {
    if (!hooks.ai || !hooks.runTask) {
      hooks.status("Making questions needs the AI tools, which aren't available here.");
      return;
    }
    const roots = listRoots();
    await Promise.all(roots.map((r) => loadCache(r).catch(() => null)));
    for (const r of roots) ensureTree(r).catch(() => {});
    const items = files
      .map((f) => {
        const root = getRoot(f.rootId);
        if (!root) return null;
        const file = findFile(trees.get(root.id), f.rel);
        if (file) return asPick(root, file);
        if (f.name || f.rel) return asPick(root, { rel: f.rel, name: f.name || model.baseName(f.rel) });
        return null;
      })
      .filter(Boolean);
    questionMaker.open(items);
  }

  /* ---------- text inside files ---------- */

  configureTextIndex({
    readPdf: (root, file) => readRootFile(root, file.rel),
    readText: (root, file, maxBytes) => readRootText(root, file.rel, { maxBytes }).then((r) => r.text),
    isBusy: () => Boolean(hooks.isBusy?.()) || quickLook.isOpen(),
    priorityOf: textPriority,
    pathOf: (root, file) => absPathFor(root, file.rel),
    rootsOf: () => listRoots().filter((r) => r.kind === "electron" && r.path).map((r) => r.path),
    sharedOcr: typeof window !== "undefined" ? window.electronAPI : null,
    // S5 vault paragraph index (Librarian). Queue off the hot path; worker does SQLite.
    onIndexed: (doc) => {
      const handoff = () => {
        Promise.all([
          import("../study/librarian/indexBridge.js"),
          import("../privacyZones.js"),
        ])
          .then(async ([{ enqueueVaultIngest }, pz]) => {
            const root = listRoots().find((r) => r.id === doc.rootId);
            const abs = (root && absPathFor(root, doc.rel)) || `${doc.rootId}|${doc.rel}`;
            const zones = await pz.loadPrivacyZones(typeof window !== "undefined" ? window.electronAPI : null);
            const privacy = pz.privacyTagForPath(abs, zones);
            return enqueueVaultIngest(
              {
                path: abs,
                title: doc.name,
                kind: doc.kind === "md" ? "md" : "pdf",
                privacy,
                size: doc.size,
                mtime: doc.mtime,
                sha: doc.sha,
                page_count: doc.pageCount,
              },
              doc.kind === "md"
                ? { markdown: (doc.pages || []).join("\n\n"), force: false }
                : { pages: doc.pages || [], ocr: doc.ocr || {}, force: false },
            );
          })
          .catch(() => {});
      };
      if (typeof requestIdleCallback === "function") requestIdleCallback(handoff, { timeout: 4000 });
      else setTimeout(handoff, 0);
    },
  });
  probeOcrHub().then((up) => { if (up) refreshScanHint(); }).catch(() => {});

  /** Index what's in view first, then what gets opened most; notes are cheap so they go early. */
  function textPriority(root, file) {
    let p = Math.min(300, model.frecencyScore(statsOf(root, file)?.opens) || 0);
    if (currentRootId() === root.id) {
      p += 500;
      const rel = currentLocation(root);
      if (!rel || file.rel.startsWith(`${rel}/`)) p += 500;
    }
    if (model.isNoteName(file.name)) p += 50;
    return p;
  }

  function textBoost(meta) {
    const used = model.frecencyScore(getStats(meta.rootId, meta.rel)?.opens);
    return used ? Math.min(30, Math.round(used / 10)) : 0;
  }

  function textScope(root, rel) {
    const prefix = rel ? `${rel}/` : "";
    return (meta) => meta.rootId === root.id && (!prefix || meta.rel.startsWith(prefix)) && (ui.kind === "all" || meta.kind === ui.kind);
  }

  function openHit(root, file, page, q) {
    if (!file) return;
    if (model.isNoteName(file.name)) {
      openNote(root, file);
      return;
    }
    const opts = { page, query: q };
    const opening = file.cloud ? hooks.openCloudFile(root, file, opts) : hooks.openLocalFile(root, file, opts);
    opening.catch((error) => hooks.handleError(error, `Could not open ${file.name}.`));
  }

  function openHitNode(node) {
    const root = currentRoot();
    const file = root && findFile(trees.get(root.id), node.dataset.rel);
    if (file) openHit(root, file, Number(node.dataset.page) || 0, query.trim());
  }

  /** "Inside files" results for the folder search; filled in once the text search returns. */
  function textSection(root, node, q, emptyMessage) {
    const box = el("section", { class: "homeTextHits", "aria-live": "polite" });
    textSectionCtx = { box, root, node, q, emptyMessage };
    fillTextSection(textSectionCtx);
    return box;
  }

  async function fillTextSection(ctx, { quiet = false } = {}) {
    const { box, root, node, q } = ctx;
    const key = `${root.id}|${node.rel}|${ui.kind}|${q}`;
    let data = textHits.key === key ? textHits.data : null;
    if (!data) {
      if (!quiet) box.replaceChildren(sectionHead("Inside files"), el("div", { class: "homeHitsPending", text: "Searching the text of these files…" }));
      const my = ++textSearchToken;
      data = await searchText(q, { scope: textScope(root, node.rel), boostOf: textBoost, limit: 40 }).catch(() => ({ results: [], matched: 0 }));
      if (my !== textSearchToken || !box.isConnected) return;
      textHits = { key, data };
    }
    box.replaceChildren(...textSectionParts(ctx, data).filter(Boolean));
  }

  function textSectionParts({ root, node, emptyMessage }, data) {
    const entry = trees.get(root.id);
    const rows = [];
    for (const r of data.results) {
      const file = findFile(entry, r.rel);
      if (!file) continue;
      const dir = model.parentRel(r.rel);
      const key = thumbKey(root.id, file);
      if (r.kind === "pdf" && !file.cloud && !peekThumb(key) && rows.length < 12) {
        requestThumb(key, () => readRootFile(root, file.rel), { size: file.size }).then((thumb) => {
          const ico = thumb?.url && [...content.querySelectorAll(".homeHit[data-rel]")].find((n) => n.dataset.rel === r.rel)?.querySelector(".homeHitIco");
          ico?.replaceWith(el("span", { class: "homeHitThumb" }, el("img", { src: thumb.url, alt: "", draggable: "false" })));
        });
      }
      rows.push(
        textHitRow({
          rel: r.rel,
          name: file.name,
          label: (r.kind === "md" && peekNoteMeta(key)?.title) || model.displayName(file.name),
          where: dir ? dir.split("/").join(" / ") : root.name,
          kind: r.kind,
          hits: r.hits,
          pageCount: r.pageCount,
          thumbUrl: r.kind === "pdf" && !file.cloud ? peekThumb(key)?.url || "" : "",
          cloud: Boolean(file.cloud),
        }),
      );
    }
    const pending = textIndexProgress().pending;
    const stillReading = pending
      ? el("div", { class: "homeGroupHint", text: `Still reading the text of ${pending} file${pending === 1 ? "" : "s"} — more results may appear.` })
      : null;
    const hint = scannedHint(root, node.rel);
    if (!rows.length) return [emptyMessage, stillReading, hint];
    return [
      sectionHead("Inside files", data.matched > rows.length ? `${rows.length} of ${data.matched}` : String(rows.length)),
      el("div", { class: "homeHits" }, rows),
      stillReading,
      hint,
    ];
  }

  /** Re-run the visible text search after the index grew, without a loading flash or stealing focus. */
  function refreshTextSection() {
    const ctx = textSectionCtx;
    if (!ctx?.box.isConnected || ctx.box.contains(document.activeElement)) return;
    textHits = { key: "", data: null };
    fillTextSection(ctx, { quiet: true });
  }

  function scannedIn(root, rel) {
    return scannedDocs(textScope(root, rel)).filter((m) => {
      const file = findFile(trees.get(root.id), m.rel);
      return file && !file.cloud;
    });
  }

  function scannedHint(root, rel) {
    if (!ocrAvailable()) return null;
    if (batchOcr?.rootId === root.id) {
      return el(
        "div",
        { class: "homeScanHint" },
        iconSpan("scan", "homeScanIco"),
        el("span", { class: "homeScanText", text: batchOcr.text }),
        actionButton("Stop", () => stopBatchOcr()),
      );
    }
    const docs = scannedIn(root, rel);
    if (!docs.length) return null;
    const pages = docs.reduce((n, m) => n + m.needOcr, 0);
    if (ocrHubReachable()) {
      return el(
        "div",
        { class: "homeScanHint" },
        iconSpan("scan", "homeScanIco"),
        el("span", {
          class: "homeScanText",
          text: `${docs.length} scanned PDF${docs.length === 1 ? "" : "s"} (${pages} page${pages === 1 ? "" : "s"}) — background OCR is reading them.`,
        }),
        actionButton("Read now", () => runBatchOcr(root, rel)),
      );
    }
    return el(
      "div",
      { class: "homeScanHint" },
      iconSpan("scan", "homeScanIco"),
      el("span", {
        class: "homeScanText",
        text: `${docs.length} scanned PDF${docs.length === 1 ? "" : "s"} here (${pages} page${pages === 1 ? "" : "s"}) can't be searched until OCR reads them.`,
      }),
      actionButton("Make searchable", () => runBatchOcr(root, rel)),
    );
  }

  function batchOcrMenuItem(root, rel) {
    if (!ocrAvailable()) return null;
    if (batchOcr) return batchOcr.rootId === root.id ? { label: "Stop OCR", icon: "scan", onClick: () => stopBatchOcr() } : null;
    const n = scannedIn(root, rel).length;
    return n ? { label: `Make scanned PDFs searchable (${n})`, icon: "scan", onClick: () => runBatchOcr(root, rel) } : null;
  }

  function stopBatchOcr() {
    if (!batchOcr) return;
    batchOcr.cancelled = true;
    batchOcr.text = "Stopping OCR after this page…";
    renderStatus();
  }

  /** OCR every image-only page below a folder, one file at a time, so those PDFs turn up in search. */
  async function runBatchOcr(root, rel) {
    if (batchOcr) return;
    const entry = trees.get(root.id);
    const docs = scannedIn(root, rel);
    const items = docs.map((m) => ({ root, file: findFile(entry, m.rel) }));
    if (!items.length) {
      hooks.status("Every PDF here already has searchable text.");
      return;
    }
    const pages = docs.reduce((n, m) => n + m.needOcr, 0);
    const minutes = Math.max(1, Math.round((pages * OCR_SECONDS_PER_PAGE) / 60));
    const where = rel ? model.baseName(rel) : root.name;
    if (pages > 20 && !window.confirm(`Read ${pages} scanned pages in ${items.length} PDF${items.length === 1 ? "" : "s"} in “${where}” with OCR?\n\nThis takes about ${minutes} minute${minutes === 1 ? "" : "s"}. You can keep working, and stop anytime — pages already read stay searchable.`)) {
      return;
    }
    batchOcr = { rootId: root.id, cancelled: false, text: "Starting OCR…" };
    renderStatus();
    refreshScanHint();
    try {
      const res = await ocrDocuments(items, {
        isCancelled: () => Boolean(batchOcr?.cancelled),
        onProgress: ({ file, page, pagesDone, totalPages }) => {
          if (!batchOcr || batchOcr.cancelled) return;
          batchOcr.text = `OCR page ${pagesDone + 1} of ${totalPages} · ${model.displayName(file.name)}, p. ${page}`;
          renderStatus();
          refreshScanHint();
        },
        onDocDone: (it, meta) => updateStats(root.id, it.file.rel, { ocrPages: meta.ocrCount }),
      });
      if (res.via === "hub") {
        hooks.status(
          res.queued
            ? `Sent ${res.queued} scanned PDF${res.queued === 1 ? "" : "s"} to background OCR.`
            : "Those PDFs are already queued or cached.",
        );
        refreshScanHint();
        return;
      }
      hooks.status(
        res.cancelled
          ? `OCR stopped — ${res.pagesDone} page${res.pagesDone === 1 ? "" : "s"} read so far are searchable.`
          : `OCR finished — ${res.pagesDone} page${res.pagesDone === 1 ? "" : "s"} in ${res.filesDone} PDF${res.filesDone === 1 ? "" : "s"} are searchable now.`,
      );
    } catch (error) {
      hooks.handleError(error, "OCR stopped with an error.");
    } finally {
      batchOcr = null;
      textHits = { key: "", data: null };
      renderStatus();
      if (textSectionCtx?.box.isConnected) fillTextSection(textSectionCtx, { quiet: true });
    }
  }

  function refreshScanHint() {
    const ctx = textSectionCtx;
    const old = ctx?.box.isConnected ? ctx.box.querySelector(".homeScanHint") : null;
    const next = ctx && scannedHint(ctx.root, ctx.node.rel);
    if (old && next) old.replaceWith(next);
  }

  function indexStatusText() {
    const p = textIndexProgress();
    if (!p.pending) return "";
    if (p.paused) return "reading text paused";
    return p.total ? `reading text ${Math.min(p.done + 1, p.total)}/${p.total}` : "reading text…";
  }

  function syncAskToggle() {
    if (!askToggle) return;
    const on = isHomeAskMode();
    askToggle.setAttribute("aria-pressed", on ? "true" : "false");
    askToggle.title = on
      ? "Ask mode on — Enter answers from indexed notes and PDFs"
      : "Ask mode — answer from indexed notes and PDFs (Enter)";
    searchEl.placeholder = on
      ? currentRoot()
        ? `Ask in ${currentRoot().name}`
        : "Ask your vault"
      : currentRoot()
        ? `Search ${currentRoot().name}`
        : "Search";
  }

  function askFolderPrefix() {
    const root = currentRoot();
    if (!root) return null;
    const abs = absPathFor(root, currentLocation(root) || "");
    return abs || null;
  }

  function openAskCitation(cite) {
    if (!cite?.path) return;
    const roots = listRoots();
    for (const root of roots) {
      const base = absPathFor(root, "") || "";
      if (!base) continue;
      const norm = (p) => String(p).replace(/\//g, "\\").toLowerCase();
      if (!norm(cite.path).startsWith(norm(base).replace(/\\$/, ""))) continue;
      let rel = cite.path.slice(base.length).replace(/^[/\\]/, "").replace(/\\/g, "/");
      const file = findFile(trees.get(root.id), rel);
      if (file) {
        openHit(root, file, cite.page || 0, cite.quote || "");
        return;
      }
    }
    hooks.status?.(`Couldn't open ${cite.label || cite.path}`);
  }

  function renderAskCard() {
    if (!askCard) return null;
    const cites = citationActions(askCard.citations);
    return el(
      "section",
      { class: `homeAskCard${askBusy ? " busy" : ""}`, "aria-live": "polite" },
      el("h3", { text: askCard.found === false ? "Not found" : "Answer" }),
      el("p", { class: "homeAskBody", text: askCard.answer || (askBusy ? "Thinking…" : "") }),
      askCard.meta ? el("div", { class: "homeAskMeta", text: askCard.meta }) : null,
      cites.length
        ? el(
            "div",
            { class: "homeAskCites" },
            ...cites.map((c) =>
              el("button", {
                type: "button",
                class: "homeAskCite",
                text: c.label,
                title: c.quote || c.path,
                onclick: () => openAskCitation(c),
              }),
            ),
          )
        : null,
    );
  }

  async function runAskFromSearch() {
    if (!hooks.ai) {
      hooks.status?.("AI isn't available here.");
      return;
    }
    const question = searchEl.value.trim();
    if (!question) {
      hooks.status?.("Type a question, then press Enter.");
      return;
    }
    askController?.abort();
    askController = new AbortController();
    askBusy = true;
    askCard = { question, answer: "Searching your index…", citations: [], meta: "", found: true };
    renderContent();
    try {
      const run = (fn) => (hooks.runTask ? hooks.runTask("home-ask", fn) : fn(() => {}));
      const result = await run(async (update) => {
        update?.({ progress: 10, message: "Asking…" });
        return runHomeAsk({
          question,
          folder: askFolderPrefix(),
          ai: hooks.ai,
          signal: askController.signal,
          onStep: (s) => {
            const msg = s.detail ? `${s.step}: ${s.detail}` : s.step;
            if (askCard) askCard.answer = msg;
            const card = content.querySelector(".homeAskCard .homeAskBody");
            if (card) card.textContent = msg;
            update?.({ message: msg });
          },
        });
      });
      if (!result.ok) {
        askCard = { question, answer: result.error || "Ask failed.", citations: [], meta: "", found: false };
      } else {
        askCard = {
          question,
          answer: result.answer || (result.found ? "" : "Not found in the vault index."),
          citations: result.citations || [],
          meta: [result.engineLabel, result.note].filter(Boolean).join(" · "),
          found: result.found !== false,
        };
      }
    } catch (err) {
      askCard = { question, answer: err?.message || String(err), citations: [], meta: "", found: false };
    } finally {
      askBusy = false;
      renderContent();
    }
  }

  /* ---------- places ---------- */

  function placeLabel(place) {
    if (place === "recent") return "Recent";
    if (place === "drive") return "Other Drive files";
    if (place === "boards") return "Boards";
    if (place === "inbox") return "Inbox";
    const root = place.startsWith("root:") ? getRoot(place.slice(5)) : null;
    return root?.name || "Home";
  }

  function captureVaultRoot() {
    return pickCaptureRoot(listFolderRoots());
  }

  function isInboxFolderView() {
    const root = currentRoot();
    if (!root) return false;
    const cap = captureVaultRoot();
    if (!cap || cap.id !== root.id) return false;
    const loc = currentLocation(root);
    return loc === "Inbox" || loc.toLowerCase() === "inbox";
  }

  /** The vault's Artifacts/ folder (one note per Claude artifact), or null when there isn't one. */
  function artifactsFolder() {
    const root = captureVaultRoot();
    const node = root ? trees.get(root.id)?.index?.get("Artifacts") : null;
    return node ? { root, node } : null;
  }

  function isArtifactsView() {
    const root = currentRoot();
    if (!root || captureVaultRoot()?.id !== root.id) return false;
    return /^artifacts(\/|$)/i.test(currentLocation(root) || "");
  }

  function goArtifacts() {
    const found = artifactsFolder();
    if (!found) return;
    ui.place = `root:${found.root.id}`;
    validatePlace();
    setPlacesOpen(false);
    navigate("Artifacts");
    renderPlaces();
  }

  function inboxNewCount() {
    const root = captureVaultRoot();
    if (!root) return 0;
    return countNewInboxCaptures(allFilesOf(root), readInboxLookAt());
  }

  /** Vault folders a capture can be filed into (two levels deep, no Inbox / hidden / underscore folders). */
  function fileAwayFolders(root) {
    const entry = trees.get(root.id);
    const out = [];
    const walk = (node, depth) => {
      for (const d of node?.dirs || []) {
        if (/^(inbox|_|\.)/i.test(d.name)) continue;
        out.push(d.rel);
        if (depth < 1) walk(d, depth + 1);
      }
    };
    walk(entry?.tree, 0);
    return out.sort((a, b) => a.localeCompare(b));
  }

  async function openInboxTriage({ page = false } = {}) {
    const root = captureVaultRoot();
    if (!root) {
      hooks.status("Pin your Organized vault folder on Home first — captures land in Inbox/ there.");
      return;
    }
    // Paint now from Home's last scan. Only wait when this vault has never been listed —
    // awaiting ensureTree on a stale tree used to block the click on a full rescan.
    if (!trees.get(root.id)?.tree) await ensureTree(root);
    markInboxLooked();
    openInboxScreen({
      page,
      root,
      files: allFilesOf(root),
      folders: fileAwayFolders(root),
      status: hooks.status,
      onBrowseFolder: goInbox,
      onAdd: () => openQuickCapture({ status: hooks.status }),
      onChanged: () => {
        ensureTree(root, { force: true }).then(() => {
          renderContent();
          renderPlaces();
        });
      },
    });
  }

  setVaultFilesProvider(() => { const r = captureVaultRoot(); return r ? allFilesOf(r) : []; });
  registerTool("inbox", { open: (o) => openInboxTriage({ page: o?.page }), close: closeInboxScreen });
  registerTool("clipboard", {
    open: (o) => openClipboardScreen({
      status: hooks.status,
      page: o?.page !== false,
      roots: listFolderRoots(),
    }),
    close: closeClipboardScreen,
  });

  /* ---------- online accounts (Google Drive, Claude) ---------- */
  let onlineData = { accounts: [], fileArtifacts: true };
  let onlineId = "";
  const canOnline = Boolean(window.electronAPI?.online);
  const onlineTry = (fn) => Promise.resolve().then(fn).catch((err) => { hooks.status(err.message); if (err.code === "setup") hooks.openAccount(); });

  function goOnline(id) {
    onlineId = id;
    setPlacesOpen(false);
    openTool("online");
    renderPlaces();
  }
  async function addGoogleAccount() {
    if (!(await confirmBox("Add a Google account", "Your browser opens so you can choose an account. Google asks to let Kula see, edit and delete your Drive files. Kula needs that to open, save and move them. If Google says it hasn't verified the app, that's because it's your own.", "Open browser"))) return;
    const { googleClientId: clientId, googleClientSecret: clientSecret } = getRuntimeConfig();
    hooks.status("Waiting for Google sign-in in your browser…");
    await onlineTry(async () => goOnline(await online("addGoogle", { clientId, clientSecret })));
  }
  async function addClaudeAccount() {
    const label = await nameBox("Add a Claude account", "Give it a name so you can tell your accounts apart. You sign in on Claude's own page, with your email.", "Claude", "Add");
    if (label != null) await onlineTry(async () => goOnline(await online("addClaude", { label })));
  }
  function onlineAccountMenu(account, anchor) {
    onlineMenu(anchor, [
      account.kind === "claude" && ["Rename…", async () => {
        const label = await nameBox("Rename account", "Only changes the name in Kula.", account.label, "Rename");
        if (label != null) await onlineTry(() => online("rename", { id: account.id, label }));
      }],
      account.kind === "google" && ["Sign in again", addGoogleAccount],
      account.kind === "claude" && [onlineData.fileArtifacts ? "Stop saving artifacts I open" : "Save artifacts I open", () => onlineTry(() => online("setFileArtifacts", { on: !onlineData.fileArtifacts }))],
      ["Remove from Kula", async () => {
        if (!(await confirmBox(`Remove ${account.label}?`, account.kind === "google" ? "Nothing on Drive is deleted. Kula forgets this sign-in and its working copies." : "Nothing in Claude is deleted. Kula signs this account out.", "Remove"))) return;
        await onlineTry(async () => {
          let r = await online("remove", { id: account.id });
          if (r.unsent) {
            if (!(await confirmBox("Some edits aren't on Drive yet", `These would be lost: ${r.unsent.join(", ")}.`, "Remove anyway"))) return;
            r = await online("remove", { id: account.id, force: true });
          }
          if (onlineId === account.id && activeTool() === "online") closeActiveTool();
        });
      }],
    ]);
  }
  registerTool("online", {
    open: () => openOnlineScreen({
      account: onlineData.accounts.find((a) => a.id === onlineId),
      status: hooks.status,
      addGoogle: addGoogleAccount,
      vaultPath: () => captureVaultRoot()?.path || "",
      inVault: (rel) => absPathFor(captureVaultRoot(), rel),
      folders: () => { const r = captureVaultRoot(); return r ? fileAwayFolders(r) : []; },
      vaultChanged: () => { const r = captureVaultRoot(); if (r) void ensureTree(r, { force: true }).then(() => renderPlaces()); },
      openFile: async (path, { ownApp } = {}) => { if (await hooks.openOnlineFile(path, { ownApp })) closeActiveTool(); },
    }),
    close: closeOnlineScreen,
  });
  if (canOnline) {
    window.electronAPI.onOnline((name, data) => {
      if (name === "accounts") { onlineData = data; renderPlaces(); }
      else if (name === "file") {
        const say = {
          saved: `Saved “${data.name}” to Google Drive.`,
          waiting: `Couldn't save “${data.name}” to Google Drive yet. Your edit is safe here and Kula will try again.`,
          conflict: `“${data.name}” had changed on Drive, so your version was saved next to it as “${data.savedAs}”.`,
          viewonly: `“${data.name}” is view only on Google Drive, so your changes aren't going back. Copy it into Kula to keep them.`,
          filed: `Added “${data.name}” to Claude artifacts.`,
          downloaded: `Downloaded “${data.name}”.`,
        }[data.state];
        if (say) hooks.status(say);
        const r = ["filed", "downloaded"].includes(data.state) ? captureVaultRoot() : null;
        if (r) void ensureTree(r, { force: true }).then(() => renderPlaces());
      } else onlineEvent(name, data);
    });
    online("accounts").then((data) => { onlineData = data; renderPlaces(); }).catch(() => {});
  }
  onToolChange(() => renderPlaces());
  // Choosing anything else in the rail leaves the tool page.
  $("homePlaces")?.addEventListener(
    "click",
    (e) => {
      const b = e.target.closest?.(".homePlace");
      if (b && !["inbox", "todo", "keep", "online-add"].includes(b.dataset.place) && !b.dataset.place.startsWith("online:")) closeActiveTool();
    },
    true,
  );

  function goInbox() {
    const root = captureVaultRoot();
    if (!root) {
      hooks.status("Pin your Organized vault folder on Home first — captures land in Inbox/ there.");
      return;
    }
    ui.place = `root:${root.id}`;
    ui.locations[root.id] = "Inbox";
    clearSelection();
    setQuery("", { render: false });
    validatePlace();
    scheduleSaveUi();
    setPlacesOpen(false);
    markInboxLooked();
    const token = ++navToken;
    content.classList.add("is-navigating");
    content.scrollTop = 0;
    renderPlaces();
    if (visible) {
      syncDriveCopies();
      renderHeader();
      renderPathRow();
    }
    requestAnimationFrame(() => {
      if (token !== navToken || !visible) return;
      ensureTree(root).finally(() => {
        if (token !== navToken) return;
        markInboxLooked();
        renderContent();
        renderPreview();
        renderStatus();
        renderPlaces();
        requestAnimationFrame(() => {
          if (token === navToken) content.classList.remove("is-navigating");
        });
      });
    });
  }

  function placeButton({ id, label, icon, count, tintName, tint, active, onClick, onMenu, sub }) {
    const safeLabel = label == null || label === "" ? "Untitled" : String(label);
    const btn = el(
      "button",
      {
        type: "button",
        class: `homePlace${active ? " current" : ""}`,
        "aria-current": active ? "page" : null,
        dataset: { place: id },
        style: tintName ? tintStyle(tintName, tint) : null,
        title: sub ? `${safeLabel} — ${sub}` : safeLabel,
        onclick: onClick,
        oncontextmenu: onMenu
          ? (event) => {
              event.preventDefault();
              onMenu({ x: event.clientX, y: event.clientY });
            }
          : null,
      },
      tint?.emoji ? el("span", { class: "homeTintEmoji", text: tint.emoji }) : tintName ? el("span", { class: "homeTintDot" }) : iconSpan(icon),
      el("span", { class: "homePlaceText" }, el("span", { class: "homePlaceLabel", text: safeLabel }), sub ? el("span", { class: "homePlaceSub", text: sub }) : null),
      count != null && Number.isFinite(Number(count)) ? el("span", { class: "homePlaceCount", text: String(count) }) : null,
    );
    if (onMenu) {
      btn.append(
        el("span", {
          class: "homePlaceMore",
          role: "button",
          tabindex: "-1",
          title: "Folder options",
          html: icons.more,
          onclick: (event) => {
            event.stopPropagation();
            onMenu(event.currentTarget);
          },
        }),
      );
    }
    return btn;
  }

  /** Folders other devices pinned (roots.json) that this one could be the same as. */
  function linkChoices(root) {
    const drive = hooks.getDriveState();
    const mine = new Set(listRoots().filter((r) => r.id !== root.id).map((r) => rootTagId(r)));
    return (drive.remoteRoots || []).filter((r) => r.id !== rootTagId(root) && r.id !== root.id && !mine.has(r.id));
  }

  function linkMenu(root, anchor) {
    const linked = root.linkId ? (hooks.getDriveState().remoteRoots || []).find((r) => r.id === root.linkId) : null;
    showMenu(anchor, [
      { heading: true, label: `Same folder as “${root.name}” on another device` },
      ...linkChoices(root).map((r) => ({
        label: r.name,
        hint: (r.devices || []).join(", "),
        tint: r.name,
        onClick: () => hooks.linkRoot(root.id, r.id).then(() => hooks.status(`“${root.name}” now shows Drive copies from “${r.name}”.`)),
      })),
      root.linkId
        ? { label: `Unlink${linked ? ` from “${linked.name}”` : ""}`, icon: "cloudOff", onClick: () => hooks.linkRoot(root.id, null) }
        : null,
    ].filter(Boolean));
  }

  async function saveSharePack(root) {
    if (!root?.workspaceId || !canUseLocalPack()) {
      hooks.status("Saving a share pack needs the desktop app.");
      return;
    }
    try {
      hooks.status(`Saving share pack for “${root.name}”…`);
      const res = await exportWorkspacePack(root.workspaceId);
      hooks.status(`Saved ${res.path} (${res.fileCount} file${res.fileCount === 1 ? "" : "s"}). Code ${res.verification}.`);
      window.alert(
        `Offline share pack saved:\n${res.path}\n\n` +
          `Send that .kula-share file (USB, email, AirDrop). They open Kula → Join from share pack…\n\n` +
          `Verification code: ${res.verification}`,
      );
    } catch (error) {
      hooks.handleError(error, "Could not save that share pack.");
    }
  }

  async function shareWorkspaceRoot(root) {
    if (!root?.workspaceId || !canUseSyncKit()) {
      hooks.status("Only workspaces can be shared this way. Create one with + → New workspace…");
      return;
    }
    try {
      hooks.status(`Sharing “${root.name}”…`);
      const res = await shareWorkspace(root.workspaceId);
      let copied = false;
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(res.invite);
          copied = true;
        }
      } catch {
        /* fall through to prompt */
      }
      if (!copied) {
        await askText({
          title: "Copy this invite link (Ctrl+C), then Done",
          defaultValue: res.invite,
          okLabel: "Done",
        });
      }
      const where = res.localRelay
        ? `Relay on this PC (${res.relayUrl}). Keep Kula open while they download. Code ${res.verification}.`
        : `Uploaded ${res.fileCount} file${res.fileCount === 1 ? "" : "s"}. Code ${res.verification}.`;
      hooks.status(`${copied ? "Invite copied." : "Copy the invite from the dialog."} ${where}`);
      window.alert(
        (copied
          ? "Invite copied to the clipboard.\n\nShare that link with them. "
          : "Copy the invite link from the previous dialog, then share it. ") +
          `They open Kula → Join workspace invite… and paste it.\n\n` +
          `Verification code (both should match): ${res.verification}\n` +
          (res.localRelay
            ? `\nUsing a local relay on this network. Leave Kula open until they finish downloading.\nRelay: ${res.relayUrl}`
            : `\nRelay: ${res.relayUrl}`),
      );
    } catch (error) {
      if (
        canUseLocalPack() &&
        window.confirm(`Live share failed (${error?.message || error}).\n\nSave an offline .kula-share pack instead?`)
      ) {
        await saveSharePack(root);
        return;
      }
      hooks.handleError(error, "Could not share that workspace.");
    }
  }

  async function joinInviteWithLink(inviteRaw) {
    if (!canUseSyncKit()) {
      hooks.status("Joining a share needs the desktop app.");
      return;
    }
    const invite = String(inviteRaw || "").trim();
    if (!invite) return;
    try {
      hooks.status("Downloading shared workspace…");
      const pinnedRoots = listFolderRoots().filter((r) => r.kind === "electron" && r.path).map((r) => r.path);
      const res = await joinWorkspaceInvite(invite, pinnedRoots);
      const root = addRootPath(res.workspace.path, { workspaceId: res.workspace.id, name: res.workspace.name });
      startWatching(root);
      ui.place = `root:${root.id}`;
      clearSelection();
      saveUi();
      render();
      await ensureTree(root, { force: true, interactive: true });
      hooks.status(
        `Joined “${res.name}” (${res.fileCount} file${res.fileCount === 1 ? "" : "s"}). Verification ${res.verification}.`,
      );
    } catch (error) {
      hooks.handleError(error, "Could not join that invite.");
    }
  }

  async function joinInviteFlow() {
    if (!canUseSyncKit()) {
      hooks.status("Joining a share needs the desktop app.");
      return;
    }
    const invite = await askText({
      title: "Paste the Kula workspace invite link",
      placeholder: "kula://join/…",
      okLabel: "Join",
    });
    if (invite == null || !String(invite).trim()) return;
    await joinInviteWithLink(invite);
  }

  async function joinPackWithPath(packPathRaw) {
    if (!canUseLocalPack()) {
      hooks.status("Opening a share pack needs the desktop app.");
      return;
    }
    const packPath = String(packPathRaw || "").trim();
    if (!packPath) return;
    try {
      hooks.status("Importing share pack…");
      const pinnedRoots = listFolderRoots().filter((r) => r.kind === "electron" && r.path).map((r) => r.path);
      const res = await importWorkspacePack(packPath, pinnedRoots);
      const root = addRootPath(res.workspace.path, { workspaceId: res.workspace.id, name: res.workspace.name });
      startWatching(root);
      ui.place = `root:${root.id}`;
      clearSelection();
      saveUi();
      render();
      await ensureTree(root, { force: true, interactive: true });
      hooks.status(
        `Imported “${res.name}” (${res.fileCount} file${res.fileCount === 1 ? "" : "s"}). Verification ${res.verification}.`,
      );
    } catch (error) {
      hooks.handleError(error, "Could not open that share pack.");
    }
  }

  async function joinPackFlow() {
    if (!canUseLocalPack()) {
      hooks.status("Opening a share pack needs the desktop app.");
      return;
    }
    const packPath = await askText({
      title: "Path to the .kula-share file",
      placeholder: "C:\\…\\something.kula-share",
      okLabel: "Open",
    });
    if (packPath == null || !String(packPath).trim()) return;
    await joinPackWithPath(packPath);
  }

  // Deep links / double-click .kula-share from the OS (main process → preload).
  if (typeof window !== "undefined" && window.electronAPI?.onSyncKitOpenInvite) {
    window.electronAPI.onSyncKitOpenInvite((invite) => {
      void joinInviteWithLink(invite);
    });
  }
  if (typeof window !== "undefined" && window.electronAPI?.onSyncKitOpenPack) {
    window.electronAPI.onSyncKitOpenPack((packPath) => {
      void joinPackWithPath(packPath);
    });
  }

  function terminalItem(root, rel) {
    if (!canOpenTerminal() || root?.kind !== "electron") return null;
    return {
      label: "Open terminal here",
      icon: "terminal",
      title: "Opens the computer's terminal inside this folder",
      onClick: () => {
        void openTerminal(root, rel).then(
          () => hooks.status(`Terminal opened in “${rel ? model.baseName(rel) : root.name || "this folder"}”.`),
          (error) => hooks.handleError(error, "Couldn't open a terminal."),
        );
      },
    };
  }

  function rootMenu(root, anchor) {
    const canLink = hooks.getDriveState().connected && (linkChoices(root).length || root.linkId);
    const wired = openAsFor(root.id, "");
    const wiredName = wired ? model.baseName(wired) : "";
    showMenu(anchor, [
      { label: "Browse folder", icon: "folder", onClick: () => openFolder("", { browse: true }) },
      { label: "Rescan now", icon: "layers", onClick: () => ensureTree(root, { force: true, interactive: true }) },
      canShowInFolder() ? { label: "Show in Explorer", icon: "folder", onClick: () => showInFolder(root, "") } : null,
      terminalItem(root, ""),
      { label: "Set color or emoji…", icon: "palette", onClick: () => pickStyle(anchor, root, "") },
      {
        label: wired ? "Change app file…" : "Make this an app…",
        icon: "search",
        title: "When you open this place, launch a chosen HTML app (writes space.md)",
        onClick: () => pickOpenAsFile(root, ""),
      },
      wired
        ? {
            label: `Clear app (“${wiredName}”)`,
            icon: "cloudOff",
            onClick: () => {
              void clearSpaceApp(root, "").then(
                () => hooks.status(`“${root.name}” opens as a normal folder again.`),
                (error) => hooks.handleError(error, "Couldn't clear the app."),
              );
            },
          }
        : null,
      canLink ? { label: root.linkId ? "Linked to another device…" : "Link with another device…", icon: "link", onClick: () => linkMenu(root, anchor) } : null,
      root.workspaceId && canUseSyncKit()
        ? {
            label: "Share…",
            icon: "cloud",
            title: "Encrypt this workspace and copy an invite link (only these files — not your vault)",
            onClick: () => shareWorkspaceRoot(root),
          }
        : null,
      root.workspaceId && canUseLocalPack()
        ? {
            label: "Save share pack…",
            icon: "download",
            title: "Write an offline .kula-share file (USB / email when the relay is unreachable)",
            onClick: () => saveSharePack(root),
          }
        : null,
      batchOcrMenuItem(root, ""),
      { divider: true },
      {
        label: "Remove from Home",
        icon: "cloudOff",
        onClick: async () => {
          await removeRoot(root.id);
          syncRootText(root, []).catch(() => {});
          trees.delete(root.id);
          delete ui.locations[root.id];
          if (currentRootId() === root.id) ui.place = "";
          validatePlace();
          saveUi();
          render();
          hooks.status(`Removed “${root.name}” from Home. Nothing on disk was changed.`);
        },
      },
    ].filter(Boolean));
  }

  function renderPlaces() {
    const cont = hooks.canContinue();
    const items = [];
    if (cont) {
      items.push(placeButton({ id: "continue", label: "Continue", sub: cont.title, icon: "play", onClick: () => runContinue() }));
    }
    items.push(placeButton({ id: "recent", label: "Recent", icon: "clock", active: ui.place === "recent", onClick: () => goPlace("recent") }));

    items.push(el("div", { class: "homePlacesHeading", text: "Tools" }));
    {
      const n = inboxNewCount();
      items.push(
        placeButton({
          id: "inbox",
          label: "Inbox",
          icon: "inbox",
          count: n > 0 ? n : null,
          active: activeTool() === "inbox" || isInboxFolderView(),
          onClick: () => { try { openTool("inbox"); } catch (err) { hooks.status?.(`Couldn't open the Inbox (${String(err?.message || err).slice(0, 80)}). Showing the folder instead.`); goInbox(); } },
        }),
      );
    }
    items.push(placeButton({ id: "todo", label: "To-do", icon: "list", active: activeTool() === "todo", onClick: () => openTool("todo") }));
    items.push(placeButton({ id: "keep", label: "Keep", icon: "layers", active: activeTool() === "keep", onClick: () => openTool("keep") }));
    items.push(placeButton({
      id: "clipboard",
      label: "Clipboard",
      icon: "keyboard",
      active: activeTool() === "clipboard",
      onClick: () => openTool("clipboard"),
    }));

    const workspaceRoots = listWorkspaceRoots();
    const folderRoots = listFolderRoots();
    if (workspaceRoots.length || canUseWorkspaces()) {
      items.push(el("div", { class: "homePlacesHeading", text: "Workspaces" }));
      for (const root of workspaceRoots) {
        const entry = trees.get(root.id);
        items.push(
          placeButton({
            id: `root:${root.id}`,
            label: root.name,
            tintName: root.name,
            tint: styleFor(root.id, ""),
            count: entry?.tree ? countOf(entry.tree) : null,
            active: ui.place === `root:${root.id}`,
            onClick: () => goPlace(`root:${root.id}`),
            onMenu: (anchor) => rootMenu(root, anchor),
          }),
        );
      }
    }
    syncDriveCopies();
    const drive = hooks.getDriveState();
    const showDrive = drive.connected || otherDriveDocs.length > 0;
    if (folderRoots.length || showDrive || canPickFolders()) items.push(el("div", { class: "homePlacesHeading", text: "Folders" }));
    for (const root of folderRoots) {
      const entry = trees.get(root.id);
      items.push(
        placeButton({
          id: `root:${root.id}`,
          label: root.name,
          tintName: root.name,
          tint: styleFor(root.id, ""),
          count: entry?.tree ? countOf(entry.tree) : null,
          active: ui.place === `root:${root.id}` && !isArtifactsView(),
          onClick: () => goPlace(`root:${root.id}`),
          onMenu: (anchor) => rootMenu(root, anchor),
        }),
      );
    }
    if (showDrive) {
      items.push(
        placeButton({
          id: "drive",
          label: "Other Drive files",
          icon: "cloud",
          count: drive.connected && otherDriveDocs.length ? otherDriveDocs.length : null,
          active: ui.place === "drive",
          onClick: () => goPlace("drive"),
        }),
      );
    }
    const artifacts = artifactsFolder();
    if (artifacts) {
      items.push(
        placeButton({
          id: "artifacts",
          label: "Claude artifacts",
          icon: "sparkle",
          // Sorted notes only: the list page and the sorting rules sit loose in the top folder.
          count: (artifacts.node.dirs || []).reduce((n, dir) => n + countOf(dir), 0),
          active: isArtifactsView(),
          onClick: goArtifacts,
        }),
      );
    }
    if (canOnline) {
      items.push(el("div", { class: "homePlacesHeading", text: "Online" }));
      for (const account of onlineData.accounts) {
        items.push(placeButton({
          id: `online:${account.id}`,
          label: account.label,
          sub: account.expired ? "Sign in again" : "",
          icon: account.kind === "google" ? "cloud" : "sparkle",
          active: activeTool() === "online" && onlineId === account.id,
          onClick: () => goOnline(account.id),
          onMenu: (anchor) => onlineAccountMenu(account, anchor),
        }));
      }
      items.push(placeButton({
        id: "online-add",
        label: "Add account",
        icon: "plus",
        onClick: (event) => onlineMenu(event.currentTarget, [["Google Drive", addGoogleAccount], ["Claude", addClaudeAccount]]),
      }));
    }
    placesList.replaceChildren(...items);
    addFolderBtn.classList.toggle("hidden", !canPickFolders());
  }

  function goPlace(place) {
    ui.place = place;
    clearSelection();
    setQuery("", { render: false });
    validatePlace();
    scheduleSaveUi();
    setPlacesOpen(false);
    const root = currentRoot();
    if (place === "drive") hooks.refreshDrive().catch(() => {}).finally(() => ui.place === "drive" && renderMain());
    const token = ++navToken;
    content.classList.add("is-navigating");
    content.scrollTop = 0;
    // Sidebar + crumbs first; file grid on the next frame (same split as navigate).
    renderPlaces();
    if (visible) {
      syncDriveCopies();
      renderHeader();
      renderPathRow();
    }
    requestAnimationFrame(() => {
      if (token !== navToken || !visible) return;
      if (root) ensureTree(root);
      renderContent();
      renderPreview();
      renderStatus();
      requestAnimationFrame(() => {
        if (token === navToken) content.classList.remove("is-navigating");
      });
    });
    // Pinned folder that is an app (space.md, or a start file chosen earlier): open it instead of the file list.
    // Browse folder / the crumbs still reach the list, because they go through navigate, not here.
    if (root && place.startsWith("root:")) {
      openFolder("", { browse: false });
    }
  }

  function setPlacesOpen(open) {
    rootEl.classList.toggle("placesOpen", Boolean(open) && layout === "narrow");
  }

  async function runContinue() {
    setPlacesOpen(false);
    try {
      await hooks.continueEditing();
    } catch (error) {
      hooks.handleError(error, "Could not continue editing.");
    }
  }

  async function addFolder() {
    try {
      const root = await addRoot();
      if (!root) return;
      startWatching(root);
      ui.place = `root:${root.id}`;
      clearSelection();
      saveUi();
      render();
      await ensureTree(root, { force: true, interactive: true });
      const entry = trees.get(root.id);
      if (entry?.tree) hooks.status(`Added “${root.name}” — ${model.countLabel(entry.tree.pdfCount, entry.tree.mdCount)} found.`);
    } catch (error) {
      hooks.handleError(error, "Could not add that folder.");
    }
  }

  async function exportBundle(root, file) {
    try {
      await exportNoteBundle(absPathFor(root, file.rel), { status: hooks.status });
    } catch (error) {
      hooks.handleError(error, `Could not export ${file.name} with its linked files.`);
    }
  }

  async function sendToNook(root, file) {
    try {
      await sendFileToNook({ absPath: absPathFor(root, file.rel), status: hooks.status });
    } catch (error) {
      hooks.handleError(error, `Could not send ${file.name} to the Nook.`);
    }
  }

  async function sendToTablet(root, file) {
    try {
      await sendFileToTablet({ absPath: absPathFor(root, file.rel), status: hooks.status });
    } catch (error) {
      hooks.handleError(error, `Could not send ${file.name} to the tablet.`);
    }
  }

  function sendToMenuItems(root, file) {
    if (root.kind !== "electron" || !canSendToDevice() || file.cloud) return [];
    const items = [{ heading: true, label: "Send to" }];
    if (canSendToNook() && isSendableToNookName(file.name)) {
      items.push({
        label: "Nook",
        icon: "bundle",
        title: "Choose linked notes, then send a simplified copy to the Nook",
        onClick: () => sendToNook(root, file),
      });
    }
    if (canSendToTablet()) {
      items.push({
        label: "Tablet",
        icon: "external",
        title: "Copy into the tablet drop folder when it’s available (waits if it isn’t)",
        onClick: () => sendToTablet(root, file),
      });
    }
    if (items.length === 1) return [];
    return items;
  }

  async function newWorkspace() {
    if (!canUseWorkspaces()) {
      hooks.status("Workspaces need the desktop app.");
      return;
    }
    const name = await askText({
      title: "Name for the new workspace",
      defaultValue: "Shared work",
      okLabel: "Create",
    });
    if (name == null) return;
    const trimmed = String(name).trim();
    if (!trimmed) {
      hooks.status("Give the workspace a name.");
      return;
    }
    try {
      const pinnedRoots = listFolderRoots().filter((r) => r.kind === "electron" && r.path).map((r) => r.path);
      const created = await createWorkspaceOnDisk(trimmed, { pinnedRoots });
      const root = addRootPath(created.path, { workspaceId: created.id, name: created.name });
      startWatching(root);
      ui.place = `root:${root.id}`;
      clearSelection();
      saveUi();
      render();
      await ensureTree(root, { force: true, interactive: true });
      hooks.status(`Created workspace “${created.name}”. Add files with right-click → Add to workspace.`);
    } catch (error) {
      hooks.handleError(error, "Could not create that workspace.");
    }
  }

  async function addToWorkspace(workspaceRoot, sourceRoot, file, { withLinks = false } = {}) {
    if (!workspaceRoot?.workspaceId) return;
    if (sourceRoot?.workspaceId && sourceRoot.id === workspaceRoot.id) {
      hooks.status("That file is already in this workspace.");
      return;
    }
    try {
      const abs = absPathFor(sourceRoot, file.rel);
      if (withLinks && /\.md$/i.test(file.name)) {
        const pick = await pickLinkedDepth({ noteName: file.name.replace(/\.md$/i, "") });
        if (!pick) return;
        const res = await addNoteWithLinksToWorkspace(workspaceRoot.workspaceId, abs, pick);
        await ensureTree(workspaceRoot, { force: true });
        const n = res.added?.length || 0;
        hooks.status(`Added ${n} file${n === 1 ? "" : "s"} to “${workspaceRoot.name}” (copies; vault originals untouched).`);
      } else {
        await addFileToWorkspace(workspaceRoot.workspaceId, abs);
        await ensureTree(workspaceRoot, { force: true });
        hooks.status(`Added a copy of “${file.name}” to “${workspaceRoot.name}”.`);
      }
    } catch (error) {
      hooks.handleError(error, `Could not add ${file.name} to the workspace.`);
    }
  }

  function workspaceAddMenuItems(sourceRoot, file) {
    if (!canUseWorkspaces() || sourceRoot?.kind !== "electron") return [];
    const workspaces = listWorkspaceRoots().filter((w) => w.id !== sourceRoot.id);
    if (!workspaces.length) {
      return [
        { divider: true },
        { label: "New workspace…", icon: "folder", title: "Create a workspace, then add a copy of this file", onClick: () => newWorkspace() },
      ];
    }
    const items = [{ divider: true }, { heading: true, label: "Add to workspace" }];
    for (const ws of workspaces) {
      items.push({
        label: ws.name,
        icon: "folder",
        onClick: () => addToWorkspace(ws, sourceRoot, file, { withLinks: false }),
      });
      if (/\.md$/i.test(file.name)) {
        items.push({
          label: `${ws.name} (with linked files…)`,
          icon: "bundle",
          title: "Copy this note and the notes/PDFs it links into the workspace",
          onClick: () => addToWorkspace(ws, sourceRoot, file, { withLinks: true }),
        });
      }
    }
    return items;
  }

  /** The pinned folder an absolute path is in (and the path inside it), so imports into a pinned folder don't pin it twice. */
  function rootContaining(absPath) {
    const norm = (p) => String(p || "").replace(/[\\/]+$/, "").replace(/\//g, "\\").toLowerCase();
    const target = norm(absPath);
    for (const root of listRoots()) {
      if (root.kind !== "electron" || !root.path) continue;
      const base = norm(root.path);
      if (target === base) return { root, rel: "" };
      if (target.startsWith(`${base}\\`)) return { root, rel: absPath.replace(/[\\/]+$/, "").slice(root.path.replace(/[\\/]+$/, "").length + 1).split(/[\\/]/).join("/") };
    }
    return null;
  }

  /** Posix rel of an absolute path inside a pinned root, or "". */
  function pathRelInside(root, absPath) {
    if (!root?.path || !absPath) return "";
    const hit = rootContaining(absPath);
    return hit?.root?.id === root.id ? hit.rel : "";
  }

  async function importBundle(source) {
    try {
      const res = await importNoteBundle(source, { status: hooks.status });
      if (!res) return;
      const hit = rootContaining(res.destParent);
      const root = hit?.root || addRootPath(res.destParent);
      const folderRel = hit?.rel ? `${hit.rel}/${res.folderName}` : res.folderName;
      startWatching(root);
      ui.place = `root:${root.id}`;
      ui.locations[root.id] = folderRel;
      clearSelection();
      saveUi();
      render();
      await ensureTree(root, { force: true, interactive: true });
      navigate(folderRel);
      hooks.status(
        res.already
          ? `“${res.folderName}” was already imported with the same files, so nothing changed.`
          : `Imported “${res.folderName}” (${res.fileCount} files) into ${res.destParent}.`,
      );
      const note = findFile(trees.get(root.id), `${folderRel}/${res.rootNote}`);
      if (note) openLocal(root, note);
    } catch (error) {
      hooks.handleError(error, "Could not import that bundle.");
    }
  }

  /* ---------- header, path bar, tools ---------- */

  function renderHeader() {
    const label = placeLabel(ui.place);
    const root = currentRoot();
    const scanning = Boolean(root && trees.get(root.id)?.scanning);
    titleEl.textContent = label || "";
    titleEl.classList.toggle("is-scanning", scanning);
    if (scanning) titleEl.dataset.scanLabel = "Updating…";
    else delete titleEl.dataset.scanLabel;
    syncAskToggle();
  }

  function crumbMenu(root, entry, seg, anchor) {
    if (!seg.rel) {
      const others = listRoots();
      showMenu(anchor, [
        { heading: true, label: "Folders on Home" },
        ...others.map((r) => ({ label: r.name, tint: r.name, tintStyle: styleFor(r.id, ""), active: r.id === root.id, onClick: () => goPlace(`root:${r.id}`) })),
      ]);
      return;
    }
    const sibs = model.siblingsOf(entry.index, seg.rel);
    showMenu(anchor, [
      { heading: true, label: `In ${model.baseName(model.parentRel(seg.rel)) || root.name}` },
      ...sibs
        
        .map((d) => ({
          label: d.name,
          hint: String(countOf(d)),
          tint: d.name,
          tintStyle: styleFor(root.id, d.rel),
          active: d.rel === seg.rel,
          onClick: () => navigate(d.rel),
        })),
    ]);
  }

  function buildCrumbs(root, entry, items, currentRel) {
    const out = [];
    items.forEach((item, i) => {
      if (i > 0) out.push(el("span", { class: "homeCrumbSep", "aria-hidden": "true", text: "›" }));
      if (item.type === "ellipsis") {
        out.push(
          el("button", {
            type: "button",
            class: "homeCrumbEllipsis",
            title: "Show hidden folders",
            text: "…",
            onclick: (event) =>
              showMenu(
                event.currentTarget,
                item.hidden.map((h) => ({ label: h.name, tint: h.name, tintStyle: styleFor(root.id, h.rel), onClick: () => navigate(h.rel) })),
              ),
          }),
        );
        return;
      }
      const isCurrent = item.rel === currentRel;
      const style = styleFor(root.id, item.rel);
      out.push(
        el(
          "span",
          { class: `homeCrumb${isCurrent ? " current" : ""}`, style: tintStyle(item.name, style), dataset: { rel: item.rel } },
          el("button", {
            type: "button",
            class: "homeCrumbName",
            text: style?.emoji ? `${style.emoji} ${item.name}` : item.name,
            "aria-current": isCurrent ? "location" : null,
            onclick: () => navigate(item.rel),
          }),
          el("button", {
            type: "button",
            class: "homeCrumbMenu",
            title: item.rel ? `Other folders next to ${item.name}` : "Other folders on Home",
            "aria-label": item.rel ? `Other folders next to ${item.name}` : "Other folders on Home",
            html: icons.chevDown,
            onclick: (event) => crumbMenu(root, entry, item, event.currentTarget),
          }),
        ),
      );
    });
    return out;
  }

  let fitPathBar = () => {};

  function renderPathRow() {
    const root = currentRoot();
    pathRow.classList.toggle("hidden", !root);
    toolsEl.classList.toggle("hidden", !root);
    if (!root) {
      fitPathBar = () => {};
      return;
    }
    const entry = trees.get(root.id);
    const rel = currentLocation(root);
    upBtn.disabled = !rel;
    const segs = model.pathSegments(root.name, rel);
    fitPathBar = () => {
      let keep = layout === "narrow" ? Math.min(2, segs.length) : segs.length;
      const build = () => pathBar.replaceChildren(...buildCrumbs(root, entry, model.collapseSegments(segs, keep), rel));
      build();
      while (keep > 1 && pathBar.scrollWidth > pathBar.clientWidth + 1) {
        keep -= 1;
        build();
      }
    };
    fitPathBar();
    renderTools(root, rel);
  }

  function normalizeViewMode(mode) {
    return mode === "list" || mode === "map" || mode === "atlas" ? mode : mode === "grid" ? "grid" : "";
  }

  /** Per-folder mode, then this pin's root mode, then last-used default. */
  function viewModeFor(root, rel) {
    const exact = normalizeViewMode(ui.views[`${root.id}:${rel}`]);
    if (exact) return exact;
    if (rel) {
      const pin = normalizeViewMode(ui.views[`${root.id}:`]);
      if (pin) return pin;
    }
    return normalizeViewMode(ui.views.default) || "grid";
  }

  function kindOptions(root) {
    const tree = trees.get(root.id)?.tree;
    return {
      show: ui.kind !== "all" || Boolean(tree?.mdCount || tree?.otherCount),
      other: Boolean(tree?.otherCount) || ui.kind === "other",
    };
  }

  function renderTools(root, rel) {
    const mode = viewModeFor(root, rel);
    // Path row stays crumbs + one Arrange control (and a deep chip only while that scope is on).
    const deepChip = ui.deep
      ? el(
          "button",
          { type: "button", class: "homeTool homeDeepChip", title: "Showing everything below this folder. Click to turn off.", onclick: toggleDeep },
          el("span", { text: "Everything below" }),
          el("span", { class: "x", text: "×", "aria-hidden": "true" }),
        )
      : null;
    const arrangeBtn = el(
      "button",
      {
        type: "button",
        class: "homeTool homeArrangeBtn",
        title: "Arrange layout, filters, and sort",
        "aria-haspopup": "dialog",
        "aria-label": "Arrange",
      },
      iconSpan(mode === "list" ? "list" : mode === "map" ? "map" : "grid"),
      el("span", { class: "homeArrangeBtnLabel", text: "Arrange" }),
      el("span", { html: icons.chevDown }),
    );
    arrangeBtn.onclick = () =>
      showArrangeSheet(arrangeBtn, {
        mode: () => viewModeFor(root, currentLocation(root)),
        kind: () => ui.kind,
        sort: () => ui.sort,
        deep: () => ui.deep,
        mapMetric: () => ui.mapMetric,
        showKinds: () => kindOptions(root).show,
        showOther: () => kindOptions(root).other,
        onMode: (next) => setViewMode(root, currentLocation(root), next),
        onKind: setKind,
        onSort: setSort,
        onDeep: toggleDeep,
        onMapMetric: setMapMetric,
      });
    toolsEl.replaceChildren(...[deepChip, arrangeBtn].filter(Boolean));
  }

  function toggleDeep() {
    ui.deep = !ui.deep;
    saveUi();
    renderMain();
    refreshArrangeSheet();
  }

  function setKind(kind) {
    ui.kind = kind;
    saveUi();
    renderPlaces();
    renderMain();
    refreshArrangeSheet();
  }

  function setViewMode(root, rel, mode) {
    const next = mode === "list" || mode === "map" || mode === "atlas" ? mode : "grid";
    ui.views[`${root.id}:${rel}`] = next;
    if (!rel) ui.views[`${root.id}:`] = next;
    ui.views.default = next;
    saveUi();
    renderMain();
    refreshArrangeSheet();
  }

  function setMapMetric(metric) {
    ui.mapMetric = metric === "recency" ? "recency" : "size";
    saveUi();
    renderMain();
    refreshArrangeSheet();
  }

  function setSort(sort) {
    ui.sort = sort;
    saveUi();
    renderMain();
    refreshArrangeSheet();
  }

  function navigate(rel) {
    const root = currentRoot();
    if (!root) return;
    const wasArtifacts = isArtifactsView();
    ui.locations[root.id] = rel;
    if (wasArtifacts !== isArtifactsView()) renderPlaces();
    clearSelection();
    setQuery("", { render: false });
    scheduleSaveUi();
    content.scrollTop = 0;
    if (rel === "Inbox" || String(rel).toLowerCase() === "inbox") markInboxLooked();
    // Phase A: update crumbs/title immediately so the click feels answered.
    const token = ++navToken;
    content.classList.add("is-navigating");
    if (visible) {
      syncDriveCopies();
      renderHeader();
      renderPathRow();
      // Big folders: swap the old grid for a skeleton this frame so it doesn't sit frozen.
      const entry = trees.get(root.id);
      const node = entry?.index?.get(rel) || (rel === "" ? entry?.tree : null);
      const heavy = ((node?.files?.length || 0) + (node?.dirs?.length || 0)) > 48;
      if (heavy) {
        lastContentSig = "";
        reconcileChildren(content, [keyed(skeletonCards(10), "nav-skeleton")]);
      }
    }
    // Phase B: build the file grid after the browser paints the chrome (no slide — instant swap).
    requestAnimationFrame(() => {
      if (token !== navToken || !visible) return;
      renderContent();
      renderPreview();
      renderStatus();
      requestAnimationFrame(() => {
        if (token === navToken) content.classList.remove("is-navigating");
      });
    });
  }

  /* ---------- content ---------- */

  function sectionHead(text, extra) {
    return el("div", { class: "homeSectionHead" }, el("span", { text }), extra ? el("span", { class: "homeSectionExtra", text: extra }) : null);
  }

  function messageCard(title, body, actions = []) {
    return el(
      "div",
      { class: "homeMessage" },
      el("div", { class: "homeMessageTitle", text: title }),
      body ? el("div", { class: "homeMessageBody", text: body }) : null,
      actions.length ? el("div", { class: "homeMessageActions" }, actions) : null,
    );
  }

  function actionButton(label, onClick, primary = false) {
    return el("button", { type: "button", class: primary ? "primary" : "btn-secondary", text: label, onclick: onClick });
  }

  function matchingFoldersBelow(node, q) {
    const tokens = String(q).toLowerCase().split(/\s+/).filter(Boolean);
    if (!tokens.length) return [];
    const out = [];
    (function walk(n) {
      for (const d of n.dirs) {
        const hay = d.name.toLowerCase();
        if (tokens.every((t) => hay.includes(t))) out.push(d);
        walk(d);
      }
    })(node);
    return out.slice(0, 24);
  }

  function renderRootContent(root) {
    const entry = trees.get(root.id);
    const parts = [];
    if (entry?.error) {
      const needsPermission = entry.error instanceof FolderPermissionError;
      const msg = needsPermission
        ? messageCard(`Allow access to “${root.name}”`, "The browser needs your OK each session before it can read this folder.", [
            actionButton("Allow access", () => ensureTree(root, { force: true, interactive: true }), true),
          ])
        : messageCard(`Couldn't read “${root.name}”`, String(entry.error?.message || entry.error), [
            actionButton("Try again", () => ensureTree(root, { force: true, interactive: true }), true),
            actionButton("Remove from Home", () => rootMenu(root, content)),
          ]);
      if (!entry.tree) return [msg];
      parts.push(msg);
    }
    if (!entry?.tree) return [keyed(skeletonCards(10), "skeleton")];

    const rel = currentLocation(root);
    const node = entry.index.get(rel) || entry.tree;
    const q = query.trim();
    const deep = ui.deep || Boolean(q);
    const mode = viewModeFor(root, rel);

    if (entry.truncated) {
      parts.push(keyed(el("div", { class: "homeBanner", text: "This folder is very large — showing the first 20,000 files." }), "banner"));
    }

    if (isInboxFolderView()) {
      const total = inboxCaptureFiles(allFilesOf(root)).length;
      parts.push(
        keyed(
          el(
            "div",
            { class: "homeBanner homeInboxBanner" },
            el("span", {
              text: total
                ? `${total} capture${total === 1 ? "" : "s"} waiting.`
                : "Inbox is empty. Add a link, a thought or a file.",
            }),
            total ? actionButton("Review Inbox", () => void openTool("inbox"), true) : null,
            actionButton("Add", () => openQuickCapture({ status: hooks.status }), !total),
          ),
          "inbox-banner",
        ),
      );
    }

    if (mode === "map" && !deep) {
      parts.push(...renderMapContent(root, node, q));
      if (q) parts.push(textSection(root, node, q, null));
      return parts;
    }
    if (mode === "atlas" && !deep) {
      parts.push(...renderAtlasContent(root, node, q));
      return parts;
    }

    const dirs = (q ? matchingFoldersBelow(node, q) : deep ? [] : node.dirs);
    if (dirs.length) {
      const dense = dirs.length > model.DENSE_FOLDER_MIN;
      parts.push(keyed(sectionHead(q ? "Matching folders" : "Folders", String(dirs.length)), "head:folders"));
      parts.push(
        keyed(
          el(
            "div",
            { class: `homeFolders${dense ? " dense" : ""}` },
            dirs.map((d) => {
              const chain = q ? { node: d, label: d.name } : model.compactChain(d);
              const tile = folderTile(chain.node, { label: chain.label, dense, style: styleFor(root.id, chain.node.rel), ...countsOf(chain.node) });
              if (q && d.rel.includes("/")) tile.title = d.rel.split("/").join(" / ");
              return keyed(tile, `dir:${chain.node.rel}`);
            }),
          ),
          "folders",
          { box: true },
        ),
      );
    }

    let files = deep ? model.collectDeep(node) : node.files.map((f) => ({ ...f, dirRel: "" }));
    const studyFiles = new Map(files.filter((f) => /\s-\sStudy\.md$/i.test(f.name)).map((f) => [f.rel.toLowerCase(), f]));
    files = model.filterFiles(model.filterByKind(files, ui.kind), q);
    const groups = model.groupFiles(files, { sort: ui.sort, deep });
    renderedGroups = groups;
    thumbTargets.clear();

    const noun = ui.kind === "md" ? "notes" : ui.kind === "pdf" ? "PDFs" : ui.kind === "other" ? "other files" : "files";
    if (!files.length && !dirs.length) {
      if (q) {
        const empty = messageCard(`Nothing matches “${q}”`, `Searched names and text in ${node.rel ? model.baseName(node.rel) : root.name} and every folder inside it.`);
        parts.push(textSection(root, node, q, empty));
      } else {
        parts.push(messageCard(`No ${noun} here`, deep ? "Nothing in this folder or below." : `This folder has no ${noun} of its own.`));
      }
      return parts;
    }

    if (files.length) {
      const label = q ? "Matching names" : deep ? `${files.length} ${noun} in this folder and below` : null;
      if (!groups.some((g) => g.label) || label) parts.push(keyed(sectionHead(label || "Files", label && !q ? null : String(files.length)), "head:files"));
      for (const group of groups) {
        const box = keyed(el("section", { class: "homeGroup", dataset: { group: group.key } }), `group:${group.key}`, { box: true });
        const soleGroup = groups.length === 1 && group.key === "dir:";
        if (group.label && !soleGroup) box.append(keyed(el("div", { class: `homeGroupHead${group.letter ? " letter" : ""}`, text: group.label }), "groupHead"));
        const container = keyed(el("div", { class: mode === "list" ? "homeList" : "homeGrid" }), `items:${mode}`, { box: true });
        for (const file of group.files) {
          const key = thumbKey(root.id, file);
          thumbTargets.set(key, { root, file, showFolder: deep && !group.key.startsWith("dir:") });
          const opts = {
            thumbKey: key,
            thumb: peekThumb(key),
            noteMeta: model.isNoteName(file.name) ? peekNoteMeta(key) : null,
            selected: isSelected(file.rel),
            showFolder: deep && !group.key.startsWith("dir:"),
            tintName: null,
            stats: statsOf(root, file),
          };
          const item = mode === "list" ? fileRow(file, opts) : fileCard(file, opts);
          if (studyFiles.size && model.isPdfName(file.name)) {
            const study = studyFiles.get(`${model.parentRel(file.rel) ? `${model.parentRel(file.rel)}/` : ""}${studyFileName(file.name)}`.toLowerCase());
            if (study) addStudyBadge(item, root, study);
          }
          container.append(keyed(item, `file:${root.id}|${file.rel}`));
        }
        box.append(container);
        parts.push(box);
      }
    }
    if (q) parts.push(textSection(root, node, q, null));
    return parts;
  }

  /** Folder mosaic on top; file squares below (scroll the page to see them). */
  function renderMapContent(root, node, q) {
    thumbTargets.clear();
    renderedGroups = [];
    const statsFor = (f) => statsOf(root, f);
    const raw = model.mapChildren(node, statsFor, { kind: ui.kind, query: q, metric: ui.mapMetric });
    const folders = model.prepareMapItems(raw);
    const files = model.prepareMapFiles(raw);
    if (!folders.length && !files.length) {
      if (q) return [messageCard(`Nothing matches “${q}”`, `Searched names in ${node.rel ? model.baseName(node.rel) : root.name}.`)];
      return [messageCard("Nothing here", "This folder is empty.")];
    }
    const parts = [];
    if (folders.length) {
      const touches = folders.map((it) => it.lastTouch).filter(Boolean);
      const minTouch = touches.length ? Math.min(...touches) : 0;
      const maxTouch = touches.length ? Math.max(...touches) : 0;
      const boxH = model.mapBoardHeight(folders.length, MAP_BOX_H);
      const gap = 4;
      const laid = model.layoutTreemap(folders, MAP_BOX_W, boxH).map((cell) => ({
        ...cell,
        x: cell.x + gap / 2,
        y: cell.y + gap / 2,
        w: Math.max(0, cell.w - gap),
        h: Math.max(0, cell.h - gap),
      }));
      const board = el("div", {
        class: "homeMap",
        role: "img",
        "aria-label": "Map of folders here",
        style: { aspectRatio: `${MAP_BOX_W} / ${boxH}` },
      });
      for (const cell of laid) {
        const sub = [model.formatFileSize(cell.bytes), model.countLabel(cell.pdfCount, cell.mdCount, cell.otherCount)].filter(Boolean).join(" · ");
        board.append(
          keyed(
            mapCell(cell, {
              rect: cell,
              boxW: MAP_BOX_W,
              boxH,
              brightness: model.mapBrightness(cell.lastTouch, minTouch, maxTouch),
              style: styleFor(root.id, cell.rel),
              sub,
            }),
            `map:${root.id}|${cell.rel}`,
          ),
        );
      }
      parts.push(keyed(sectionHead("Folders", String(folders.length)), "head:map-folders"));
      parts.push(keyed(board, "map", { box: true }));
    }

    if (files.length) {
      const touches = files.map((it) => it.lastTouch).filter(Boolean);
      const minTouch = touches.length ? Math.min(...touches) : 0;
      const maxTouch = touches.length ? Math.max(...touches) : 0;
      const strip = el("div", { class: "homeMapFiles", role: "list", "aria-label": "Files in this folder" });
      for (const file of files) {
        const sub = [model.formatFileSize(file.bytes), model.formatWhen(file.lastTouch)].filter(Boolean).join(" · ");
        strip.append(
          keyed(
            mapFileTile(file, {
              brightness: model.mapBrightness(file.lastTouch, minTouch, maxTouch),
              selected: isSelected(file.rel),
              sub,
            }),
            `mapfile:${root.id}|${file.rel}`,
          ),
        );
      }
      parts.push(keyed(sectionHead("Files", String(files.length)), "head:map-files"));
      parts.push(keyed(strip, "map-files", { box: true }));
    }
    return parts;
  }

  /** Atlas: readable places + connections (not the Map treemap). */
  const atlasByRoot = new Map();
  let atlasLoadToken = 0;

  function renderAtlasContent(root, node, q) {
    const parts = [];
    parts.push(
      keyed(
        el("div", {
          class: "homeMapHint",
          text: "Atlas: where to look — places and links. Type in search to rank notes. Map (Arrange) is for folder size and recent use.",
        }),
        "atlas-hint",
      ),
    );
    const cached = atlasByRoot.get(root.id);
    if (!cached?.notes) {
      parts.push(keyed(el("p", { class: "mini", text: "Loading places from this vault…" }), "atlas-loading"));
      const token = ++atlasLoadToken;
      const probe = absPathFor(root, node.rel || "") || absPathFor(root, "") || root.path;
      void (async () => {
        try {
          const raw = await (typeof window !== "undefined" && window.electronAPI?.atlasVaultNotes
            ? window.electronAPI.atlasVaultNotes(probe)
            : null);
          const mod = await import("../atlas/atlasGraph.js");
          if (token !== atlasLoadToken) return;
          atlasByRoot.set(root.id, {
            notes: mod.buildAtlasNotes(raw || { notes: [] }),
            at: Date.now(),
            truncated: Boolean(raw?.truncated),
            where: mod.atlasWhere,
            related: mod.atlasRelated,
          });
          render();
        } catch {
          if (token !== atlasLoadToken) return;
          atlasByRoot.set(root.id, { notes: [], at: Date.now(), error: true });
          render();
        }
      })();
      return parts;
    }
    if (cached.error) {
      parts.push(keyed(messageCard("Couldn't load Atlas", "Open a vault folder (with .obsidian) on Home and try again."), "atlas-err"));
      return parts;
    }

    const folder = (node.rel || "").replace(/\\/g, "/");
    const hits = cached.where(cached.notes, q || "", { limit: 24, folder: folder || null });
    if (!hits.length) {
      parts.push(
        keyed(
          messageCard(q ? `Nothing matches “${q}”` : "No notes here yet", q ? "Try another word or clear search." : "Markdown notes in this vault show up as places."),
          "atlas-empty",
        ),
      );
      return parts;
    }

    parts.push(keyed(sectionHead(q ? "Places" : "Places here", String(hits.length)), "head:atlas-places"));
    const list = el("div", { class: "homeAtlasList", role: "list" });
    for (const hit of hits) {
      const file = findFile(trees.get(root.id), hit.path) || { rel: hit.path, name: hit.title };
      const row = el(
        "button",
        {
          type: "button",
          class: "homeAtlasRow homeJump",
          "data-rel": hit.path,
          role: "listitem",
          onclick: () => {
            const f = findFile(trees.get(root.id), hit.path);
            if (f) openLocal(root, f);
            else hooks.status?.(hit.path);
          },
        },
        el("span", { class: "homeAtlasTitle", text: hit.title }),
        el("span", { class: "homeAtlasWhy mini", text: [hit.why, hit.dir].filter(Boolean).join(" · ") }),
      );
      list.append(keyed(row, `atlas:${hit.path}`));
    }
    parts.push(keyed(list, "atlas-list", { box: true }));

    const focusRel = hits[0]?.path;
    if (focusRel) {
      const neigh = cached.related(cached.notes, focusRel, { limit: 16 });
      const connected = [...(neigh.connected || []), ...(neigh.sharedTags || [])].slice(0, 12);
      if (connected.length) {
        parts.push(keyed(sectionHead("Connected", String(connected.length)), "head:atlas-conn"));
        const clist = el("div", { class: "homeAtlasList", role: "list" });
        for (const hit of connected) {
          clist.append(
            keyed(
              el(
                "button",
                {
                  type: "button",
                  class: "homeAtlasRow homeJump",
                  "data-rel": hit.path,
                  onclick: () => {
                    const f = findFile(trees.get(root.id), hit.path);
                    if (f) openLocal(root, f);
                  },
                },
                el("span", { class: "homeAtlasTitle", text: hit.title }),
                el("span", { class: "homeAtlasWhy mini", text: hit.why }),
              ),
              `atlas-c:${hit.path}`,
            ),
          );
        }
        parts.push(keyed(clist, "atlas-conn", { box: true }));
      }
      if (neigh.alsoHere?.length) {
        parts.push(keyed(sectionHead("Also here", String(neigh.alsoHere.length)), "head:atlas-here"));
        const hlist = el("div", { class: "homeAtlasList", role: "list" });
        for (const hit of neigh.alsoHere.slice(0, 10)) {
          hlist.append(
            keyed(
              el(
                "button",
                {
                  type: "button",
                  class: "homeAtlasRow homeJump",
                  "data-rel": hit.path,
                  onclick: () => {
                    const f = findFile(trees.get(root.id), hit.path);
                    if (f) openLocal(root, f);
                  },
                },
                el("span", { class: "homeAtlasTitle", text: hit.title }),
                el("span", { class: "homeAtlasWhy mini", text: hit.why }),
              ),
              `atlas-h:${hit.path}`,
            ),
          );
        }
        parts.push(keyed(hlist, "atlas-here", { box: true }));
      }
    }
    if (cached.truncated) {
      parts.push(keyed(el("p", { class: "mini", text: "Vault is large — Atlas shows the first 5 000 notes." }), "atlas-trunc"));
    }
    return parts;
  }

  /** Where a Recents entry lives: its pinned folder and file (for thumbnails and progress), when it's in one. */
  function recentLocation(item) {
    const path = item?.sourcePath || "";
    const hit = path ? rootContaining(path) : null;
    if (!hit?.rel) return null;
    const file = findFile(trees.get(hit.root.id), hit.rel);
    return file ? { root: hit.root, file } : null;
  }

  /** "Folder" a Recents entry sits in, from its path. */
  function recentWhere(item) {
    const parts = String(item?.sourcePath || "").split(/[\\/]/).filter(Boolean);
    return parts.length > 1 ? parts[parts.length - 2] : "";
  }

  /** File name of a Recents entry (notes store their name; fall back to the path's last segment). */
  function recentName(item) {
    const raw = String(item?.pdfName || item?.sourcePath || "Untitled");
    return raw.split(/[\\/]/).pop() || raw;
  }

  function recentIsNote(item) {
    return !model.isPdfName(recentName(item));
  }

  function renderScrubber(groups) {
    const letters = groups.filter((g) => g.letter).map((g) => g.letter);
    scrubber.classList.toggle("hidden", letters.length < 2);
    if (letters.length < 2) {
      scrubber.replaceChildren();
      return;
    }
    scrubber.replaceChildren(...letters.map((l) => el("button", { type: "button", class: "homeScrubLetter", text: l, dataset: { letter: l } })));
  }

  function scrollToLetter(letter) {
    const head = content.querySelector(`[data-group="letter:${CSS.escape(letter)}"]`);
    if (head) content.scrollTop = head.offsetTop - 4;
  }

  function recentContent() {
    const parts = [];
    const cont = hooks.canContinue();
    if (cont) {
      parts.push(
        el(
          "button",
          { type: "button", class: "homeContinue", onclick: () => runContinue() },
          iconSpan(cont.kind === "board" ? "board" : "play", "homeContinueIco"),
          el("span", { class: "homeContinueText" }, el("span", { class: "homeContinueLabel", text: "Continue editing" }), el("span", { class: "homeContinueTitle", text: cont.title })),
        ),
      );
    }
    const q = query.trim().toLowerCase();
    const items = hooks.listRecent().filter((it) => !q || String(it.pdfName || "").toLowerCase().includes(q));
    const roots = listRoots();
    if (!items.length && !roots.length && !q) {
      parts.push(
        messageCard("Your files, organized the way your folders already are", "Add a folder from this device to browse it here, nested exactly as it is on disk. Recently opened PDFs and notes also show up here.", [
          canPickFolders() ? actionButton("Add a folder", () => addFolder(), true) : null,
          actionButton("Open a file", () => hooks.openFilePicker(), !canPickFolders()),
        ].filter(Boolean)),
      );
      return parts;
    }
    if (!items.length) {
      parts.push(messageCard(q ? `No recent files match “${query.trim()}”` : "Nothing opened yet", q ? "" : "Files you open or edit will show up here."));
      return parts;
    }
    parts.push(sectionHead("Recently opened", String(items.length)));
    parts.push(
      el(
        "div",
        { class: "homeGrid" },
        items.map((item, i) => {
          const when = model.formatWhen(Date.parse(item.lastEditedAt || item.lastOpenedAt || 0));
          const badges = [];
          if (item.drivePdfFileId) badges.push("Drive");
          if (item.cached) badges.push("offline");
          const isNote = recentIsNote(item);
          const loc = recentLocation(item);
          const key = !isNote && loc ? thumbKey(loc.root.id, loc.file) : "";
          const thumbUrl = key ? peekThumb(key)?.url || "" : "";
          if (key && loc && !thumbUrl) {
            requestThumb(key, () => readRootFile(loc.root, loc.file.rel), { size: loc.file.size }).then((thumb) => {
              if (!thumb?.url || ui.place !== "recent") return;
              const card = content.querySelectorAll(".homeItemCard")[i];
              const box = card?.querySelector(".homeThumb");
              if (box && !box.classList.contains("loaded")) {
                box.classList.add("loaded");
                box.classList.remove("noimg");
                box.replaceChildren(el("img", { src: thumb.url, alt: "", draggable: "false" }));
              }
            });
          }
          return itemCard({
            title: model.displayName(recentName(item)),
            meta: [recentWhere(item), when].filter(Boolean).join(" · "),
            icon: isNote ? "note" : "doc",
            thumbUrl,
            badges,
            onClick: () => hooks.openRecent(item).catch((error) => hooks.handleError(error, "Could not reopen recent file.")),
          });
        }),
      ),
    );
    return parts;
  }

  function driveContent() {
    const drive = hooks.getDriveState();
    if (!drive.connected) {
      return [
        messageCard(
          "Sync is off",
          drive.available
            ? "Connect Google Drive to reach files you've opened or edited from your laptop and tablet."
            : "Open the desktop app or Start-Web.bat to use Google Drive sync.",
          drive.available ? [actionButton("Connect Google Drive", () => hooks.openAccount(), true)] : [],
        ),
      ];
    }
    syncDriveCopies();
    const parts = [driveUsageLine(drive)];
    const q = query.trim().toLowerCase();
    const matches = otherDriveDocs.filter(({ doc }) => !q || String(doc.name || "").toLowerCase().includes(q));
    if (!matches.length) {
      parts.push(
        messageCard(
          q ? `No other Drive files match “${query.trim()}”` : "Everything on Drive has a home",
          q ? "" : "Drive copies of files in your pinned folders show up inside those folders. Files saved from elsewhere, or from folders not pinned on this device, land here.",
        ),
      );
      return parts;
    }
    const groups = new Map();
    for (const item of matches) {
      const key = item.tag?.rootName || "";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    }
    const ordered = [...groups.entries()].sort(([a], [b]) => (a ? (b ? model.naturalCompare(a, b) : -1) : 1));
    for (const [rootName, items] of ordered) {
      const box = el("section", { class: "homeGroup" });
      box.append(
        el(
          "div",
          { class: "homeGroupHead" },
          rootName ? `From “${rootName}” on another device` : "Saved without a folder",
          rootName ? el("span", { class: "homeGroupHint", text: " — pin a folder with this name to see these inside it" }) : null,
        ),
      );
      box.append(
        el(
          "div",
          { class: "homeGrid" },
          items.map(({ doc, tag }) =>
            itemCard({
              title: model.displayName(doc.name || "Untitled.pdf"),
              meta: [
                tag?.rel && model.parentRel(tag.rel) ? model.parentRel(tag.rel).split("/").join(" / ") : "",
                doc.modifiedTime ? model.formatWhen(Date.parse(doc.modifiedTime)) : "",
                doc.size ? model.formatFileSize(doc.size) : "",
              ]
                .filter(Boolean)
                .join(" · "),
              badges: doc.projectFileId ? ["notes"] : [],
              icon: "cloud",
              onClick: () => hooks.openDriveDoc(doc).catch((error) => hooks.handleError(error, "Failed to open Drive PDF.")),
            }),
          ),
        ),
      );
      parts.push(box);
    }
    return parts;
  }

  function driveUsageLine(drive) {
    const usage = drive.usage;
    if (!usage) return null;
    const used = usage.pdfBytes + usage.notesBytes;
    const pct = Math.min(100, Math.round((used / DRIVE_CAP_BYTES) * 100));
    return el(
      "div",
      { class: `homeDriveUsage${used > DRIVE_CAP_BYTES ? " over" : ""}` },
      el(
        "div",
        { class: "homeDriveUsageText" },
        el("strong", { text: `Drive: ${model.formatFileSize(used)} of ${model.formatFileSize(DRIVE_CAP_BYTES)}` }),
        ` · ${usage.pdfCount} PDF${usage.pdfCount === 1 ? "" : "s"} · ${usage.notesCount} note file${usage.notesCount === 1 ? "" : "s"}`,
      ),
      el("span", { class: "homeDriveUsageBar" }, el("span", { style: { width: `${Math.max(2, pct)}%` } })),
      actionButton("Free up space now", () => freeUpSpace("manual")),
    );
  }

  /* ---------- keeping Drive small ---------- */

  function localFileAt(rootId, rel) {
    const dir = trees.get(rootId)?.baseIndex?.get(model.parentRel(rel));
    return dir?.files.find((f) => f.rel === rel) || null;
  }

  /**
   * Drive PDFs with whether this device has the same bytes on disk right now
   * (fingerprint of a file still in its scanned folder, or same path and size)
   * and when they were last used anywhere.
   */
  function evictionDocs() {
    const drive = hooks.getDriveState();
    const onDiskFps = new Set();
    const lastOpenByFp = new Map();
    for (const rec of allStats()) {
      if (!rec.fingerprint) continue;
      if (rec.lastOpenedAt) lastOpenByFp.set(rec.fingerprint, Math.max(lastOpenByFp.get(rec.fingerprint) || 0, rec.lastOpenedAt));
      const local = localFileAt(rec.rootId, rec.rel);
      if (local && (!rec.size || rec.size === local.size)) onDiskFps.add(rec.fingerprint);
    }
    const aliases = tagAliases(drive.remoteRoots);
    return (drive.docs || []).map((doc) => {
      const fp = doc.appProperties?.fingerprint || "";
      const size = Number(doc.size) || 0;
      const tag = readSourceTag(doc.appProperties);
      const root = tag && (rootForTagId(aliases.get(tag.rootId) || tag.rootId) || rootForTagId(tag.rootId));
      const samePath = root ? localFileAt(root.id, tag.rel) : null;
      return {
        id: doc.id,
        name: doc.name,
        size,
        hasLocal: Boolean((fp && onDiskFps.has(fp)) || (samePath && size && samePath.size === size)),
        lastUsed: Math.max(lastOpenByFp.get(fp) || 0, Date.parse(doc.viewedByMeTime || "") || 0, Date.parse(doc.modifiedTime || "") || 0),
      };
    });
  }

  async function freeUpSpace(mode) {
    const drive = hooks.getDriveState();
    if (!drive.connected) return;
    const capBytes = DRIVE_CAP_BYTES - (Number(drive.usage?.notesBytes) || 0);
    const plan = model.planDriveEviction(evictionDocs(), { capBytes, maxAgeDays: DRIVE_MAX_AGE_DAYS, mode });
    if (!plan.evict.length) {
      if (mode === "manual") {
        hooks.status(
          plan.totalBytes > capBytes
            ? "Nothing safe to remove: the remaining Drive PDFs aren't on this device."
            : `Nothing to free up — no Drive PDF that's also on this device has gone unused for ${DRIVE_MAX_AGE_DAYS} days.`,
        );
      }
      return;
    }
    const freed = plan.totalBytes - plan.afterBytes;
    if (mode === "manual") {
      const names = plan.evict.slice(0, 8).map((d) => `• ${d.name}`).join("\n");
      const more = plan.evict.length > 8 ? `\n…and ${plan.evict.length - 8} more` : "";
      const ok = window.confirm(
        `Move ${plan.evict.length} PDF${plan.evict.length === 1 ? "" : "s"} (${model.formatFileSize(freed)}) to the Drive trash?\n\n` +
          `Each one is also on this device, and your notes stay on Drive. You can restore them from the Drive trash for 30 days.\n\n${names}${more}`,
      );
      if (!ok) return;
    }
    try {
      await hooks.trashDriveFiles(plan.evict.map((d) => d.id));
      hooks.status(`Freed ${model.formatFileSize(freed)} on Drive (${plan.evict.length} PDF${plan.evict.length === 1 ? "" : "s"} moved to the Drive trash).`);
    } catch (error) {
      hooks.handleError(error, "Could not free up Drive space.");
    }
  }

  /** Over the cap: trim the oldest local-backed copies, at most once a day. */
  function maybeAutoEvict() {
    const drive = hooks.getDriveState();
    const usage = drive.usage;
    if (!drive.connected || !usage || usage.pdfBytes + usage.notesBytes <= DRIVE_CAP_BYTES) return;
    const last = Number(localStorage.getItem(AUTO_EVICT_KEY)) || 0;
    if (Date.now() - last < AUTO_EVICT_EVERY_MS) return;
    try {
      localStorage.setItem(AUTO_EVICT_KEY, String(Date.now()));
    } catch {
      /* best-effort */
    }
    freeUpSpace("auto");
  }

  function boardsContent() {
    const drive = hooks.getDriveState();
    const cont = hooks.canContinue();
    const q = query.trim().toLowerCase();
    const cards = [
      itemCard({ title: "New board", meta: "Lay out several PDFs side by side", icon: "plus", className: "homeNewCard", onClick: () => hooks.newBoard() }),
    ];
    if (cont?.kind === "board") {
      cards.push(itemCard({ title: cont.title, meta: "On this device", badges: ["continue"], icon: "board", onClick: () => runContinue() }));
    }
    for (const board of drive.connected ? drive.boards || [] : []) {
      if (q && !String(board.name || "").toLowerCase().includes(q)) continue;
      cards.push(
        itemCard({
          title: board.name || "Untitled board",
          meta: board.modifiedTime ? model.formatWhen(Date.parse(board.modifiedTime)) : "",
          badges: ["Drive"],
          icon: "board",
          onClick: () => hooks.openDriveBoard(board).catch((error) => hooks.handleError(error, "Failed to open Drive board.")),
        }),
      );
    }
    return [sectionHead("Boards"), el("div", { class: "homeGrid" }, cards)];
  }

  /** Everything the file area of a pinned folder shows; null for places that always redraw. */
  function contentSignature(root, key) {
    if (!root) return null;
    const entry = trees.get(root.id);
    const rel = currentLocation(root);
    return [key, entry?.rev || 0, entry?.error ? 1 : 0, statsRev, styleRev, selectedRel || "", viewModeFor(root, rel), layout].join("\u0001");
  }

  function renderContent({ passive = false } = {}) {
    const root = currentRoot();
    const key = root ? `${ui.place}|${currentLocation(root)}|${ui.deep}|${ui.sort}|${ui.kind}|${ui.mapMetric}|${query}` : `${ui.place}|${query}`;
    const sig = contentSignature(root, key);
    if (passive && sig && sig === lastContentSig && content.childElementCount) return false;
    lastContentSig = sig || "";
    contentRenders += 1;
    const keepScroll = key === lastContentKey ? content.scrollTop : 0;
    let parts;
    renderedGroups = [];
    if (root) {
      parts = renderRootContent(root);
    } else if (ui.place === "drive") {
      parts = driveContent();
    } else if (ui.place === "boards") {
      parts = boardsContent();
    } else {
      parts = recentContent();
    }
    const askEl = renderAskCard();
    if (askEl) parts = [askEl, ...(parts || [])];
    const focused = document.activeElement;
    const focusedRel = focused && content.contains(focused) ? focused.dataset?.rel : null;
    reconcileChildren(content, parts);
    if (content.scrollTop !== keepScroll) content.scrollTop = keepScroll;
    if (focusedRel != null && key === lastContentKey) {
      const again = [...content.querySelectorAll(NAV_ITEM_SEL)].find((n) => n.dataset.rel === focusedRel);
      (again || content).focus({ preventScroll: true });
    } else if (focused && !focused.isConnected && visible) {
      content.focus({ preventScroll: true });
    }
    lastContentKey = key;
    // Fit/observe after paint so the grid appears before layout thrash / IO wiring.
    requestAnimationFrame(() => {
      renderScrubber(renderedGroups);
      observeThumbs();
    });
  }

  /* ---------- preview ---------- */

  /** Counts under the title were removed (declutter); keep a no-op so call sites stay simple. */
  function renderSubtitle(_root) {
    if (subtitleEl && subtitleEl.textContent) subtitleEl.textContent = "";
  }

  function renderPreview() {
    const root = currentRoot();
    renderSubtitle(root);
    const file = root ? findFile(trees.get(root.id), selectedRel) : null;
    const showPane = layout === "wide" && Boolean(root) && Boolean(file);
    rootEl.classList.toggle("hasPreview", showPane);
    preview.setAttribute("aria-hidden", showPane ? "false" : "true");
    if (!showPane) {
      // Keep the last preview in place while the panel slides out; just stop treating it as live.
      if (layout !== "wide" || !root) preview.replaceChildren();
      delete preview.dataset.key;
      delete preview.dataset.rel;
      return;
    }
    const key = thumbKey(root.id, file);
    preview.dataset.key = key;
    if (model.isNoteName(file.name)) {
      delete preview.dataset.rel;
      renderNotePreview(root, file, key);
      return;
    }
    if (model.isOtherName(file.name)) {
      delete preview.dataset.rel;
      renderOtherPreview(root, file);
      return;
    }
    const thumb = file.cloud ? null : peekThumb(key);
    const stats = statsOf(root, file);
    const pages = thumb?.pages || stats?.pageCount || 0;
    const progress = model.readingProgress(stats);
    const cloudLink = file.cloud?.thumbnailLink;
    const folderText = model.parentRel(file.rel) ? model.parentRel(file.rel).split("/").join(" / ") : root.name;
    let thumbBox;
    if (file.cloud) {
      thumbBox = el(
        "div",
        { class: `homePreviewThumb homeThumb homeCloudThumb${cloudLink ? " loaded" : " noimg"}` },
        cloudLink
          ? el("img", {
              referrerpolicy: "no-referrer",
              src: cloudLink,
              alt: "",
              onerror: (event) => event.currentTarget.replaceWith(iconSpan("cloudDown", "homeThumbIco")),
            })
          : iconSpan("cloudDown", "homeThumbIco"),
      );
    } else {
      thumbBox = el(
        "div",
        { class: `homePreviewThumb homeThumb${thumb?.url ? " loaded" : ""}`, dataset: { key } },
        thumb?.url ? el("img", { src: thumb.url, alt: "" }) : iconSpan("doc", "homeThumbIco"),
      );
      // Same file redrawn (stats, rescan, autosave): keep its picture instead of re-decoding it.
      const prevImg = preview.dataset.rel === file.rel ? preview.querySelector(".homePreviewThumb img") : null;
      const newImg = thumbBox.querySelector("img");
      if (prevImg && newImg && newImg.getAttribute("src") === prevImg.getAttribute("src")) {
        newImg.replaceWith(prevImg);
      } else if (prevImg && !newImg) {
        thumbBox.replaceChildren(prevImg);
        thumbBox.dataset.staleImg = "1";
      }
    }
    preview.dataset.rel = file.rel;
    const dots = statusDots(file, stats, "homeDots inline homePreviewDots");
    preview.replaceChildren(
      ...[
      thumbBox,
      el("div", { class: "homePreviewTitle", text: model.displayName(file.name) }),
      el("div", { class: "homePreviewMeta", text: file.cloud ? `${folderText} · on Drive, not on this device yet` : folderText }),
      dots || null,
      el(
        "dl",
        { class: "homePreviewFacts" },
        el("dt", { text: "Pages" }),
        el("dd", { "data-pages": "", text: pages ? String(pages) : file.cloud ? "—" : "…" }),
        progress != null ? el("dt", { text: "Read to" }) : null,
        progress != null ? el("dd", { text: `page ${stats.lastPage} (${Math.round(progress * 100)}%)` }) : null,
        stats?.lastOpenedAt ? el("dt", { text: "Opened" }) : null,
        stats?.lastOpenedAt ? el("dd", { text: model.formatWhen(stats.lastOpenedAt) }) : null,
        stats?.copies > 1 ? el("dt", { text: "Copies" }) : null,
        stats?.copies > 1 ? el("dd", { text: `${stats.copies} identical files — notes are shared` }) : null,
        el("dt", { text: "Modified" }),
        el("dd", { text: file.mtime ? new Date(file.mtime).toLocaleString() : "—" }),
        el("dt", { text: "Size" }),
        el("dd", { text: model.formatFileSize(file.size) }),
      ),
      el(
        "div",
        { class: "homePreviewActions" },
        actionButton(file.cloud ? "Download and open" : "Open", () => openLocal(root, file), true),
        actionButton("Quick Look", () => openQuickLook(root, file, preview.querySelector(".homePreviewThumb"))),
        actionButton("Add to board", () => addToBoard(root, file)),
        canShowInFolder() && !file.cloud ? actionButton("Show in Explorer", () => showInFolder(root, file.rel)) : null,
      ),
    ].filter(Boolean));
    if (!thumb && !file.cloud) {
      thumbTargets.set(key, thumbTargets.get(key) || { root, file, showFolder: false });
      loadThumb(key);
    }
  }

  function renderOtherPreview(root, file) {
    const folderText = model.parentRel(file.rel) ? model.parentRel(file.rel).split("/").join(" / ") : root.name;
    const ext = model.extLabel(file.name);
    preview.replaceChildren(
      ...[
      el("div", { class: "homePreviewThumb homeThumb noimg homeOtherThumb" }, iconSpan("doc", "homeThumbIco"), el("span", { class: "homeExt", text: ext })),
      el("div", { class: "homePreviewTitle", text: model.displayName(file.name) }),
      el("div", { class: "homePreviewMeta", text: file.cloud ? `${folderText} · on Drive, not on this device yet` : folderText }),
      el(
        "dl",
        { class: "homePreviewFacts" },
        el("dt", { text: "Type" }),
        el("dd", { text: `${ext} file` }),
        el("dt", { text: "Modified" }),
        el("dd", { text: file.mtime ? new Date(file.mtime).toLocaleString() : "—" }),
        el("dt", { text: "Size" }),
        el("dd", { text: model.formatFileSize(file.size) }),
      ),
      el(
        "div",
        { class: "homePreviewActions" },
        /\.docx$/i.test(file.name)
          ? actionButton("Open", () => openDocx(root, file), true)
          : canOpenWithDefaultApp(root) && !file.cloud
            ? actionButton("Open", () => openOther(root, file), true)
            : null,
        /\.docx$/i.test(file.name) && canOpenWithDefaultApp(root) && !file.cloud
          ? actionButton("Open with Word", () => openOther(root, file))
          : null,
        canShowInFolder() && !file.cloud
          ? actionButton("Show in Explorer", () => showInFolder(root, file.rel), !canOpenWithDefaultApp(root) && !/\.docx$/i.test(file.name))
          : null,
      ),
      /\.docx$/i.test(file.name)
        ? el("div", { class: "homePreviewHint", text: "Opens as a Word document you can edit. Changes save by themselves." })
        : canOpenWithDefaultApp(root)
          ? null
          : el("div", { class: "homePreviewHint", text: "Opening this type of file needs the desktop app." }),
    ].filter(Boolean));
  }

  function renderNotePreview(root, file, key) {
    const meta = peekNoteMeta(key);
    const folderText = model.parentRel(file.rel) ? model.parentRel(file.rel).split("/").join(" / ") : root.name;
    const paper = el("div", { class: `homePreviewThumb homeThumb homeNotePaper${meta ? " loaded" : ""}`, dataset: { key } }, notePaperContent(meta));
    preview.replaceChildren(
      ...[
      paper,
      el("div", { class: "homePreviewTitle", text: meta?.title || model.displayName(file.name) }),
      el("div", { class: "homePreviewMeta", text: folderText }),
      el(
        "dl",
        { class: "homePreviewFacts" },
        el("dt", { text: "Kind" }),
        el("dd", { text: model.isTextName(file.name) ? "Text file" : "Markdown note" }),
        el("dt", { text: "Modified" }),
        el("dd", { text: file.mtime ? new Date(file.mtime).toLocaleString() : "—" }),
        el("dt", { text: "Size" }),
        el("dd", { text: model.formatFileSize(file.size) }),
      ),
      el(
        "div",
        { class: "homePreviewActions" },
        canViewInApp(root) ? actionButton("Open", () => viewNote(root, file), true) : null,
        obsidianFor(root, file) ? actionButton("Open in Obsidian", () => openNoteInObsidian(root, file), !canViewInApp(root)) : null,
        actionButton("Quick Look", () => openQuickLook(root, file, paper), !obsidianFor(root, file) && !canViewInApp(root)),
        canShowInFolder() ? actionButton("Show in Explorer", () => showInFolder(root, file.rel)) : null,
      ),
      canViewInApp(root) || obsidianFor(root, file) ? null : el("div", { class: "homePreviewHint", text: "Opening notes needs the desktop app." }),
    ].filter(Boolean));
    if (!meta) {
      loadNoteMeta(root, file, key).then((loaded) => {
        if (preview.dataset.key !== key || !loaded) return;
        paper.replaceChildren(...notePaperContent(loaded).filter(Boolean));
        paper.classList.add("loaded");
        const title = preview.querySelector(".homePreviewTitle");
        if (title) title.textContent = loaded.title;
      });
    }
  }

  function isSelected(rel) {
    return rel != null && (rel === selectedRel || picked.has(rel));
  }

  function selectedRels() {
    return [...new Set([selectedRel, ...picked])].filter((rel) => rel != null);
  }

  function clearSelection() {
    selectedRel = null;
    picked.clear();
    pickAnchor = null;
  }

  function paintSelection() {
    for (const node of content.querySelectorAll(FILE_ITEM_SEL)) node.classList.toggle("selected", isSelected(node.dataset.rel));
    renderPreview();
  }

  function select(rel) {
    selectedRel = rel;
    picked.clear();
    pickAnchor = rel;
    paintSelection();
  }

  /** Ctrl-click: add or remove one file; the last one added is the previewed one. */
  function togglePick(rel) {
    if (isSelected(rel)) {
      picked.delete(rel);
      if (selectedRel === rel) selectedRel = [...picked].pop() ?? null;
      picked.delete(selectedRel);
    } else {
      if (selectedRel != null) picked.add(selectedRel);
      selectedRel = rel;
    }
    pickAnchor = rel;
    paintSelection();
  }

  /** Shift-click: every file on screen between the anchor and this one. */
  function rangePick(rel) {
    const rels = [...content.querySelectorAll(FILE_ITEM_SEL)].map((n) => n.dataset.rel);
    const a = rels.indexOf(pickAnchor ?? selectedRel);
    const b = rels.indexOf(rel);
    if (a < 0 || b < 0) {
      select(rel);
      return;
    }
    picked.clear();
    for (const r of rels.slice(Math.min(a, b), Math.max(a, b) + 1)) picked.add(r);
    selectedRel = rel;
    picked.delete(rel);
    paintSelection();
  }

  /* ---------- status ---------- */

  /** Status strip removed from Home; indexing / OCR still run without a live line. */
  function renderStatus() {
    if (!statusLine) return;
    if (statusLine.textContent) statusLine.textContent = "";
    if (statusLine.childNodes.length) statusLine.replaceChildren();
  }

  /* ---------- render ---------- */

  /** `passive`: a background refresh (rescan, stats) — skipped when nothing it shows changed. */
  function renderMain({ passive = false } = {}) {
    if (!visible) return;
    syncDriveCopies();
    if (passive && contentSignature(currentRoot(), null) !== null) {
      const drew = renderContent({ passive: true });
      if (drew === false) {
        renderStatus();
        return;
      }
      renderHeader();
      renderPathRow();
      renderPreview();
      renderStatus();
      return;
    }
    renderHeader();
    renderPathRow();
    renderContent();
    renderPreview();
    renderStatus();
  }

  function render() {
    validatePlace();
    renderPlaces();
    renderMain();
  }

  function setQuery(value, { render: doRender = true } = {}) {
    query = String(value || "");
    if (searchEl.value !== query) searchEl.value = query;
    if (doRender) {
      renderContent();
      renderPreview();
    }
  }

  function updateLayout({ draw = true } = {}) {
    const w = rootEl.clientWidth;
    if (!w) return;
    const next = w >= WIDE_MIN ? "wide" : w >= MEDIUM_MIN ? "medium" : "narrow";
    if (next !== layout) {
      layout = next;
      rootEl.dataset.layout = next;
      if (next !== "narrow") setPlacesOpen(false);
      if (draw) renderMain();
    } else {
      fitPathBar();
    }
  }

  /* ---------- events ---------- */

  function cardFromEvent(event) {
    return event.target.closest?.(".homeCard[data-rel], .homeRow[data-rel], .homeMapFile[data-rel]");
  }

  content.addEventListener("click", (event) => {
    const hit = event.target.closest?.(".homeHit[data-rel], .homeHitPage[data-rel]");
    if (hit) {
      openHitNode(hit);
      return;
    }
    const folder = event.target.closest?.(".homeFolder[data-rel], .homeMapFolder[data-rel]");
    if (folder) {
      openFolder(folder.dataset.rel);
      return;
    }
    const card = cardFromEvent(event);
    if (!card) return;
    const root = currentRoot();
    const file = root && findFile(trees.get(root.id), card.dataset.rel);
    if (!file) return;
    if (event.ctrlKey || event.metaKey) togglePick(file.rel);
    else if (event.shiftKey) rangePick(file.rel);
    else if (layout === "wide") select(file.rel);
    else if (picked.size) select(file.rel);
    else openLocal(root, file);
  });
  // A Ctrl/Shift-click focuses the card before the click lands; that focus mustn't reset the selection.
  content.addEventListener("pointerdown", (event) => {
    modifierPress = event.ctrlKey || event.metaKey || event.shiftKey;
  }, true);

  content.addEventListener("dblclick", (event) => {
    const card = cardFromEvent(event);
    const root = currentRoot();
    const file = card && root && findFile(trees.get(root.id), card.dataset.rel);
    if (file) openLocal(root, file);
  });

  /* ---------- keyboard ---------- */

  function navItems() {
    return [...content.querySelectorAll(NAV_ITEM_SEL)].filter((n) => !n.classList.contains("skeleton") && !n.hidden);
  }

  function currentItem() {
    const a = document.activeElement;
    return a && content.contains(a) && a.matches?.(NAV_ITEM_SEL) ? a : null;
  }

  function focusItem(node) {
    if (!node) return;
    node.focus({ preventScroll: true });
    node.scrollIntoView({ block: "nearest" });
    noteFocused(node);
  }

  function noteFocused(node) {
    const file = fileOfItem(node);
    if (!file) return;
    if (layout === "wide" && selectedRel !== file.rel && !modifierPress) select(file.rel);
    modifierPress = false;
    schedulePreload(currentRoot(), file);
  }

  function focusFirstItem() {
    requestAnimationFrame(() => {
      const first = navItems()[0];
      if (first) focusItem(first);
      else content.focus({ preventScroll: true });
    });
  }

  function fileOfItem(node) {
    const root = currentRoot();
    if (!root || !node?.matches?.(FILE_ITEM_SEL)) return null;
    return findFile(trees.get(root.id), node.dataset.rel);
  }

  /** Arrow keys: ←/→ follow reading order; ↑/↓ go to the nearest item in the row above/below. */
  function moveFocus(key) {
    const items = navItems();
    if (!items.length) return;
    const cur = currentItem();
    if (!cur) {
      focusItem(key === "End" ? items[items.length - 1] : items[0]);
      return;
    }
    const i = items.indexOf(cur);
    if (key === "Home") return focusItem(items[0]);
    if (key === "End") return focusItem(items[items.length - 1]);
    if (key === "ArrowRight") return focusItem(items[i + 1]);
    if (key === "ArrowLeft") return focusItem(items[i - 1]);
    const r = cur.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const down = key === "ArrowDown";
    const rects = items.map((n) => n.getBoundingClientRect());
    let edge = null;
    rects.forEach((b, j) => {
      if (j === i) return;
      if (down ? b.top >= r.bottom - 4 : b.bottom <= r.top + 4) {
        const e = down ? b.top : b.bottom;
        if (edge == null || (down ? e < edge : e > edge)) edge = e;
      }
    });
    if (edge == null) return;
    let best = null;
    let bestDx = Infinity;
    rects.forEach((b, j) => {
      const e = down ? b.top : b.bottom;
      if (j === i || Math.abs(e - edge) > 8) return;
      const dx = Math.abs(b.left + b.width / 2 - cx);
      if (dx < bestDx) {
        bestDx = dx;
        best = items[j];
      }
    });
    focusItem(best);
  }

  function itemLabel(node) {
    return (node.querySelector(".homeCardName, .homeRowName, .homeFolderName, .homeMapName, .homeContinueTitle, .homeHitName")?.textContent || "").trim();
  }

  function jumpActive() {
    return Boolean(jumpBuffer) && Date.now() - jumpAt < JUMP_RESET_MS;
  }

  function typeJump(ch) {
    jumpBuffer = jumpActive() ? jumpBuffer + ch : ch;
    jumpAt = Date.now();
    const items = navItems();
    const cur = currentItem();
    const idx = model.jumpIndex(items.map(itemLabel), jumpBuffer, cur ? items.indexOf(cur) : 0);
    if (idx >= 0) focusItem(items[idx]);
  }

  function onNavKey(event) {
    if (quickLook.isOpen() || quickOpen.isOpen() || inTextField(event.target)) return;
    const k = event.key;
    const mod = event.ctrlKey || event.metaKey;
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"].includes(k) && !event.altKey && !mod && !event.shiftKey) {
      event.preventDefault();
      moveFocus(k);
      return;
    }
    const item = currentItem();
    const root = currentRoot();
    if (k === "Delete" && root && !mod && !event.altKey && !event.shiftKey) {
      const targets = item?.matches(".homeFolder[data-rel], .homeMapFolder[data-rel]")
        ? [{ rel: item.dataset.rel, isDir: true }]
        : opTargets(root, item?.matches(FILE_ITEM_SEL) ? item.dataset.rel : selectedRel);
      if (!targets.length) return;
      event.preventDefault();
      deleteItems(root, targets);
      return;
    }
    if (k === "F2" && root && !mod && !event.altKey && !event.shiftKey) {
      const target = item?.matches(".homeFolder[data-rel], .homeMapFolder[data-rel]")
        ? { rel: item.dataset.rel, isDir: true }
        : opTargets(root, item?.matches(FILE_ITEM_SEL) ? item.dataset.rel : selectedRel)[0];
      if (!target) return;
      event.preventDefault();
      renameItem(root, target);
      return;
    }
    if (mod && !event.altKey && !event.shiftKey && k.toLowerCase() === "a" && root) {
      const rels = [...content.querySelectorAll(FILE_ITEM_SEL)].map((n) => n.dataset.rel);
      if (!rels.length) return;
      event.preventDefault();
      if (!rels.includes(selectedRel)) selectedRel = item?.matches(FILE_ITEM_SEL) ? item.dataset.rel : rels[0];
      picked.clear();
      for (const rel of rels) if (rel !== selectedRel) picked.add(rel);
      paintSelection();
      return;
    }
    if (k === "Escape" && picked.size) {
      event.preventDefault();
      select(selectedRel);
      return;
    }
    if (k === "Enter") {
      if (!item || event.altKey) return;
      if (item.classList.contains("homeHit")) {
        event.preventDefault();
        openHitNode(item);
        return;
      }
      if (item.classList.contains("homeFolder") || item.classList.contains("homeMapFolder")) {
        event.preventDefault();
        openFolder(item.dataset.rel);
        if (!openAsFor(root.id, item.dataset.rel)) focusFirstItem();
        return;
      }
      const file = fileOfItem(item);
      if (!file) return;
      event.preventDefault();
      if (mod) addToBoard(root, file);
      else openLocal(root, file);
      return;
    }
    if (k === " " || event.code === "Space") {
      if (mod || event.altKey) return;
      const spaced = `${jumpBuffer} `;
      if (jumpActive() && navItems().some((n) => itemLabel(n).toLowerCase().startsWith(spaced))) {
        event.preventDefault();
        typeJump(" ");
        return;
      }
      jumpBuffer = "";
      const file = fileOfItem(item);
      if (!file) return;
      event.preventDefault();
      openQuickLook(root, file, item);
      return;
    }
    if (k.length === 1 && !mod && !event.altKey && /\S/.test(k)) {
      event.preventDefault();
      typeJump(k.toLowerCase());
    }
  }

  content.addEventListener("keydown", onNavKey);
  content.addEventListener("keyup", (event) => {
    if ((event.key === " " || event.code === "Space") && fileOfItem(currentItem())) event.preventDefault();
  });

  content.addEventListener("focusin", (event) => {
    const node = event.target.closest?.(FILE_ITEM_SEL);
    if (node) noteFocused(node);
  });

  document.addEventListener("keydown", (event) => {
    if (!visible || event.defaultPrevented || quickLook.isOpen() || quickOpen.isOpen()) return;
    if (hooks.isModalOpen?.()) return;
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (mod && !event.altKey && !event.shiftKey && (key === "p" || key === "k")) {
      event.preventDefault();
      closeMenu();
      quickOpen.show();
      return;
    }
    if (mod && !event.altKey && key === "f") {
      event.preventDefault();
      event.stopImmediatePropagation();
      searchEl.focus();
      searchEl.select();
      return;
    }
    if (event.altKey && !mod && /^Digit[1-9]$/.test(event.code)) {
      const root = listRoots()[Number(event.code.slice(5)) - 1];
      if (!root) return;
      event.preventDefault();
      if (currentRoot()?.id === root.id && currentLocation(root)) navigate("");
      else goPlace(`root:${root.id}`);
      focusFirstItem();
      return;
    }
    const a = document.activeElement;
    if (!a || a === document.body) onNavKey(event);
  });

  content.addEventListener("dragstart", (event) => {
    const root = currentRoot();
    const folder = event.target.closest?.(".homeFolder[data-rel], .homeMapFolder[data-rel]");
    if (folder) {
      if (!root || !event.dataTransfer || !canChangeFolders(root)) {
        event.preventDefault();
        return;
      }
      dragging = { rootId: root.id, rels: [folder.dataset.rel], dirs: true };
      event.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ rootId: root.id, rels: dragging.rels, dirs: true }));
      event.dataTransfer.setData("text/plain", model.baseName(folder.dataset.rel));
      event.dataTransfer.effectAllowed = "move";
      rootEl.classList.add("movingFiles");
      return;
    }
    const card = cardFromEvent(event);
    const file = card && root && findFile(trees.get(root.id), card.dataset.rel);
    const isPdf = Boolean(file && model.isPdfName(file.name));
    const movable = Boolean(file && !file.cloud && canChangeFiles(root));
    if (!file || !event.dataTransfer || (!isPdf && !movable)) {
      event.preventDefault();
      return;
    }
    const rels = movable ? opTargets(root, file.rel).map((t) => t.rel) : [];
    dragging = { rootId: root.id, rels, dirs: false, pdf: isPdf };
    event.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ rootId: root.id, rel: isPdf ? file.rel : "", rels }));
    event.dataTransfer.setData("text/plain", file.name);
    event.dataTransfer.effectAllowed = !movable ? "copy" : isPdf ? "copyMove" : "move";
    if (isPdf) rootEl.classList.add("dragging");
    if (movable) rootEl.classList.add("movingFiles");
  });
  content.addEventListener("dragend", endDrag);

  function endDrag() {
    dragging = null;
    rootEl.classList.remove("dragging", "movingFiles");
    for (const node of rootEl.querySelectorAll(".moveTarget")) node.classList.remove("moveTarget");
  }

  /** The folder under the pointer that the dragged files could move into, or null. */
  function moveDropTarget(event) {
    if (!dragging?.rels.length || !event.dataTransfer?.types?.includes(DRAG_TYPE)) return null;
    const node = event.target.closest?.('.homeFolder[data-rel], .homeMapFolder[data-rel], .homeCrumb[data-rel], .homePlace[data-place^="root:"]');
    if (!node) return null;
    const fromRoot = getRoot(dragging.rootId);
    const destRoot = node.dataset.place ? getRoot(node.dataset.place.slice(5)) : currentRoot();
    const destRel = node.dataset.place ? "" : node.dataset.rel;
    if (!fromRoot || !destRoot || !canMoveBetween(fromRoot, destRoot)) return null;
    const same = fromRoot.id === destRoot.id;
    const useful = dragging.rels.some((rel) => !(same && (model.parentRel(rel) === destRel || (dragging.dirs && movedRel(destRel, rel, rel) != null))));
    return useful ? { node, fromRoot, destRoot, destRel } : null;
  }

  function onMoveDragOver(event) {
    const target = moveDropTarget(event);
    if (!target) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    target.node.classList.add("moveTarget");
  }

  function onMoveDragLeave(event) {
    const node = event.target.closest?.(".moveTarget");
    if (node && !node.contains(event.relatedTarget)) node.classList.remove("moveTarget");
  }

  function onMoveDrop(event) {
    const target = moveDropTarget(event);
    if (!target) return;
    event.preventDefault();
    const { rels, dirs } = dragging;
    endDrag();
    moveItems(target.fromRoot, rels.map((rel) => ({ rel, isDir: dirs })), target.destRoot, target.destRel);
  }

  for (const zone of [content, pathBar, placesList]) {
    zone.addEventListener("dragover", onMoveDragOver);
    zone.addEventListener("dragleave", onMoveDragLeave);
    zone.addEventListener("drop", onMoveDrop);
  }

  function boardsDropTarget(event) {
    const target = event.target.closest?.('[data-place="boards"]');
    return target && event.dataTransfer?.types?.includes(DRAG_TYPE) && dragging?.pdf !== false && !dragging?.dirs ? target : null;
  }
  placesList.addEventListener("dragover", (event) => {
    const target = boardsDropTarget(event);
    if (!target) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    target.classList.add("dropTarget");
  });
  placesList.addEventListener("dragleave", (event) => {
    const target = event.target.closest?.('[data-place="boards"]');
    if (target && !target.contains(event.relatedTarget)) target.classList.remove("dropTarget");
  });
  placesList.addEventListener("drop", (event) => {
    const target = boardsDropTarget(event);
    if (!target) return;
    event.preventDefault();
    target.classList.remove("dropTarget");
    rootEl.classList.remove("dragging");
    let data = null;
    try {
      data = JSON.parse(event.dataTransfer.getData(DRAG_TYPE) || "null");
    } catch {
      data = null;
    }
    const root = data && getRoot(data.rootId);
    const file = root && findFile(trees.get(root.id), data.rel);
    if (file) addToBoard(root, file);
  });

  /* ---------- move / delete ---------- */

  /** Local files an action applies to: the whole selection when `rel` is part of it, else just `rel`. */
  function opTargets(root, rel) {
    if (rel == null) return [];
    const entry = trees.get(root.id);
    const rels = isSelected(rel) ? selectedRels() : [rel];
    return rels
      .map((r) => findFile(entry, r))
      .filter((f) => f && !f.cloud)
      .map((f) => ({ rel: f.rel, isDir: false }));
  }

  function opBlockReason(root, targets) {
    if (targets.some((t) => t.isDir)) return canChangeFolders(root) ? "" : "Moving and deleting folders needs the desktop app.";
    return canChangeFiles(root) ? "" : "This browser can't change files in this folder.";
  }

  /** Each target plus the "<name> - Study.md" sitting next to it; a selected study file rides along with its PDF. */
  function withCompanions(root, targets) {
    const entry = trees.get(root.id);
    const items = targets.map((t) => {
      if (t.isDir || !model.isPdfName(t.rel)) return { ...t, companions: [] };
      const parent = model.parentRel(t.rel);
      const study = `${parent ? `${parent}/` : ""}${studyFileName(model.baseName(t.rel))}`;
      return { ...t, companions: entry?.baseIndex?.get(parent)?.files.some((f) => f.rel === study) ? [study] : [] };
    });
    const riders = new Set(items.flatMap((i) => i.companions));
    return items.filter((i) => !riders.has(i.rel));
  }

  function affectedEntries(root, items) {
    return items.flatMap((i) => [i.rel, ...i.companions].map((rel) => ({ root, rel, path: absPathFor(root, rel) || "", isDir: rel === i.rel && i.isDir })));
  }

  function nameList(names) {
    const shown = names.slice(0, 6).map((n) => `• ${n}`);
    if (names.length > shown.length) shown.push(`…and ${names.length - shown.length} more`);
    return shown.join("\n");
  }

  function contentsText(info) {
    if (!info.files && !info.folders) return "nothing";
    const parts = [];
    if (info.files) parts.push(`${info.truncated ? "more than " : ""}${info.files.toLocaleString()} file${info.files === 1 ? "" : "s"}`);
    if (info.folders) parts.push(`${info.folders.toLocaleString()} folder${info.folders === 1 ? "" : "s"}`);
    return parts.join(" in ");
  }

  /** A scan that started before the change would bring the old listing back, so wait it out first. */
  async function rescan(root) {
    await trees.get(root.id)?.scanning?.catch?.(() => {});
    await ensureTree(root, { force: true });
  }

  /** Colors and view modes of a moved folder (and the folders inside it) follow it; no `toRootId` drops them. */
  function moveFolderPrefs(fromRootId, fromRel, toRootId, toRel) {
    let changed = false;
    for (const map of [styles, ui.views]) {
      for (const key of Object.keys(map)) {
        if (!key.startsWith(`${fromRootId}:`)) continue;
        const next = movedRel(key.slice(fromRootId.length + 1), fromRel, toRel || "");
        if (next == null) continue;
        if (toRootId) map[`${toRootId}:${next}`] = map[key];
        delete map[key];
        changed = true;
      }
    }
    if (!changed) return;
    try {
      localStorage.setItem(STYLES_KEY, JSON.stringify(styles));
    } catch {
      /* best-effort */
    }
    saveUi();
    styleRev += 1;
  }

  async function forgetMoved(fromRoot, toRoot, move) {
    const { rel, toRel, isDir } = move;
    // Kula moved this itself (and already offered to fix links): not an outside rename.
    selfMovedRels(toRoot.id).add(String(toRel || "").toLowerCase());
    await Promise.all(
      [renameStatsKeys, renameTextKeys, renameThumbKeys].map((fn) => fn(fromRoot.id, rel, toRoot.id, toRel).catch(() => {})),
    );
    if (isDir) moveFolderPrefs(fromRoot.id, rel, toRoot.id, toRel);
    try {
      hooks.fileMoved?.({
        fromRoot,
        fromRel: rel,
        fromPath: move.fromPath || absPathFor(fromRoot, rel) || "",
        toRoot,
        toRel,
        toPath: move.toPath || absPathFor(toRoot, toRel) || "",
        isDir: Boolean(isDir),
        handle: move.handle || null,
      });
    } catch (error) {
      console.warn("[home] fileMoved hook failed", error);
    }
  }

  async function forgetDeleted(root, gone) {
    await Promise.all([dropStatsKeys, dropTextKeys, dropThumbKeys].map((fn) => fn(root.id, gone.rel).catch(() => {})));
    if (gone.isDir) moveFolderPrefs(root.id, gone.rel, null, null);
    try {
      hooks.fileDeleted?.({ root, rel: gone.rel, path: gone.path || absPathFor(root, gone.rel) || "", isDir: Boolean(gone.isDir) });
    } catch (error) {
      console.warn("[home] fileDeleted hook failed", error);
    }
  }

  function unselect(rels) {
    for (const rel of rels) picked.delete(rel);
    if (rels.includes(selectedRel)) selectedRel = null;
  }

  function failureText(failed, verb) {
    if (!failed.length) return "";
    const first = failed[0];
    const more = failed.length > 1 ? ` (and ${failed.length - 1} more)` : "";
    return `Couldn't ${verb} “${model.baseName(first.rel)}”${more}: ${first.error || "unknown error"}`;
  }

  async function deleteItems(root, targets) {
    if (fileOpBusy || !targets.length) return;
    const blocked = opBlockReason(root, targets);
    if (blocked) {
      hooks.status(blocked);
      return;
    }
    const items = withCompanions(root, targets);
    const desktop = root.kind === "electron";
    const names = items.map((i) => model.baseName(i.rel));
    const companions = items.flatMap((i) => i.companions);
    const notes = [];
    if (companions.length) {
      notes.push(
        companions.length === 1 && items.length === 1
          ? `Its study notes (“${model.baseName(companions[0])}”) go with it.`
          : `${companions.length} study note file${companions.length === 1 ? "" : "s"} go with them.`,
      );
    }
    for (const dir of items.filter((i) => i.isDir)) {
      const info = await rootEntryInfo(root, dir.rel).catch(() => null);
      if (info?.exists) notes.push(`“${model.baseName(dir.rel)}” holds ${contentsText(info)}, all deleted with it.`);
    }
    const what = items.length === 1 ? `“${names[0]}”` : `these ${items.length} items`;
    const body = [items.length > 1 ? nameList(names) : "", notes.join("\n")].filter(Boolean).join("\n\n");
    const message = desktop
      ? `Move ${what} to the Recycle Bin?${body ? `\n\n${body}` : ""}\n\nTo undo, restore ${items.length === 1 && !companions.length ? "it" : "them"} from the Recycle Bin.`
      : `Delete ${what} for good?${body ? `\n\n${body}` : ""}\n\nThis can't be undone: the browser deletes files permanently, not to the Recycle Bin.`;
    if (!window.confirm(message)) return;

    const order = navItems().map((n) => n.dataset.rel);
    const focusAt = order.findIndex((rel) => items.some((i) => i.rel === rel));
    const hadFocus = content.contains(document.activeElement);
    const entries = affectedEntries(root, items);
    fileOpBusy = true;
    try {
      await hooks.beforeFileOps?.(entries);
      const results = await deleteRootEntries(root, entries.map((e) => e.rel));
      const done = results.filter((r) => r.ok);
      for (const r of done) {
        const entry = entries.find((e) => e.rel === r.rel);
        await forgetDeleted(root, { rel: r.rel, path: r.path || entry?.path, isDir: r.isDir ?? entry?.isDir });
      }
      unselect(done.map((r) => r.rel));
      await rescan(root);
      const failed = results.filter((r) => !r.ok);
      const mainDone = done.filter((r) => items.some((i) => i.rel === r.rel));
      const doneText = !mainDone.length
        ? ""
        : desktop
          ? `Moved ${mainDone.length === 1 ? `“${model.baseName(mainDone[0].rel)}”` : `${mainDone.length} items`} to the Recycle Bin.`
          : `Deleted ${mainDone.length === 1 ? `“${model.baseName(mainDone[0].rel)}”` : `${mainDone.length} items`}.`;
      hooks.status([doneText, failureText(failed, "delete")].filter(Boolean).join(" "));
      if (focusAt >= 0 && hadFocus && currentRootId() === root.id) {
        const now = navItems();
        focusItem(now[Math.min(focusAt, now.length - 1)]);
      }
    } catch (error) {
      hooks.handleError(error, "Couldn't delete that.");
    } finally {
      fileOpBusy = false;
    }
  }

  /** Rename one file or folder in place; keeps the extension, companions follow, open tabs follow the path. */
  async function renameItem(root, target) {
    if (fileOpBusy || !target) return;
    if (!canRenameEntries(root)) {
      hooks.status("Renaming needs the desktop app.");
      return;
    }
    const name = model.baseName(target.rel);
    const ext = target.isDir ? "" : (name.match(/\.[^.]+$/) || [""])[0];
    const raw = await askNoteName(model.parentRel(target.rel) ? `${root.name}/${model.parentRel(target.rel)}` : root.name, target.isDir ? "folder name" : "name", ext ? name.slice(0, -ext.length) : name);
    if (raw == null || !raw.trim() || raw.trim() === (ext ? name.slice(0, -ext.length) : name)) return;
    const [item] = withCompanions(root, [target]);
    fileOpBusy = true;
    try {
      await hooks.beforeFileOps?.(affectedEntries(root, [item]));
      const res = await renameRootEntry(root, target.rel, raw, item?.companions || []);
      await forgetMoved(root, root, res);
      for (const c of res.companions || []) await forgetMoved(root, root, { ...c, isDir: false });
      unselect([target.rel]);
      await rescan(root);
      hooks.status(`Renamed to “${model.baseName(res.toRel)}”.`);
      fileOpBusy = false;
      if (root.workspaceId && res.fromPath && res.toPath) {
        const relMoves = [
          { oldRel: pathRelInside(root, res.fromPath), newRel: pathRelInside(root, res.toPath) },
          ...(res.companions || []).map((c) => ({
            oldRel: pathRelInside(root, c.fromPath),
            newRel: pathRelInside(root, c.toPath),
          })),
        ].filter((m) => m.oldRel && m.newRel);
        if (relMoves.length) await applyWorkspaceMoves(root.workspaceId, relMoves).catch(() => {});
      }
      // Notes, PDFs and folders (a renamed folder changes every path link through it).
      if (target.isDir || /\.(md|pdf)$/i.test(res.toRel)) await offerRelink(res.fromPath, res.toPath);
    } catch (error) {
      hooks.handleError(error, "Couldn't rename that.");
    } finally {
      fileOpBusy = false;
    }
  }

  /** Links elsewhere still use the old name: offer to point them at the new one. */
  async function offerRelink(fromPath, toPath) {
    return offerRelinkMoves([{ oldPath: fromPath, newPath: toPath }], { tool: "home_rename_relink" });
  }

  /**
   * Files or folders changed place (renamed or moved, in Kula or outside it): if links elsewhere
   * still use the old places, offer to point them at the new ones.
   * @param {{ oldPath: string, newPath: string }[]} moves
   * @param {{ tool?: string, outside?: boolean }} [opts]
   */
  async function offerRelinkMoves(moves, { tool = "home_relink", outside = false } = {}) {
    try {
      const plan = await relinkMoves(moves, false, tool);
      if (!plan) return;
      const nameOf = (p) => model.baseName(String(p).replace(/\\/g, "/")).replace(/\.md$/i, "");
      const one = moves.length === 1;
      const oldName = nameOf(moves[0].oldPath);
      if (!plan.links) {
        if (plan.skipped) hooks.status(`No links updated: another file is still called “${oldName}”.`);
        return;
      }
      // Outside moves (Explorer / Obsidian): auto-apply so links heal within seconds.
      // In-app moves still confirm so the user can decline.
      if (!outside) {
        const newName = nameOf(moves[0].newPath);
        const what = one
          ? oldName === newName
            ? `“${oldName}” (moved to ${model.parentRel(String(moves[0].newPath).replace(/\\/g, "/")).split("/").pop() || "a new folder"})`
            : `“${oldName}” → “${newName}”`
          : `${moves.length} moved or renamed items`;
        const skippedText = plan.skipped
          ? `\n\n${plan.skipped} link${plan.skipped === 1 ? "" : "s"} written just as [[${oldName}]] will stay as they are, because another file is still called that.`
          : "";
        const ok = window.confirm(
          `Update ${plan.links} link${plan.links === 1 ? "" : "s"} in ${plan.notes} note${plan.notes === 1 ? "" : "s"} for ${what}?${skippedText}\n\nEach change can be undone from the note's history.`,
        );
        if (!ok) {
          hooks.status(`Links to ${one ? `“${oldName}”` : "those items"} were left as they were.`);
          return;
        }
      }
      const done = await relinkMoves(moves, true, tool);
      const failed = done?.failed?.length ? ` Couldn't change ${done.failed.length}: ${done.failed[0]}` : "";
      const prefix = outside ? "Outside move: " : "";
      hooks.status(
        `${prefix}Updated ${done?.links || 0} link${done?.links === 1 ? "" : "s"} in ${done?.written || 0} note${done?.written === 1 ? "" : "s"}.${failed}${done?.batchId ? ` Undo: ${done.batchId}` : ""}`,
      );
    } catch (error) {
      hooks.handleError(error, "Couldn't update the links.");
    }
  }

  /** Copy a file next to itself as "name (copy).ext". */
  async function duplicateItem(root, target) {
    if (fileOpBusy || !target || target.isDir) return;
    fileOpBusy = true;
    try {
      const res = await duplicateRootEntry(root, target.rel);
      await rescan(root);
      hooks.status(`Made “${model.baseName(res.toRel)}”.`);
    } catch (error) {
      hooks.handleError(error, "Couldn't duplicate that.");
    } finally {
      fileOpBusy = false;
    }
  }

  function numberedExample(name) {
    const dot = name.lastIndexOf(".");
    return dot > 0 ? `${name.slice(0, dot)} (2)${name.slice(dot)}` : `${name} (2)`;
  }

  async function moveItems(root, targets, destRoot, destRel) {
    if (fileOpBusy || !targets.length || !destRoot) return;
    const blocked = opBlockReason(root, targets) || (canMoveBetween(root, destRoot) ? "" : "Files can't be moved between those folders here.");
    if (blocked) {
      hooks.status(blocked);
      return;
    }
    const same = root.id === destRoot.id;
    const usable = targets.filter((t) => !(same && (model.parentRel(t.rel) === destRel || (t.isDir && movedRel(destRel, t.rel, t.rel) != null))));
    const destName = destRel ? model.baseName(destRel) : destRoot.name;
    if (!usable.length) {
      hooks.status(`Already in “${destName}”.`);
      return;
    }
    const items = withCompanions(root, usable);
    const request = (list, onConflict) => moveRootEntries(root, list.map(({ rel, companions }) => ({ rel, companions })), destRoot, destRel, { onConflict });
    fileOpBusy = true;
    try {
      await hooks.beforeFileOps?.(affectedEntries(root, items));
      let results = await request(items, "ask");
      const taken = results.filter((r) => r.exists);
      if (taken.length) {
        const one = taken.length === 1;
        const keepBoth = window.confirm(
          `${one ? `“${taken[0].name}” is` : `${taken.length} of these are`} already in “${destName}”.\n\n` +
            `OK keeps both: the moved ${one ? "one gets" : "ones get"} a number, like “${numberedExample(taken[0].name || "file.pdf")}”.\n` +
            `Cancel leaves ${one ? "it" : "them"} where ${one ? "it is" : "they are"}. Nothing is overwritten either way.`,
        );
        if (keepBoth) {
          const retry = await request(items.filter((i) => taken.some((t) => t.rel === i.rel)), "rename");
          results = results.map((r) => (r.exists ? retry.find((x) => x.rel === r.rel) || r : r));
        }
      }
      const done = results.filter((r) => r.ok);
      for (const r of done) {
        await forgetMoved(root, destRoot, r);
        for (const c of r.companions || []) await forgetMoved(root, destRoot, { ...c, isDir: false });
      }
      unselect(done.map((r) => r.rel));
      await Promise.all([rescan(root), same ? null : rescan(destRoot)]);
      const failed = results.filter((r) => !r.ok && !r.exists);
      const skipped = results.filter((r) => r.exists).length;
      const doneText = done.length
        ? `Moved ${done.length === 1 ? `“${model.baseName(done[0].toRel)}”` : `${done.length} items`} to “${destName}”.`
        : "";
      const skipText = skipped ? `Left ${skipped} where ${skipped === 1 ? "it was" : "they were"} (name already taken).` : "";
      hooks.status([doneText, skipText, failureText(failed, "move")].filter(Boolean).join(" "));
      // Path links ([[Folder/Note]], [x](../Folder/Note.md)) break on a move; bare [[Note]] doesn't.
      const moves = done
        .flatMap((r) => [r, ...(r.companions || [])])
        .filter((r) => r.fromPath && r.toPath)
        .map((r) => ({ oldPath: r.fromPath, newPath: r.toPath }));
      fileOpBusy = false;
      if (moves.length && root.workspaceId && same) {
        const relMoves = moves
          .map((m) => ({
            oldRel: pathRelInside(root, m.oldPath),
            newRel: pathRelInside(root, m.newPath),
          }))
          .filter((m) => m.oldRel && m.newRel);
        if (relMoves.length) await applyWorkspaceMoves(root.workspaceId, relMoves).catch(() => {});
      } else if (moves.length && !same) {
        if (root.workspaceId) {
          const left = moves.map((m) => pathRelInside(root, m.oldPath)).filter(Boolean);
          if (left.length) await removeWorkspacePaths(root.workspaceId, left).catch(() => {});
        }
        if (destRoot.workspaceId) {
          const adopted = moves
            .map((m) => {
              const rel = pathRelInside(destRoot, m.newPath);
              return rel ? { absPath: m.newPath, rel, originPath: m.oldPath } : null;
            })
            .filter(Boolean);
          if (adopted.length) await adoptWorkspaceFiles(destRoot.workspaceId, adopted).catch(() => {});
        }
      }
      if (moves.length) await offerRelinkMoves(moves, { tool: "home_move_relink" });
    } catch (error) {
      hooks.handleError(error, "Couldn't move that.");
    } finally {
      fileOpBusy = false;
    }
  }

  /** Every folder on disk in a pinned folder, depth-first and alphabetical, for the "Move to…" picker. */
  function folderList(root) {
    const out = [];
    const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
    (function walk(node, depth) {
      for (const d of [...(node?.dirs || [])].sort(byName)) {
        out.push({ rel: d.rel, name: d.name, depth });
        walk(d, depth + 1);
      }
    })(trees.get(root.id)?.base, 0);
    return out;
  }

  async function pickMoveTarget(root, targets) {
    const blocked = opBlockReason(root, targets);
    if (blocked) {
      hooks.status(blocked);
      return;
    }
    const roots = listRoots().filter((r) => r.id === root.id || canMoveBetween(root, r));
    for (const r of roots) if (!trees.get(r.id)?.base) await ensureTree(r).catch(() => {});
    const dirs = targets.filter((t) => t.isDir).map((t) => t.rel);
    const parents = new Set(targets.map((t) => model.parentRel(t.rel)));
    const pick = await showFolderPicker({
      title: targets.length === 1 ? `Move “${model.baseName(targets[0].rel)}” to…` : `Move ${targets.length} items to…`,
      groups: roots.map((r) => ({ rootId: r.id, name: r.name, dirs: folderList(r) })),
      whyNot: (rootId, rel) => {
        if (rootId !== root.id) return "";
        if (dirs.some((d) => movedRel(rel, d, d) != null)) return "being moved";
        return parents.size === 1 && parents.has(rel) ? "already here" : "";
      },
    });
    const destRoot = pick && getRoot(pick.rootId);
    if (destRoot) await moveItems(root, targets, destRoot, pick.rel);
  }

  function fileOpMenuItems(root, targets, { cloud = false } = {}) {
    const n = targets.length;
    const reason = cloud ? "On Drive only: download it first." : opBlockReason(root, targets);
    const desktop = root.kind === "electron";
    const one = n === 1 && !cloud ? targets[0] : null;
    return [
      { divider: true },
      one && canRenameEntries(root) ? { label: "Rename…", icon: "doc", hint: "F2", onClick: () => renameItem(root, one) } : null,
      one && !one.isDir && canRenameEntries(root) ? { label: "Duplicate", icon: "doc", onClick: () => duplicateItem(root, one) } : null,
      { label: n > 1 ? `Move ${n} items to…` : "Move to…", icon: "folder", disabled: Boolean(reason), title: reason, onClick: () => pickMoveTarget(root, targets) },
      {
        label: `${desktop ? "Delete" : "Delete for good"}${n > 1 ? ` ${n} items` : ""}`,
        icon: "trash",
        hint: "Del",
        danger: true,
        disabled: Boolean(reason),
        title: reason || (desktop ? "Moves to the Recycle Bin" : "The browser can't use the Recycle Bin"),
        onClick: () => deleteItems(root, targets),
      },
    ];
  }

  content.addEventListener("contextmenu", (event) => {
    const root = currentRoot();
    if (!root) return;
    const folder = event.target.closest?.(".homeFolder[data-rel], .homeMapFolder[data-rel]");
    const card = cardFromEvent(event);
    const point = { x: event.clientX, y: event.clientY };
    if (!folder && !card) {
      if (event.target.closest?.("input, textarea, a, button")) return;
      event.preventDefault();
      showMenu(point, [
        { label: "New note…", icon: "doc", onClick: () => newNote() },
        canMakeFolders(root) ? { label: "New folder…", icon: "folder", onClick: () => newFolder() } : null,
      ].filter(Boolean));
      return;
    }
    event.preventDefault();
    if (folder) {
      const rel = folder.dataset.rel;
      const onDisk = Boolean(trees.get(root.id)?.baseIndex?.get(rel));
      const wired = openAsFor(root.id, rel);
      const wiredName = wired ? model.baseName(wired) : "";
      showMenu(point, [
        { label: wired ? `Open “${wiredName}”` : "Open", icon: "doc", onClick: () => openFolder(rel) },
        { label: "Browse folder", icon: "folder", onClick: () => openFolder(rel, { browse: true }) },
        canPinSubfolder(root) ? { label: "Pin to sidebar", icon: "pin", title: "Add this folder to the left list. If it is an app, it opens as the app.", onClick: () => pinSubfolder(root, rel) } : null,
        {
          label: wired ? "Change app file…" : "Make this an app…",
          icon: "search",
          title: "When you open this folder, launch a chosen HTML app (writes space.md)",
          onClick: () => pickOpenAsFile(root, rel),
        },
        wired
          ? {
              label: "Clear app",
              icon: "cloudOff",
              title: `Stop opening “${wiredName}” when entering this folder`,
              onClick: () => {
                void clearSpaceApp(root, rel).then(
                  () => hooks.status(`“${model.baseName(rel)}” opens as a normal folder again.`),
                  (error) => hooks.handleError(error, "Couldn't clear the app."),
                );
              },
            }
          : null,
        canMakeFolders(root) ? { label: "New folder inside…", icon: "folder", onClick: () => newFolder(rel) } : null,
        { label: "Set color or emoji…", icon: "palette", onClick: () => pickStyle(point, root, rel) },
        { label: "Make questions from this folder…", icon: "sparkle", title: "Questions and answers from every PDF and note in it, saved as one .md", onClick: () => openQuestionMaker(pickableFiles(root, rel)) },
        hooks.studyNotes
          ? { label: "Study questions in this folder", icon: "sparkle", title: "Quiz yourself on the practice questions in every note in this folder", onClick: () => hooks.studyNotes([{ kind: "folder", entry: { rootId: root.id, rel }, label: rel.split("/").pop() }]) }
          : null,
        batchOcrMenuItem(root, rel),
        canShowInFolder() && onDisk ? { label: "Show in Explorer", icon: "folder", onClick: () => showInFolder(root, rel) } : null,
        onDisk ? terminalItem(root, rel) : null,
        ...(onDisk ? fileOpMenuItems(root, [{ rel, isDir: true }]) : []),
      ].filter(Boolean));
      return;
    }
    const file = findFile(trees.get(root.id), card.dataset.rel);
    if (!file) return;
    if (!isSelected(file.rel)) select(file.rel);
    const isNote = model.isNoteName(file.name);
    const isOther = model.isOtherName(file.name);
    if (file.cloud) {
      showMenu(point, [
        { label: "Download and open", icon: "cloudDown", hint: "Enter", onClick: () => openLocal(root, file) },
        { label: "Quick Look", icon: "eye", hint: "Space", onClick: () => openQuickLook(root, file, card) },
        isNote || isOther ? null : { label: "Add to board", icon: "boardAdd", hint: "Ctrl+Enter", onClick: () => addToBoard(root, file) },
        ...fileOpMenuItems(root, [{ rel: file.rel, isDir: false }], { cloud: true }),
      ].filter(Boolean));
      return;
    }
    const targets = opTargets(root, file.rel);
    const questionTargets = targets.filter((t) => !t.isDir && (model.isPdfName(t.rel) || model.isNoteName(t.rel)));
    const isDocx = /\.docx$/i.test(file.name);
    showMenu(point, [
      !isNote || canViewInApp(root) ? { label: "Open", icon: "doc", hint: "Enter", onClick: () => openLocal(root, file) } : null,
      isNote && obsidianFor(root, file)
        ? { label: "Open in Obsidian", icon: "external", hint: canViewInApp(root) ? "" : "Enter", onClick: () => openNoteInObsidian(root, file) }
        : null,
      canOpenWithDefaultApp(root)
        ? { label: "Open in default viewer", icon: "external", onClick: () => openOther(root, file) }
        : null,
      { label: "Quick Look", icon: "eye", hint: "Space", onClick: () => openQuickLook(root, file, card) },
      isNote || isOther ? null : { label: "Add to board", icon: "boardAdd", hint: "Ctrl+Enter", onClick: () => addToBoard(root, file) },
      questionTargets.length
        ? {
            label: questionTargets.length > 1 ? `Make questions from ${questionTargets.length} files…` : "Make questions…",
            icon: "sparkle",
            title: "Questions and answers from these files, with your own instructions, saved as one .md",
            onClick: () => openQuestionMaker(questionTargets.map((t) => ({ rootId: root.id, rel: t.rel }))),
          }
        : null,
      hooks.studyNotes && questionTargets.some((t) => /\.md$/i.test(t.rel))
        ? {
            label: "Study this note",
            icon: "sparkle",
            title: "Quiz yourself on the practice questions in this note, with its answers and linked notes",
            onClick: () =>
              hooks.studyNotes(
                questionTargets.filter((t) => /\.md$/i.test(t.rel)).map((t) => ({ kind: "note", entry: { rootId: root.id, rel: t.rel }, label: model.baseName(t.rel).replace(/\.md$/i, "") })),
              ),
          }
        : null,
      root.kind === "electron" && canUseBundles() && /\.md$/i.test(file.name)
        ? { label: "Export with linked files…", icon: "bundle", title: "A zip with this note, the notes and PDFs it links, and a page that opens in any browser", onClick: () => exportBundle(root, file) }
        : null,
      ...sendToMenuItems(root, file),
      ...workspaceAddMenuItems(root, file),
      root.kind === "electron" ? { divider: true } : null,
      canShowInFolder() ? { label: "Show in Explorer", icon: "folder", onClick: () => showInFolder(root, file.rel) } : null,
      root.kind === "electron"
        ? { label: "Copy path", icon: "list", onClick: () => navigator.clipboard?.writeText(absPathFor(root, file.rel)).then(() => hooks.status("Path copied.")) }
        : null,
      {
        // The exact file name, so a pasted link can't be mistyped: notes without ".md", other files with their extension.
        label: "Copy [[link]]",
        icon: "link",
        onClick: () => {
          const link = `[[${isNote && /\.md$/i.test(file.name) ? file.name.replace(/\.md$/i, "") : file.name}]]`;
          navigator.clipboard?.writeText(link).then(() => hooks.status(`Copied ${link}`));
        },
      },
      ...fileOpMenuItems(root, targets),
    ].filter(Boolean));
  });

  function scrubAt(clientY) {
    const target = document.elementFromPoint(scrubber.getBoundingClientRect().left + 8, clientY);
    const letter = target?.closest?.(".homeScrubLetter")?.dataset.letter;
    if (letter) scrollToLetter(letter);
  }
  scrubber.addEventListener("pointerdown", (event) => {
    scrubber.setPointerCapture?.(event.pointerId);
    scrubAt(event.clientY);
    const move = (e) => scrubAt(e.clientY);
    const up = () => {
      scrubber.removeEventListener("pointermove", move);
      scrubber.removeEventListener("pointerup", up);
      scrubber.removeEventListener("pointercancel", up);
    };
    scrubber.addEventListener("pointermove", move);
    scrubber.addEventListener("pointerup", up);
    scrubber.addEventListener("pointercancel", up);
  });

  upBtn.addEventListener("click", () => {
    const root = currentRoot();
    if (root) navigate(model.parentRel(currentLocation(root)));
  });

  rootEl.addEventListener("keydown", (event) => {
    const inField = event.target.closest?.("input, textarea, select, [contenteditable]");
    if (inField) return;
    const root = currentRoot();
    if (!root) return;
    const goUp = (event.key === "Backspace" && !event.altKey && !event.ctrlKey) || (event.key === "ArrowLeft" && event.altKey);
    if (goUp && currentLocation(root)) {
      event.preventDefault();
      navigate(model.parentRel(currentLocation(root)));
    }
  });

  searchEl.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => setQuery(searchEl.value), 120);
  });
  searchEl.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && searchEl.value) {
      event.preventDefault();
      setQuery("");
      askCard = null;
      renderContent();
      return;
    }
    if (event.key === "Enter" && isHomeAskMode()) {
      event.preventDefault();
      runAskFromSearch();
    }
  });
  askToggle?.addEventListener("click", () => {
    setHomeAskMode(!isHomeAskMode());
    syncAskToggle();
    hooks.status?.(isHomeAskMode() ? "Ask mode on — type a question and press Enter." : "Ask mode off.");
  });
  syncAskToggle();

  addFolderBtn.addEventListener("click", () => addFolder());
  placesToggle?.addEventListener("click", () => setPlacesOpen(!rootEl.classList.contains("placesOpen")));
  // Connections / Drive / bundles live in Settings (gear) — no header Connections button.
  // Study lives in the global top-right toolbar (next to AI) so it is reachable from every screen.
  // New: only things that create a file. (Open a file = File menu; Add a folder = the rail; boards = the Boards page.)
  newBtn?.addEventListener("click", (event) => {
    event.stopPropagation();
    showMenu(event.currentTarget, [
      { label: "New blank note", icon: "doc", onClick: () => newNote() },
      {
        label: "New plan",
        icon: "doc",
        title: "A note for a project: Goal, Build order and Open items sections, tagged type: plan in its properties",
        onClick: () => newPlan(),
      },
      { label: "New from template…", icon: "doc", onClick: () => newFromTemplate() },
      {
        label: "New questions…",
        icon: "sparkle",
        title: "Make a set of questions and answers from any PDFs and notes, saved as one .md",
        onClick: () => openQuestionMaker([]),
      },
      canUseWorkspaces() ? { divider: true } : null,
      canUseWorkspaces()
        ? {
            label: "New workspace…",
            icon: "folder",
            title: "A folder of copies you can share later — separate from your vault",
            onClick: () => newWorkspace(),
          }
        : null,
      canUseSyncKit()
        ? {
            label: "Join workspace invite…",
            icon: "cloud",
            title: "Paste an invite link to download a shared workspace onto this computer",
            onClick: () => joinInviteFlow(),
          }
        : null,
      canUseLocalPack()
        ? {
            label: "Join from share pack…",
            icon: "download",
            title: "Import an offline .kula-share file (no relay needed)",
            onClick: () => joinPackFlow(),
          }
        : null,
      currentRoot() && canMakeFolders(currentRoot()) ? { divider: true } : null,
      currentRoot() && canMakeFolders(currentRoot()) ? { label: "New folder", icon: "folder", onClick: () => newFolder() } : null,
      terminalItem(currentRoot(), currentRoot() ? currentLocation(currentRoot()) : ""),
    ].filter(Boolean));
  });
  rootEl.addEventListener("click", (event) => {
    if (event.target === rootEl && rootEl.classList.contains("placesOpen")) setPlacesOpen(false);
  });

  if (typeof ResizeObserver === "function") {
    new ResizeObserver(() => updateLayout()).observe(rootEl);
  }
  watchRoots((rootId, { changed = [], structural = true } = {}) => {
    const root = getRoot(rootId);
    if (!root) return;
    if (structural || !changed.length || !trees.get(root.id)?.base) ensureTree(root, { force: true });
    else patchFiles(root, changed.map((rel) => ({ rel }))).catch(() => ensureTree(root, { force: true }));
  });

  // Thumbnails and the cached scans are read before the first paint, so Home opens with its
  // pictures instead of icons that swap one by one.
  let homeReady = false;
  let capHit = false;
  const loaded = Promise.all([loadStats(), preloadThumbMemo().catch(() => {}), ...listRoots().map((r) => loadCache(r))]);
  const firstPaintCap = new Promise((resolve) => setTimeout(() => { capHit = true; resolve(); }, 1500));
  Promise.race([loaded, firstPaintCap]).then(() => {
    homeReady = true;
    renderPlaces();
    if (visible) render();
  });
  // Slow disk: Home was drawn at the cap; catch up once everything is in.
  loaded.then(() => {
    if (!capHit) return;
    renderPlaces();
    if (visible) renderMain({ passive: true });
  });

  // Fingerprint-only updates (from thumbnails) don't change what a card shows; opens, pages and flags do.
  onStatsChange((rec) => {
    if (!rec?.touchedAt || Date.now() - rec.touchedAt > 5000) return;
    statsRev += 1;
    if (!visible) return;
    clearTimeout(statsRenderTimer);
    statsRenderTimer = setTimeout(() => {
      if (visible && !quickLook.isOpen()) renderMain({ passive: true });
    }, 600);
  });

  // Index progress: refresh the status line, and a visible text search once more files became searchable.
  onTextIndexChange(() => {
    if (!visible || indexUiTimer) return;
    indexUiTimer = setTimeout(() => {
      indexUiTimer = 0;
      if (!visible) return;
      renderStatus();
      const docs = textIndexProgress().docs;
      if (docs !== indexedDocs) {
        if (query.trim()) refreshTextSection();
        else textHits = { key: "", data: null };
      }
      indexedDocs = docs;
    }, 1000);
  });

  return {
    joinInviteWithLink,
    joinPackWithPath,
    /** Home became visible: draw from cache, then refresh the current folder in the background. */
    show() {
      visible = true;
      closeMenu();
      updateLayout({ draw: false });
      validatePlace();
      // Before the caches are read, the startup handler draws Home once they are.
      if (homeReady) render();
      const root = currentRoot();
      if (root) ensureTree(root);
      const a = document.activeElement;
      if (!a || a === document.body || !a.isConnected || a.closest?.(".hidden")) content.focus({ preventScroll: true });
    },
    hide() {
      visible = false;
      closeMenu();
      setPlacesOpen(false);
      quickLook.close();
      quickOpen.hide({ restoreFocus: false });
      clearTimeout(preloadTimer);
    },
    render,
    renderPlaces,
    openQuestionMaker,
    quizFiles,
    newNote,
    goInbox,
    openInboxTriage,
    newFolder,
    /**
     * File actions for an absolute path inside a pinned desktop folder (for the Documents drawer),
     * reusing Home's confirms, companion handling and tab bookkeeping. Null when the path isn't
     * inside a pinned folder.
     */
    fileActionsForPath(absPath, { isDir = false } = {}) {
      const hit = absPath ? rootContaining(absPath) : null;
      if (!hit?.rel) return null;
      const { root, rel } = hit;
      const target = { rel, isDir: Boolean(isDir) };
      const blocked = opBlockReason(root, [target]);
      return {
        rename: canRenameEntries(root) ? () => renameItem(root, target) : null,
        duplicate: !isDir && canRenameEntries(root) ? () => duplicateItem(root, target) : null,
        move: blocked ? null : () => pickMoveTarget(root, [target]),
        remove: blocked ? null : () => deleteItems(root, [target]),
        newFolder: isDir && canMakeFolders(root) ? async () => {
          const label = `${root.name}/${rel}`;
          const raw = await askNoteName(label, "folder", "New folder");
          if (raw == null) return;
          try {
            const made = await makeRootFolder(root, rel, raw);
            await rescan(root);
            hooks.status(`Made “${made.name}”.`);
          } catch (error) {
            hooks.handleError(error, "Couldn't create the folder.");
          }
        } : null,
      };
    },
    newPlan,
    newFromTemplate,
    importBundle,
    canImportBundles: canUseBundles,
    listNoteNames,
    listTags,
    listNoteTypes,
    saveSiblingNote,
    /** The pinned folder (and subfolder) being browsed, or null on Recent / Drive / Boards. */
    currentFolder() {
      const root = currentRoot();
      return root ? { root, rel: currentLocation(root) || "" } : null;
    },
    /**
     * Navigable files in the same folder as `rel` ({ name, rel }), for next/prev.
     * Uses the last Home scan; empty when the root isn't cached yet.
     */
    siblingFiles(rootId, rel) {
      const root = getRoot(rootId);
      if (!root || !rel) return [];
      const parent = model.parentRel(rel);
      return allFilesOf(root)
        .filter((f) => !f.cloud && model.parentRel(f.rel) === parent)
        .map((f) => ({ name: f.name, rel: f.rel }));
    },
    /**
     * One folder as last scanned: its subfolders and files (with size, date and any tags
     * already read from notes), for the Documents drawer. Null until the root is scanned.
     */
    folderListing(rootId, folderRel = "") {
      const root = getRoot(rootId);
      const entry = trees.get(rootId);
      if (!root || !entry?.tree) return null;
      const node = model.indexTree(entry.tree).get(String(folderRel || ""));
      if (!node) return null;
      const files = (node.files || [])
        .filter((f) => !f.cloud && model.isHomeDocName(f.name))
        .map((f) => {
          const meta = model.isNoteName(f.name) ? peekNoteMeta(thumbKey(root.id, f)) : null;
          return { name: f.name, rel: f.rel, size: f.size || 0, mtime: f.mtime || 0, tags: meta?.tags || [] };
        });
      const dirs = (node.dirs || []).map((d) => ({ name: d.name, rel: d.rel }));
      return { files, dirs };
    },
    /**
     * Read tags for the notes in a folder in the background (Home only reads them for cards it
     * has shown). Calls `done` once, after the batch, if anything new was learned.
     */
    warmFolderTags(rootId, folderRel = "", done) {
      const root = getRoot(rootId);
      const entry = trees.get(rootId);
      if (!root || !entry?.tree) return;
      const node = model.indexTree(entry.tree).get(String(folderRel || ""));
      if (!node) return;
      const todo = (node.files || [])
        .filter((f) => !f.cloud && model.isNoteName(f.name) && !peekNoteMeta(thumbKey(root.id, f)))
        .slice(0, 80);
      if (!todo.length) return;
      Promise.all(todo.map((f) => loadNoteMeta(root, f, thumbKey(root.id, f)).catch(() => null))).then(() => {
        if (typeof done === "function") done();
      });
    },
    /** { id, name, path } of a pinned folder, or null. */
    rootInfo(rootId) {
      const r = getRoot(rootId);
      return r ? { id: r.id, name: r.name, path: r.path } : null;
    },
    /** Cached first-page thumb for an absolute path inside a pinned folder (Documents drawer cards). */
    peekThumbForPath(absPath) {
      const hit = absPath ? rootContaining(absPath) : null;
      if (!hit?.rel) return null;
      const file = findFile(trees.get(hit.root.id), hit.rel);
      if (!file || file.cloud || model.isNoteName(file.name) || model.isOtherName(file.name)) return null;
      return peekThumb(thumbKey(hit.root.id, file));
    },
    /** Render (or return cached) thumb for a path; resolves with { url, pages } or null. */
    ensureThumbForPath(absPath) {
      const hit = absPath ? rootContaining(absPath) : null;
      if (!hit?.rel) return Promise.resolve(null);
      const file = findFile(trees.get(hit.root.id), hit.rel);
      if (!file || file.cloud || model.isNoteName(file.name) || model.isOtherName(file.name)) return Promise.resolve(null);
      const key = thumbKey(hit.root.id, file);
      const cached = peekThumb(key);
      if (cached) return Promise.resolve(cached);
      return requestThumb(key, () => readRootFile(hit.root, file.rel), { size: file.size });
    },
    /** Make sure every pinned folder has at least its cached scan loaded (cheap when already scanned). */
    async warmAllRoots() {
      await Promise.all(listRoots().map((r) => loadCache(r).catch(() => null)));
    },
    /**
     * Search everywhere — every pinned folder (files and folders, fuzzy over name and path) plus Recent.
     * Rows are plain data: { type: "file"|"folder"|"recent", name, label, sub, rootId, rel, isNote, isPdf, recent? }.
     */
    searchEverywhere(query, limit = 40) {
      const q = String(query || "").trim();
      if (!q) return [];
      return model.rankFuzzy(quickOpenItems(), q, limit).map((it) => ({
        type: it.type,
        name: it.name,
        label: it.label || it.name,
        sub: it.sub || "",
        rootId: it.rootId || "",
        rel: it.rel || "",
        isNote: Boolean(it.isNote),
        isPdf: Boolean(it.isPdf),
        recent: it.recent || null,
      }));
    },
    /** Words found inside documents (the text index), one row per file at its best page. */
    async searchInside(query) {
      const q = String(query || "").trim();
      if (q.length < 3) return [];
      const items = await quickTextItems(q);
      return items.map((it) => ({
        type: "hit",
        name: it.name,
        label: it.label,
        sub: it.sub,
        rootId: it.rootId,
        rel: it.rel,
        isNote: it.isNote,
        isPdf: it.isPdf,
        page: it.page,
        more: it.more,
        segments: it.segments || [],
      }));
    },
    rescanCurrent() {
      const root = currentRoot();
      if (root) return ensureTree(root, { force: true, interactive: true });
      return undefined;
    },
    rescanRoot(rootId) {
      const root = getRoot(rootId);
      if (root) return ensureTree(root, { force: true });
      return undefined;
    },
    /** After leaving a space HTML app: show that folder's file list (no auto-open). */
    openFolderBrowse(rootId, folderRel = "") {
      const root = getRoot(rootId);
      if (!root) return;
      ui.place = `root:${root.id}`;
      saveUiSoon();
      openFolder(folderRel || "", { browse: true });
      render();
    },
    /** Size and date of a pinned-folder file as last scanned (null when unknown or only on Drive). */
    fileInfo(rootId, rel) {
      const file = findFile(trees.get(rootId), rel);
      return file && !file.cloud ? { size: file.size, mtime: file.mtime } : null;
    },
    /** The editor saved into a pinned-folder file (the watcher ignores the app's own writes). */
    fileWritten(rootId, rel, { size, mtime }) {
      const root = getRoot(rootId);
      if (root && rel && Number.isFinite(size) && Number.isFinite(mtime)) patchFiles(root, [{ rel, size, mtime }]).catch(() => {});
    },
    /** Test counters: file-area rebuilds and folder scans since startup. */
    counters: () => ({ renders: contentRenders, scans: scanCount }),
  };
}
