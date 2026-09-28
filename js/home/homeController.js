/**
 * Home browser: one folder at a time from the user's real folders, plus
 * Recent / Drive / Boards places. Owns UI state and rendering; the editor
 * supplies open/sync actions through `hooks` (see initHome in app.js).
 */

import * as model from "./homeModel.js";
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
  itemCard,
  skeletonCards,
  notePaperContent,
  showStylePicker,
  jumpChip,
  statusDots,
  textHitRow,
} from "./homeView.js";
import {
  listRoots,
  getRoot,
  rootTagId,
  rootForTagId,
  addRoot,
  removeRoot,
  scanRoot,
  loadCachedScan,
  readRootFile,
  readRootText,
  preloadFile,
  clearPreloaded,
  canPickFolders,
  canShowInFolder,
  canOpenInObsidian,
  openInObsidian,
  openExternalUrl,
  showInFolder,
  absPathFor,
  watchRoots,
  startWatching,
  FolderPermissionError,
} from "./folderSources.js";
import { thumbKey, peekThumb, requestThumb, cancelThumb, peekNoteMeta, requestNoteMeta } from "./thumbnails.js";
import { createQuickLook } from "./quickLook.js";
import { createQuickOpen } from "./quickOpen.js";
import { loadStats, getStats, onStatsChange, noteFingerprint, localFingerprints, allStats, updateStats } from "./fileStats.js";
import { configureTextIndex, syncRootText, searchText, scannedDocs, ocrDocuments, onTextIndexChange, textIndexProgress } from "./textIndex.js";
import { ocrAvailable } from "../ocr.js";
import { readSourceTag } from "../core/driveSourceTag.js";

const UI_KEY = "chromeLikePdf.home.ui";
const STYLES_KEY = "chromeLikePdf.home.folderStyles";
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
const RESCAN_MIN_MS = 15000;
const WIDE_MIN = 1100;
const MEDIUM_MIN = 700;
const PRELOAD_DELAY_MS = 150;
const JUMP_RESET_MS = 800;
const DRAG_TYPE = "application/x-pdf-editor-home-file";
const NAV_ITEM_SEL = ".homeJump[data-rel], .homeFolder[data-rel], .homeCard[data-rel], .homeRow[data-rel], .homeHit[data-rel], .homeItemCard, .homeContinue";
/** Seconds of Tesseract per scanned page, for the "this will take about…" estimate. */
const OCR_SECONDS_PER_PAGE = 4;
const FILE_ITEM_SEL = ".homeCard[data-rel], .homeRow[data-rel]";

function loadUi() {
  try {
    const raw = JSON.parse(localStorage.getItem(UI_KEY) || "{}");
    return {
      place: typeof raw.place === "string" ? raw.place : "",
      locations: raw.locations && typeof raw.locations === "object" ? raw.locations : {},
      views: raw.views && typeof raw.views === "object" ? raw.views : {},
      sort: raw.sort === "time" ? "time" : "az",
      deep: Boolean(raw.deep),
      kind: raw.kind === "pdf" || raw.kind === "md" ? raw.kind : "all",
    };
  } catch {
    return { place: "", locations: {}, views: {}, sort: "az", deep: false, kind: "all" };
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
 * }} hooks
 */
export function initHome(hooks) {
  const $ = (id) => document.getElementById(id);
  const rootEl = $("homeBrowser");
  if (!rootEl) return null;
  const placesList = $("homePlacesList");
  const addFolderBtn = $("homeAddFolderBtn");
  const titleEl = $("homeTitle");
  const searchEl = $("homeSearch");
  const pathRow = $("homePathRow");
  const pathBar = $("homePathBar");
  const upBtn = $("homeUpBtn");
  const toolsEl = $("homeViewTools");
  const content = $("homeContent");
  const scrubber = $("homeScrubber");
  const preview = $("homePreview");
  const statusLine = $("homeStatus");
  const syncBtn = $("driveLibraryConnectBtn");
  const newBtn = $("homeNewBtn");
  const placesToggle = $("homePlacesToggle");

  const ui = loadUi();
  /** @type {Map<string, { tree: object|null, index: Map|null, scannedAt: number, truncated: boolean, scanning: Promise|null, error: unknown }>} */
  const trees = new Map();
  /** thumbKey → { root, file } for cards currently on screen */
  const thumbTargets = new Map();
  let selectedRel = null;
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
    render();
  }

  function pickStyle(anchor, root, rel) {
    const name = rel ? model.baseName(rel) : root.name;
    showStylePicker(anchor, { name, style: styleFor(root.id, rel), onPick: (style) => setStyle(root.id, rel, style) });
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
    flatFiles.delete(root.id);
  }

  function countsOf(node) {
    return model.kindCounts(node, ui.kind);
  }

  function countOf(node) {
    const c = countsOf(node);
    return c.pdfCount + c.mdCount;
  }

  function countText(node) {
    const c = countsOf(node);
    return model.countLabel(c.pdfCount, c.mdCount);
  }

  function saveUi() {
    try {
      localStorage.setItem(UI_KEY, JSON.stringify(ui));
    } catch {
      /* quota: UI prefs are best-effort */
    }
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

  function applyScan(root, entry, record) {
    entry.base = model.prepareTree(record.tree, { kinds: ["pdf", "md"] });
    entry.baseIndex = model.indexTree(entry.base);
    entry.scannedAt = record.scannedAt || Date.now();
    entry.truncated = Boolean(record.truncated);
    remerge(root, entry);
    syncRootText(root, allFilesOf(root)).catch(() => {});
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
    entry.scanning = (async () => {
      try {
        applyScan(root, entry, await scanRoot(root, { interactive }));
        entry.error = null;
        clearPreloaded(root.id);
      } catch (error) {
        entry.error = error;
      } finally {
        entry.scanning = null;
        if (currentRootId() === root.id) renderMain();
        renderPlaces();
      }
    })();
    if (currentRootId() === root.id) renderStatus();
    return entry.scanning;
  }

  /* ---------- thumbnails ---------- */

  function applyThumb(key, thumb) {
    const target = thumbTargets.get(key);
    for (const box of rootEl.querySelectorAll(`.homeThumb[data-key="${CSS.escape(key)}"]`)) {
      delete box.dataset.loading;
      if (!thumb) continue;
      if (thumb.url) {
        box.replaceChildren(el("img", { src: thumb.url, alt: "", draggable: "false" }));
        box.classList.add("loaded");
      } else {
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
    if (!target || target.file.cloud) return;
    if (model.isMdName(target.file.name)) {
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

  function observeThumbs() {
    if (!thumbObserver) return;
    thumbObserver.disconnect();
    for (const box of content.querySelectorAll(".homeThumb[data-key]:not(.loaded):not(.noimg)")) thumbObserver.observe(box);
  }

  /* ---------- opening ---------- */

  async function openNote(root, file) {
    if (!canOpenInObsidian(root)) {
      hooks.status("Notes open in Obsidian from the desktop app — showing a preview instead.");
      openQuickLook(root, file, null);
      return;
    }
    try {
      const via = await openInObsidian(root, file.rel);
      hooks.status(via === "obsidian" ? `Opened “${model.displayName(file.name)}” in Obsidian.` : `Obsidian isn't installed — opened “${file.name}” with the default app.`);
    } catch (error) {
      hooks.handleError(error, `Could not open ${file.name}.`);
    }
  }

  function openLocal(root, file) {
    if (model.isMdName(file.name)) {
      openNote(root, file);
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
    if (!model.isMdName(file.name)) return "Open";
    return canOpenInObsidian(root) ? "Open in Obsidian" : "Close";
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
    readText: (root, file) => readRootText(root, file.rel, { interactive: true }),
    resolveLink: (root, target, fromRel) => {
      const rel = model.resolveWikilink(target, allFilesOf(root), fromRel);
      return rel ? findFile(trees.get(root.id), rel) : null;
    },
    openFile: (root, file) => {
      if (model.isMdName(file.name) && !canOpenInObsidian(root)) return;
      openLocal(root, file);
    },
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
    const entry = trees.get(root.id);
    const files = [...content.querySelectorAll(FILE_ITEM_SEL)].map((n) => findFile(entry, n.dataset.rel)).filter(Boolean);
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
          const isNote = model.isMdName(f.name);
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
      hooks.openRecent(item.recent).catch((error) => hooks.handleError(error, "Could not reopen recent PDF."));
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

  /* ---------- text inside files ---------- */

  configureTextIndex({
    readPdf: (root, file) => readRootFile(root, file.rel),
    readText: (root, file, maxBytes) => readRootText(root, file.rel, { maxBytes }).then((r) => r.text),
    isBusy: () => Boolean(hooks.isBusy?.()) || quickLook.isOpen(),
    priorityOf: textPriority,
  });

  /** Index what's in view first, then what gets opened most; notes are cheap so they go early. */
  function textPriority(root, file) {
    let p = Math.min(300, model.frecencyScore(statsOf(root, file)?.opens) || 0);
    if (currentRootId() === root.id) {
      p += 500;
      const rel = currentLocation(root);
      if (!rel || file.rel.startsWith(`${rel}/`)) p += 500;
    }
    if (model.isMdName(file.name)) p += 50;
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
    if (model.isMdName(file.name)) {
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

  /* ---------- places ---------- */

  function placeLabel(place) {
    if (place === "recent") return "Recent";
    if (place === "drive") return "Other Drive files";
    if (place === "boards") return "Boards";
    const root = place.startsWith("root:") ? getRoot(place.slice(5)) : null;
    return root?.name || "Home";
  }

  function placeButton({ id, label, icon, count, tintName, tint, active, onClick, onMenu, sub }) {
    const btn = el(
      "button",
      {
        type: "button",
        class: `homePlace${active ? " current" : ""}`,
        "aria-current": active ? "page" : null,
        dataset: { place: id },
        style: tintName ? tintStyle(tintName, tint) : null,
        title: sub ? `${label} — ${sub}` : label,
        onclick: onClick,
        oncontextmenu: onMenu
          ? (event) => {
              event.preventDefault();
              onMenu({ x: event.clientX, y: event.clientY });
            }
          : null,
      },
      tint?.emoji ? el("span", { class: "homeTintEmoji", text: tint.emoji }) : tintName ? el("span", { class: "homeTintDot" }) : iconSpan(icon),
      el("span", { class: "homePlaceText" }, el("span", { class: "homePlaceLabel", text: label }), sub ? el("span", { class: "homePlaceSub", text: sub }) : null),
      count != null ? el("span", { class: "homePlaceCount", text: String(count) }) : null,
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

  function rootMenu(root, anchor) {
    const canLink = hooks.getDriveState().connected && (linkChoices(root).length || root.linkId);
    showMenu(anchor, [
      { label: "Rescan now", icon: "layers", onClick: () => ensureTree(root, { force: true, interactive: true }) },
      canShowInFolder() ? { label: "Show in Explorer", icon: "folder", onClick: () => showInFolder(root, "") } : null,
      { label: "Set color or emoji…", icon: "palette", onClick: () => pickStyle(anchor, root, "") },
      canLink ? { label: root.linkId ? "Linked to another device…" : "Link with another device…", icon: "link", onClick: () => linkMenu(root, anchor) } : null,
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
    items.push(placeButton({ id: "boards", label: "Boards", icon: "board", active: ui.place === "boards", onClick: () => goPlace("boards") }));
    syncDriveCopies();
    const drive = hooks.getDriveState();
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
    const roots = listRoots();
    if (roots.length || canPickFolders()) items.push(el("div", { class: "homePlacesHeading", text: "Folders" }));
    for (const root of roots) {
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
    placesList.replaceChildren(...items);
    addFolderBtn.classList.toggle("hidden", !canPickFolders());
  }

  function goPlace(place) {
    ui.place = place;
    selectedRel = null;
    setQuery("", { render: false });
    validatePlace();
    saveUi();
    setPlacesOpen(false);
    const root = currentRoot();
    if (root) ensureTree(root);
    if (place === "drive") hooks.refreshDrive().catch(() => {}).finally(() => ui.place === "drive" && renderMain());
    render({ slide: true });
  }

  function setPlacesOpen(open) {
    rootEl.classList.toggle("placesOpen", Boolean(open) && layout === "narrow");
  }

  async function runContinue() {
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
      selectedRel = null;
      saveUi();
      render({ slide: true });
      await ensureTree(root, { force: true, interactive: true });
      const entry = trees.get(root.id);
      if (entry?.tree) hooks.status(`Added “${root.name}” — ${model.countLabel(entry.tree.pdfCount, entry.tree.mdCount)} found.`);
    } catch (error) {
      hooks.handleError(error, "Could not add that folder.");
    }
  }

  /* ---------- header, path bar, tools ---------- */

  function renderHeader() {
    const label = placeLabel(ui.place);
    titleEl.textContent = label;
    searchEl.placeholder = currentRoot() ? `Search ${label}` : `Search ${label.toLowerCase()}`;
    const drive = hooks.getDriveState();
    if (syncBtn) {
      syncBtn.classList.toggle("connected", drive.connected);
      syncBtn.innerHTML = drive.connected ? icons.cloud : icons.cloudOff;
      syncBtn.title = drive.connected ? `Sync on${drive.email ? ` — ${drive.email}` : ""}` : "Sync is off — click to connect Google Drive";
      syncBtn.setAttribute("aria-label", syncBtn.title);
    }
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
        .filter((d) => countOf(d) > 0 || d.rel === seg.rel)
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
          { class: `homeCrumb${isCurrent ? " current" : ""}`, style: tintStyle(item.name, style) },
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

  function toolButton({ icon, label, pressed, onClick }) {
    return el(
      "button",
      { type: "button", class: `homeTool${pressed ? " on" : ""}`, "aria-pressed": pressed ? "true" : "false", title: label, onclick: onClick },
      iconSpan(icon),
      el("span", { class: "homeToolLabel", text: label }),
    );
  }

  function viewModeFor(root, rel) {
    return ui.views[`${root.id}:${rel}`] || ui.views.default || "grid";
  }

  function renderTools(root, rel) {
    const mode = viewModeFor(root, rel);
    toolsEl.replaceChildren(
      toolButton({
        icon: "layers",
        label: "Everything below",
        pressed: ui.deep,
        onClick: () => {
          ui.deep = !ui.deep;
          saveUi();
          renderMain();
        },
      }),
      el(
        "span",
        { class: "homeSeg" },
        toolButton({ icon: "grid", label: "Grid", pressed: mode === "grid", onClick: () => setViewMode(root, rel, "grid") }),
        toolButton({ icon: "list", label: "List", pressed: mode === "list", onClick: () => setViewMode(root, rel, "list") }),
      ),
      el(
        "span",
        { class: "homeSeg" },
        el("button", { type: "button", class: `homeTool text${ui.sort === "az" ? " on" : ""}`, "aria-pressed": ui.sort === "az" ? "true" : "false", text: "A–Z", title: "Sort by name", onclick: () => setSort("az") }),
        el("button", { type: "button", class: `homeTool text${ui.sort === "time" ? " on" : ""}`, "aria-pressed": ui.sort === "time" ? "true" : "false", text: "Recent", title: "Group by date modified", onclick: () => setSort("time") }),
      ),
      kindFilter(root),
    );
  }

  function kindFilter(root) {
    const tree = trees.get(root.id)?.tree;
    if (ui.kind === "all" && !tree?.mdCount) return null;
    const option = (kind, text, title) =>
      el("button", {
        type: "button",
        class: `homeTool text${ui.kind === kind ? " on" : ""}`,
        "aria-pressed": ui.kind === kind ? "true" : "false",
        text,
        title,
        onclick: () => setKind(kind),
      });
    return el(
      "span",
      { class: "homeSeg homeKindSeg", role: "group", "aria-label": "Show" },
      option("all", "All", "PDFs and notes"),
      option("pdf", "PDFs", "Only PDFs"),
      option("md", "Notes", "Only Markdown notes"),
    );
  }

  function setKind(kind) {
    ui.kind = kind;
    saveUi();
    renderPlaces();
    renderMain();
  }

  function setViewMode(root, rel, mode) {
    ui.views[`${root.id}:${rel}`] = mode;
    ui.views.default = mode;
    saveUi();
    renderMain();
  }

  function setSort(sort) {
    ui.sort = sort;
    saveUi();
    renderMain();
  }

  function navigate(rel) {
    const root = currentRoot();
    if (!root) return;
    ui.locations[root.id] = rel;
    selectedRel = null;
    setQuery("", { render: false });
    saveUi();
    renderMain({ slide: true });
    content.scrollTop = 0;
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
    if (!entry?.tree) return [skeletonCards(10)];

    const rel = currentLocation(root);
    const node = entry.index.get(rel) || entry.tree;
    const q = query.trim();
    const deep = ui.deep || Boolean(q);
    const mode = viewModeFor(root, rel);

    if (entry.truncated) {
      parts.push(el("div", { class: "homeBanner", text: "This folder is very large — showing the first 20,000 files." }));
    }

    if (!q && !deep && node.dirs.length) {
      const jump = jumpBackInSection(root, node);
      if (jump) parts.push(jump);
    }

    const dirs = (q ? matchingFoldersBelow(node, q) : deep ? [] : node.dirs).filter((d) => countOf(d) > 0);
    if (dirs.length) {
      const dense = dirs.length > model.DENSE_FOLDER_MIN;
      parts.push(sectionHead(q ? "Matching folders" : "Folders", String(dirs.length)));
      parts.push(
        el(
          "div",
          { class: `homeFolders${dense ? " dense" : ""}` },
          dirs.map((d) => {
            const chain = q ? { node: d, label: d.name } : model.compactChain(d);
            const tile = folderTile(chain.node, { label: chain.label, dense, style: styleFor(root.id, chain.node.rel), ...countsOf(chain.node) });
            if (q && d.rel.includes("/")) tile.title = d.rel.split("/").join(" / ");
            return tile;
          }),
        ),
      );
    }

    let files = deep ? model.collectDeep(node) : node.files.map((f) => ({ ...f, dirRel: "" }));
    files = model.filterFiles(model.filterByKind(files, ui.kind), q);
    const groups = model.groupFiles(files, { sort: ui.sort, deep });
    renderedGroups = groups;
    thumbTargets.clear();

    const noun = ui.kind === "md" ? "notes" : ui.kind === "pdf" ? "PDFs" : "files";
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
      if (!groups.some((g) => g.label) || label) parts.push(sectionHead(label || "Files", label && !q ? null : String(files.length)));
      for (const group of groups) {
        const box = el("section", { class: "homeGroup", dataset: { group: group.key } });
        const soleGroup = groups.length === 1 && group.key === "dir:";
        if (group.label && !soleGroup) box.append(el("div", { class: `homeGroupHead${group.letter ? " letter" : ""}`, text: group.label }));
        const container = el("div", { class: mode === "list" ? "homeList" : "homeGrid" });
        for (const file of group.files) {
          const key = thumbKey(root.id, file);
          thumbTargets.set(key, { root, file, showFolder: deep && !group.key.startsWith("dir:") });
          const opts = {
            thumbKey: key,
            thumb: peekThumb(key),
            noteMeta: model.isMdName(file.name) ? peekNoteMeta(key) : null,
            selected: file.rel === selectedRel,
            showFolder: deep && !group.key.startsWith("dir:"),
            tintName: null,
            stats: statsOf(root, file),
          };
          container.append(mode === "list" ? fileRow(file, opts) : fileCard(file, opts));
        }
        box.append(container);
        parts.push(box);
      }
    }
    if (q) parts.push(textSection(root, node, q, null));
    return parts;
  }

  /** Busiest subfolders and most-used files below this folder, from what's actually been opened. */
  function jumpBackInSection(root, node) {
    const { files, folders } = model.jumpBackIn(node, (f) => statsOf(root, f), { maxFiles: 5, maxFolders: 3 });
    if (!files.length && !folders.length) return null;
    const chips = [];
    for (const { dir, week } of folders) {
      const chain = model.compactChain(dir);
      chips.push(
        jumpChip({
          label: chain.label,
          sub: week ? `${week} opened this week` : "Opened recently",
          icon: "folder",
          style: styleFor(root.id, chain.node.rel),
          tintName: chain.node.name,
          dataset: { rel: chain.node.rel, jump: "folder" },
          className: "folder",
        }),
      );
    }
    for (const { file, lastOpenedAt } of files) {
      const key = thumbKey(root.id, file);
      const stats = statsOf(root, file);
      const isNote = model.isMdName(file.name);
      const where = file.dirRel ? file.dirRel.split("/").pop() : "";
      chips.push(
        jumpChip({
          label: model.displayName(file.name),
          sub: [where, model.formatWhen(lastOpenedAt)].filter(Boolean).join(" · "),
          icon: isNote ? "note" : "doc",
          thumbUrl: isNote ? "" : peekThumb(key)?.url || "",
          dataset: { rel: file.rel, jump: "file" },
          progress: isNote ? null : model.readingProgress(stats),
        }),
      );
    }
    return el("section", { class: "homeJumpSection" }, sectionHead("Jump back in"), el("div", { class: "homeJumpRow" }, chips));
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
        messageCard("Your PDFs, organized the way your folders already are", "Add a folder from this device to browse it here, nested exactly as it is on disk. Recently opened files also show up here.", [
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
        items.map((item) => {
          const when = model.formatWhen(Date.parse(item.lastEditedAt || item.lastOpenedAt || 0));
          const badges = [];
          if (item.drivePdfFileId) badges.push("Drive");
          if (item.cached) badges.push("offline");
          return itemCard({
            title: model.displayName(item.pdfName || "Untitled.pdf"),
            meta: when,
            badges,
            onClick: () => hooks.openRecent(item).catch((error) => hooks.handleError(error, "Could not reopen recent PDF.")),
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

  function renderContent({ slide = false } = {}) {
    const root = currentRoot();
    const key = root ? `${ui.place}|${currentLocation(root)}|${ui.deep}|${ui.sort}|${ui.kind}|${query}` : `${ui.place}|${query}`;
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
    const focused = document.activeElement;
    const focusedRel = focused && content.contains(focused) ? focused.dataset?.rel : null;
    content.replaceChildren(...parts.filter(Boolean));
    content.scrollTop = keepScroll;
    if (focusedRel != null && key === lastContentKey) {
      const again = [...content.querySelectorAll(NAV_ITEM_SEL)].find((n) => n.dataset.rel === focusedRel);
      (again || content).focus({ preventScroll: true });
    } else if (focused && !focused.isConnected && visible) {
      content.focus({ preventScroll: true });
    }
    lastContentKey = key;
    renderScrubber(renderedGroups);
    observeThumbs();
    if (slide) {
      content.classList.remove("homeSlideIn");
      void content.offsetWidth;
      content.classList.add("homeSlideIn");
    }
  }

  /* ---------- preview ---------- */

  function renderPreview() {
    const root = currentRoot();
    const showPane = layout === "wide" && Boolean(root);
    rootEl.classList.toggle("hasPreview", showPane);
    if (!showPane) {
      preview.replaceChildren();
      delete preview.dataset.key;
      return;
    }
    const entry = trees.get(root.id);
    const rel = currentLocation(root);
    const node = entry?.index?.get(rel);
    const file = findFile(entry, selectedRel);
    if (!file) {
      delete preview.dataset.key;
      const name = rel ? model.baseName(rel) : root.name;
      const style = styleFor(root.id, rel);
      preview.replaceChildren(
        el(
          "div",
          { class: "homePreviewFolder", style: tintStyle(name, style) },
          style?.emoji ? el("span", { class: "homePreviewFolderIco homeEmoji", text: style.emoji }) : iconSpan("folder", "homePreviewFolderIco"),
          el("div", { class: "homePreviewTitle", text: name }),
          node ? el("div", { class: "homePreviewMeta", text: `${countText(node)} · ${node.dirs.length} folder${node.dirs.length === 1 ? "" : "s"}` }) : null,
          el("div", { class: "homePreviewHint", text: "Select a file to preview it here. Enter opens it, Space shows it large, Ctrl+P jumps anywhere." }),
        ),
      );
      return;
    }
    const key = thumbKey(root.id, file);
    preview.dataset.key = key;
    if (model.isMdName(file.name)) {
      renderNotePreview(root, file, key);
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
    }
    const dots = statusDots(file, stats, "homeDots inline homePreviewDots");
    preview.replaceChildren(
      thumbBox,
      el("div", { class: "homePreviewTitle", text: model.displayName(file.name) }),
      el("div", { class: "homePreviewMeta", text: file.cloud ? `${folderText} · on Drive, not on this device yet` : folderText }),
      ...(dots ? [dots] : []),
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
    );
    if (!thumb && !file.cloud) {
      thumbTargets.set(key, thumbTargets.get(key) || { root, file, showFolder: false });
      loadThumb(key);
    }
  }

  function renderNotePreview(root, file, key) {
    const meta = peekNoteMeta(key);
    const folderText = model.parentRel(file.rel) ? model.parentRel(file.rel).split("/").join(" / ") : root.name;
    const paper = el("div", { class: `homePreviewThumb homeThumb homeNotePaper${meta ? " loaded" : ""}`, dataset: { key } }, notePaperContent(meta));
    preview.replaceChildren(
      paper,
      el("div", { class: "homePreviewTitle", text: meta?.title || model.displayName(file.name) }),
      el("div", { class: "homePreviewMeta", text: folderText }),
      el(
        "dl",
        { class: "homePreviewFacts" },
        el("dt", { text: "Kind" }),
        el("dd", { text: "Markdown note" }),
        el("dt", { text: "Modified" }),
        el("dd", { text: file.mtime ? new Date(file.mtime).toLocaleString() : "—" }),
        el("dt", { text: "Size" }),
        el("dd", { text: model.formatFileSize(file.size) }),
      ),
      el(
        "div",
        { class: "homePreviewActions" },
        canOpenInObsidian(root) ? actionButton("Open in Obsidian", () => openNote(root, file), true) : null,
        actionButton("Quick Look", () => openQuickLook(root, file, paper), !canOpenInObsidian(root)),
        canShowInFolder() ? actionButton("Show in Explorer", () => showInFolder(root, file.rel)) : null,
      ),
      canOpenInObsidian(root) ? null : el("div", { class: "homePreviewHint", text: "Opening notes in Obsidian needs the desktop app." }),
    );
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

  function select(rel) {
    selectedRel = rel;
    for (const node of content.querySelectorAll(".homeCard.selected, .homeRow.selected")) node.classList.remove("selected");
    for (const node of content.querySelectorAll(`[data-rel="${CSS.escape(rel)}"]`)) {
      if (node.classList.contains("homeCard") || node.classList.contains("homeRow")) node.classList.add("selected");
    }
    renderPreview();
  }

  /* ---------- status ---------- */

  function renderStatus() {
    const root = currentRoot();
    if (root) {
      const entry = trees.get(root.id);
      let text = "";
      if (entry?.scanning && !entry.tree) text = `Scanning ${root.name}…`;
      else if (entry?.scanning) text = `${countText(entry.tree)} · checking for changes…`;
      else if (entry?.tree) text = `${countText(entry.tree)} in ${root.name} · updated ${model.formatWhen(entry.scannedAt).toLowerCase()}`;
      const extra = batchOcr ? batchOcr.text : indexStatusText();
      statusLine.replaceChildren(
        [text, extra].filter(Boolean).join(" · "),
        ...(batchOcr && !batchOcr.cancelled ? [el("button", { type: "button", class: "homeStatusBtn", text: "Stop", onclick: () => stopBatchOcr() })] : []),
      );
      return;
    }
    if (ui.place === "drive") {
      statusLine.textContent = hooks.getDriveState().statusText || "";
      return;
    }
    statusLine.textContent = "";
  }

  /* ---------- render ---------- */

  function renderMain({ slide = false } = {}) {
    if (!visible) return;
    syncDriveCopies();
    renderHeader();
    renderPathRow();
    renderContent({ slide });
    renderPreview();
    renderStatus();
  }

  function render({ slide = false } = {}) {
    validatePlace();
    renderPlaces();
    renderMain({ slide });
  }

  function setQuery(value, { render: doRender = true } = {}) {
    query = String(value || "");
    if (searchEl.value !== query) searchEl.value = query;
    if (doRender) {
      renderContent();
      renderPreview();
    }
  }

  function updateLayout() {
    const w = rootEl.clientWidth;
    if (!w) return;
    const next = w >= WIDE_MIN ? "wide" : w >= MEDIUM_MIN ? "medium" : "narrow";
    if (next !== layout) {
      layout = next;
      rootEl.dataset.layout = next;
      if (next !== "narrow") setPlacesOpen(false);
      renderMain();
    } else {
      fitPathBar();
    }
  }

  /* ---------- events ---------- */

  function cardFromEvent(event) {
    return event.target.closest?.(".homeCard[data-rel], .homeRow[data-rel]");
  }

  /** A "Jump back in" chip goes straight there: into the folder, or opens the file. */
  function runJump(chip) {
    const root = currentRoot();
    if (!root) return;
    if (chip.dataset.jump === "folder") {
      navigate(chip.dataset.rel);
      return;
    }
    const file = findFile(trees.get(root.id), chip.dataset.rel);
    if (file) openLocal(root, file);
  }

  content.addEventListener("click", (event) => {
    const hit = event.target.closest?.(".homeHit[data-rel], .homeHitPage[data-rel]");
    if (hit) {
      openHitNode(hit);
      return;
    }
    const chip = event.target.closest?.(".homeJump[data-rel]");
    if (chip) {
      runJump(chip);
      return;
    }
    const folder = event.target.closest?.(".homeFolder[data-rel]");
    if (folder) {
      navigate(folder.dataset.rel);
      return;
    }
    const card = cardFromEvent(event);
    if (!card) return;
    const root = currentRoot();
    const file = root && findFile(trees.get(root.id), card.dataset.rel);
    if (!file) return;
    if (layout === "wide") select(file.rel);
    else openLocal(root, file);
  });

  content.addEventListener("dblclick", (event) => {
    const card = cardFromEvent(event);
    const root = currentRoot();
    const file = card && root && findFile(trees.get(root.id), card.dataset.rel);
    if (file) openLocal(root, file);
  });

  /* ---------- keyboard ---------- */

  function navItems() {
    return [...content.querySelectorAll(NAV_ITEM_SEL)].filter((n) => !n.classList.contains("skeleton"));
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
    if (layout === "wide" && selectedRel !== file.rel) select(file.rel);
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
    return (node.querySelector(".homeCardName, .homeRowName, .homeFolderName, .homeContinueTitle, .homeHitName")?.textContent || "").trim();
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
    if (k === "Enter") {
      if (!item || event.altKey) return;
      if (item.classList.contains("homeHit")) {
        event.preventDefault();
        openHitNode(item);
        return;
      }
      if (item.classList.contains("homeJump")) {
        event.preventDefault();
        runJump(item);
        if (item.dataset.jump === "folder") focusFirstItem();
        return;
      }
      if (item.classList.contains("homeFolder")) {
        event.preventDefault();
        navigate(item.dataset.rel);
        focusFirstItem();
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
    const card = cardFromEvent(event);
    const root = currentRoot();
    const file = card && root && findFile(trees.get(root.id), card.dataset.rel);
    if (!file || !model.isPdfName(file.name) || !event.dataTransfer) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ rootId: root.id, rel: file.rel }));
    event.dataTransfer.setData("text/plain", file.name);
    event.dataTransfer.effectAllowed = "copy";
    rootEl.classList.add("dragging");
  });
  content.addEventListener("dragend", () => rootEl.classList.remove("dragging"));

  function boardsDropTarget(event) {
    const target = event.target.closest?.('[data-place="boards"]');
    return target && event.dataTransfer?.types?.includes(DRAG_TYPE) ? target : null;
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

  content.addEventListener("contextmenu", (event) => {
    const root = currentRoot();
    if (!root) return;
    const folder = event.target.closest?.(".homeFolder[data-rel]");
    const card = cardFromEvent(event);
    if (!folder && !card) return;
    event.preventDefault();
    const point = { x: event.clientX, y: event.clientY };
    if (folder) {
      const rel = folder.dataset.rel;
      const onDisk = Boolean(trees.get(root.id)?.baseIndex?.get(rel));
      showMenu(point, [
        { label: "Open folder", icon: "folder", onClick: () => navigate(rel) },
        { label: "Set color or emoji…", icon: "palette", onClick: () => pickStyle(point, root, rel) },
        batchOcrMenuItem(root, rel),
        canShowInFolder() && onDisk ? { label: "Show in Explorer", icon: "folder", onClick: () => showInFolder(root, rel) } : null,
      ].filter(Boolean));
      return;
    }
    const file = findFile(trees.get(root.id), card.dataset.rel);
    if (!file) return;
    if (layout === "wide") select(file.rel);
    const isNote = model.isMdName(file.name);
    if (file.cloud) {
      showMenu(point, [
        { label: "Download and open", icon: "cloudDown", hint: "Enter", onClick: () => openLocal(root, file) },
        { label: "Quick Look", icon: "eye", hint: "Space", onClick: () => openQuickLook(root, file, card) },
        isNote ? null : { label: "Add to board", icon: "boardAdd", hint: "Ctrl+Enter", onClick: () => addToBoard(root, file) },
      ].filter(Boolean));
      return;
    }
    showMenu(point, [
      isNote
        ? canOpenInObsidian(root)
          ? { label: "Open in Obsidian", icon: "external", hint: "Enter", onClick: () => openNote(root, file) }
          : null
        : { label: "Open", icon: "doc", hint: "Enter", onClick: () => openLocal(root, file) },
      { label: "Quick Look", icon: "eye", hint: "Space", onClick: () => openQuickLook(root, file, card) },
      isNote ? null : { label: "Add to board", icon: "boardAdd", hint: "Ctrl+Enter", onClick: () => addToBoard(root, file) },
      root.kind === "electron" ? { divider: true } : null,
      canShowInFolder() ? { label: "Show in Explorer", icon: "folder", onClick: () => showInFolder(root, file.rel) } : null,
      root.kind === "electron"
        ? { label: "Copy path", icon: "list", onClick: () => navigator.clipboard?.writeText(absPathFor(root, file.rel)).then(() => hooks.status("Path copied.")) }
        : null,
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
    }
  });

  addFolderBtn.addEventListener("click", () => addFolder());
  placesToggle?.addEventListener("click", () => setPlacesOpen(!rootEl.classList.contains("placesOpen")));
  syncBtn?.addEventListener("click", () => hooks.openAccount());
  newBtn?.addEventListener("click", (event) => {
    event.stopPropagation();
    showMenu(event.currentTarget, [
      { label: "Open a file…", icon: "doc", onClick: () => hooks.openFilePicker() },
      canPickFolders() ? { label: "Add a folder to Home…", icon: "folder", onClick: () => addFolder() } : null,
      { label: "New board", icon: "board", onClick: () => hooks.newBoard() },
    ].filter(Boolean));
  });
  rootEl.addEventListener("click", (event) => {
    if (event.target === rootEl && rootEl.classList.contains("placesOpen")) setPlacesOpen(false);
  });

  if (typeof ResizeObserver === "function") new ResizeObserver(() => updateLayout()).observe(rootEl);
  watchRoots((rootId) => {
    const root = getRoot(rootId);
    if (root) ensureTree(root, { force: true });
  });

  Promise.all([loadStats(), ...listRoots().map((r) => loadCache(r))]).then(() => {
    renderPlaces();
    if (currentRoot()) renderMain();
  });

  // Fingerprint-only updates (from thumbnails) don't change what a card shows; opens, pages and flags do.
  onStatsChange((rec) => {
    if (!visible || !rec?.touchedAt || Date.now() - rec.touchedAt > 5000) return;
    clearTimeout(statsRenderTimer);
    statsRenderTimer = setTimeout(() => {
      if (visible && !quickLook.isOpen()) renderMain();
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
    /** Home became visible: draw from cache, then refresh the current folder in the background. */
    show() {
      visible = true;
      closeMenu();
      updateLayout();
      validatePlace();
      render();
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
    /** Size and date of a pinned-folder file as last scanned (null when unknown or only on Drive). */
    fileInfo(rootId, rel) {
      const file = findFile(trees.get(rootId), rel);
      return file && !file.cloud ? { size: file.size, mtime: file.mtime } : null;
    },
  };
}
