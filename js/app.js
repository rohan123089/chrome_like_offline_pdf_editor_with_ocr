import { setFeatureFlag, isFeatureEnabled, applyDesktopPdfiumFlags } from "./core/featureFlags.js";
import { subscribeTasks, getTasks, runTask } from "./core/taskBus.js";
import {
  mergePdfs,
  splitPdfByRanges,
  reorderPdf,
  addPageNumbers,
  addBatesNumbers,
  deletePages,
  duplicatePages,
  appendPdfsToBase,
  splitPdfIntoSinglePagePdfs,
} from "./core/docOps.js";
import { pdfToImages, imagesToPdf, markdownToPdf, htmlToPdf, makeCloudConversionAdapter } from "./core/conversion.js";
import { comparePdfs } from "./core/compare.js";
import { tryOpenEncryptedPdf, getSecuritySupportMessage, compressPdf, protectPdfWithPassword, exportUnlockedPdf, rebuildPdfAsPlainBytes, formatBytes } from "./core/security.js";
import { createAiPanel } from "./aiPanel.js";
import { createStudyPanel } from "./studyPanel.js";
import * as studyFull from "./core/studyFull.js";
import { createRightDock } from "./rightDock.js";
import { createRecorderPanel } from "./recorderPanel.js";
import { addTranscriptLink } from "./core/transcriptDoc.js";
import { insertLineAfterHeading, isTranscriptNote } from "./core/recorderAnchor.js";
import { needsOcr, pagesToAdopt, carryEffect } from "./core/sharedOcrCache.js";
import { formatOcrBlocks } from "./core/ocrWords.js";
import { addInvisibleOcrText } from "./core/searchablePdf.js";
import { createNoteSurfaces, wireSidePaneResizer } from "./noteSurfaces.js";
import { createFileViewerHost } from "./viewers/fileViewerHost.js";
import { isViewerFileName, openKindForName } from "./home/openKinds.js";
import { createFindBar } from "./find/findBar.js";
import { createPdfFind } from "./find/pdfFind.js";
import { createPdfTextStore, plainText } from "./find/pdfTextStore.js";
import { createDocTabs, tabKey } from "./docTabs.js";
import { createDocChromeNavPanel } from "./docChromeNavPanel.js";
import { DOC_CHROME_DRAG_MIME } from "./core/docChromeNavDrag.js";
import { initTopBar, flashStatus } from "./topBar.js";
import { initEditBar, placeNearBar } from "./editBar.js";
import { printPages, renderPagesForPrint } from "./core/printPdf.js";
import { DEFAULT_MARKUP_COLOR, MARKUP_LABELS, isLineMarkup, markupKind, markupSvg, normalizeMarkupKind } from "./core/textMarkup.js";
import { resizedBox } from "./core/boxResize.js";
import {
  loadToolPrefs,
  saveToolPrefs,
  roleForTool,
  canRestoreTool,
  addPaletteColor,
  removePaletteColor,
  currentPen,
  hasFavorite,
  addFavorite,
  removeFavorite,
  MAX_FAVORITES,
} from "./toolPrefs.js";
import { createToolOptionsUi, makeSwatch } from "./toolOptionsUi.js";
import { createSplitView } from "./splitView.js";
import { listSplitCandidateTabs, planSplitDrop } from "./splitSources.js";
import { renderPageRegion, canvasToPngBlob, copyPngToClipboard, snipFileName, textNoteName, pagesToMarkdown } from "./snip.js";
import { createStudyStore, deckToEmbedded } from "./studyStore.js";
import { buildPdfFile, openPdfFile, warmSaveEngine, rewritePages, isEncryptedPdf } from "./core/saveEngine.js";
import {
  composePlans,
  copyFlags,
  isIdentityPlan,
  oldToNewMap,
  planDelete,
  planDuplicate,
  planFromOrder,
  planInsertBlankAfter,
  planMovePage,
  planRotate,
} from "./core/pagePlan.js";
import { createSaveController } from "./core/saveController.js";
import { effectiveRotation } from "./core/rotation.js";
import { resolveDocIdentity, newDocId } from "./core/docIdentity.js";
import { studyFileName, remapDeckPages } from "./core/studyDeck.js";
import { setBuiltinProvider } from "./core/ai.js";
import { builtinProvider, builtinSupported } from "./core/aiEngines/builtin.js";
import { openExternalUrl } from "./home/folderSources.js";
import { getCurrentAccount, signInMock, signOut, saveCloudProjectMock, queueDraftForSync, flushDraftQueue, makeCloudSyncAdapter } from "./core/accountSync.js";
import { getRuntimeConfig, setRuntimeConfig } from "./core/runtimeConfig.js";
import {
  canUseGoogleDrive,
  clearDriveSession,
  clearDriveToken,
  connectGoogleDrive,
  ensureAccessToken,
  resumeDriveSession,
  getDriveAccount,
  getLinkForFingerprint,
  migrateDriveLink,
  isDriveConnected,
  hasLiveDriveToken,
  listDriveLibrary,
  listDriveBoards,
  openDriveDocument,
  openBoardFromDrive,
  savePdfBundleToDrive,
  saveBoardBundleToDrive,
  shareDriveFile,
  downloadDriveFile,
  fetchDriveNotes,
  trashDriveFiles,
  readDriveRoots,
  writeDriveRoots,
} from "./core/googleDrive.js";
import {
  listRecentPdfs,
  upsertRecentPdf,
  markRecentCached,
  fingerprintsToEvictFromCache,
  recentCacheKey,
  formatRecentWhen,
  migrateRecentPdf,
  movedPath,
  retargetRecentPaths,
  forgetRecentPath,
  recentEntryForClosedTab,
} from "./core/recentPdfs.js";
import { openPhoneDrawSession, closePhoneDrawSession, getImageDataUrl, copyPhoneDrawUrl } from "./phoneCompanion.js";
import { wireOcrButtons, renderPageToCanvas, recognizeCanvas } from "./ocr.js";
import { annotationsForFlatExport, burnRedactedPages, scaleRedactAnnsForBurn } from "./core/secureRedact.js";
import {
  canUseFileSystemAccess,
  canUseSaveFilePicker,
  pickOpenDocumentHandle,
  writeToFileHandle,
  pickSavePdfHandleAndWrite,
  fileFromDataTransfer,
} from "./core/fileAccess.js";
import {
  initBoardController,
  enterBoardMode,
  exitBoardMode,
  isBoardMode,
  isBoardDirty,
  getBoard,
  tryRestoreBoardSession,
  boardUndo,
  boardRedo,
  boardDeleteSelected,
  onBoardToolChanged,
  flushBoardPersist,
  zoomActiveBoardColumn,
  setActiveBoardColumnZoom,
  exportBoardPdfBytes,
  getBoardSourcePath,
  setBoardSourcePath,
  addPdfBytes,
} from "./board/boardController.js";
import { initDeviceProfile, onDeviceProfileChange, getDeviceProfile } from "./deviceProfile.js";
import { applyCapabilityUi, confirmHeavyIfNeeded, getCapability } from "./capabilities.js";
import {
  notePenActivity,
  hasActivePenPointer,
  notePenPointerDown,
  notePenPointerUp,
  shouldAcceptInkPointer,
  normalizePressure,
  strokeWidthForPressure,
  tiltWidthBoost,
  maxPointStroke,
  mapInkPoint,
} from "./core/stylus.js";
import {
  migrateProjectToV5,
  buildV5ProjectData,
  annotationToLayout,
  layoutPointToPage,
  layoutToPage,
  rotateAnnotationClockwise90,
} from "./core/documentSpace.js";
import {
  smoothStroke,
  shapeDrawingFromDrag,
  constrainShapeEnd,
  SHAPE_KINDS,
  annotationIdsUnderEraser,
  eraseStrokeNearPoint,
  polylineNear,
} from "./core/inkTools.js";
import { textPadFor, normalizeAlign, makePlainTextEditable, isEditableNode, readEditableText } from "./core/textLayout.js";
import { cleanAnnotation, validateImportedProject } from "./validation.js";
import { installEditorTools } from "./mcp/editorTools.js";
import { handleMcp } from "./mcp/rendererInvoke.js";
import { initAiAccess } from "./mcp/aiAccessPanel.js";
import { resolvePerfBudgets } from "./core/perfBudgets.js";
import { perfEnabled, perfTimer, perfOpenStarted, perfWatchScroll, perfRecord } from "./core/perfTrace.js";
import { createComfortUi, createCommandPalette } from "./comfortUi.js";
import { createAmbientControl } from "./ambient/ambientControl.js";
import { createHotkeys } from "./hotkeys.js";
import { createPrintPanel } from "./printPanel.js";
import { createBrokenLinksPanel } from "./brokenLinksPanel.js";
import { createSettingsPage } from "./settingsPage.js";
import { createAppearance } from "./ui/appearance.js";
import { getComfort } from "./core/writingComfort.js";
import { homeConnections } from "./home/connections.js";
import { openQuickCapture, seedQuickCaptureHotkey } from "./capture/quickCapture.js";
import { closeTodo, installTodoShortcut, openTodo } from "./todo/todoPanel.js";
import { openKeep, openKeepImport, closeKeep } from "./keep/index.js"; // P3c Keep wall
import { closeClipboardScreen, openClipboardScreen } from "./clipboard/clipboardScreen.js";
import { activeTool, closeActiveTool, openTool, registerTool } from "./ui/tools.js";
import { setRecorderHandoff } from "./capture/voiceCapture.js";
import { renderObsidianHtml } from "./core/obsidianMarkdown.js";
import { createWordLookup } from "./lookup/wordLookup.js";
import { showMenu as showHomeMenu } from "./home/homeView.js";
import {
  canFocus as canUseFocusMode,
  isOn as isFocusModeOn,
  set as setFocusModeState,
  toggle as toggleFocusModeState,
} from "./core/focusMode.js";
import { nextFile, prevFile } from "./core/folderNav.js";
import { FOLDER_NAV_PALETTE_COMMANDS } from "./core/folderNavCommands.js";
import { flattenOutline, headingLabel, headingQuery, pageFromQuery, rankHeadings } from "./core/paletteJump.js";
import { createNavHistory } from "./core/navHistory.js";
import { HEADING_NAV_PALETTE_COMMANDS } from "./core/headingNavCommands.js";
import { DOC_CHROME_NAV_PALETTE_COMMANDS } from "./core/docChromeNavCommands.js";
import { BINDER_NAV_PALETTE_COMMANDS } from "./core/binderNavCommands.js";
import { parseBinderFrontmatter, stepBinderChapter } from "./core/binderNav.js";
import { splitHeadingNote } from "./core/splitHeadingNote.js";
import { pathKey as notePathKey, resolveLinkListItems, stepLinkList } from "./core/linkListNav.js";
import { blankNoteText } from "./home/newNote.js";
import { collapseSegments, pathSegments, parentRel as homeParentRel, parseMarkdownMeta } from "./home/homeModel.js";
import { listHeadings as listNoteHeadings } from "./core/headingNav.js";
import { pathId as docNavPathId } from "./core/docChromeNavBrowse.js";
import { autoFixEnabled, loadUserDictionaryFromStorage, setAutoFixEnabled } from "./editor/proof.js";
import { peekBoardSessionMeta, loadBoardSession, markLastSessionLibrary } from "./board/boardSession.js";
import { readClipboardPayload } from "./board/clipboard.js";
import { initHome } from "./home/homeController.js";
import {
  absPathFor,
  getOpenTarget,
  getRoot,
  listRoots,
  matchSourcePath,
  openVaultNoteInObsidian,
  readNoteImage,
  readRootFile,
  readRootText,
  rootTagId,
  updateRoot,
  writeNewRootFile,
  FileExistsError,
} from "./home/folderSources.js";
import { readNotes, writeNotes, migrateNotes } from "./home/notesStore.js";
import { recordOpen, updateStats, movedRel, getStats, loadStats, flushStats } from "./home/fileStats.js";
import { captureDocument, addOcrText, forgetDocumentText, searchText, textVocabulary } from "./home/textIndex.js";
import { setVocabularyProvider } from "./editor/spellRank.js";
// The spellchecker trusts words from your own lecture PDFs (OCR too) and notes.
setVocabularyProvider(textVocabulary);
import { homeGet, homePut } from "./home/homeDb.js";
import { thumbKey as homeThumbKey, peekThumb as peekHomeThumb } from "./home/thumbnails.js";
import { matchRootLinks, mergeRootLists } from "./home/homeModel.js";
import {
  // viewerCore barrel (Wave 0) — layout / zoom / nav / outline
  attachInteractiveZoom,
  recordViewportCenterAnchor,
  restoreZoomAnchorAfterResize,
  capturePageAnchor,
  restorePageAnchor,
  easeResidualOffset,
  computeFitWidthZoom,
  computeFitPageZoom,
  computeCenteredScrollLeft,
  computePreservedScrollTop,
  computeShellScrollTop,
  thumbDisplayLabel,
  createRenderGate,
  resolveRenderDpr,
  shouldUseSmoothScroll,
  yieldToMain,
  appendIfCurrent,
  createLatestOnlyRunner,
  planOpenLibrary,
  resolveProjectMerge,
  overlayTouchActionForTool,
  shouldHideSidebarForLibraryHome,
  resolveViewerMaxConcurrent,
  resolveViewerFullSettleMs,
  resolveViewerSettleMs,
  measureBasePageSizes,
  sizesAtScale,
  applyPagePlaceholders,
  createPageShell,
  resizePageShell,
  renderPageIntoShell,
  fillTextLayer,
  clearPageSlot,
  blitThumbToShell,
  computePreviewRenderScale,
  createVirtualizationController,
  createViewerHost,
  createPdfJsBackend,
  createPdfiumWasmBackend,
  createViewerBackendForFlags,
  resolveViewerBackendKind,
  scrollToPage as scrollToPageCore,
  centerViewerHorizontally as centerViewerHorizontallyCore,
  centerViewerOnOpen as centerViewerOnOpenCore,
  getVisiblePage as getVisiblePageCore,
  shellsInView,
  planOpenRecenter,
  resolveOutlineDestPage,
} from "./viewerCore/index.js";
import { cloneOutline, findBookmark, normalizeOutline, outlineFromPdfJs, remapBookmarkPages } from "./core/outlineTree.js";
import { createOutlineEditor } from "./outlineEditor.js";

const SIDEBAR_PREF_KEY = "pdfEditor.sidebarOpen";

const state = {
  pdfBytes: null,
  pdfName: "",
  pdfFingerprint: "",
  pdfPassword: "",
  pdfDoc: null,
  pageInfo: [],
  /** @type {{ page: number, width: number, height: number }[]} scale=1 sizes for current rotation */
  basePageSizes: [],
  pageTextCache: [],
  annotations: [],
  selectedId: null,
  tool: "select",
  shapeKind: "arrow",
  dirty: false,
  redactWarningShown: false,
  zoom: 1.5,
  /** @type {"manual"|"width"|"page"} */
  viewerFitMode: "manual",
  rotation: 0,
  twoPage: false,
  history: [],
  redoStack: [],
  savedSignature: localStorage.getItem("chromeLikePdf.signature") || "",
  savedImage: localStorage.getItem("chromeLikePdf.imageStamp") || "",
  signatureMode: "draw",
  uploadedSignatureDataUrl: "",
  renderScheduled: false,
  sigHasInk: false,
  pendingFocusAnnId: null,
  /** @type {FileSystemFileHandle | null} */
  pdfFileHandle: null,
  /** Absolute path when opened via Electron (for overwrite). */
  pdfSourcePath: "",
  /** Stable id stored in the PDF (`/OPEDocId`); `pdfFingerprint` mirrors it as the storage key. */
  docId: "",
  /** sha256 of the bytes as opened — only used to find data saved by older versions. */
  contentHash: "",
  /** Disk mtime/size at open or last save (conflict check). */
  fileMtime: 0,
  fileSize: 0,
  /** Study deck read from the PDF (`ope-study.json`), kept until the Study panel loads its own. */
  embeddedStudyDeck: null,
  /** Notes linked to the PDF (`ope-links.json`): `{ transcripts: [{ file, title, created }], updated }`. */
  embeddedLinks: null,
  /** IndexedDB key of the remembered browser file handle. */
  fileHandleKey: "",
  /** false once the browser withdrew write permission for `pdfFileHandle`. */
  fileHandleWritable: true,
  /** Why autosave can't write this file (encrypted, read-only); empty when it can. */
  saveBlocked: "",
  driveDocs: [],
  driveBoards: [],
  driveLibraryQuery: "",
  driveStatusText: "",
  libraryVisible: true,
  /** Home folder the open PDF came from: { rootId, rel } (drives Drive path tags). */
  homeSource: null,
  /** SHA-256 of the open file's on-disk bytes. OCR carry-over copies that entry onto the saved bytes. */
  ocrSourceSha: "",
  /** Pages whose OCR must not follow a save: burned by redaction, or rotated. */
  ocrCarrySkip: null,
  /** A page insert, delete, move, or duplicate made page numbers unsafe to carry. */
  ocrCarryBroken: false,
  /** Word boxes from local OCR or the cache, keyed by page, for Save as searchable PDF. */
  ocrWords: null,
  /**
   * Bookmarks shown in the Outline tab (core/outlineTree.js). `dirty` once edited: saves then
   * replace the file's outline with `items`. `gen` is the openGeneration they belong to.
   * @type {{ items: object[], dirty: boolean, gen: number } | null}
   */
  outline: null,
};
/** Bumped on every open; async open/load steps bail out when it changes under them. */
let openGeneration = 0;
/** Set by a tab switch for the open it starts: `{ page, zoom, fitMode, snapshot }` to come back to. */
let nextOpenView = null;
/** The page the first layout of an open scrolls to, before any page is mounted. */
let openLandingPage = 0;
/** What the pages in view looked like when this document's tab was left: `{ doc, pages: Map<page, canvas> }`. */
let openSnapshot = null;
/** Autosave of the open PDF into its own file (real annotations + doc id + study deck). */
const docSave = createSaveController({
  save: () => saveDocumentToFile(),
  canSave: () => hasFileSaveTarget(),
  onStatus: (s) => {
    renderSaveStatus(s);
    docTabs.setDirty(s.dirty);
  },
});
/** Home browser controller; assigned at boot once the DOM hooks exist. */
let homeBrowser = null;
let editorOcrRunning = false;

pdfjsLib.GlobalWorkerOptions.workerSrc = "libs/pdf.worker.min.js";

let editorPdfjsWorker = null;
/**
 * One pdf.js worker for every document the editor opens: by default each open starts its own
 * and loads the worker script again. Destroying a document leaves a shared worker running.
 */
function sharedPdfjsWorker() {
  if (editorPdfjsWorker?.destroyed) editorPdfjsWorker = null;
  if (!editorPdfjsWorker && typeof pdfjsLib.PDFWorker === "function") {
    try {
      editorPdfjsWorker = new pdfjsLib.PDFWorker({ name: "pdf-editor" });
    } catch {
      editorPdfjsWorker = null;
    }
  }
  return editorPdfjsWorker || undefined;
}

const DB_NAME = "chromeLikePdfEditorDB";
const DB_VERSION = 1;
const STORE = "session";

const $ = (id) => document.getElementById(id);
const pagesEl = $("pages");
const viewer = $("viewer");
let interactiveZoomController = null;
const statusEl = $("status");
/** Second document beside this one; created at boot once the page helpers exist. */
let splitView = null;
/** Recorder & transcripts (desktop); created once the AI panel exists. */
let recorderPanel = null;
/** Ordered note list from the .md you opened via a wikilink (not folder A–Z). */
let noteLinkNav = /** @type {{ sourcePath: string, items: { path: string, name: string }[] }|null} */ (null);
let noteLinkNavPendingSource = /** @type {string|null} */ (null);
let noteLinkNavGen = 0;
/** Binder index + ordered chapters for the open note (`binder:` frontmatter or `type: binder`). */
let noteBinderNav = /** @type {{ indexPath: string, indexName: string, chapters: { path: string, name: string }[] }|null} */ (null);
let noteBinderNavGen = 0;
try {
  loadUserDictionaryFromStorage();
} catch {
  /* private mode / missing localStorage */
}
const noteSurfaces = createNoteSurfaces({
  $,
  api: window.electronAPI || {},
  status: (message) => status(message),
  onOpenPdf: (pdfPath, page) => openPdfPathAt(pdfPath, page),
  onStudyNotes: (paths, replace) => {
    const here = () => studyPanel?.openQuiz(paths.map((p) => ({ kind: "note", entry: quizEntryOfPath(p) || { path: p } })), { replace }).catch((error) => handleError(error, "Couldn't open Study."));
    // From the Practice Map: Study gets its own window so the map can stay open.
    if (window.electronAPI?.studyInNewWindow) window.electronAPI.studyInNewWindow(paths, replace).then((ok) => { if (!ok) here(); }).catch(here);
    else here();
  },
  onOpenPath: (absPath) => {
    if (!absPath) return;
    if (/\.pdf$/i.test(absPath)) openPdfPathAt(absPath, 0);
    else if (/\.(md|markdown)$/i.test(absPath)) noteSurfaces.openDoc(absPath, "").catch((error) => handleError(error, "Couldn't open that note."));
    else if (window.electronAPI?.readPdfFile) {
      window.electronAPI.readPdfFile(absPath).then((read) => openDocumentFromElectronRead(read, absPath)).catch((error) => handleError(error, "Couldn't open that file."));
    }
  },
  onSideOpen: () => splitView?.close() ?? true,
  onDocContentChange: () => {
    findBar.closeIf("pdf");
    if (findBar.owner === "note") findBar.swap(noteSurfaces.docFindProvider());
  },
  onDocShown: (info) => {
    docTabs.noteShown(noteTabInfo(info), { navigated: info.navigated });
    recordRecentOpenPath(info?.path, info?.name);
    if (noteLinkNavPendingSource) {
      // Wikilink click: the note you left becomes the parent list (kid → promote).
      const source = noteLinkNavPendingSource;
      noteLinkNavPendingSource = null;
      rebuildNoteLinkNav(source).catch(() => {});
    } else if (!info.navigated) {
      // Fresh open from Home/tabs — not next/prev or Backspace within a list.
      noteLinkNav = null;
    }
    rebuildNoteBinderNav(info?.path).catch(() => {});
    updateNoteDocCrumb(info?.path || "");
    scheduleBacklinksCount();
    comfortUi?.reapply?.();
    notifyQuizScreen();
    syncDocFolderNav();
  },
  onDocClosed: ({ dismissed } = {}) => {
    findBar.closeIf("note");
    notePrintPanel?.close();
    docTabs.noteHidden({ dismissed });
    if (dismissed) {
      noteLinkNav = null;
      noteBinderNav = null;
    }
    updateNoteDocCrumb("");
    if (document.body.classList.contains("libraryHome") && isFocusModeOn()) {
      setFocusEnabled(false, { announce: false });
    }
    notifyQuizScreen();
    syncDocFolderNav();
  },
  onDocNavigate: ({ fromPath }) => {
    noteLinkNavPendingSource = fromPath || null;
  },
  onNoteModeChange: () => {
    comfortUi?.reapply?.();
  },
  onSideContentChange: () => {
    if (findBar.owner === "side") findBar.swap(noteSurfaces.findProvider("side"));
    notifyQuizScreen();
  },
  onSideClosed: () => {
    findBar.closeIf("side");
    notifyQuizScreen();
  },
  onSplitContentChange: () => {
    if (findBar.owner === "split") findBar.swap(noteSurfaces.findProvider("split"));
    notifyQuizScreen();
  },
  onRetidy: window.electronAPI?.whisperStatus ? (view) => recorderPanel?.retidy(view) : null,
  listNoteNames: () => homeBrowser?.listNoteNames?.() || [],
  listTags: () => homeBrowser?.listTags?.() || [],
  listTypes: () => homeBrowser?.listNoteTypes?.() || [],
  onCreateWikilinkNote: (info) => createWikilinkSiblingNote(info).catch((error) => handleError(error, "Couldn't create the note.")),
  onSplitHeading: (info) => splitHeadingToSiblingNote(info).catch((error) => handleError(error, "Couldn't split the heading.")),
  onDocTitle: ({ path }) => updateNoteDocCrumb(path || ""),
});
const fileViewer = createFileViewerHost({
  $,
  status: (message) => status(message),
  onOpen: () => {
    hideDriveLibraryView();
    noteSurfaces.closeDoc().catch(() => {});
  },
});

/** Open media / slides / sheets / images in the file-viewer shell. */
async function openViewerFromBytes(name, bytes, { path = "", kind = "" } = {}) {
  const k = kind || openKindForName(name);
  await fileViewer.open({ name, bytes, path, kind: k });
}

const findBar = createFindBar({
  root: $("findBar"),
  input: $("findInput"),
  count: $("findCount"),
  prevBtn: $("findPrevBtn"),
  nextBtn: $("findNextBtn"),
  closeBtn: $("findCloseBtn"),
});
/** Page text read once per document (kept on disk for big ones): Find and the page-text cache share it. */
/** Documents opened with a password: their page text stays in memory, never in the on-disk copy. */
const passwordDocs = new WeakSet();
const pdfTextStore = createPdfTextStore({ canPersist: (doc) => !passwordDocs.has(doc) });
const pdfFind = createPdfFind({
  textStore: pdfTextStore,
  pagesEl,
  viewer,
  getPdfDoc: () => (isBoardMode() ? null : state.pdfDoc),
  getRotation: () => state.rotation,
  getVisiblePage: () => getVisiblePage(),
  getOcrText: (page) => state.pageTextCache.find((p) => p.page === page)?.ocrText || "",
  scrollToPage: (page) => scrollToPage(page),
});
/** Bottom sheet paints open tabs; docTabs still keeps every file open for fast switch. */
let docChromeNav = null;
const docTabs = createDocTabs({
  bar: $("tabBar"),
  ui: "sheet",
  current: () => currentTabInfo(),
  snapshotBytes: () => buildCurrentFileBytes(),
  openTab: (tab) => openDocTab(tab),
  showActive: () => {
    noteSurfaces.closeDoc();
    if (state.libraryVisible) hideDriveLibraryView();
  },
  closeDocument: () => closeActiveDocument(),
  flush: () => flushDocumentSave(),
  status: (message) => status(message),
  onChange: () => {
    splitView?.sourcesChanged();
    docChromeNav?.refresh();
  },
  captureView: () => captureViewSnapshot(),
  capturePreview: () => {
    const bmp = thumbBitmapCache.get(thumbCacheKey(Number(getVisiblePage()) || 1)) || thumbBitmapCache.get(thumbCacheKey(1));
    if (!bmp?.width) return null;
    const c = document.createElement("canvas");
    const k = Math.min(1, 240 / bmp.width);
    c.width = Math.max(1, Math.round(bmp.width * k));
    c.height = Math.max(1, Math.round(bmp.height * k));
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    return c;
  },
  prefetch: (tab) => prefetchTabFile(tab),
  openNote: (tab) => openNoteTab(tab),
  onBytesChanged: (id) => splitView?.reloadIfSource(id),
  closeNote: () => noteSurfaces.closeDoc(),
  isCovered: () => state.libraryVisible,
  onClosed: (tab) => rememberClosedTab(tab),
  listHomeRecent: () => listRecentPdfs(),
  openHomeRecent: (item) => {
    openRecentPdf(item).catch((error) => handleError(error, "Could not reopen recent file."));
  },
});

/** Closed tabs (notes and PDFs) land in the same Recents list Home uses (`chromeLikePdf.recentPdfs`). */
function rememberClosedTab(tab) {
  const entry = recentEntryForClosedTab(tab, listRecentPdfs());
  if (!entry) return;
  upsertRecentPdf(entry);
  if ($("recentTab")?.classList.contains("active")) renderRecentSidebarList();
  homeBrowser?.render?.();
}

/** Focus an already-open tab instead of reloading it. Returns true when handled. */
async function focusExistingTab(info) {
  const key = tabKey(info || {});
  if (!key) return false;
  const tab = docTabs.findByKey(key);
  if (!tab) return false;
  hideDriveLibraryView();
  showSidebarTab("thumbs");
  if (tab.id === docTabs.shownId) {
    status(`${tab.name} is already open.`);
    return true;
  }
  // Wait out a short busy window so callers do not fall through into a duplicate open.
  for (let i = 0; i < 12 && docTabs.busy; i += 1) {
    if (docTabs.openingId === tab.id) {
      status(`${tab.name} is already open.`);
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (docTabs.busy) {
    if (docTabs.openingId === tab.id) {
      status(`${tab.name} is already open.`);
      return true;
    }
    return false;
  }
  const ok = await docTabs.activate(tab.id);
  if (ok) status(`${tab.name} is already open.`);
  return ok;
}
/** Browser notes opened from a file handle have no path; each handle gets a stable tab id. */
const noteHandleIds = new WeakMap();
let nextNoteHandleId = 1;

function noteTabInfo({ path, name, handle }) {
  if (path) return { name, sourcePath: path };
  if (!handle) return { name };
  if (!noteHandleIds.has(handle)) noteHandleIds.set(handle, `note-${nextNoteHandleId++}`);
  return { name, docId: noteHandleIds.get(handle), handle };
}

async function openNoteTab(tab) {
  if (tab.sourcePath) await noteSurfaces.openDoc(tab.sourcePath);
  else if (tab.handle) await noteSurfaces.openDocText(await (await tab.handle.getFile()).text(), tab.name, { handle: tab.handle });
  return { opened: noteSurfaces.isDocOpen() && docTabs.shownId === tab.id };
}
const emptyEl = $("empty");
const thumbsEl = $("thumbs");
const outlineEl = $("outline");
const resultsEl = $("searchResults");
const searchInput = $("searchInput");
const colorInput = $("color");
const sizeInput = $("size");
const colorMoreInput = $("colorMore");
const sizeMoreInput = $("sizeMore");
/** Pen/highlighter/text colors and sizes, eraser, palettes, saved pens, last tool — kept across launches. */
let toolPrefs = loadToolPrefs();
/** Separate defaults: draw stroke px vs text/note pt. */
const inkSizeByRole = { ...toolPrefs.sizes };

function persistToolPrefs() {
  toolPrefs = { ...toolPrefs, sizes: { ...inkSizeByRole } };
  saveToolPrefs(toolPrefs);
}

function toolColor(role) {
  return toolPrefs.colors[role] || (role === "highlight" ? "#fff200" : "#111827");
}

function selectedTextBox() {
  const ann = findAnnotation(state.selectedId);
  return ann && TEXT_BOX_TYPES.has(ann.type) ? ann : null;
}

/** Show the role's own color and size in the toolbar inputs (unless they show a selected box). */
function showRoleInkInInputs(role) {
  if (!role || (role === "text" && selectedTextBox())) return;
  const active = document.activeElement;
  if (colorInput && active !== colorInput && active !== colorMoreInput) colorInput.value = toolColor(role);
  if (sizeInput && active !== sizeInput && active !== sizeMoreInput) sizeInput.value = String(inkSizeByRole[role]);
  if (colorMoreInput && colorInput) colorMoreInput.value = colorInput.value;
  if (sizeMoreInput && sizeInput) sizeMoreInput.value = sizeInput.value;
}

function setRoleColor(role, color) {
  toolPrefs = { ...toolPrefs, colors: { ...toolPrefs.colors, [role]: color } };
  persistToolPrefs();
  const box = role === "text" ? selectedTextBox() : null;
  if (box) applyStyleToSelected({ color }, { id: box.id, refocus: true, coalesce: false });
  if (colorInput) colorInput.value = color;
  if (colorMoreInput) colorMoreInput.value = color;
  toolOptionsUi.render();
}

function setRoleSize(role, size) {
  inkSizeByRole[role] = size;
  persistToolPrefs();
  if (roleForTool(state.tool) === role && sizeInput) {
    sizeInput.value = String(size);
    if (sizeMoreInput) sizeMoreInput.value = sizeInput.value;
    syncInkSizeLabel();
  }
  toolOptionsUi.render();
}

function applySavedPen(fav) {
  const role = roleForTool(fav.tool);
  toolPrefs = { ...toolPrefs, colors: { ...toolPrefs.colors, [role]: fav.color } };
  inkSizeByRole[role] = fav.size;
  persistToolPrefs();
  if (state.tool !== fav.tool) setCurrentTool(fav.tool);
  else {
    showRoleInkInInputs(role);
    syncInkSizeLabel();
    toolOptionsUi.render();
  }
  status(`${fav.tool === "highlight" ? "Highlighter" : "Pen"} ${fav.color}, ${fav.size}px.`);
}

/** Eraser cursor drawn at the eraser's real size. */
function syncEraserCursor() {
  const d = Math.max(8, Math.min(120, Math.round(toolPrefs.eraserSize * 2)));
  const r = d / 2;
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${d + 2}' height='${d + 2}'><circle cx='${r + 1}' cy='${r + 1}' r='${r}' fill='rgba(255,255,255,.45)' stroke='#201e1d' stroke-width='1.5'/></svg>`;
  document.documentElement.style.setProperty("--eraser-cursor", `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${r + 1} ${r + 1}, crosshair`);
}

const toolOptionsUi = createToolOptionsUi({
  $,
  getPrefs: () => toolPrefs,
  getTool: () => state.tool,
  getColor: (role) => toolColor(role),
  getTextSelected: () => Boolean(selectedTextBox()) && !isBoardMode(),
  actions: {
    setColor: (role, color) => setRoleColor(role, color),
    setSize: (role, size) => setRoleSize(role, size),
    addColor: (role, color) => {
      toolPrefs = addPaletteColor(toolPrefs, role, color);
      setRoleColor(role, color);
    },
    removeColor: (role, color) => {
      toolPrefs = removePaletteColor(toolPrefs, role, color);
      persistToolPrefs();
      toolOptionsUi.render();
    },
    saveFavorite: () => {
      const pen = currentPen(toolPrefs, state.tool);
      if (!pen) return;
      if (toolPrefs.favorites.length >= MAX_FAVORITES && !hasFavorite(toolPrefs, pen)) {
        status(`You can keep ${MAX_FAVORITES} saved pens; the oldest one was replaced.`);
      } else {
        status("Saved pen added to the toolbar. Long-press or right-click it to remove it.");
      }
      toolPrefs = addFavorite(toolPrefs, pen);
      persistToolPrefs();
      toolOptionsUi.render();
    },
    applyFavorite: (fav) => applySavedPen(fav),
    removeFavorite: (fav) => {
      toolPrefs = removeFavorite(toolPrefs, fav);
      persistToolPrefs();
      toolOptionsUi.render();
    },
    setEraserMode: (mode) => {
      toolPrefs = { ...toolPrefs, eraserMode: mode === "partial" ? "partial" : "stroke" };
      persistToolPrefs();
      toolOptionsUi.render();
    },
    setEraserSize: (size) => {
      toolPrefs = { ...toolPrefs, eraserSize: size };
      persistToolPrefs();
      syncEraserCursor();
    },
    setMarkup: (kind) => {
      toolPrefs = { ...toolPrefs, markup: normalizeMarkupKind(kind) };
      persistToolPrefs();
      toolOptionsUi.render();
      status(highlightToolHint());
    },
  },
});

/** The highlighter's current text mark: "highlight", "underline", "strikeout" or "squiggly". */
function currentMarkup() {
  return normalizeMarkupKind(toolPrefs.markup);
}

function highlightToolHint() {
  const kind = currentMarkup();
  if (kind === "highlight") {
    return "Highlight: drag across words to highlight text, or draw freely anywhere else (pen, touch, or Alt+drag always draws).";
  }
  return `${MARKUP_LABELS[kind]}: drag across words to mark them, or draw a line freely anywhere else (pen, touch, or Alt+drag always draws).`;
}

/** viewerCore host — DOM hooks; chrome side-effects via onPageChange. */
const viewerHost = createViewerHost({
  viewerEl: viewer,
  pagesEl,
  ensurePlaceholders: async (page) => {
    if (!state.pdfDoc || !pagesEl) return;
    const hasShells = pagesEl.querySelector(".pageShell");
    if (!hasShells) {
      // No placeholders yet — lay out pages so scrollToPage can find a shell.
      await renderPages({ skipThumbs: true, deferThumbs: true, scroll: "none", inPlace: false });
      return;
    }
    pageVirtualizer?.refresh?.({ immediate: true, preservePaint: true });
    // Nudge scroll virtualizer toward the target page if shells exist but are inert.
    void page;
  },
  onPageChange: () => {
    // Do NOT auto-close the drawer here. Closing triggers layout/fit sync that
    // resets viewer.scrollTop and cancels thumb jump/reorder (debug 595858).
    scheduleActiveThumbSync();
  },
});

/**
 * ViewerBackend seam.
 * nativeViewer === false → never opened; legacy loadPdf/renderPages unchanged.
 * pdfiumViewer === true (Electron auto-enable) → Pdfium WASM tiled underlay;
 * falls back to pdf.js paint if init/open fails.
 * @type {ReturnType<typeof createPdfJsBackend>|ReturnType<typeof createPdfiumWasmBackend>|null}
 */
let viewerBackend = null;
/** True only after a successful Pdfium open for the current document. */
let pdfiumSessionOk = false;

/** Desktop Electron → Pdfium; browser / Start-Web.bat stay on pdf.js. */
applyDesktopPdfiumFlags();

function isPdfiumPaintActive() {
  return (
    pdfiumSessionOk &&
    Boolean(viewerBackend) &&
    typeof viewerBackend.renderVisibleTiles === "function"
  );
}

/**
 * A Pdfium backend kept between documents: its worker and WASM stay loaded, so the next open
 * skips starting them (and waiting for this one to shut down). The old document is closed by
 * the next `open()`, in the worker, while pdf.js parses the new one.
 */
let parkedViewerBackend = null;

async function parkViewerBackend() {
  pdfiumSessionOk = false;
  const be = viewerBackend;
  if (!be) return;
  if (parkedViewerBackend || typeof be.renderVisibleTiles !== "function" || typeof be.open !== "function") {
    await destroyViewerBackend();
    return;
  }
  viewerBackend = null;
  be.pause?.();
  parkedViewerBackend = be;
}

function takeParkedViewerBackend() {
  const be = parkedViewerBackend;
  parkedViewerBackend = null;
  return be;
}

async function destroyViewerBackend() {
  pdfiumSessionOk = false;
  const parked = takeParkedViewerBackend();
  if (parked) parked.destroy?.().catch?.(() => {});
  const be = viewerBackend;
  viewerBackend = null;
  if (!be) return;
  try {
    await be.close?.();
  } catch {
    /* ignore */
  }
  try {
    await be.destroy?.();
  } catch {
    /* ignore */
  }
}

function viewerBackendCommonOpts() {
  const budgets = resolvePerfBudgets(getDeviceProfile());
  return {
    host: viewerHost,
    getRotation: () => state.rotation,
    twoPage: () => state.twoPage,
    onOverlay: (overlay, pageNumber) => wirePageOverlay(overlay, pageNumber),
    yieldFn: yieldToMain,
    dpr: () => resolveRenderDpr(window.devicePixelRatio || 1, getDeviceProfile()),
    cacheEntries: budgets.tileCacheEntries,
    cacheBytes: budgets.tileCacheBytes,
    wholePageMaxPixels: budgets.wholePageMaxPixels,
    concurrency: budgets.tileConcurrency,
  };
}

function getOrCreateViewerBackend() {
  if (!isFeatureEnabled("nativeViewer")) return null;
  if (!viewerBackend) {
    viewerBackend = createViewerBackendForFlags(
      {
        nativeViewer: true,
        pdfiumViewer: isFeatureEnabled("pdfiumViewer"),
      },
      {
        createPdfJs: (opts) => createPdfJsBackend({ ...opts, pdfjsLib }),
        createPdfium: (opts) => createPdfiumWasmBackend(opts),
      },
      viewerBackendCommonOpts(),
    );
  }
  return viewerBackend;
}

/**
 * Open Pdfium when flags are on. On failure: destroy backend, warn once, keep pdf.js paint.
 * `activate: false` opens it without painting yet (the caller turns painting on once pdf.js
 * has the same document, so the old pages on screen are never painted over).
 * @param {ArrayBuffer|Uint8Array} arrayBuffer
 * @param {string} [password]
 * @param {{ activate?: boolean }} [opts]
 * @returns {Promise<boolean>}
 */
async function tryOpenPdfiumBackend(arrayBuffer, password = "", { activate = true } = {}) {
  await parkViewerBackend();
  if (
    resolveViewerBackendKind({
      nativeViewer: isFeatureEnabled("nativeViewer"),
      pdfiumViewer: isFeatureEnabled("pdfiumViewer"),
    }) !== "pdfium"
  ) {
    return false;
  }
  let be = null;
  try {
    be =
      takeParkedViewerBackend() ||
      createViewerBackendForFlags(
        { nativeViewer: true, pdfiumViewer: true },
        {
          createPdfJs: (opts) => createPdfJsBackend({ ...opts, pdfjsLib }),
          createPdfium: (opts) => createPdfiumWasmBackend(opts),
        },
        viewerBackendCommonOpts(),
      );
    viewerBackend = be;
    if (!be?.open) throw new Error("Pdfium backend missing open()");
    // open() copies the bytes before handing them to its worker; no copy needed here.
    await be.open({ data: arrayBuffer, password: password || undefined });
    if (viewerBackend !== be) throw Object.assign(new Error("Replaced by a newer open."), { name: "StaleOpenError" });
    be.setViewTransform?.({
      scale: state.zoom,
      scrollX: viewer?.scrollLeft || 0,
      scrollY: viewer?.scrollTop || 0,
    });
    if (activate) pdfiumSessionOk = true;
    return true;
  } catch (error) {
    // Another open replaced this backend meanwhile: leave the newer one alone.
    if (viewerBackend !== be) {
      be?.destroy?.().catch?.(() => {});
      return false;
    }
    console.warn("[pdf-editor] Pdfium init failed — falling back to pdf.js", error);
    await destroyViewerBackend();
    if (statusEl) statusEl.textContent = "Pdfium unavailable — using pdf.js renderer.";
    return false;
  }
}

function syncPdfiumViewTransform() {
  if (!isPdfiumPaintActive()) return;
  viewerBackend.setViewTransform({
    scale: state.zoom,
    scrollX: viewer?.scrollLeft || 0,
    scrollY: viewer?.scrollTop || 0,
  });
}

/**
 * Request tiled paint for pages near the viewport (Pdfium path only).
 * @param {Iterable<number>|null} [pages]
 * @param {string} [reason]
 */
function paintPdfiumTiles(pages = null, reason = "virtualizer") {
  if (!isPdfiumPaintActive() || pageStructurePending) return Promise.resolve();
  const list =
    pages != null
      ? [...pages].map(Number).filter((n) => Number.isFinite(n) && n >= 1)
      : undefined;
  const dpr = resolveRenderDpr(window.devicePixelRatio || 1, getDeviceProfile());
  return viewerBackend.renderVisibleTiles({
    pages: list?.length ? list : undefined,
    zoom: state.zoom,
    dpr,
    reason,
  });
}
const sigPad = $("sigPad");
const sigCtx = sigPad.getContext("2d");
const sigTypePreview = $("sigTypePreview");
const sigTypeCtx = sigTypePreview.getContext("2d");
const sigTypeInput = $("sigTypeInput");
const sigFontSelect = $("sigFontSelect");

let activeDraw = null;
let activeDrawCleanup = null;
let annotationDragActive = false;
let observer = null;
const renderGate = createRenderGate();
const runPageRender = createLatestOnlyRunner();
const docOpsStripGate = createRenderGate();
const runDocOpsStrip = createLatestOnlyRunner();
/** @type {ReturnType<typeof createVirtualizationController> | null} */
let pageVirtualizer = null;
/** @type {Map<number, { cancel?: () => void } | null>} */
const pageRenderTasks = new Map();

function cancelActivePageRender() {
  pageVirtualizer?.cancelAll();
  for (const task of pageRenderTasks.values()) {
    try {
      task?.cancel?.();
    } catch {
      /* ignore */
    }
  }
  pageRenderTasks.clear();
}

/** Pending delayed clears for pages that left the buffer (page → timeout id). */
const softRetainTimers = new Map();

function cancelSoftRetain(pageNumber) {
  const id = softRetainTimers.get(pageNumber);
  if (id == null) return;
  window.clearTimeout(id);
  softRetainTimers.delete(pageNumber);
}

function cancelAllSoftRetain() {
  for (const id of softRetainTimers.values()) window.clearTimeout(id);
  softRetainTimers.clear();
}

function destroyPageVirtualizer() {
  cancelActivePageRender();
  // destroy() unmounts every page, which arms soft-retain clears; drop those afterwards.
  pageVirtualizer?.destroy();
  pageVirtualizer = null;
  cancelAllSoftRetain();
}

/**
 * The screen's page order is ahead of `state.pdfDoc` (a page edit is being written in the
 * background). Painting by page number would draw the wrong page, so it waits for the swap.
 */
let pageStructurePending = false;
/** Bumped whenever loadPdf replaces the document, so delayed page work can tell it's stale. */
let viewerDocSerial = 0;

function wirePageOverlay(overlay, pageNumber) {
  if (!overlay || overlay.dataset.wired === "1") return;
  overlay.dataset.wired = "1";
  if (!overlay.dataset.page) overlay.dataset.page = String(pageNumber);
  // Read the page when the event fires: a page moved in the sidebar keeps its overlay node.
  const pageNow = () => Number(overlay.dataset.page) || pageNumber;
  overlay.addEventListener("click", (event) => handleOverlayClick(event, pageNow(), overlay));
  overlay.addEventListener("pointerdown", (event) => handleOverlayDown(event, pageNow(), overlay));
  const textLayer = overlay.parentElement?.querySelector(".textLayer");
  if (textLayer && textLayer.dataset.wired !== "1") {
    textLayer.dataset.wired = "1";
    textLayer.addEventListener("pointerdown", (event) => handleHighlightDown(event, pageNow(), overlay, textLayer));
  }
}

const spanBaselineByFamily = new Map();

/**
 * Where a text-layer span's baseline sits below its top, in ems, for the stand-in font the
 * browser actually draws it with. Placing spans by this (not the PDF font's ascent) makes the
 * selection boxes, and so highlights and underlines, line up with the painted glyphs.
 */
function spanBaselineRatio(family) {
  if (spanBaselineByFamily.has(family)) return spanBaselineByFamily.get(family);
  const probe = document.createElement("div");
  probe.style.cssText = `position:absolute;left:-9999px;top:0;visibility:hidden;white-space:pre;font-size:100px;line-height:1;font-family:${family}`;
  const mark = document.createElement("span");
  mark.style.cssText = "display:inline-block;width:0;height:0;vertical-align:baseline";
  probe.append("Hg", mark);
  document.body.append(probe);
  const measured = (mark.getBoundingClientRect().top - probe.getBoundingClientRect().top) / 100;
  probe.remove();
  const ratio = measured > 0.5 && measured < 1.3 ? measured : 0.9;
  spanBaselineByFamily.set(family, ratio);
  return ratio;
}

/** One selectable run of text, placed so its baseline matches the PDF's. */
function buildTextSpan(item, viewportCss, styles = null) {
  const tx = pdfjsLib.Util.transform(viewportCss.transform, item.transform);
  const style = styles?.[item.fontName];
  const fontHeight = Math.hypot(tx[2], tx[3]) || 1;
  const family = style?.fontFamily || "sans-serif";
  const ascent = fontHeight * spanBaselineRatio(family);
  let angle = Math.atan2(tx[1], tx[0]);
  if (style?.vertical) angle += Math.PI / 2;
  const span = document.createElement("span");
  span.textContent = item.str;
  span.style.left = `${angle ? tx[4] + ascent * Math.sin(angle) : tx[4]}px`;
  span.style.top = `${angle ? tx[5] - ascent * Math.cos(angle) : tx[5] - ascent}px`;
  span.style.fontSize = `${fontHeight}px`;
  span.style.fontFamily = family;
  const stretch = Math.hypot(tx[0], tx[1]) / fontHeight;
  span.style.transform = `${angle ? `rotate(${angle}rad) ` : ""}scaleX(${stretch})`;
  return span;
}

function ensurePageVirtualizer() {
  if (pageVirtualizer) return pageVirtualizer;
  const profile = getDeviceProfile();
  const budgets = resolvePerfBudgets(profile);
  const softRetain = softRetainTimers;
  pageVirtualizer = createVirtualizationController({
    viewer,
    pagesEl,
    bufferPages: budgets.bufferPages,
    aheadPages: budgets.aheadPages,
    maxConcurrent: resolveViewerMaxConcurrent(profile),
    fullSettleMs: resolveViewerFullSettleMs(profile),
    getNumPages: () => state.pdfDoc?.numPages || 0,
    mountPreview: async (pageNumber, { isCurrent, setTask }) => {
      cancelSoftRetain(pageNumber);
      if (!state.pdfDoc || !isCurrent() || pageStructurePending) return;
      const shell = pagesEl?.querySelector(`.pageShell[data-page="${pageNumber}"]`);
      if (!shell) return;
      const info = state.pageInfo.find((p) => p.page === pageNumber);
      // Already painted (e.g. zoom settle): keep those pixels stretched to the new
      // size rather than swapping in the blurry sidebar thumb.
      if (isPdfiumPaintActive() && shell.querySelector(".pdfTileLayer canvas")) {
        // Mid-fling the stretched pixels will do; the settle pass sharpens them.
        if (!pageVirtualizer?.isScrollingFast?.()) await paintPdfiumTiles([pageNumber], "preview");
        return;
      }
      const painted = shell.querySelector("canvas.pdfCanvas");
      if (!isPdfiumPaintActive() && painted && shell.dataset.renderQuality && info) {
        painted.style.width = `${info.width}px`;
        painted.style.height = `${info.height}px`;
        return;
      }
      // Prefer an instant blit: the page as it was when its tab was left, else the sidebar thumb.
      const thumbCanvas =
        takeSnapshotPage(pageNumber) || thumbsEl?.querySelector(`.thumb[data-page="${pageNumber}"][data-painted="1"] canvas`);
      if (
        thumbCanvas &&
        info &&
        blitThumbToShell(shell, thumbCanvas, info.width, info.height)
      ) {
        if (isPdfiumPaintActive()) {
          // Thumb stays until Pdfium tiles replace the full-page canvas.
          return;
        }
        return;
      }
      if (!isCurrent()) return;
      if (isPdfiumPaintActive()) {
        // Spans from the old zoom would sit in the wrong place until the full pass rebuilds them.
        shell.querySelector(".textLayer")?.replaceChildren();
        // A low-res stand-in from the Pdfium worker; sharp pixels come from the scroll sync /
        // settle pass, so a fling never queues full-resolution work for pages it flies past.
        const thumb = thumbsEl?.querySelector(`.thumb[data-page="${pageNumber}"]`);
        if (!thumb || !info) {
          await paintPdfiumTiles([pageNumber], "preview");
          return;
        }
        const doc = state.pdfDoc;
        await paintThumb(thumb, doc, () => state.pdfDoc === doc && !pageStructurePending, { urgent: true }).catch(() => {});
        const source = thumb.dataset.painted === "1" ? thumb.querySelector("canvas") : null;
        if (source && isCurrent() && shell.dataset.renderQuality !== "full") {
          blitThumbToShell(shell, source, info.width, info.height);
        }
        return;
      }
      const result = await renderPageIntoShell({
        pdfDoc: state.pdfDoc,
        pageNumber,
        shell,
        scale: state.zoom,
        rotation: state.rotation,
        dpr: 1,
        renderScale: computePreviewRenderScale(state.zoom),
        quality: "preview",
        skipTextLayer: true,
        isCurrent,
        setTask: (task) => {
          setTask(task);
          if (task) pageRenderTasks.set(pageNumber, task);
          else pageRenderTasks.delete(pageNumber);
        },
      });
      if (result.cancelled || !isCurrent()) {
        pageRenderTasks.delete(pageNumber);
        // Keep any partial preview if still desired; unmount path clears when leaving buffer.
        return;
      }
    },
    mountFull: async (pageNumber, { isCurrent, setTask }) => {
      cancelSoftRetain(pageNumber);
      if (!state.pdfDoc || !isCurrent() || pageStructurePending) return;
      const shell = pagesEl?.querySelector(`.pageShell[data-page="${pageNumber}"]`);
      if (!shell) return;
      if (isPdfiumPaintActive()) {
        if (!isCurrent()) return;
        await paintPdfiumTiles([pageNumber], "full");
        if (!isCurrent()) return;
        renderAnnotations({ pages: [pageNumber] });
        // Pdfium paints the pixels; pdf.js still supplies the selectable text on top. Hundreds
        // of spans per page: build them when the main thread is free, not mid-scroll.
        const doc = state.pdfDoc;
        whenIdle(() => {
          if (!isCurrent() || state.pdfDoc !== doc) return;
          fillTextLayer({ pdfDoc: doc, shell, scale: state.zoom, rotation: state.rotation, pageNumber, buildTextSpan, isCurrent })
            .then((done) => done && applyPointerMode({ pages: [pageNumber] }))
            .catch((error) => console.warn("Text layer failed", error));
        });
        return;
      }
      const dpr = resolveRenderDpr(window.devicePixelRatio || 1, getDeviceProfile());
      const result = await renderPageIntoShell({
        pdfDoc: state.pdfDoc,
        pageNumber,
        shell,
        scale: state.zoom,
        rotation: state.rotation,
        dpr,
        quality: "full",
        skipTextLayer: false,
        buildTextSpan,
        isCurrent,
        setTask: (task) => {
          setTask(task);
          if (task) pageRenderTasks.set(pageNumber, task);
          else pageRenderTasks.delete(pageNumber);
        },
      });
      if (result.cancelled || !isCurrent()) {
        pageRenderTasks.delete(pageNumber);
        return;
      }
      renderAnnotations({ pages: [pageNumber] });
    },
    unmountPage: (pageNumber) => {
      if (pageStructurePending) return;
      const task = pageRenderTasks.get(pageNumber);
      if (task) {
        try {
          task.cancel?.();
        } catch {
          /* ignore */
        }
        pageRenderTasks.delete(pageNumber);
      }
      // Soft retain: delay clearing so scroll-back / resize does not flash blank.
      const prev = softRetain.get(pageNumber);
      if (prev) window.clearTimeout(prev);
      const armedFor = viewerDocSerial;
      softRetain.set(
        pageNumber,
        window.setTimeout(() => {
          // Armed for a document that has since been replaced: its page numbers aren't ours.
          if (armedFor !== viewerDocSerial || pageStructurePending) return;
          softRetain.delete(pageNumber);
          while (softRetain.size > budgets.softRetainPages) {
            const oldest = softRetain.keys().next().value;
            window.clearTimeout(softRetain.get(oldest));
            softRetain.delete(oldest);
            const oldShell = pagesEl?.querySelector(`.pageShell[data-page="${oldest}"]`);
            if (oldShell) clearPageSlot(oldShell);
          }
          const shell = pagesEl?.querySelector(`.pageShell[data-page="${pageNumber}"]`);
          if (shell) clearPageSlot(shell);
        }, budgets.softRetainMs || 2800)
      );
    },
    onAfterSync: (desired, meta) => {
      if (!isPdfiumPaintActive()) return;
      // Preview phase during fast scroll: skip heavy tile churn; full settle re-requests.
      if (meta?.scrollingFast && meta?.phase === "preview") return;
      const pages = meta?.intersecting?.size ? meta.intersecting : desired;
      void paintPdfiumTiles(pages, meta?.phase === "full" ? "settle" : "sync");
    },
  });
  return pageVirtualizer;
}

let docOpsOrder = [];
const docOpsSelected = new Set();
let docOpsAnchorSlot = null;
let docOpsStripWired = false;
let docOpsLastDragEndMs = 0;

function setDebugStage(stage) {
  const el = $("debugStage");
  if (el) el.textContent = `Debug stage: ${stage}`;
}

/**
 * What one on-screen page looks like right now (perf tracing only): nothing, a blurry stand-in,
 * sharp in some places only, or sharp everywhere it is visible.
 */
function perfShellState(shell, rect, viewRect) {
  const canvas = shell.querySelector("canvas.pdfCanvas");
  if (canvas?.dataset.quality === "full") return "full";
  const w = shell.offsetWidth || rect.width;
  const h = shell.offsetHeight || rect.height;
  const s = rect.height / (h || 1) || 1;
  const vis = {
    left: Math.max(0, (viewRect.left - rect.left) / s),
    top: Math.max(0, (viewRect.top - rect.top) / s),
    right: Math.min(w, (viewRect.right - rect.left) / s),
    bottom: Math.min(h, (viewRect.bottom - rect.top) / s),
  };
  const visArea = Math.max(1, (vis.right - vis.left) * (vis.bottom - vis.top));
  let sharp = 0;
  let stale = 0;
  for (const tile of shell.querySelectorAll(".pdfTileLayer canvas")) {
    if (tile.style.visibility === "hidden") continue;
    const l = parseFloat(tile.style.left) || 0;
    const t = parseFloat(tile.style.top) || 0;
    const r = l + (parseFloat(tile.style.width) || 0);
    const b = t + (parseFloat(tile.style.height) || 0);
    const area = Math.max(0, Math.min(r, vis.right) - Math.max(l, vis.left)) * Math.max(0, Math.min(b, vis.bottom) - Math.max(t, vis.top));
    if (tile.dataset.stale === "1") stale += area;
    else sharp += area;
  }
  if (sharp / visArea >= 0.98) return "full";
  if (sharp / visArea > 0.02) return "partial";
  if (canvas || stale / visArea > 0.5) return "preview";
  return "blank";
}

function perfClassifyVisiblePages() {
  const out = { blank: 0, preview: 0, partial: 0, full: 0 };
  if (!viewer || !pagesEl || pagesEl.classList.contains("hidden") || !state.pdfDoc) return out;
  const { viewRect, list } = shellsInView(viewerHost);
  for (const { shell, rect } of list) {
    if (shell.dataset.stale === "1" || rect.width < 2) continue;
    out[perfShellState(shell, rect, viewRect)] += 1;
  }
  return out;
}

perfWatchScroll(viewer, perfClassifyVisiblePages);


function status(message) {
  statusEl.textContent = message;
  flashStatus(message);
}

/** `has-doc` on <body> shows the edit bar, file name, zoom and save; Home and empty windows hide them. */
function syncDocChrome() {
  document.body.classList.toggle("has-doc", Boolean(state.pdfDoc) || isBoardMode());
}

function updateFileNameLabel() {
  syncDocChrome();
  const el = $("fileNameLabel");
  if (!el) return;
  el.textContent = state.pdfName || "";
  el.title = state.pdfName || "";
}

function syncInkSizeLabel() {
  const el = $("inkSizeLabel");
  if (!el || !sizeInput) return;
  const n = Number(sizeInput.value) || (state.tool === "draw" ? 3 : 16);
  const drawLike = state.tool === "draw" || state.tool === "shape" || state.tool === "highlight";
  el.textContent = drawLike ? `${n}px` : `${n}pt`;
}

function syncLinkedInkControls(source) {
  if (source === "main") {
    if (colorMoreInput && colorInput) colorMoreInput.value = colorInput.value;
    if (sizeMoreInput && sizeInput) sizeMoreInput.value = sizeInput.value;
  } else if (source === "more") {
    if (colorInput && colorMoreInput) colorInput.value = colorMoreInput.value;
    if (sizeInput && sizeMoreInput) sizeInput.value = sizeMoreInput.value;
  }
  // The toolbar edits a selected text box's own style; only otherwise is it the tool's default.
  const role = roleForTool(state.tool);
  if (role && !selectedTextBox()) {
    const n = Number(sizeInput?.value);
    if (Number.isFinite(n) && n > 0) inkSizeByRole[role] = n;
    const color = String(colorInput?.value || "").toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(color)) toolPrefs = { ...toolPrefs, colors: { ...toolPrefs.colors, [role]: color } };
    persistToolPrefs();
    toolOptionsUi.render();
  }
  syncInkSizeLabel();
}

function updateInkToolChrome(tool) {
  const inkTools = new Set(["draw", "shape", "text", "note", "highlight", "changetext"]);
  document.body.classList.toggle("ink-tool-active", inkTools.has(tool));
  showRoleInkInInputs(roleForTool(tool));
  syncInkSizeLabel();
  toolOptionsUi.render();
}

/** The tool's own remembered width; the toolbar field may be showing a selected text box's size. */
function resolveDrawStrokeSize(role = "draw") {
  const n = Number(inkSizeByRole[role]);
  if (Number.isFinite(n) && n > 0) return n;
  return role === "highlight" ? 14 : 3;
}

function setMoreMenuOpen(open) {
  const menu = $("moreMenu");
  const btn = $("moreBtn");
  if (!menu || !btn) return;
  if (open) {
    const r = btn.getBoundingClientRect();
    menu.style.right = `${Math.max(8, window.innerWidth - r.right)}px`;
    menu.style.top = `${r.bottom + 6}px`;
    menu.style.maxHeight = `${Math.max(160, Math.min(520, window.innerHeight - r.bottom - 18))}px`;
  }
  menu.classList.toggle("open", open);
  btn.setAttribute("aria-expanded", open ? "true" : "false");
}

function setDocOpsSection(section) {
  document.querySelectorAll(".docOpsRailBtn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.docopsSection === section);
  });
  document.querySelectorAll(".docOpsSection").forEach((panel) => {
    panel.classList.toggle("active", panel.dataset.docopsPanel === section);
  });
}

function updateDocOpsMeta() {
  const el = $("docOpsMeta");
  if (!el) return;
  const name = state.pdfName || "No document";
  const n = state.pdfDoc?.numPages;
  el.textContent = n ? `${name} · ${n} page${n === 1 ? "" : "s"}` : name;
}

function handleError(error, userMessage, details = {}) {
  if (error?.name === "StaleOpenError") return;
  const extra = Object.keys(details).length ? ` (${JSON.stringify(details)})` : "";
  console.error("[pdf-editor]", userMessage, error, details);
  status(`${userMessage}${extra}`);
}

function uid() {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function cloneAnnotations(annotations) {
  // structuredClone is much cheaper than JSON round-trip on ink-heavy pages (typing undo snapshots).
  return typeof structuredClone === "function"
    ? structuredClone(annotations)
    : JSON.parse(JSON.stringify(annotations));
}

function markDirty() {
  state.dirty = true;
  noteDocumentEdited();
}

/** Any edit to the open PDF: journal it locally right away and autosave it to the file soon. */
function noteDocumentEdited() {
  if (isBoardMode() || !state.pdfBytes || !state.docId) return;
  scheduleAnnotationJournal();
  docSave.schedule();
}

let journalTimer = 0;
function scheduleAnnotationJournal() {
  clearTimeout(journalTimer);
  journalTimer = setTimeout(() => {
    journalTimer = 0;
    writeAnnotationJournal({ pendingDisk: true });
    // History is pushed before the edit lands, so the redaction count is read here, after it.
    syncRedactionBanner();
  }, 400);
}

/** Small per-document JSON (annotations only) — survives a crash before the file save lands. */
function writeAnnotationJournal({ pendingDisk = docSave.dirty } = {}) {
  // Mid page-edit the annotations already use the new page numbers but pdfBytes doesn't yet;
  // the swap-in writes the journal once both agree.
  if (!state.docId || !state.pdfBytes || isBoardMode() || pageStructurePending) return;
  try {
    const outline = outlineForFile();
    writeNotes(state.docId, {
      ...buildProjectData(),
      ...(outline ? { outline } : {}),
      pendingDisk,
      journaledAt: new Date().toISOString(),
    });
  } catch (error) {
    console.warn("Annotation journal write failed", error);
  }
}

function pushHistory() {
  // The toast's Undo restores a snapshot from before the delete; after a newer edit it would undo that instead.
  hideUndoToast();
  markDirty();
  state.history.push(cloneAnnotations(state.annotations));
  if (state.history.length > 80) state.history.shift();
  state.redoStack = [];
}

function scheduleRenderAnnotations() {
  if (annotationDragActive) return;
  if (state.renderScheduled) return;
  state.renderScheduled = true;
  requestAnimationFrame(() => {
    state.renderScheduled = false;
    if (annotationDragActive) return;
    renderAnnotations();
  });
}

function cancelActiveInkGesture() {
  if (typeof activeDrawCleanup === "function") {
    try {
      activeDrawCleanup();
    } catch {
      /* ignore */
    }
  }
  activeDrawCleanup = null;
  activeDraw = null;
}

function getPageInfo(pageNumber) {
  return state.pageInfo.find((p) => p.page === pageNumber);
}

/** Page size in page points (annotation units), or null before layout. */
function pageBoundsPts(pageNumber) {
  const base = state.basePageSizes.find((p) => p.page === pageNumber);
  if (base?.width > 0 && base?.height > 0) return base;
  const info = getPageInfo(pageNumber);
  if (!info?.width || !info?.height) return null;
  return { width: layoutToPage(info.width, state.zoom), height: layoutToPage(info.height, state.zoom) };
}

function sanitizeAllAnnotations() {
  state.annotations = state.annotations.map(cleanAnnotation).filter(Boolean);
}

function pruneEmptyTextAnnotations({ keepSelected = true } = {}) {
  const before = state.annotations.length;
  state.annotations = state.annotations.filter((a) => {
    if (a.type !== "text" && a.type !== "note" && a.type !== "changetext") return true;
    if (keepSelected && a.id === state.selectedId) return true;
    return String(a.text || "").trim().length > 0;
  });
  if (state.selectedId && !state.annotations.find((a) => a.id === state.selectedId)) {
    state.selectedId = null;
  }
  if (before !== state.annotations.length) scheduleRenderAnnotations();
}

function isEditableTextAnnotation(annotation) {
  if (!annotation) return false;
  return (
    annotation.type === "text" ||
    annotation.type === "note" ||
    annotation.type === "changetext" ||
    annotation.type === "formtext"
  );
}

/** Inner editable node — keep .resize outside contentEditable (typed text was landing in the 11px handle). */
function annTextBody(el) {
  return el?.querySelector?.(".annBody") || null;
}

function annIsEditing(el) {
  const body = annTextBody(el);
  return Boolean(body?.isContentEditable || el?.isContentEditable);
}

function focusAnnText(el, { placeCaretAtEnd = false } = {}) {
  const body = annTextBody(el) || el;
  if (!body || !isEditableNode(body)) return false;
  body.focus({ preventScroll: true });
  if (placeCaretAtEnd) {
    const range = document.createRange();
    range.selectNodeContents(body);
    range.collapse(false);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  }
  return true;
}

/** Grow the box only when wrapped text no longer fits — never per keystroke. */
function growAnnToFitText(el, body, annotation) {
  const overflow = body.scrollHeight - body.clientHeight;
  if (overflow <= 0) return;
  const layoutH = el.offsetHeight + overflow;
  el.style.height = `${layoutH}px`;
  annotation.h = Math.max(annotation.h, layoutToPage(layoutH, state.zoom));
  resignAnnNode(el, annotation);
}

/** Mark a node as matching its record after a hand-applied change, so renders keep it. */
function resignAnnNode(el, annotation) {
  if (!el || !annotation) return;
  const liveBody = document.activeElement?.closest?.(".annBody");
  el.__annSig = annRenderSig(annotation, Boolean(liveBody && el.contains(liveBody)));
}

const TEXT_BOX_TYPES = new Set(["text", "note", "changetext"]);
const TYPING_PAUSE_MS = 1000;
let textBurst = { id: null, at: 0 };
let persistSessionTimer = 0;

function findAnnotation(id) {
  return id ? state.annotations.find((a) => a.id === id) || null : null;
}

/** Coalesce frequent small edits (typing, style tweaks) into one session write. */
function schedulePersistSession(delay = 600) {
  clearTimeout(persistSessionTimer);
  persistSessionTimer = setTimeout(() => {
    persistSessionTimer = 0;
    persistSession().catch(() => {});
  }, delay);
}

/**
 * Every annotation edit ends here: mark the document edited (journal now, save into the file
 * after a short pause — at most every 5 s while edits keep coming) and update the session once.
 */
function noteAnnotationsChanged() {
  markDirty();
  schedulePersistSession();
}

/** Focus moving into editor chrome (toolbar, mini-toolbar, menus) is not "leaving" a text box. */
function isEditorChromeTarget(node) {
  return Boolean(node?.closest?.("#toolbar, #editBar, #editBarPalette, .annMini, #moreMenu, #toolsMenu, #zoomMenu, #shapeMenu, #undoToast, #toolOptions, #colorPickerPop, #swatchMenu"));
}

function isTypingTarget(node) {
  if (!node) return false;
  if (node.isContentEditable) return true;
  if (node.tagName === "TEXTAREA" || node.tagName === "SELECT") return true;
  if (node.tagName !== "INPUT") return false;
  return !/^(button|checkbox|color|file|image|radio|range|reset|submit)$/i.test(node.type || "text");
}

/** Font, size, weight, alignment and zoom-scaled padding — shared by first render and live restyle. */
function applyTextBoxStyle(el, annotation) {
  const z = Math.max(state.zoom, 0.01);
  el.style.color = annotation.color || "#111827";
  el.style.fontSize = `${(Number(annotation.fontSize) || 16) * z}px`;
  el.style.fontWeight = annotation.bold ? "700" : "";
  el.style.fontStyle = annotation.italic ? "italic" : "";
  el.style.textAlign = normalizeAlign(annotation.align);
  el.style.padding = `${textPadFor(annotation.type) * z}px`;
  if (annotation.type === "changetext") el.style.background = annotation.coverColor || "#ffffff";
}

/** `annotation` is the stored (page-space) object; `layout` is its zoom-scaled render copy. */
function mountAnnTextBody(el, annotation, layout, { canEdit, trimOnBlur = true } = {}) {
  // Handlers resolve the record by id: sanitize/updateById swap objects, so a captured one goes stale.
  const id = annotation.id;
  const body = document.createElement("div");
  body.className = "annBody";
  body.textContent = layout.text || "";
  body.spellcheck = false;
  if (canEdit) makePlainTextEditable(body);
  body.oninput = () => {
    const ann = findAnnotation(id);
    if (!ann) return;
    const now = Date.now();
    // One undo step per typing burst; history snapshots the text from before this keystroke.
    if (textBurst.id !== id || now - textBurst.at >= TYPING_PAUSE_MS) pushHistory();
    else if (!state.dirty) markDirty();
    else {
      // Already dirty: keep file/journal saves pushed out without re-cloning history.
      scheduleAnnotationJournal();
      docSave.schedule();
    }
    textBurst = { id, at: now };
    ann.text = readEditableText(body);
    growAnnToFitText(el, body, ann);
    schedulePersistSession(1500);
  };
  body.onkeydown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      body.blur();
    }
  };
  body.onblur = (event) => {
    // Remount/wipe detaches the node and fires blur — don't prune/commit that as "user left".
    if (!body.isConnected) return;
    textBurst = { id: null, at: 0 };
    const ann = findAnnotation(id);
    if (!ann) return;
    const raw = readEditableText(body);
    const next = trimOnBlur ? raw.replace(/\s+$/, "") : raw;
    if (next !== ann.text) {
      ann.text = next;
      markDirty();
    }
    // Clicking the toolbar or switching windows keeps an empty box; clicking away removes it.
    const leftOnPurpose = document.hasFocus() && !isEditorChromeTarget(event.relatedTarget);
    if (leftOnPurpose) pruneEmptyTextAnnotations({ keepSelected: false });
    schedulePersistSession();
  };
  el.append(body);
  return body;
}

function selectAnnotation(id, { focus = false } = {}) {
  const same = state.selectedId === id;
  state.selectedId = id;
  if (focus && id && isEditableTextAnnotation(state.annotations.find((a) => a.id === id))) {
    state.pendingFocusAnnId = id;
  }
  pruneEmptyTextAnnotations({ keepSelected: true });
  // Re-selecting the same annotation must not rebuild the DOM — that steals caret focus
  // and blocks editing existing text on a second click / double-click.
  if (same && !focus) return;
  if (same && focus) {
    const el = pagesEl?.querySelector(`.ann[data-id="${CSS.escape(String(id))}"]`);
    if (annIsEditing(el)) {
      state.pendingFocusAnnId = null;
      const scrollTop = viewer?.scrollTop ?? 0;
      const scrollLeft = viewer?.scrollLeft ?? 0;
      requestAnimationFrame(() => {
        focusAnnText(annNode(id) || el, { placeCaretAtEnd: true });
        if (viewer) {
          viewer.scrollTop = scrollTop;
          viewer.scrollLeft = scrollLeft;
        }
      });
      return;
    }
  }
  scheduleRenderAnnotations();
}

/** Sync Kit live PDF ink (workspace PDFs only). */
let annotCollab = null;
let annotCollabApplying = false;

async function dropAnnotCollab() {
  const s = annotCollab;
  annotCollab = null;
  if (s) {
    try {
      await s.destroy();
    } catch {
      /* ignore */
    }
  }
}

async function ensureAnnotCollab(sourcePath) {
  await dropAnnotCollab();
  const api = window.electronAPI;
  if (!sourcePath || !api?.syncKitCollabSession) return null;
  let sessionInfo = null;
  try {
    sessionInfo = await api.syncKitCollabSession({ filePath: sourcePath, kind: "pdf" });
  } catch {
    return null;
  }
  if (!sessionInfo?.keyB64) return null;
  const { createAnnotSession } = await import("./syncKit/annotSession.js");
  const relayYdocFetch = async (method, box) => {
    const base = String(sessionInfo.relayHttpUrl || "").replace(/\/+$/, "");
    if (!base) return null;
    const url = `${base}/v1/workspaces/${encodeURIComponent(sessionInfo.remoteWorkspaceId)}/ydocs/${encodeURIComponent(sessionInfo.fileId)}`;
    const headers = { ...(sessionInfo.relayToken ? { authorization: `Bearer ${sessionInfo.relayToken}` } : {}) };
    if (method !== "GET") headers["content-type"] = "application/json";
    const res = await fetch(url, {
      method,
      headers,
      body: method === "GET" ? undefined : JSON.stringify(box),
    });
    if (method === "GET" && res.status === 404) return null;
    if (!res.ok) throw new Error(`Relay ydoc ${res.status}`);
    if (method === "GET") return res.json();
    return true;
  };
  const session = await createAnnotSession({
    session: sessionInfo,
    seedAnnotations: state.annotations,
    pageCount: state.pdfDoc?.numPages || 0,
    onStatus: (st) => {
      if (st === "live") status("Live ink sync");
      else if (st === "catching-up") status("Syncing annotations…");
      else if (st === "offline") status("Ink sync offline — edits stay local until reconnect");
    },
    onRemoteAnnotations: (annotations, pageIds) => {
      if (annotCollabApplying) return;
      annotCollabApplying = true;
      try {
        const ids = Array.isArray(pageIds) ? pageIds.map(String) : [];
        state.annotations = (annotations || [])
          .map((a) => {
            const pageId = typeof a?.pageId === "string" && a.pageId ? a.pageId : Number.isFinite(a?.page) ? `p${a.page}` : "";
            const idx = pageId && ids.length ? ids.indexOf(pageId) : -1;
            const page = idx >= 0 ? idx + 1 : a?.page;
            return cleanAnnotation({ ...a, page, ...(pageId ? { pageId } : {}) });
          })
          .filter(Boolean);
        sanitizeAllAnnotations();
        scheduleRenderAnnotations();
        markDirty();
      } finally {
        annotCollabApplying = false;
      }
    },
    persist: (updateB64) =>
      api.syncKitYdocSave?.({
        workspaceId: sessionInfo.workspaceId,
        fileId: sessionInfo.fileId,
        updateB64,
      }),
    getRelayYdoc: () => relayYdocFetch("GET"),
    putRelayYdoc: (box) => relayYdocFetch("PUT", box),
  });
  annotCollab = session;
  const merged = session.listAnnotations();
  if (merged.length) {
    annotCollabApplying = true;
    try {
      state.annotations = merged.map(cleanAnnotation).filter(Boolean);
      sanitizeAllAnnotations();
      scheduleRenderAnnotations();
    } finally {
      annotCollabApplying = false;
    }
  }
  return session;
}

function syncAnnotCollabLocal() {
  if (!annotCollab || annotCollabApplying) return;
  try {
    annotCollab.replaceAllAnnotations(state.annotations);
  } catch {
    /* ignore */
  }
}

function executeCommand(command) {
  pushHistory();
  if (command.type === "add") {
    const clean = cleanAnnotation(command.annotation);
    if (clean) state.annotations.push(clean);
  } else if (command.type === "removeById") {
    state.annotations = state.annotations.filter((a) => a.id !== command.id);
    if (state.selectedId === command.id) state.selectedId = null;
  } else if (command.type === "updateById") {
    const index = state.annotations.findIndex((a) => a.id === command.id);
    if (index < 0) return;
    const clean = cleanAnnotation({ ...state.annotations[index], ...command.patch });
    if (clean) state.annotations[index] = clean;
  } else if (command.type === "replaceAll") {
    state.annotations = (command.annotations || []).map(cleanAnnotation).filter(Boolean);
  }
  sanitizeAllAnnotations();
  scheduleRenderAnnotations();
  syncAnnotCollabLocal();
}

const textStyleDefaults = { bold: false, italic: false, align: "left" };
let styleBurst = { key: "", at: 0 };

function hexColorOr(value, fallback = "#111827") {
  return /^#[0-9a-f]{6}$/i.test(String(value || "")) ? String(value) : fallback;
}

function annNode(id) {
  return id ? pagesEl?.querySelector(`.ann[data-id="${CSS.escape(String(id))}"]`) || null : null;
}

/** A highlight is a tinted box; an underline/strikethrough/squiggly is a line drawn inside the box. */
function paintHighlightEl(el, annotation) {
  el.querySelector(":scope > .markupLine")?.remove();
  if (isLineMarkup(annotation)) {
    el.classList.add("markup");
    el.style.background = "transparent";
    el.style.opacity = String(annotation.opacity ?? 1);
    const tpl = document.createElement("template");
    tpl.innerHTML = markupSvg(markupKind(annotation), annotation.w, annotation.h, annotation.color || DEFAULT_MARKUP_COLOR);
    const svg = tpl.content.firstElementChild;
    if (svg) {
      svg.classList.add("markupLine");
      el.prepend(svg);
    }
    return;
  }
  el.classList.remove("markup");
  el.style.background = annotation.color || "#fff200";
  el.style.opacity = String(annotation.opacity ?? 0.38);
}

/** Restyle one mounted annotation without a full re-render (keeps caret, open color picker, etc.). */
function refreshAnnotationNode(annotation) {
  const el = annNode(annotation.id);
  if (!el) return false;
  // The node now matches the record again, so the next full render can keep it.
  const resign = () => resignAnnNode(el, annotation);
  if (TEXT_BOX_TYPES.has(annotation.type)) {
    applyTextBoxStyle(el, annotation);
    const body = annTextBody(el);
    if (body) growAnnToFitText(el, body, annotation);
    resign();
    return true;
  }
  if (annotation.type === "highlight") {
    paintHighlightEl(el, annotation);
    resign();
    return true;
  }
  if (annotation.type === "drawing") {
    const layout = annotationToLayout(annotation, state.zoom);
    Object.assign(el.style, {
      left: `${layout.x}px`,
      top: `${layout.y}px`,
      width: `${layout.w}px`,
      height: `${layout.h}px`,
    });
    el.querySelectorAll("canvas, svg").forEach((c) => c.remove());
    renderAnnotationDrawing(layout, el);
    resign();
    return true;
  }
  return false;
}

/**
 * Live ink / shape drag: repaint only that node. Falls back to one full pass if it isn't
 * mounted yet (first pointermove can beat the mount rAF).
 */
function paintLiveAnnotation(annotation) {
  if (!annotation) return;
  if (refreshAnnotationNode(annotation)) return;
  renderAnnotations({ pages: [annotation.page] });
}

/**
 * Apply a style patch to one annotation (the selected one by default). Repeated changes to the
 * same property within a second (dragging a color picker, typing a size) are one undo step.
 */
function applyStyleToSelected(patch, { id = state.selectedId, refocus = false, coalesce = true } = {}) {
  const ann = findAnnotation(id);
  if (!ann) return false;
  const key = `${id}:${Object.keys(patch).sort().join(",")}`;
  const now = Date.now();
  if (!coalesce || styleBurst.key !== key || now - styleBurst.at >= TYPING_PAUSE_MS) pushHistory();
  else markDirty();
  styleBurst = coalesce ? { key, at: now } : { key: "", at: 0 };
  const clean = cleanAnnotation({ ...ann, ...patch });
  if (!clean) return false;
  // Mutate in place so mounted handlers and in-flight drags keep the live record.
  for (const k of Object.keys(ann)) if (!(k in clean)) delete ann[k];
  Object.assign(ann, clean);
  if (!refreshAnnotationNode(ann)) scheduleRenderAnnotations();
  if (refocus && TEXT_BOX_TYPES.has(ann.type)) {
    const el = annNode(id);
    if (el) focusAnnText(el, { placeCaretAtEnd: true });
  }
  syncSelectionChrome();
  schedulePersistSession();
  return true;
}

function nextAlign(align) {
  return normalizeAlign(align) === "center" ? "left" : "center";
}

function toggleTextStyle(key) {
  const ann = findAnnotation(state.selectedId);
  if (ann && TEXT_BOX_TYPES.has(ann.type)) {
    const patch = key === "align" ? { align: nextAlign(ann.align) } : { [key]: !ann[key] };
    applyStyleToSelected(patch, { refocus: true, coalesce: false });
    return;
  }
  textStyleDefaults[key] = key === "align" ? nextAlign(textStyleDefaults.align) : !textStyleDefaults[key];
  syncSelectionChrome();
}

/** Toolbar color/size edit the selected text box (formatting is per box). */
function applyToolbarStyleToSelection(kind, { refocus = false } = {}) {
  const ann = findAnnotation(state.selectedId);
  if (!ann || !TEXT_BOX_TYPES.has(ann.type)) return;
  if (kind === "color" && colorInput?.value) applyStyleToSelected({ color: colorInput.value }, { refocus });
  if (kind === "size") {
    const n = Number(sizeInput?.value);
    if (Number.isFinite(n) && n >= 4) applyStyleToSelected({ fontSize: layoutToPage(n, state.zoom) });
  }
}

function setPressed(btn, on) {
  if (!btn) return;
  btn.classList.toggle("on", Boolean(on));
  btn.setAttribute("aria-pressed", on ? "true" : "false");
}

/** Toolbar reflects the selection: delete enabled, text controls shown and showing its style. */
let paletteShowsTextBox = false;
function syncSelectionChrome() {
  const ann = findAnnotation(state.selectedId);
  const textSel = Boolean(ann && TEXT_BOX_TYPES.has(ann.type));
  const textTool = state.tool === "text" || state.tool === "note" || state.tool === "changetext";
  document.body.classList.toggle("text-ann-selected", textSel && !isBoardMode());
  if (paletteShowsTextBox !== (textSel && !isBoardMode())) {
    paletteShowsTextBox = textSel && !isBoardMode();
    toolOptionsUi.render();
  }
  document.body.classList.toggle("text-style-active", (textSel || textTool) && !isBoardMode());
  const del = $("deleteBtn");
  if (del) del.disabled = !isBoardMode() && !ann;
  const style = textSel ? ann : textStyleDefaults;
  setPressed($("textBoldBtn"), style.bold);
  setPressed($("textItalicBtn"), style.italic);
  const alignBtn = $("textAlignBtn");
  if (alignBtn) {
    const align = normalizeAlign(style.align);
    alignBtn.title = `Align: ${align}`;
    alignBtn.classList.toggle("on", align === "center");
  }
  if (!textSel) {
    showRoleInkInInputs(roleForTool(state.tool));
    return;
  }
  const active = document.activeElement;
  if (colorInput && active !== colorInput) colorInput.value = hexColorOr(ann.color, colorInput.value);
  if (sizeInput && active !== sizeInput) sizeInput.value = String(Math.round((Number(ann.fontSize) || 16) * Math.max(state.zoom, 0.01)));
  if (colorMoreInput && colorInput) colorMoreInput.value = colorInput.value;
  if (sizeMoreInput && sizeInput) sizeMoreInput.value = sizeInput.value;
  syncInkSizeLabel();
}

let undoToastTimer = 0;
/** What the toast's Undo button does; defaults to undoing the last annotation edit. */
let undoToastAction = null;

function showUndoToast(message, onUndo = null) {
  const toast = $("undoToast");
  if (!toast) return;
  undoToastAction = onUndo;
  $("undoToastMsg").textContent = message;
  toast.hidden = false;
  clearTimeout(undoToastTimer);
  undoToastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 5000);
}

function hideUndoToast() {
  clearTimeout(undoToastTimer);
  const toast = $("undoToast");
  if (toast) toast.hidden = true;
}

const ANN_LABELS = {
  text: "text box",
  note: "note",
  changetext: "text edit",
  drawing: "drawing",
  highlight: "highlight",
  image: "image",
  signature: "signature",
  redact: "redaction",
  sticker: "sticker",
  watermark: "watermark",
  formtext: "form field",
  formcheck: "checkbox",
  sigfield: "signature field",
};

function deleteAnnotationById(id) {
  const ann = findAnnotation(id);
  if (!ann) return false;
  const label =
    ann.type === "drawing" && ann.shape
      ? "shape"
      : isLineMarkup(ann)
        ? MARKUP_LABELS[markupKind(ann)].toLowerCase()
        : ANN_LABELS[ann.type] || "item";
  textBurst = { id: null, at: 0 };
  executeCommand({ type: "removeById", id });
  schedulePersistSession();
  showUndoToast(`Deleted ${label}`);
  return true;
}

/** Topmost drawing whose actual stroke passes within ~6 screen px of `pt` (page units). */
function inkAnnotationAt(page, pt) {
  const tol = 6 / Math.max(state.zoom, 0.01);
  for (let i = state.annotations.length - 1; i >= 0; i -= 1) {
    const a = state.annotations[i];
    if (a.page !== page || a.type !== "drawing" || !Array.isArray(a.points)) continue;
    if (polylineNear(a.points, pt, tol + (Number(a.stroke) || 3) / 2)) return a;
  }
  return null;
}

function miniToolbarAllowed(annotation) {
  if (isBoardMode()) return false;
  if (state.tool === "select") return true;
  return state.tool === annotation.type;
}

/** Floating Trash / color / size / B / I above the selected object, kept inside the page. */
function buildAnnMiniToolbar(overlay, annotation, layout) {
  const id = annotation.id;
  const textual = TEXT_BOX_TYPES.has(annotation.type);
  const colorable = textual || annotation.type === "drawing" || annotation.type === "highlight";
  const bar = document.createElement("div");
  bar.className = "annMini";
  bar.dataset.for = id;
  for (const type of ["pointerdown", "click", "dblclick"]) bar.addEventListener(type, (e) => e.stopPropagation());
  const refocusBox = () => {
    const el = annNode(id);
    if (el && textual) focusAnnText(el, { placeCaretAtEnd: true });
  };
  const addButton = (html, title, onClick, className = "") => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = className;
    b.title = title;
    b.setAttribute("aria-label", title);
    b.innerHTML = html;
    // Buttons must not take focus from the text being edited.
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", () => onClick(b));
    bar.append(b);
    return b;
  };
  const sep = () => {
    const s = document.createElement("span");
    s.className = "sep";
    bar.append(s);
  };
  if (colorable) {
    // Same palettes as the tool settings line: highlighter colors for highlights, text colors for boxes.
    const role = textual
      ? "text"
      : isLineMarkup(annotation)
        ? "markup"
        : annotation.type === "highlight" || annotation.highlighter
          ? "highlight"
          : "draw";
    const current = String(annotation.color || "").toLowerCase();
    for (const c of toolPrefs.palettes[role].slice(0, 8)) {
      bar.append(
        makeSwatch(c, {
          selected: c === current,
          keepFocus: true,
          onPick: (picked) => {
            applyStyleToSelected({ color: picked }, { id, coalesce: false });
            refocusBox();
          },
        }),
      );
    }
    const color = document.createElement("input");
    color.type = "color";
    color.title = "Color";
    color.setAttribute("aria-label", "Color");
    color.value = hexColorOr(annotation.color, isLineMarkup(annotation) ? DEFAULT_MARKUP_COLOR : annotation.type === "highlight" ? "#fff200" : "#111827");
    color.addEventListener("input", () => applyStyleToSelected({ color: color.value }, { id }));
    color.addEventListener("change", () => {
      applyStyleToSelected({ color: color.value }, { id });
      refocusBox();
    });
    bar.append(color);
  }
  if (textual) {
    const size = document.createElement("input");
    size.type = "number";
    size.min = "4";
    size.max = "200";
    size.title = "Text size";
    size.setAttribute("aria-label", "Text size");
    size.value = String(Math.round((Number(annotation.fontSize) || 16) * Math.max(state.zoom, 0.01)));
    size.addEventListener("input", () => {
      const n = Number(size.value);
      if (Number.isFinite(n) && n >= 4) applyStyleToSelected({ fontSize: layoutToPage(n, state.zoom) }, { id });
    });
    size.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter" || e.key === "Escape") {
        e.preventDefault();
        refocusBox();
      }
    });
    bar.append(size);
    const bold = addButton("B", "Bold", (b) => {
      applyStyleToSelected({ bold: !findAnnotation(id)?.bold }, { id, refocus: true, coalesce: false });
      setPressed(b, findAnnotation(id)?.bold);
    });
    setPressed(bold, annotation.bold);
    const italic = addButton("<i>I</i>", "Italic", (b) => {
      applyStyleToSelected({ italic: !findAnnotation(id)?.italic }, { id, refocus: true, coalesce: false });
      setPressed(b, findAnnotation(id)?.italic);
    });
    setPressed(italic, annotation.italic);
    const align = addButton(
      '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M7 12h10M5 18h14"/></svg>',
      "Center text",
      (b) => {
        applyStyleToSelected({ align: nextAlign(findAnnotation(id)?.align) }, { id, refocus: true, coalesce: false });
        b.classList.toggle("on", normalizeAlign(findAnnotation(id)?.align) === "center");
      },
    );
    align.classList.toggle("on", normalizeAlign(annotation.align) === "center");
  }
  if (bar.childElementCount) sep();
  addButton(
    '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 7h14M10 7V5h4v2M8 7l1 12h6l1-12"/></svg>',
    "Delete",
    () => deleteAnnotationById(id),
    "danger annMiniTrash",
  );
  overlay.append(bar);
  const ow = overlay.clientWidth || overlay.offsetWidth || 0;
  const oh = overlay.clientHeight || overlay.offsetHeight || 0;
  const bw = bar.offsetWidth || 0;
  const bh = bar.offsetHeight || 34;
  let top = layout.y - bh - 8;
  if (top < 2) top = layout.y + layout.h + 8;
  if (oh && top + bh > oh - 2) top = Math.max(2, oh - bh - 2);
  const left = ow ? Math.max(2, Math.min(layout.x, ow - bw - 2)) : layout.x;
  bar.style.left = `${left}px`;
  bar.style.top = `${top}px`;
  return bar;
}

function undoState() {
  cancelActiveInkGesture();
  if (isBoardMode()) {
    if (boardUndo()) status("Board undo.");
    return true;
  }
  // Shared PDFs: Yjs undo only reverts this client's ops (does not wipe peers).
  if (annotCollab) {
    annotCollabApplying = true;
    try {
      annotCollab.undo();
      state.annotations = annotCollab.listAnnotations().map(cleanAnnotation).filter(Boolean);
      state.selectedId = null;
      pruneEmptyTextAnnotations();
      scheduleRenderAnnotations();
      markDirty();
      schedulePersistSession();
    } finally {
      annotCollabApplying = false;
    }
    return true;
  }
  if (!state.history.length) return false;
  textBurst = { id: null, at: 0 };
  styleBurst = { key: "", at: 0 };
  hideUndoToast();
  state.redoStack.push(cloneAnnotations(state.annotations));
  state.annotations = state.history.pop();
  state.selectedId = null;
  pruneEmptyTextAnnotations();
  scheduleRenderAnnotations();
  markDirty();
  schedulePersistSession();
  return true;
}

function redoState() {
  cancelActiveInkGesture();
  if (isBoardMode()) {
    if (boardRedo()) status("Board redo.");
    return true;
  }
  if (annotCollab) {
    annotCollabApplying = true;
    try {
      annotCollab.redo();
      state.annotations = annotCollab.listAnnotations().map(cleanAnnotation).filter(Boolean);
      state.selectedId = null;
      pruneEmptyTextAnnotations();
      scheduleRenderAnnotations();
      markDirty();
      schedulePersistSession();
    } finally {
      annotCollabApplying = false;
    }
    return true;
  }
  if (!state.redoStack.length) return false;
  textBurst = { id: null, at: 0 };
  styleBurst = { key: "", at: 0 };
  hideUndoToast();
  state.history.push(cloneAnnotations(state.annotations));
  state.annotations = state.redoStack.pop();
  state.selectedId = null;
  pruneEmptyTextAnnotations();
  scheduleRenderAnnotations();
  markDirty();
  schedulePersistSession();
  return true;
}

async function resetForNewPdf() {
  flushStatsPage();
  destroyPageVirtualizer();
  const prevDoc = state.pdfDoc;
  state.pdfDoc = null;
  syncDocChrome();
  const teardown = parkViewerBackend();
  try {
    prevDoc?.destroy?.();
  } catch {
    /* already destroyed */
  }
  state.annotations = [];
  state.selectedId = null;
  state.history = [];
  state.redoStack = [];
  state.pageInfo = [];
  state.basePageSizes = [];
  state.pageTextCache = [];
  state.pdfPassword = "";
  state.pendingFocusAnnId = null;
  state.pdfFileHandle = null;
  state.pdfSourcePath = "";
  state.fileMtime = 0;
  state.fileSize = 0;
  state.fileHandleKey = "";
  state.fileHandleWritable = true;
  state.saveBlocked = "";
  state.embeddedStudyDeck = null;
  state.embeddedLinks = null;
  recorderPanel?.refreshLinked();
  state.dirty = false;
  state.zoom = 1.5;
  state.viewerFitMode = "width";
  docOpsOrder = [];
  docOpsSelected.clear();
  docOpsAnchorSlot = null;
  clearTimeout(journalTimer);
  journalTimer = 0;
  docSave.reset("idle");
  hideDocBanner();
  await dropAnnotCollab();
  await teardown;
}

const SHAPE_KIND_STORAGE_KEY = "pdfEditor.shapeKind";

function setShapeMenuOpen(open) {
  const menu = $("shapeMenu");
  const btn = $("shapeToolBtn");
  if (!menu || !btn) return;
  if (open) {
    menu.querySelectorAll("[data-shape]").forEach((item) => {
      const on = item.dataset.shape === state.shapeKind;
      item.classList.toggle("active", on);
      item.setAttribute("aria-checked", on ? "true" : "false");
    });
    const anchor = btn.closest("#toolsMenu") ? $("toolsMoreBtn") || btn : btn;
    placeNearBar(menu, anchor);
  } else {
    menu.hidden = true;
  }
  btn.setAttribute("aria-expanded", open ? "true" : "false");
}

function setShapeKind(kind) {
  if (!SHAPE_KINDS.includes(kind)) return;
  state.shapeKind = kind;
  try {
    localStorage.setItem(SHAPE_KIND_STORAGE_KEY, kind);
  } catch {
    /* ignore */
  }
  const item = $("shapeMenu")?.querySelector(`[data-shape="${kind}"]`);
  const icon = $("shapeToolBtn")?.querySelector(".shapeToolIcon");
  const label = item?.getAttribute("title") || "Shape";
  if (item && icon) icon.innerHTML = item.querySelector("svg").outerHTML.replace(/width="18" height="18"/, 'width="16" height="16"');
  $("shapeToolBtn")?.setAttribute("title", `Shapes (${label})`);
  syncToolsMoreButton();
  if (state.tool === "shape") status(`Shapes: drag on the page to draw a ${label.toLowerCase()}. Hold Shift to keep it straight or even.`);
}

function onShapeToolButtonClick() {
  const menu = $("shapeMenu");
  if (state.tool !== "shape") {
    setCurrentTool("shape");
    setShapeMenuOpen(true);
  } else {
    setShapeMenuOpen(Boolean(menu?.hidden));
  }
}

const TOOLBAR_PINS_STORAGE_KEY = "pdfEditor.toolbarPins";
const DEFAULT_PINNED_TOOLS = ["select", "text", "note", "highlight", "draw", "shape", "erase"];
let pinnedTools = new Set(DEFAULT_PINNED_TOOLS);
let toolsMoreDefaultIcon = "";

function toolbarItems() {
  return [...document.querySelectorAll("[data-tb-item]")].sort(
    (a, b) => Number(a.dataset.tbOrder) - Number(b.dataset.tbOrder),
  );
}

function toolbarItemIcon(btn) {
  return btn.querySelector(".shapeToolIcon svg") || btn.querySelector(":scope > svg");
}

function initToolbarItems() {
  const strip = $("toolStrip");
  if (!strip) return;
  [...strip.children].forEach((btn, index) => {
    btn.dataset.tbItem = btn.dataset.tool || btn.id;
    btn.dataset.tbOrder = String(index);
    if (!btn.querySelector(".tbLabel")) {
      const label = document.createElement("span");
      label.className = "tbLabel";
      label.textContent = btn.getAttribute("aria-label") || btn.title || btn.dataset.tbItem;
      btn.append(label);
    }
  });
  try {
    const saved = JSON.parse(localStorage.getItem(TOOLBAR_PINS_STORAGE_KEY) || "null");
    if (Array.isArray(saved)) pinnedTools = new Set(saved.filter((key) => typeof key === "string"));
  } catch {
    /* ignore */
  }
}

function savePinnedTools() {
  try {
    localStorage.setItem(TOOLBAR_PINS_STORAGE_KEY, JSON.stringify([...pinnedTools]));
  } catch {
    /* ignore */
  }
}

function syncToolsMoreButton() {
  const btn = $("toolsMoreBtn");
  const icon = btn?.querySelector(".toolsMoreIcon");
  if (!btn || !icon) return;
  if (!toolsMoreDefaultIcon) toolsMoreDefaultIcon = icon.innerHTML;
  const activeInMenu = $("toolsMenuList")?.querySelector(".tool.active");
  const activeIcon = activeInMenu ? toolbarItemIcon(activeInMenu) : null;
  icon.innerHTML = activeIcon ? activeIcon.outerHTML : toolsMoreDefaultIcon;
  btn.classList.toggle("active", Boolean(activeInMenu));
  const label = activeInMenu?.querySelector(".tbLabel")?.textContent;
  btn.title = label ? `More tools (${label} selected)` : "More tools";
}

function applyToolbarPins() {
  const strip = $("toolStrip");
  const list = $("toolsMenuList");
  if (!strip || !list) return;
  for (const btn of toolbarItems()) (pinnedTools.has(btn.dataset.tbItem) ? strip : list).append(btn);
  strip.hidden = strip.children.length === 0;
  const empty = $("toolsMenuEmpty");
  if (empty) empty.hidden = list.children.length > 0 || !$("toolsCustomize")?.hidden;
  syncToolsMoreButton();
}

function positionPopover(menu, anchor) {
  placeNearBar(menu, anchor);
}

function renderToolsCustomizeList() {
  const host = $("toolsCustomizeList");
  if (!host) return;
  host.replaceChildren();
  for (const btn of toolbarItems()) {
    const key = btn.dataset.tbItem;
    const row = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = pinnedTools.has(key);
    box.addEventListener("change", () => {
      if (box.checked) pinnedTools.add(key);
      else pinnedTools.delete(key);
      savePinnedTools();
      applyToolbarPins();
    });
    const name = document.createElement("span");
    name.textContent = btn.querySelector(".tbLabel")?.textContent || key;
    const icon = toolbarItemIcon(btn)?.cloneNode(true);
    row.append(box, ...(icon ? [icon] : []), name);
    host.append(row);
  }
}

function setToolsCustomizing(on) {
  const panel = $("toolsCustomize");
  if (!panel) return;
  panel.hidden = !on;
  $("toolsCustomizeBtn").hidden = on;
  $("toolsMenuList").hidden = on;
  if (on) renderToolsCustomizeList();
  applyToolbarPins();
  const menu = $("toolsMenu");
  if (menu && !menu.hidden) positionPopover(menu, $("toolsMoreBtn"));
}

function setToolsMenuOpen(open) {
  const menu = $("toolsMenu");
  const btn = $("toolsMoreBtn");
  if (!menu || !btn) return;
  if (open) {
    setZoomMenuOpen(false);
    setShapeMenuOpen(false);
    setMoreMenuOpen(false);
    menu.hidden = false;
    setToolsCustomizing(false);
    positionPopover(menu, btn);
  } else {
    menu.hidden = true;
  }
  btn.setAttribute("aria-expanded", open ? "true" : "false");
}

function setZoomMenuOpen(open) {
  const menu = $("zoomMenu");
  const btn = $("zoomMenuBtn");
  if (!menu || !btn) return;
  if (open) {
    setToolsMenuOpen(false);
    setShapeMenuOpen(false);
    setMoreMenuOpen(false);
    menu.hidden = false;
    positionPopover(menu, btn);
  } else {
    menu.hidden = true;
  }
  btn.setAttribute("aria-expanded", open ? "true" : "false");
}

function setCurrentTool(tool, { quiet = false } = {}) {
  cancelActiveInkGesture();
  if (tool === "arrow" || tool === "ellipse") {
    setShapeKind(tool);
    tool = "shape";
  }
  if (tool !== "shape") setShapeMenuOpen(false);
  state.tool = tool;
  // A text box left selected would keep the toolbar showing (and editing) its style, not the pen's.
  if (["draw", "highlight", "shape", "erase"].includes(tool) && selectedTextBox()) selectAnnotation(null);
  document.querySelectorAll(".tool").forEach((button) => {
    button.classList.toggle("active", button.dataset.tool === tool);
  });
  syncToolsMoreButton();
  applyPointerMode();
  updateInkToolChrome(tool);
  syncSelectionChrome();
  if (isBoardMode()) onBoardToolChanged(tool);
  if (canRestoreTool(tool) && toolPrefs.tool !== tool) {
    toolPrefs = { ...toolPrefs, tool };
    persistToolPrefs();
  }
  if (quiet) return;
  if (tool === "image" && !state.savedImage) {
    status("Image tool: pick an image, then click the PDF to place it.");
  } else if (tool === "shape") {
    status("Shapes: pick a shape, then drag on the page. Hold Shift to keep it straight or even.");
  } else if (tool === "highlight") {
    status(highlightToolHint());
  } else if (tool === "changetext") {
    status("Change Text: select PDF words, then release to cover & edit them.");
  } else if (tool === "redact") {
    if (!state.redactWarningShown) {
      state.redactWarningShown = true;
      status("Secure Redact: redacted pages are flattened on export; content is removed.");
    } else {
      status("Secure Redact: drag a box over content to remove on export.");
    }
  } else if (tool === "sticker") {
    status("Study sticker: drag a cover over a concept. Click it later to reveal or hide.");
  } else if (tool === "formtext") {
    status("Form Text: drag a box for a fillable text field.");
  } else if (tool === "formcheck") {
    status("Checkbox: drag a box for a fillable checkbox.");
  } else if (tool === "sigfield") {
    status("Sign Field: drag a box where a signer should sign.");
  } else if (tool === "snip") {
    status("Snip: drag a box on the page, then copy it or save it as a PNG next to the PDF.");
  } else {
    status(`${tool[0].toUpperCase()}${tool.slice(1)} tool selected.`);
  }
}

/** @param {{ pages?: number[] | null }} [opts] `pages`: just those pages (one mounting). */
function applyPointerMode({ pages = null } = {}) {
  const allowTextSelection = state.tool === "highlight" || state.tool === "changetext";
  const touchAction = overlayTouchActionForTool(state.tool);
  const dragRectTools = new Set(["redact", "sticker", "formtext", "formcheck", "sigfield", "snip"]);
  const root = pagesEl || document;
  // Draw/shape/erase/snip act on the page itself, so existing marks must not catch the pointer.
  const passThrough = state.tool === "draw" || state.tool === "shape" || state.tool === "erase" || state.tool === "snip";
  const only = pages ? new Set(pages.map(Number)) : null;
  const inScope = (el) => !only || only.has(Number(el.closest(".pageShell")?.dataset.page));
  root.querySelectorAll(".overlay").forEach((overlay) => {
    if (!inScope(overlay)) return;
    overlay.style.pointerEvents = allowTextSelection ? "none" : "auto";
    overlay.style.touchAction = touchAction;
    overlay.style.cursor = dragRectTools.has(state.tool) ? "crosshair" : "";
    overlay.classList.toggle("annPassThrough", passThrough);
    overlay.classList.toggle("eraseMode", state.tool === "erase");
    overlay.classList.toggle("selectMode", state.tool === "select");
  });
  root.querySelectorAll(".textLayer").forEach((layer) => {
    if (!inScope(layer)) return;
    layer.style.pointerEvents = allowTextSelection ? "auto" : "none";
    layer.style.touchAction = allowTextSelection ? touchAction : "";
    layer.classList.toggle("changetextMode", state.tool === "changetext");
    layer.classList.toggle("highlightMode", state.tool === "highlight");
  });
}

async function sha256(buffer) {
  const hash = await crypto.subtle.digest("SHA-256", buffer);
  return [...new Uint8Array(hash)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

function downloadBlob(blob, name) {
  const anchor = document.createElement("a");
  anchor.href = URL.createObjectURL(blob);
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 2000);
}

function getVisiblePage() {
  return getVisiblePageCore(viewerHost);
}

function scrollToPage(page, smooth = false) {
  pageJumps += 1;
  // Suppress fit/layout sync so sidebar chrome cannot reset scroll mid-jump.
  beginLayoutSyncSuppress();
  window.clearTimeout(viewerLayoutSyncTimer);
  if (viewerLayoutSyncRaf) {
    cancelAnimationFrame(viewerLayoutSyncRaf);
    viewerLayoutSyncRaf = 0;
  }
  const count = state.pdfDoc?.numPages || 0;
  const pageNum = count ? Math.min(count, Math.max(1, Math.round(Number(page)) || 1)) : Number(page);
  const done = scrollToPageCore(viewerHost, pageNum, {
    // Instant jump — smooth scroll races layout sync and looks like a no-op.
    smooth: false,
    getDeviceProfile,
    shouldUseSmoothScroll: () => false,
  });
  Promise.resolve(done).finally(() => {
    window.setTimeout(() => {
      try {
        const viewerEl = viewerHost?.viewerEl;
        const shell = viewerHost?.getShell?.(pageNum);
        if (viewerEl && shell) {
          const vRect = viewerEl.getBoundingClientRect();
          const sRect = shell.getBoundingClientRect();
          const want = Math.max(0, (viewerEl.scrollTop || 0) + (sRect.top - vRect.top));
          if (Math.abs((viewerEl.scrollTop || 0) - want) > 48) viewerEl.scrollTop = want;
        }
      } catch {
        /* ignore */
      }
      endLayoutSyncSuppress();
    }, 240);
  });
  return done;
}

/** Reset vertical scroll and center the page(s) horizontally in the viewer. */
function centerViewerOnOpen() {
  centerViewerOnOpenCore(viewerHost);
}

/**
 * Horizontal recenter — only open/fit/zoom/reset take effect (viewerCore policy).
 * Sidebar / layout bare calls are intentional no-ops so user pan is preserved.
 */
function centerViewerHorizontally(opts = {}) {
  centerViewerHorizontallyCore(viewerHost, opts);
}

let viewerLayoutSyncRaf = 0;
let viewerLayoutSyncTimer = 0;
let viewerLayoutSyncRunning = false;
let viewerLayoutSyncQueued = false;
let suppressViewerLayoutSync = false;
let layoutSyncSuppressDepth = 0;

function beginLayoutSyncSuppress() {
  layoutSyncSuppressDepth += 1;
  suppressViewerLayoutSync = true;
}

function endLayoutSyncSuppress() {
  layoutSyncSuppressDepth = Math.max(0, layoutSyncSuppressDepth - 1);
  suppressViewerLayoutSync = layoutSyncSuppressDepth > 0;
}

/**
 * After sidebar / window / presentation size changes: re-fit when in fit mode,
 * and keep the page centered in the viewer when content fits (no horizontal pan to keep).
 */
async function syncViewerLayout() {
  if (suppressViewerLayoutSync) return;
  if (!state.pdfDoc || !viewer || isBoardMode() || state.libraryVisible) return;
  if (interactiveZoomController?.isGesturing?.()) {
    viewerLayoutSyncQueued = true;
    return;
  }
  if (viewerLayoutSyncRunning) {
    viewerLayoutSyncQueued = true;
    return;
  }
  viewerLayoutSyncRunning = true;
  viewerLayoutSyncQueued = false;
  try {
    const prev = {
      scrollTop: viewer.scrollTop,
      scrollHeight: viewer.scrollHeight,
      clientHeight: viewer.clientHeight,
      left: viewer.scrollLeft,
      clientWidth: viewer.clientWidth,
    };
    const fitMode = state.viewerFitMode;
    if (fitMode === "width") {
      await fitWidthToViewer({ keepMode: true });
    } else if (fitMode === "page") {
      await fitPageToViewer({ keepMode: true });
    }
    viewer.scrollTop = computePreservedScrollTop(
      prev.scrollTop,
      prev.scrollHeight,
      prev.clientHeight,
      viewer.scrollHeight,
      viewer.clientHeight
    );
    const overflowX = (viewer.scrollWidth || 0) - (viewer.clientWidth || 0);
    // Fit modes, or manual when the page fits the viewer: pin to content-box center.
    // Manual + horizontal overflow: keep pan (user may have scrolled sideways).
    if (fitMode === "width" || fitMode === "page" || overflowX <= 1) {
      centerViewerHorizontally({ reason: "fit", force: true });
    } else if (Number.isFinite(prev.left)) {
      const maxLeft = Math.max(0, overflowX);
      viewer.scrollLeft = Math.max(0, Math.min(maxLeft, Number(prev.left) || 0));
    }
  } finally {
    viewerLayoutSyncRunning = false;
    if (viewerLayoutSyncQueued) {
      viewerLayoutSyncQueued = false;
      scheduleViewerLayoutSync();
    }
  }
}

function scheduleViewerLayoutSync() {
  if (suppressViewerLayoutSync) return;
  if (!state.pdfDoc || !viewer || isBoardMode() || state.libraryVisible) return;
  if (viewerLayoutSyncRaf) cancelAnimationFrame(viewerLayoutSyncRaf);
  viewerLayoutSyncRaf = requestAnimationFrame(() => {
    viewerLayoutSyncRaf = 0;
    if (suppressViewerLayoutSync) return;
    window.clearTimeout(viewerLayoutSyncTimer);
    viewerLayoutSyncTimer = window.setTimeout(() => {
      syncViewerLayout().catch(() => {});
    }, 140);
  });
}

function bindViewerLayoutSync() {
  if (!viewer || typeof ResizeObserver !== "function") {
    window.addEventListener("resize", scheduleViewerLayoutSync);
    return;
  }
  const ro = new ResizeObserver(() => scheduleViewerLayoutSync());
  ro.observe(viewer);
  window.visualViewport?.addEventListener("resize", scheduleViewerLayoutSync);
  window.addEventListener("orientationchange", scheduleViewerLayoutSync);
}

/** Block browser/Electron page zoom so only the PDF zooms, not the whole app chrome. */
function bindPageZoomLock() {
  const blockBrowserZoomWheel = (event) => {
    if (event.ctrlKey || event.metaKey) event.preventDefault();
  };
  document.addEventListener("wheel", blockBrowserZoomWheel, { passive: false, capture: true });
  document.addEventListener(
    "keydown",
    (event) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      const key = event.key;
      // Allow Ctrl/Cmd+0 so users can reset a leftover browser zoom.
      if (key !== "+" && key !== "=" && key !== "-" && key !== "_") return;
      const tag = String(document.activeElement?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || document.activeElement?.isContentEditable) return;
      event.preventDefault();
    },
    true
  );
  // Electron resets zoom on load; browser leftover zoom: press Ctrl/Cmd+0 once.
}

function pointFromEvent(event, target) {
  const rect = target.getBoundingClientRect();
  let cx = event.clientX;
  let cy = event.clientY;
  if (!Number.isFinite(cx) && event.touches?.length) {
    cx = event.touches[0].clientX;
    cy = event.touches[0].clientY;
  }
  return { x: cx - rect.left, y: cy - rect.top };
}

/** Overlay CSS px → page points (document space). */
function pagePointFromEvent(event, target) {
  return layoutPointToPage(pointFromEvent(event, target), state.zoom);
}

function inkPointFromEvent(event, target) {
  const { x, y } = pointFromEvent(event, target);
  const p = normalizePressure(event);
  const tilt = tiltWidthBoost(event);
  // Bake a small tilt influence into stored pressure so export/render stay simple.
  const boosted = Math.min(1, p + tilt * 0.5);
  return { x, y, p: boosted };
}

/** Ink sample in page points. */
function pageInkPointFromEvent(event, target) {
  return layoutPointToPage(inkPointFromEvent(event, target), state.zoom);
}

/**
 * Rotate annotation geometry for selected pages by ±90° multiples.
 * `sizeByPage` holds each page's base size from before the turn.
 */
function rotateAnnotationsOnPages(oneBasedPages, deltaDegrees, sizeByPage) {
  const pages = new Set(oneBasedPages);
  let turns = Math.round(Number(deltaDegrees) / 90);
  turns = ((turns % 4) + 4) % 4;
  if (!turns || !pages.size) return;
  // Undo/redo snapshots turn too, or Ctrl+Z would put marks back at their pre-rotation spots.
  const turnList = (list) => list.map(turnOne);
  state.annotations = turnList(state.annotations);
  state.history = state.history.map(turnList);
  state.redoStack = state.redoStack.map(turnList);
  function turnOne(ann) {
    if (!pages.has(ann.page)) return ann;
    const size = sizeByPage?.get(ann.page);
    if (!size) return ann;
    let next = { ...ann };
    let W = size.width;
    let H = size.height;
    for (let t = 0; t < turns; t += 1) {
      const ox = next.x;
      const oy = next.y;
      const ow = next.w;
      const oh = next.h;
      const pts = next.points;
      next = {
        ...next,
        x: H - oy - oh,
        y: ox,
        w: oh,
        h: ow,
      };
      if (Array.isArray(pts)) {
        next.points = pts.map((p) => mapInkPoint(p, (pt) => ({ x: H - pt.y, y: pt.x })));
      }
      const nextW = H;
      const nextH = W;
      W = nextW;
      H = nextH;
    }
    if (next.type === "drawing" && next.points?.length) {
      Object.assign(next, drawingBounds(next));
    }
    return next;
  }
}

function renderAnnotationDrawing(annotation, container) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(annotation.w));
  canvas.height = Math.max(1, Math.floor(annotation.h));
  const context = canvas.getContext("2d");
  context.lineCap = "round";
  context.lineJoin = "round";
  context.strokeStyle = annotation.color || "#111827";
  const points = annotation.points || [];
  const base = annotation.stroke || 3;
  if (annotation.highlighter) {
    // One opaque path faded as a whole, so overlapping passes don't darken.
    canvas.style.opacity = String(annotation.opacity ?? 0.38);
    context.lineWidth = base;
    context.beginPath();
    points.forEach((pt, i) => {
      const x = pt.x - annotation.x;
      const y = pt.y - annotation.y;
      if (i === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    });
    if (points.length === 1) context.lineTo(points[0].x - annotation.x + 0.01, points[0].y - annotation.y);
    context.stroke();
    container.append(canvas);
    return;
  }
  if (points.length === 1) {
    const pt = points[0];
    const w = strokeWidthForPressure(base, pt.p ?? 0.5);
    context.beginPath();
    context.fillStyle = annotation.color || "#111827";
    context.arc(pt.x - annotation.x, pt.y - annotation.y, w / 2, 0, Math.PI * 2);
    context.fill();
  } else {
    for (let i = 1; i < points.length; i += 1) {
      const a = points[i - 1];
      const b = points[i];
      context.beginPath();
      context.lineWidth = strokeWidthForPressure(base, b.p ?? a.p ?? 0.5);
      context.moveTo(a.x - annotation.x, a.y - annotation.y);
      context.lineTo(b.x - annotation.x, b.y - annotation.y);
      context.stroke();
    }
  }
  container.append(canvas);
}

/**
 * `pages`: only those pages' overlays (a page mounting while scrolling); default all of them.
 * @param {{ pages?: number[] | null }} [opts]
 */
function renderAnnotations({ pages = null } = {}) {
  const root = pagesEl || document;
  const only = pages ? new Set(pages.map(Number)) : null;
  // Preserve in-progress typing across wipes (virtualizer / tool switches remount overlays).
  const liveBody = document.activeElement?.closest?.(".annBody");
  const liveAnn = liveBody?.closest?.(".ann");
  let liveId = liveAnn?.dataset?.id || null;
  if (liveId && only && !only.has(Number(liveAnn.closest(".overlay")?.dataset.page))) liveId = null;
  if (liveId && liveBody?.isContentEditable) {
    const live = state.annotations.find((a) => a.id === liveId);
    if (live && isEditableTextAnnotation(live)) {
      live.text = readEditableText(liveBody);
      state.pendingFocusAnnId = liveId;
    }
  }
  // Per-annotation diff: a node whose content and display flags are unchanged is kept as is
  // (no flash, no lost focus); only changed, new or removed annotations touch the DOM.
  const overlays = [...root.querySelectorAll(".overlay")].filter((o) => !only || only.has(Number(o.dataset.page)));
  const overlayOfPage = new Map(overlays.map((o) => [Number(o.dataset.page), o]));
  const existing = new Map();
  for (const overlay of overlays) {
    for (const child of overlay.children) {
      if (child.classList.contains("ann") && child.dataset.id && child.__annSig) existing.set(child.dataset.id, { el: child, overlay });
    }
  }
  const desired = new Map(overlays.map((o) => [o, []]));
  let selectedMount = null;
  for (const annotation of state.annotations) {
    const overlay = overlayOfPage.get(Number(annotation.page));
    if (!overlay) continue;
    const layout = annotationToLayout(annotation, state.zoom);
    const sig = annRenderSig(annotation, annotation.id === liveId);
    const prior = existing.get(annotation.id);
    if (prior && prior.overlay === overlay && prior.el.__annSig === sig) {
      desired.get(overlay).push(prior.el);
      if (state.pendingFocusAnnId === annotation.id && prior.el.contains(document.activeElement)) state.pendingFocusAnnId = null;
      if (layout.id === state.selectedId && miniToolbarAllowed(annotation)) selectedMount = { overlay, annotation, layout };
      continue;
    }
    const el = document.createElement("div");
    el.__annSig = sig;
    el.className = `ann ${layout.type}${layout.id === state.selectedId ? " selected" : ""}`;
    if (layout.shape) el.classList.add(`shape-${layout.shape}`);
    el.dataset.id = layout.id;
    Object.assign(el.style, {
      left: `${layout.x}px`,
      top: `${layout.y}px`,
      width: `${layout.w}px`,
      height: `${layout.h}px`,
    });
    let textEditable = false;
    if (layout.type === "text" || layout.type === "note" || layout.type === "changetext") {
      applyTextBoxStyle(el, annotation);
      textEditable =
        layout.id === state.selectedId &&
        (state.tool === "select" || state.tool === "text" || state.tool === "note" || state.tool === "changetext");
      mountAnnTextBody(el, annotation, layout, { canEdit: textEditable, trimOnBlur: true });
    } else if (layout.type === "highlight") {
      paintHighlightEl(el, annotation);
      // Highlights must stay clickable for erase/select; stay out of the way during text highlight.
      el.style.pointerEvents = state.tool === "highlight" || state.tool === "changetext" ? "none" : "auto";
    } else if (layout.type === "drawing" && layout.highlighter) {
      el.style.mixBlendMode = "multiply";
      // Empty (not "auto") so the select-mode stroke hit-test rule in CSS still applies.
      el.style.pointerEvents = state.tool === "highlight" || state.tool === "changetext" ? "none" : "";
      renderAnnotationDrawing(layout, el);
    } else if (layout.type === "redact") {
      el.style.background = layout.color || "#111827";
      el.style.opacity = String(layout.opacity ?? 1);
    } else if (layout.type === "sticker") {
      const covered = layout.covered !== false;
      el.classList.add(covered ? "covered" : "uncovered");
      el.title = covered ? "Click to reveal" : "Click to cover again";
      // Cue text only while covered; uncovered is a blank light face.
      if (covered) {
        const cue = document.createElement("div");
        cue.className = "stickerCue";
        cue.textContent = layout.label || "Tap to reveal";
        el.append(cue);
      }
    } else if (layout.type === "formtext") {
      el.style.fontSize = `${layout.fontSize || 13}px`;
      const canEdit =
        layout.id === state.selectedId &&
        (state.tool === "select" || state.tool === "formtext");
      mountAnnTextBody(el, annotation, layout, { canEdit, trimOnBlur: false });
    } else if (layout.type === "formcheck") {
      el.textContent = layout.checked ? "✓" : "";
      el.title = "Click to toggle checkbox";
    } else if (layout.type === "sigfield") {
      el.textContent = layout.label || "Sign here";
    } else if (layout.type === "watermark") {
      el.textContent = layout.text || "WATERMARK";
      el.style.color = layout.color || "#111827";
      el.style.opacity = String(layout.opacity ?? 0.18);
      el.style.fontSize = `${layout.fontSize || 48}px`;
      el.style.transform = `rotate(${layout.angle || -32}deg)`;
      el.style.pointerEvents = layout.id === state.selectedId ? "auto" : "none";
    } else if (layout.type === "signature" || layout.type === "image") {
      const image = document.createElement("img");
      image.src = layout.imageDataUrl;
      el.append(image);
    } else if (layout.type === "drawing") {
      renderAnnotationDrawing(layout, el);
    }
    if (textEditable) {
      for (const side of ["top", "right", "bottom", "left"]) {
        const edge = document.createElement("div");
        edge.className = `annEdge ${side}`;
        edge.contentEditable = "false";
        edge.title = "Drag to move";
        el.append(edge);
      }
    }
    // Text boxes also get side handles: their width sets where the text wraps.
    let resizeHandle = null;
    for (const dir of TEXT_BOX_TYPES.has(layout.type) ? ["nw", "ne", "sw", "se", "e", "w"] : ["nw", "ne", "sw", "se"]) {
      const handle = document.createElement("div");
      handle.className = `resize ${dir}`;
      handle.dataset.dir = dir;
      handle.contentEditable = "false";
      el.append(handle);
      if (dir === "se") resizeHandle = handle;
    }
    el.onclick = (event) => {
      event.stopPropagation();
      if (event.target?.classList?.contains("annEdge")) return;
      if (annotation.type === "formcheck" && (state.tool === "select" || state.tool === "formcheck")) {
        executeCommand({ type: "updateById", id: annotation.id, patch: { checked: !annotation.checked } });
        noteAnnotationsChanged();
        return;
      }
      // Already selected editable text: focus the body (outer .ann is not contentEditable).
      if (annotation.id === state.selectedId && isEditableTextAnnotation(annotation)) {
        focusAnnText(el, { placeCaretAtEnd: false });
        return;
      }
      selectAnnotation(annotation.id);
    };
    el.addEventListener("dblclick", (event) => {
      event.stopPropagation();
      if (!isEditableTextAnnotation(annotation)) return;
      selectAnnotation(annotation.id, { focus: true });
    });
    el.addEventListener("pointerdown", (event) => beginMoveOrResize(event, findAnnotation(annotation.id) || annotation, resizeHandle));
    desired.get(overlay).push(el);
    if (layout.id === state.selectedId && miniToolbarAllowed(annotation)) selectedMount = { overlay, annotation, layout };
    if (state.pendingFocusAnnId === annotation.id && annIsEditing(el)) {
      state.pendingFocusAnnId = null;
      const scrollTop = viewer?.scrollTop ?? 0;
      const scrollLeft = viewer?.scrollLeft ?? 0;
      const focusId = annotation.id;
      requestAnimationFrame(() => {
        // Another render may have replaced the node since; focus whichever one is mounted now.
        focusAnnText(annNode(focusId) || el, { placeCaretAtEnd: true });
        if (viewer) {
          viewer.scrollTop = scrollTop;
          viewer.scrollLeft = scrollLeft;
        }
      });
    }
  }
  for (const [overlay, els] of desired) {
    const wanted = new Set(els);
    // Everything else goes (old nodes, the previous mini-toolbar, stray previews).
    for (const child of [...overlay.children]) if (!wanted.has(child)) child.remove();
    // Put nodes in annotation order, moving only the ones out of place (a moved node loses focus).
    let cursor = overlay.firstChild;
    for (const el of els) {
      if (el === cursor) cursor = cursor.nextSibling;
      else overlay.insertBefore(el, cursor);
    }
  }
  if (selectedMount) buildAnnMiniToolbar(selectedMount.overlay, selectedMount.annotation, selectedMount.layout);
  applyPointerMode({ pages });
  syncSelectionChrome();
}

/** What a rendered annotation node depends on; unchanged = the node can be kept. */
function annRenderSig(annotation, live) {
  const flags = `${state.zoom}|${annotation.id === state.selectedId ? 1 : 0}|${state.tool}|${live ? 1 : 0}`;
  const body = JSON.stringify(annotation, (key, value) => {
    if (key === "points" && Array.isArray(value)) {
      let sum = 0;
      for (const p of value) sum += p.x * 3 + p.y * 7 + (p.p || 0);
      return `${value.length}:${sum.toFixed(3)}`;
    }
    if ((key === "imageDataUrl" || key === "src") && typeof value === "string") return `${value.length}:${value.slice(-48)}`;
    // The box being typed in shows its own live text; re-rendering it would move the caret.
    if (live && key === "text") return undefined;
    return value;
  });
  return `${flags}|${body}`;
}

function beginMoveOrResize(event, annotation, resizeHandle, elOverride = null) {
  event.stopPropagation();
  if (event.pointerType === "mouse" && event.button !== 0) return;
  if (!shouldAcceptInkPointer(event)) return;
  if (event.pointerType === "pen") {
    cancelActiveInkGesture();
    notePenPointerDown(event.pointerId);
  }
  const el = elOverride || event.currentTarget;
  const handle = event.target?.closest?.(".resize");
  const resizing = Boolean(handle && el?.contains(handle)) || (Boolean(resizeHandle) && event.target === resizeHandle);
  const resizeDir = resizing ? handle?.dataset.dir || "se" : "";
  const onEdge = Boolean(event.target?.classList?.contains("annEdge"));

  if (
    state.tool !== "select" &&
    state.tool !== "signature" &&
    state.tool !== "image" &&
    state.tool !== "formtext" &&
    state.tool !== "formcheck" &&
    state.tool !== "sigfield" &&
    state.tool !== "sticker" &&
    state.tool !== "text" &&
    state.tool !== "note" &&
    state.tool !== "changetext"
  ) {
    return;
  }

  // Creation tools only manipulate matching annotation types (sticky tools stay active).
  if (
    (state.tool === "text" && annotation.type !== "text") ||
    (state.tool === "note" && annotation.type !== "note") ||
    (state.tool === "changetext" && annotation.type !== "changetext") ||
    (state.tool === "formtext" && annotation.type !== "formtext") ||
    (state.tool === "formcheck" && annotation.type !== "formcheck") ||
    (state.tool === "sigfield" && annotation.type !== "sigfield") ||
    (state.tool === "sticker" && annotation.type !== "sticker") ||
    (state.tool === "signature" && annotation.type !== "signature") ||
    (state.tool === "image" && annotation.type !== "image")
  ) {
    return;
  }

  const textEditTools = new Set(["select", "text", "note", "changetext", "formtext"]);
  // A text box that isn't selected yet: dragging moves it, a plain click selects it and puts
  // the caret in. Once it's being edited, presses inside go to the text and the edge grips
  // and handles move or resize it.
  let focusOnClick = false;
  if (!resizing && !onEdge && isEditableTextAnnotation(annotation) && textEditTools.has(state.tool)) {
    if (annotation.id !== state.selectedId) {
      focusOnClick = true;
    } else if (annIsEditing(el)) {
      // Outer shell / padding clicks must move focus into .annBody.
      const body = annTextBody(el);
      if (body && event.target !== body && !body.contains(event.target)) {
        focusAnnText(el, { placeCaretAtEnd: true });
      }
      return;
    }
  }

  // Let contentEditable receive caret/selection unless grabbing a handle or edge.
  if (!focusOnClick && !resizing && !onEdge && annIsEditing(el)) {
    if (annotation.id !== state.selectedId) selectAnnotation(annotation.id, { focus: true });
    else focusAnnText(el, { placeCaretAtEnd: false });
    return;
  }

  if (focusOnClick) event.preventDefault();
  else selectAnnotation(annotation.id);
  const startX = event.clientX;
  const startY = event.clientY;
  const start = JSON.parse(JSON.stringify(annotation));
  const pid = event.pointerId;
  let moved = false;
  let historyPushed = false;
  annotationDragActive = true;

  function applyLiveDom() {
    const node = pagesEl?.querySelector(`.ann[data-id="${CSS.escape(annotation.id)}"]`);
    if (!node) return;
    node.__annSig = ""; // styled by hand now; the next render must rebuild it
    const layout = annotationToLayout(annotation, state.zoom);
    node.style.left = `${layout.x}px`;
    node.style.top = `${layout.y}px`;
    node.style.width = `${layout.w}px`;
    node.style.height = `${layout.h}px`;
    if (annotation.type === "drawing") {
      node.querySelectorAll("canvas").forEach((c) => c.remove());
      renderAnnotationDrawing(layout, node);
    }
  }

  function move(eventMove) {
    if (eventMove.pointerId !== pid) return;
    if (!shouldAcceptInkPointer(eventMove, { activePointerId: pid })) return;
    if (eventMove.pointerType === "pen") notePenActivity();
    const z = Math.max(state.zoom, 0.01);
    const dx = (eventMove.clientX - startX) / z;
    const dy = (eventMove.clientY - startY) / z;
    if (!resizing && Math.abs(dx * z) <= 3 && Math.abs(dy * z) <= 3) return;
    if (Math.abs(dx * z) > 3 || Math.abs(dy * z) > 3) moved = true;
    if (!historyPushed) {
      if (focusOnClick) selectAnnotation(annotation.id);
      pushHistory();
      historyPushed = true;
      document.body.classList.add("ann-dragging");
    }
    if (resizing) {
      const size = pageBoundsPts(annotation.page);
      const box = resizedBox(start, resizeDir, dx, dy, {
        min: 20 / z,
        keepAspect: eventMove.shiftKey && !TEXT_BOX_TYPES.has(annotation.type),
        maxX: size?.width ?? Infinity,
        maxY: size?.height ?? Infinity,
      });
      Object.assign(annotation, box);
      if (annotation.type === "drawing" && Array.isArray(start.points) && start.w > 0 && start.h > 0) {
        const sx = box.w / start.w;
        const sy = box.h / start.h;
        annotation.points = start.points.map((p) =>
          mapInkPoint(p, (pt) => ({
            x: box.x + (pt.x - start.x) * sx,
            y: box.y + (pt.y - start.y) * sy,
          }))
        );
      }
    } else {
      // Pages clip their content, so a mark dragged past an edge would vanish; keep it on the page.
      const size = pageBoundsPts(annotation.page);
      const nx = Math.max(0, size ? Math.min(start.x + dx, size.width - start.w) : start.x + dx);
      const ny = Math.max(0, size ? Math.min(start.y + dy, size.height - start.h) : start.y + dy);
      annotation.x = nx;
      annotation.y = ny;
      if (annotation.type === "drawing" && Array.isArray(start.points)) {
        const ddx = nx - start.x;
        const ddy = ny - start.y;
        annotation.points = start.points.map((p) => mapInkPoint(p, (pt) => ({ x: pt.x + ddx, y: pt.y + ddy })));
      }
    }
    applyLiveDom();
  }

  function stop(eventUp) {
    if (eventUp && eventUp.pointerId !== pid) return;
    if (event.pointerType === "pen") notePenPointerUp(pid);
    annotationDragActive = false;
    document.body.classList.remove("ann-dragging");
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", stop);
    window.removeEventListener("pointercancel", stop);
    if (!moved && !resizing && annotation.type === "sticker" && (state.tool === "select" || state.tool === "sticker")) {
      if (!historyPushed) pushHistory();
      Object.assign(annotation, start);
      annotation.covered = !(start.covered !== false);
      historyPushed = true;
    }
    if (focusOnClick && !historyPushed) {
      selectAnnotation(annotation.id, { focus: true });
      return;
    }
    // A narrower text box wraps onto more lines: grow it so nothing is cut off.
    if (resizing && TEXT_BOX_TYPES.has(annotation.type)) {
      const node = annNode(annotation.id);
      const body = node && annTextBody(node);
      if (body) growAnnToFitText(node, body, annotation);
    }
    scheduleRenderAnnotations();
    if (historyPushed) noteAnnotationsChanged();
  }

  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", stop);
  window.addEventListener("pointercancel", stop);
}

function observePages() {
  if (observer) observer.disconnect();
  const shells = pagesEl?.querySelectorAll(".pageShell") || [];
  if (!viewer || !shells.length) {
    syncActiveThumb();
    return;
  }
  observer = new IntersectionObserver(() => {
    scheduleActiveThumbSync();
  }, { root: viewer, threshold: [0, 0.15, 0.35, 0.55, 0.75, 1] });
  shells.forEach((shell) => observer.observe(shell));
  if (!viewer.dataset.activeThumbScrollWired) {
    viewer.dataset.activeThumbScrollWired = "1";
    viewer.addEventListener("scroll", () => {
      scheduleActiveThumbSync();
      scheduleVisiblePageOcr();
    }, { passive: true });
  }
  syncActiveThumb();
}

let activeThumbSyncRaf = 0;
function scheduleActiveThumbSync() {
  if (activeThumbSyncRaf) return;
  activeThumbSyncRaf = requestAnimationFrame(() => {
    activeThumbSyncRaf = 0;
    syncActiveThumb();
  });
}

function syncActiveThumb() {
  const page = String(getVisiblePage());
  scheduleStatsPage(Number(page));
  const thumbs = thumbsEl?.querySelectorAll(".thumb") || [];
  thumbs.forEach((thumb) => {
    thumb.classList.toggle("active", thumb.dataset.page === page);
  });
}

const THUMB_SCALE = 0.35;
const THUMB_ACTION_ICONS = {
  rotate: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/></svg>',
  duplicate: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
  delete: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M6 6l1 14h10l1-14"/></svg>',
};

/** Thumbnail frame (handle, canvas, label, page actions) with an empty canvas of the given size. */
function createThumbShell(pageNumber, width, height) {
  const wrapper = document.createElement("div");
  wrapper.className = "thumb";
  wrapper.dataset.page = String(pageNumber);
  wrapper.dataset.display = String(pageNumber);
  wrapper.draggable = false;
  wrapper.title = "Click to jump · drag to reorder";
  const handle = document.createElement("span");
  handle.className = "thumb-handle";
  handle.title = "Drag to reorder";
  handle.setAttribute("aria-hidden", "true");
  handle.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><circle cx="9" cy="7" r="1.5"/><circle cx="15" cy="7" r="1.5"/><circle cx="9" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/><circle cx="9" cy="17" r="1.5"/><circle cx="15" cy="17" r="1.5"/></svg>';
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  const label = document.createElement("div");
  label.className = "thumbLabel";
  label.textContent = thumbDisplayLabel(pageNumber);
  label.title = `PDF page ${pageNumber}`;
  const actions = document.createElement("div");
  actions.className = "thumbActions";
  for (const [action, title] of [["rotate", "Rotate page"], ["duplicate", "Duplicate page"], ["delete", "Delete page"]]) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.thumbAction = action;
    btn.title = title;
    btn.setAttribute("aria-label", title);
    btn.innerHTML = THUMB_ACTION_ICONS[action];
    actions.append(btn);
  }
  wrapper.append(handle, canvas, label, actions);
  return wrapper;
}

/* ---------- Sidebar thumbnails ----------
 * One background builder owns #thumbs. It lays out a frame for every page at once (so the list
 * is complete and correct for the open document immediately), then paints frames in the
 * background starting near the page in view. A zoom, resize or page edit doesn't lose work:
 * the next run only paints frames that aren't painted yet. Painted thumbnails are kept as
 * bitmaps (LRU, 300) per document, so switching back to a file shows them at once. */
const THUMB_CACHE_LIMIT = 300;
const thumbBitmapCache = new Map();
/** Bumped by page edits so cached pixels from the old page order are never reused. */
const thumbPagesVersion = new Map();
const thumbBuild = { gen: 0, cacheHits: 0 };

function thumbCacheKey(page) {
  const doc = state.docId || state.pdfName || "doc";
  return `${doc}|${thumbPagesVersion.get(doc) || 0}|${state.rotation || 0}|${page}`;
}

function bumpThumbPagesVersion() {
  const doc = state.docId || state.pdfName || "doc";
  thumbPagesVersion.set(doc, (thumbPagesVersion.get(doc) || 0) + 1);
}

function takeCachedThumb(key) {
  const bmp = thumbBitmapCache.get(key);
  if (!bmp) return null;
  thumbBitmapCache.delete(key);
  thumbBitmapCache.set(key, bmp);
  return bmp;
}

function storeThumbBitmap(key, bmp) {
  const prior = thumbBitmapCache.get(key);
  if (prior && prior !== bmp) prior.close?.();
  thumbBitmapCache.delete(key);
  thumbBitmapCache.set(key, bmp);
  while (thumbBitmapCache.size > THUMB_CACHE_LIMIT) {
    const [oldKey, oldBmp] = thumbBitmapCache.entries().next().value;
    thumbBitmapCache.delete(oldKey);
    oldBmp?.close?.();
  }
}

function cacheThumbPixels(key, canvas) {
  if (typeof createImageBitmap !== "function") return;
  createImageBitmap(canvas)
    .then((bmp) => storeThumbBitmap(key, bmp))
    .catch(() => {});
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Run `fn` when the main thread is free (at most `timeout` ms from now). */
function whenIdle(fn, timeout = 250) {
  if (typeof requestIdleCallback === "function") requestIdleCallback(() => fn(), { timeout });
  else setTimeout(fn, 30);
}

const SNAPSHOT_MAX_PIXELS = 1_200_000;

/**
 * The pages in view, each flattened to one canvas (page pixels only; marks are drawn live on
 * top), so switching back to this document's tab shows them while the real pages render.
 */
function captureViewSnapshot() {
  if (!state.pdfDoc || !viewer || !pagesEl || isBoardMode()) return null;
  const pages = new Map();
  for (const { shell, rect: r } of shellsInView(viewerHost).list) {
    if (shell.dataset.stale === "1" || r.width < 2 || r.height < 2) continue;
    const sources = [...shell.querySelectorAll("canvas.pdfCanvas, .pdfTileLayer canvas")].filter(
      (c) => c.width > 1 && c.style.visibility !== "hidden" && c.dataset.stale !== "1",
    );
    if (!sources.length) continue;
    const fit = Math.min(window.devicePixelRatio || 1, Math.sqrt(SNAPSHOT_MAX_PIXELS / (r.width * r.height)));
    const out = document.createElement("canvas");
    out.width = Math.max(1, Math.round(r.width * fit));
    out.height = Math.max(1, Math.round(r.height * fit));
    const ctx = out.getContext("2d");
    if (!ctx) continue;
    for (const c of sources) {
      const cr = c.getBoundingClientRect();
      ctx.drawImage(c, (cr.left - r.left) * fit, (cr.top - r.top) * fit, cr.width * fit, cr.height * fit);
    }
    pages.set(Number(shell.dataset.page), out);
    if (pages.size >= 4) break;
  }
  return pages.size ? { pages, hash: state.contentHash || "", rotation: state.rotation || 0 } : null;
}

/** A page's tab-switch snapshot, handed out once (the real render replaces it). */
function takeSnapshotPage(pageNumber) {
  if (!openSnapshot || openSnapshot.doc !== state.pdfDoc) return null;
  const canvas = openSnapshot.pages.get(pageNumber) || null;
  openSnapshot.pages.delete(pageNumber);
  if (!openSnapshot.pages.size) openSnapshot = null;
  return canvas;
}

/**
 * Thumbnail pixels from the Pdfium worker, off the main thread, so building the sidebar (and the
 * blurry stand-ins shown while flinging) never janks scrolling. Background builds (`urgent`
 * false) let the pages on screen render first. Null: use pdf.js.
 */
async function renderThumbViaPdfium(pageNumber, live, urgent) {
  const be = viewerBackend;
  if (!isPdfiumPaintActive() || pageStructurePending || typeof be?.renderPageImage !== "function") return null;
  if (!urgent) {
    for (let waited = 0; waited < 1500 && be.isBusy?.(); waited += 30) {
      await pause(30);
      if (!live() || be !== viewerBackend) return null;
    }
  }
  let result = null;
  try {
    result = await be.renderPageImage({ page: pageNumber, scale: THUMB_SCALE });
  } catch {
    return null;
  }
  if (!result) return null;
  if (result.bitmap) return result.bitmap;
  if (!result.data) return null;
  const canvas = document.createElement("canvas");
  canvas.width = result.width;
  canvas.height = result.height;
  canvas.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(result.data), result.width, result.height), 0, 0);
  return canvas;
}

function drawIntoThumb(thumb, source) {
  const canvas = thumb.querySelector("canvas");
  if (!canvas) return;
  canvas.width = source.width;
  canvas.height = source.height;
  canvas.getContext("2d").drawImage(source, 0, 0);
  thumb.dataset.painted = "1";
}

/** Paint one frame from the cache or pdf.js. `live()` false = the sidebar moved on; drop it. */
async function paintThumb(thumb, doc, live = () => true, { urgent = false } = {}) {
  const pageNumber = Number(thumb?.dataset.page);
  if (!doc || !thumb?.isConnected || !(pageNumber >= 1 && pageNumber <= doc.numPages)) return;
  const key = thumbCacheKey(pageNumber);
  const hit = takeCachedThumb(key);
  if (hit) {
    thumbBuild.cacheHits += 1;
    drawIntoThumb(thumb, hit);
    return;
  }
  const viaPdfium = await renderThumbViaPdfium(pageNumber, live, urgent);
  if (viaPdfium) {
    const stillOurs = live() && Number(thumb.dataset.page) === pageNumber && thumb.isConnected && key === thumbCacheKey(pageNumber);
    if (!stillOurs) {
      viaPdfium.close?.();
      return;
    }
    drawIntoThumb(thumb, viaPdfium);
    if (typeof ImageBitmap !== "undefined" && viaPdfium instanceof ImageBitmap) storeThumbBitmap(key, viaPdfium);
    else cacheThumbPixels(key, viaPdfium);
    return;
  }
  if (!live() || Number(thumb.dataset.page) !== pageNumber) return;
  const page = await doc.getPage(pageNumber);
  if (!live() || Number(thumb.dataset.page) !== pageNumber) return;
  const viewport = page.getViewport({ scale: THUMB_SCALE, rotation: effectiveRotation(page, state.rotation) });
  const off = document.createElement("canvas");
  off.width = Math.max(1, Math.floor(viewport.width));
  off.height = Math.max(1, Math.floor(viewport.height));
  // The "print" intent: pdf.js paints display renders one chunk per animation frame, and
  // Chromium throttles frames to ~1/s while the window is hidden or minimized, so a sidebar
  // build would crawl. Print renders don't wait on frames, and thumbnails are tiny.
  const task = page.render({ canvasContext: off.getContext("2d"), viewport, intent: "print" });
  try {
    await task.promise;
  } catch (error) {
    if (error?.name === "RenderingCancelledException") return;
    throw error;
  }
  if (!live() || Number(thumb.dataset.page) !== pageNumber || !thumb.isConnected) return;
  drawIntoThumb(thumb, off);
  cacheThumbPixels(key, off);
}

/** Re-render one frame from the current document (rotated or restored page). */
function repaintThumb(thumb) {
  if (thumb) thumb.dataset.painted = "0";
  return paintThumb(thumb, state.pdfDoc);
}

function thumbFrameSize(page) {
  const s = state.basePageSizes[page - 1] || { width: 612, height: 792 };
  return [Math.max(1, Math.floor(s.width * THUMB_SCALE)), Math.max(1, Math.floor(s.height * THUMB_SCALE))];
}

function blankThumbFrame(page) {
  const [w, h] = thumbFrameSize(page);
  const thumb = createThumbShell(page, w, h);
  const canvas = thumb.querySelector("canvas");
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  thumb.dataset.painted = "0";
  return thumb;
}

/** A frame per page of the open document, in order (reusing frames already there). */
function layoutThumbFrames(n) {
  const rot = String(state.rotation || 0);
  if (thumbsEl.dataset.rotation !== rot) {
    for (const t of thumbsEl.querySelectorAll(".thumb")) t.dataset.painted = "0";
    thumbsEl.dataset.rotation = rot;
  }
  const existing = [...thumbsEl.querySelectorAll(".thumb")];
  if (existing.length === n && existing.every((t, i) => Number(t.dataset.page) === i + 1)) return existing;
  const byPage = new Map(existing.map((t) => [Number(t.dataset.page), t]));
  const frames = [];
  for (let p = 1; p <= n; p += 1) frames.push(byPage.get(p) || blankThumbFrame(p));
  thumbsEl.replaceChildren(...frames);
  return frames;
}

/** Start (or resume) painting the sidebar for the open document. Cheap when it's complete. */
function scheduleThumbnails() {
  if (!state.pdfDoc || !thumbsEl || isBoardMode() || pageStructurePending) return;
  const gen = ++thumbBuild.gen;
  void runThumbBuild(gen).catch((error) => {
    thumbBuild.lastError = String(error?.message || error);
    console.warn("[pdf-editor] thumbnails", error);
  });
}

function cancelThumbnails() {
  thumbBuild.gen += 1;
}

async function runThumbBuild(gen) {
  const doc = state.pdfDoc;
  const serial = viewerDocSerial;
  const live = () => gen === thumbBuild.gen && state.pdfDoc === doc && serial === viewerDocSerial && !pageStructurePending;
  const frames = layoutThumbFrames(doc.numPages);
  syncActiveThumb();
  const todo = frames.filter((t) => t.dataset.painted !== "1");
  if (!todo.length) return;
  // Pages around the one in view first, then the rest in order.
  const here = Number(getVisiblePage()) || 1;
  todo.sort((a, b) => {
    const da = Math.abs(Number(a.dataset.page) - here);
    const db = Math.abs(Number(b.dataset.page) - here);
    const near = (d) => (d <= 3 ? 0 : 1);
    return near(da) - near(db) || Number(a.dataset.page) - Number(b.dataset.page);
  });
  for (const thumb of todo) {
    await yieldToMain();
    if (!live()) return;
    if (thumb.dataset.painted === "1") continue;
    await paintThumb(thumb, doc, live);
  }
}

/* ---------- Page edits: on screen at once, rewritten in a worker, swapped in silently ----------
 * Move, delete, rotate, insert blank and duplicate are all page plans (core/pagePlan.js). The
 * screen (page shells, thumbnails, annotations, text, study deck) follows the plan immediately;
 * the bytes are rewritten in place in the save worker (edits made meanwhile are composed into one
 * rewrite); then the new document replaces `state.pdfDoc` without a reload. */
const pageEdits = {
  /** Plan not yet handed to the worker, relative to `state.pdfBytes`. */
  plan: null,
  /** Promise while a rewrite + swap is in flight. */
  running: null,
  /** State before the first queued edit, restored if the rewrite fails. */
  snapshot: null,
};
let pagePidSeq = 0;

/** Stable identity of a page shell across moves (undo maps pages back by it). */
function shellPid(shell) {
  if (!shell.dataset.pid) shell.dataset.pid = String(++pagePidSeq);
  return shell.dataset.pid;
}

/** Page count as shown — ahead of `state.pdfDoc` while an edit is being written. */
function displayPageCount() {
  return state.basePageSizes.length || state.pdfDoc?.numPages || 0;
}

function pageEditsIdle() {
  return pageEdits.running ? pageEdits.running.catch(() => {}) : Promise.resolve();
}

function resetPageEdits() {
  pageEdits.plan = null;
  pageEdits.snapshot = null;
  pageStructurePending = false;
}

function capturePageState() {
  const deck = studyStore.deck;
  return {
    bytes: state.pdfBytes,
    annotations: cloneAnnotations(state.annotations),
    history: state.history.slice(),
    redo: state.redoStack.slice(),
    pageTextCache: state.pageTextCache.map((t) => ({ ...t })),
    basePageSizes: state.basePageSizes.map((s) => ({ ...s })),
    outline: state.outline ? { ...state.outline, items: cloneOutline(state.outline.items) } : null,
    pids: [...(pagesEl?.querySelectorAll(".pageShell") || [])].map(shellPid),
    deck: deck
      ? { covered: [...(deck.covered || [])], pageCount: deck.pageCount, pages: deck.questions.map((q) => [q.id, q.sourcePage]) }
      : null,
  };
}

function restoreDeckPages(saved) {
  const deck = studyStore.deck;
  if (!deck || !saved) return;
  deck.covered = [...saved.covered];
  deck.pageCount = saved.pageCount;
  const byId = new Map(saved.pages);
  for (const q of deck.questions) if (byId.has(q.id)) q.sourcePage = byId.get(q.id);
  studyStore.markDirty();
}

function restoreOutlineSnapshot(saved) {
  if (!saved || saved.gen !== openGeneration) return;
  state.outline = saved;
  outlineEditor.render();
}

function rectsOf(elements, within) {
  const map = new Map();
  const box = within?.getBoundingClientRect();
  for (const el of elements) {
    const r = el.getBoundingClientRect();
    if (box && (r.bottom < box.top - 200 || r.top > box.bottom + 200)) continue;
    map.set(el, r);
  }
  return map;
}

const prefersReducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** FLIP: each element animates from where it was (`first`) to where it is now. */
function flipFrom(first, duration = 180) {
  if (!first?.size || prefersReducedMotion()) return;
  for (const [el, r0] of first) {
    if (!el.isConnected) continue;
    const r1 = el.getBoundingClientRect();
    const dx = r0.left - r1.left;
    const dy = r0.top - r1.top;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
    el.animate?.([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], {
      duration,
      easing: "cubic-bezier(.2,.8,.2,1)",
    });
  }
}

function relabelPageShell(shell, page) {
  shell.dataset.page = String(page);
  const label = shell.querySelector(".pageLabel");
  if (label) label.textContent = `Page ${page}`;
  shell.querySelector(".textLayer")?.setAttribute("data-page", String(page));
  shell.querySelector(".overlay")?.setAttribute("data-page", String(page));
}

function relabelThumb(thumb, page) {
  thumb.dataset.page = String(page);
  thumb.dataset.display = String(page);
  const label = thumb.querySelector(".thumbLabel");
  if (label) {
    label.textContent = thumbDisplayLabel(page);
    label.title = `PDF page ${page}`;
  }
}

/** Copy (optionally turned by `rotate` degrees) of a canvas's pixels. */
function copyCanvas(src, rotate = 0) {
  const quarter = ((rotate % 360) + 360) % 360;
  const out = document.createElement("canvas");
  const swap = quarter === 90 || quarter === 270;
  out.width = swap ? src.height : src.width;
  out.height = swap ? src.width : src.height;
  const ctx = out.getContext("2d");
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((quarter * Math.PI) / 180);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return out;
}

/** PDF-point size → layout size at scale 1 under the view rotation. */
function viewSizeOfPoints([w, h]) {
  const rot = ((Number(state.rotation) % 360) + 360) % 360;
  return rot === 90 || rot === 270 ? { width: h, height: w } : { width: w, height: h };
}

/**
 * Rearrange the page shells and thumbnails to match `plan` (existing nodes move with their
 * painted pixels; new pages get empty frames), renumber everything, and carry the per-page text.
 * `baseSizes` overrides the computed page sizes (undo restores the exact old layout).
 */
function applyPlanToScreen(plan, { baseSizes = null } = {}) {
  renderGate.bump();
  cancelThumbnails();
  bumpThumbPagesVersion();
  const shellsBefore = [...pagesEl.querySelectorAll(".pageShell")];
  const thumbsBefore = [...thumbsEl.querySelectorAll(".thumb")];
  const shellOf = new Map(shellsBefore.map((s) => [Number(s.dataset.page), s]));
  const thumbOf = new Map(thumbsBefore.map((t) => [Number(t.dataset.page), t]));
  const thumbCanvasOf = new Map(thumbsBefore.map((t) => [Number(t.dataset.page), t.querySelector("canvas")]));
  const sidebar = thumbsEl.closest("#sidebar") || thumbsEl;
  const firstThumbs = rectsOf(thumbsBefore, sidebar);
  const firstShells = rectsOf(shellsBefore, viewer);
  const anchor = shellOf.get(Number(getVisiblePage()));
  const anchorTop = anchor?.getBoundingClientRect().top ?? 0;
  const copies = copyFlags(plan);
  const textOf = new Map(state.pageTextCache.map((t) => [t.page, t]));
  const oldBase = state.basePageSizes;

  const nextBase = [];
  const nextText = [];
  const shells = [];
  const thumbs = [];
  const fresh = [];
  plan.forEach((e, i) => {
    const page = i + 1;
    let size = baseSizes?.[i] || (e.blank ? viewSizeOfPoints(e.blank) : oldBase[e.from - 1]) || { width: 612, height: 792 };
    const turn = ((Number(e.rotate) || 0) % 360 + 360) % 360;
    if (!baseSizes && (turn === 90 || turn === 270)) size = { width: size.height, height: size.width };
    nextBase.push({ page, width: size.width, height: size.height });

    let shell = e.from && !copies[i] ? shellOf.get(e.from) : null;
    let thumb = e.from && !copies[i] ? thumbOf.get(e.from) : null;
    if (shell) shellOf.delete(e.from);
    if (thumb) thumbOf.delete(e.from);
    const srcCanvas = e.from ? thumbCanvasOf.get(e.from) : null;
    if (!shell) {
      shell = createPageShell(page, 1, 1);
      wirePageOverlay(shell.querySelector(".overlay"), page);
      fresh.push({ shell, srcCanvas: turn ? null : srcCanvas });
    }
    if (!thumb) {
      const pixels = srcCanvas ? copyCanvas(srcCanvas, turn) : null;
      thumb = createThumbShell(page, pixels?.width || Math.round(size.width * THUMB_SCALE), pixels?.height || Math.round(size.height * THUMB_SCALE));
      const ctx = thumb.querySelector("canvas").getContext("2d");
      if (pixels) ctx.drawImage(pixels, 0, 0);
      else {
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, thumb.querySelector("canvas").width, thumb.querySelector("canvas").height);
      }
      // Copied pixels and blank pages are already right; a turned copy is redrawn sharp later.
      thumb.dataset.painted = e.blank || (pixels && !turn) ? "1" : "0";
    } else if (turn) {
      const canvas = thumb.querySelector("canvas");
      const turned = copyCanvas(canvas, turn);
      canvas.width = turned.width;
      canvas.height = turned.height;
      canvas.getContext("2d").drawImage(turned, 0, 0);
      thumb.dataset.painted = "0";
    }
    if (turn && !fresh.some((f) => f.shell === shell)) clearPageSlot(shell);
    relabelPageShell(shell, page);
    relabelThumb(thumb, page);
    shells.push(shell);
    thumbs.push(thumb);
    const text = e.from ? textOf.get(e.from) : null;
    nextText.push({ ...(text || { text: "", ocrText: "" }), page });
  });
  for (const s of shellOf.values()) s.remove();
  for (const t of thumbOf.values()) t.remove();
  pagesEl.append(...shells);
  thumbsEl.append(...thumbs);

  state.basePageSizes = nextBase;
  const sizes = sizesAtScale(nextBase, state.zoom);
  state.pageInfo = sizes.map((s) => ({ page: s.page, width: s.width, height: s.height }));
  shells.forEach((s, i) => resizePageShell(s, sizes[i].width, sizes[i].height));
  for (const { shell, srcCanvas } of fresh) {
    const info = state.pageInfo[Number(shell.dataset.page) - 1];
    if (srcCanvas && info) blitThumbToShell(shell, srcCanvas, info.width, info.height);
  }
  state.pageTextCache = nextText;

  // Keep the page you were looking at in place; everything else slides around it.
  if (anchor?.isConnected && viewer) viewer.scrollTop += anchor.getBoundingClientRect().top - anchorTop;
  flipFrom(firstThumbs);
  flipFrom(firstShells);
}

/** Annotations (and undo/redo), Doc Ops selection, study deck and Home text follow a plan. */
function remapPageState(plan) {
  const map = oldToNewMap(plan);
  const remapList = (list) =>
    (list || []).reduce((out, a) => {
      const p = map(a.page);
      if (p) out.push(p === a.page ? a : { ...a, page: p });
      return out;
    }, []);
  // Shared PDFs: reorder stable pageIds in Yjs; annotations keep their pageId (no wipe of peers).
  if (annotCollab) {
    annotCollabApplying = true;
    try {
      annotCollab.applyPagePlan(plan);
      state.annotations = annotCollab.listAnnotations().map(cleanAnnotation).filter(Boolean);
      state.history = [];
      state.redoStack = [];
    } finally {
      annotCollabApplying = false;
    }
  } else {
    state.annotations = remapList(state.annotations);
    state.history = state.history.map(remapList);
    state.redoStack = state.redoStack.map(remapList);
  }
  if (state.selectedId && !state.annotations.some((a) => a.id === state.selectedId)) state.selectedId = null;
  if (state.outline?.dirty && state.outline.gen === openGeneration) {
    state.outline = { ...state.outline, items: remapBookmarkPages(state.outline.items, map, state.basePageSizes.length) };
    outlineEditor.render();
  }

  const turns = new Map();
  plan.forEach((e, i) => {
    if (!e.from || !e.rotate) return;
    const list = turns.get(e.rotate) || [];
    list.push({ page: i + 1, from: e.from });
    turns.set(e.rotate, list);
  });
  for (const [delta, list] of turns) {
    const sizeByPage = new Map(list.map(({ page, from }) => [page, state.basePageSizes[from - 1]]).filter(([, s]) => s));
    rotateAnnotationsOnPages(list.map((x) => x.page), delta, sizeByPage);
  }
  if (annotCollab && turns.size) syncAnnotCollabLocal();

  const sel = [...docOpsSelected];
  docOpsSelected.clear();
  for (const i of sel) {
    const p = map(i + 1);
    if (p) docOpsSelected.add(p - 1);
  }
  docOpsOrder = [...Array(plan.length).keys()];
  docOpsAnchorSlot = null;

  if (remapDeckPages(studyStore.deck, map, plan.length)) studyStore.markDirty();
  remapDeckPages(state.embeddedStudyDeck, map, plan.length);
  const loc = currentHomeLocation();
  if (loc) forgetDocumentText(loc.root.id, loc.rel).catch(() => {});
}

function beginPageStructureChange() {
  if (pageStructurePending) return;
  pageStructurePending = true;
  destroyPageVirtualizer();
  viewerBackend?.pause?.();
}

function startPageEditDrain() {
  const running = drainPageEdits();
  pageEdits.running = running;
  void running.then(
    (changed) => {
      if (pageEdits.running !== running) return;
      pageEdits.running = null;
      if (changed) void splitView?.reloadIfSource(docTabs.activeId);
    },
    () => {
      if (pageEdits.running === running) pageEdits.running = null;
    },
  );
}

/**
 * Apply one page edit. `build(numPages)` returns the plan for the pages as currently shown.
 * `undoLabel` shows "<label> · Undo" (the edit waits for earlier rewrites so Undo has exact bytes).
 */
async function applyPageEdit(build, { undoLabel = "", done = "" } = {}) {
  if (!state.pdfDoc || !state.pdfBytes || isBoardMode()) {
    status("Open a PDF first.");
    return false;
  }
  let undoSnap = null;
  if (undoLabel) {
    await pageEditsIdle();
    if (!state.pdfDoc) return false;
    undoSnap = capturePageState();
  }
  const n = displayPageCount();
  const plan = build(n);
  if (!plan || isIdentityPlan(plan, n)) return false;
  if (!plan.length) {
    status("Can't delete every page — keep at least one.");
    return false;
  }
  noteOcrCarry(plan);
  if (!pageEdits.running && !pageEdits.plan) pageEdits.snapshot = undoSnap || capturePageState();
  beginPageStructureChange();
  remapPageState(plan);
  applyPlanToScreen(plan);
  state.dirty = true;
  renderAnnotations();
  syncActiveThumb();
  refreshDocOpsIfOpen();
  pageEdits.plan = pageEdits.plan ? composePlans(pageEdits.plan, plan) : plan;
  if (!pageEdits.running) startPageEditDrain();
  if (undoSnap) showUndoToast(undoLabel, () => restorePageState(undoSnap));
  else if (done) status(done);
  return true;
}

function refreshDocOpsIfOpen() {
  if (isPanelModalOpen("docOpsModal")) initDocOpsPanel();
}

/** Rewrite queued plans, then swap the result in; edits made during a swap go round again. */
async function drainPageEdits() {
  const gen = openGeneration;
  try {
    do {
      while (pageEdits.plan) {
        const plan = pageEdits.plan;
        pageEdits.plan = null;
        const out = await rewritePages(state.pdfBytes, plan);
        if (gen !== openGeneration) return;
        state.pdfBytes = out.byteOffset === 0 && out.byteLength === out.buffer.byteLength ? out.buffer : out.slice().buffer;
      }
      await swapInPageBytes(gen);
      if (gen !== openGeneration) return;
    } while (pageEdits.plan);
    return true;
  } catch (error) {
    if (gen !== openGeneration) return;
    await revertPageEdits(error);
    return false;
  }
}

/**
 * New bytes for the open document → new pdf.js document (+ Pdfium reopen), no reload, no flash.
 * Stops early (leaving the screen alone) if another page edit was queued meanwhile.
 */
async function swapInPageBytes(gen) {
  const superseded = () => gen !== openGeneration || Boolean(pageEdits.plan);
  const u8 = new Uint8Array(state.pdfBytes);
  const password = state.pdfPassword || undefined;
  const doc = await pdfjsLib.getDocument({ data: u8.slice(), password, worker: sharedPdfjsWorker() }).promise;
  if (gen !== openGeneration) {
    doc.destroy?.().catch?.(() => {});
    return;
  }
  const prev = state.pdfDoc;
  state.pdfDoc = doc;
  if (prev && prev !== doc) setTimeout(() => prev.destroy?.().catch?.(() => {}), 3000);
  if (pdfiumSessionOk && viewerBackend?.reopen) {
    try {
      await viewerBackend.reopen({ data: u8, password });
    } catch (error) {
      console.warn("[pdf-editor] Pdfium reopen failed — reopening backend", error);
      await tryOpenPdfiumBackend(u8, password);
    }
  }
  if (superseded()) return;
  let measured = isPdfiumPaintActive() ? viewerBackend.getBasePageSizes?.() : null;
  if (!Array.isArray(measured) || measured.length !== doc.numPages) {
    measured = await measureBasePageSizes(doc, state.rotation, { isLatest: () => !superseded(), yieldFn: yieldToMain });
  }
  if (superseded()) return;
  if (measured?.length === doc.numPages) state.basePageSizes = measured;
  pageEdits.snapshot = null;
  pageStructurePending = false;
  await renderPages({ inPlace: true, skipThumbs: true, scroll: "none" });
  if (superseded()) return;
  scheduleThumbnails();
  await buildOutline();
  if (searchInput?.value.trim() && resultsEl?.childElementCount) searchPdf();
  await persistSession({ bytes: true }).catch(() => {});
  noteDocumentEdited();
  void flushDocumentSave();
}

async function revertPageEdits(error) {
  const snap = pageEdits.snapshot;
  resetPageEdits();
  if (snap) {
    state.annotations = snap.annotations;
    state.history = snap.history;
    state.redoStack = snap.redo;
    restoreDeckPages(snap.deck);
    restoreOutlineSnapshot(snap.outline);
    state.pdfBytes = snap.bytes;
    try {
      await loadPdf(snap.bytes, state.pdfPassword);
      state.pageTextCache = snap.pageTextCache;
    } catch {
      /* the error below is what the user needs to see */
    }
    scheduleRenderAnnotations();
  } else if (state.pdfBytes) {
    await loadPdf(state.pdfBytes, state.pdfPassword).catch(() => {});
    scheduleRenderAnnotations();
  }
  handleError(error, "Couldn't change the pages — they were put back.");
}

/** Undo for a page edit: the exact bytes, annotations and page layout from before it. */
async function restorePageState(snap) {
  await pageEditsIdle();
  if (!state.pdfDoc || !snap?.bytes) return;
  const pageOfPid = new Map([...pagesEl.querySelectorAll(".pageShell")].map((s) => [shellPid(s), Number(s.dataset.page)]));
  const plan = snap.pids.map((pid) => (pageOfPid.has(pid) ? { from: pageOfPid.get(pid) } : { blank: [1, 1] }));
  const turnedBefore = new Map(
    [...thumbsEl.querySelectorAll(".thumb")].map((t) => {
      const c = t.querySelector("canvas");
      return [Number(t.dataset.page), c ? c.width > c.height : null];
    }),
  );
  beginPageStructureChange();
  applyPlanToScreen(plan, { baseSizes: snap.basePageSizes });
  // Pages that come back (or turn back) have the wrong pixels; repaint them from the restored document.
  const thumbs = [...thumbsEl.querySelectorAll(".thumb")];
  plan.forEach((e, i) => {
    const size = snap.basePageSizes[i];
    const wide = size ? size.width > size.height : null;
    if (e.blank || (wide !== null && turnedBefore.get(e.from) !== null && turnedBefore.get(e.from) !== wide)) {
      if (thumbs[i]) thumbs[i].dataset.painted = "0";
      const shell = pagesEl.querySelector(`.pageShell[data-page="${i + 1}"]`);
      if (shell && !e.blank) clearPageSlot(shell);
    }
  });
  state.annotations = snap.annotations;
  state.history = snap.history;
  state.redoStack = snap.redo;
  state.pageTextCache = snap.pageTextCache;
  restoreDeckPages(snap.deck);
  restoreOutlineSnapshot(snap.outline);
  docOpsSelected.clear();
  docOpsOrder = [...Array(plan.length).keys()];
  state.pdfBytes = snap.bytes;
  state.dirty = true;
  renderAnnotations();
  syncActiveThumb();
  refreshDocOpsIfOpen();
  const loc = currentHomeLocation();
  if (loc) forgetDocumentText(loc.root.id, loc.rel).catch(() => {});
  pageEdits.plan = null;
  pageEdits.snapshot = null;
  startPageEditDrain();
  status("Page change undone.");
}

function movePageTo(fromPage, toPage) {
  return applyPageEdit((n) => planMovePage(n, fromPage, toPage), { done: `Moved page ${fromPage} to ${toPage}.` });
}

function deletePageAt(page) {
  if (displayPageCount() <= 1) {
    status("Can't delete the only page.");
    return Promise.resolve(false);
  }
  return applyPageEdit((n) => planDelete(n, [page]), { undoLabel: `Page ${page} deleted` });
}

function rotatePageAt(page, delta = 90) {
  return applyPageEdit((n) => planRotate(n, [page], delta), { done: `Rotated page ${page}.` });
}

function duplicatePageAt(page) {
  return applyPageEdit((n) => planDuplicate(n, [page]), { done: `Duplicated page ${page}.` });
}

/** Click = jump to page; drag past threshold = reorder. */
function wireSidebarThumbReorder() {
  if (!thumbsEl || thumbsEl.dataset.dndWired === "1") return;
  thumbsEl.dataset.dndWired = "1";

  const DRAG_THRESHOLD_PX = 10;
  let session = null;
  /** After a drag/reorder, suppress the synthetic click that follows pointerup. */
  let suppressClickJump = false;

  thumbsEl.addEventListener("click", (e) => {
    const actionBtn = e.target.closest?.("[data-thumb-action]");
    if (actionBtn) {
      e.preventDefault();
      e.stopPropagation();
      suppressClickJump = false;
      const page = Number(actionBtn.closest(".thumb")?.dataset.page);
      if (!(page >= 1) || !state.pdfDoc) return;
      const action = actionBtn.dataset.thumbAction;
      if (action === "delete") void deletePageAt(page);
      else if (action === "rotate") void rotatePageAt(page, 90);
      else if (action === "duplicate") void duplicatePageAt(page);
      return;
    }
    if (suppressClickJump) {
      suppressClickJump = false;
      return;
    }
    const thumb = e.target.closest?.(".thumb");
    if (!thumb || !thumbsEl.contains(thumb) || !state.pdfDoc) return;
    const page = Number(thumb.dataset.page);
    if (!Number.isFinite(page) || page < 1) return;
    e.preventDefault();
    scrollToPage(page);
  });

  /** Thumbnails other than the one being dragged, in DOM order (the gap is the dragged one). */
  const others = () => [...thumbsEl.querySelectorAll(".thumb")].filter((t) => t !== session?.thumb);

  const lift = (e) => {
    const s = session;
    s.lifted = true;
    suppressClickJump = true;
    clearTimeout(s.pressTimer);
    try {
      s.thumb.setPointerCapture(s.pointerId);
    } catch {
      /* ignore */
    }
    const r = s.thumb.getBoundingClientRect();
    s.offsetX = s.startX - r.left;
    s.offsetY = s.startY - r.top;
    const ghost = s.thumb.cloneNode(true);
    const srcCanvas = s.thumb.querySelector("canvas");
    const ghostCanvas = ghost.querySelector("canvas");
    if (srcCanvas && ghostCanvas) ghostCanvas.getContext("2d").drawImage(srcCanvas, 0, 0);
    ghost.classList.add("thumbGhost");
    ghost.classList.remove("active");
    ghost.style.width = `${r.width}px`;
    ghost.style.height = `${r.height}px`;
    ghost.style.left = `${r.left}px`;
    ghost.style.top = `${r.top}px`;
    document.body.append(ghost);
    requestAnimationFrame(() => ghost.classList.add("lifted"));
    s.ghost = ghost;
    s.origin = r;
    s.originNext = s.thumb.nextElementSibling;
    s.thumb.classList.add("thumbGap");
    document.body.classList.add("thumb-dragging");
    track(e.clientX, e.clientY);
  };

  /** Viewport y of a thumbnail's middle from layout alone (neighbours may be mid-FLIP). */
  const layoutMid = (el, box) => {
    const rel = el.offsetParent === thumbsEl ? el.offsetTop + thumbsEl.clientTop : el.offsetTop - thumbsEl.offsetTop;
    return box.top + rel - thumbsEl.scrollTop + el.offsetHeight / 2;
  };

  const placeGap = () => {
    const s = session;
    const list = others();
    const box = thumbsEl.getBoundingClientRect();
    let index = list.length;
    for (let i = 0; i < list.length; i += 1) {
      if (s.y < layoutMid(list[i], box)) {
        index = i;
        break;
      }
    }
    const before = list[index] || null;
    if (s.thumb.nextElementSibling === before && (before || s.thumb === thumbsEl.lastElementChild)) return;
    const first = rectsOf(list, thumbsEl);
    thumbsEl.insertBefore(s.thumb, before);
    flipFrom(first);
  };

  const autoScroll = () => {
    const s = session;
    if (!s?.lifted) return;
    const box = thumbsEl.getBoundingClientRect();
    const EDGE = 48;
    let speed = 0;
    if (s.y < box.top + EDGE) speed = -((box.top + EDGE - s.y) / EDGE) * 18;
    else if (s.y > box.bottom - EDGE) speed = ((s.y - (box.bottom - EDGE)) / EDGE) * 18;
    if (speed) {
      thumbsEl.scrollTop += Math.max(-24, Math.min(24, speed));
      placeGap();
    }
    s.scrollRaf = requestAnimationFrame(autoScroll);
  };

  const track = (x, y) => {
    const s = session;
    s.x = x;
    s.y = y;
    if (s.moveRaf) return;
    s.moveRaf = requestAnimationFrame(() => {
      if (!session?.lifted) return;
      session.moveRaf = 0;
      session.ghost.style.translate = `${session.x - session.offsetX - session.origin.left}px ${session.y - session.offsetY - session.origin.top}px`;
      placeGap();
    });
    if (!s.scrollRaf) s.scrollRaf = requestAnimationFrame(autoScroll);
  };

  /** Slide the lifted copy into `target`'s box, then drop it. */
  const settleGhost = (ghost, target) => {
    if (!ghost) return;
    const r = target?.getBoundingClientRect?.();
    if (!r || prefersReducedMotion()) {
      ghost.remove();
      return;
    }
    ghost.classList.remove("lifted");
    ghost.classList.add("settling");
    ghost.style.translate = `${r.left - parseFloat(ghost.style.left)}px ${r.top - parseFloat(ghost.style.top)}px`;
    setTimeout(() => ghost.remove(), 190);
  };

  const endSession = ({ cancelled = false } = {}) => {
    const s = session;
    if (!s) return;
    session = null;
    clearTimeout(s.pressTimer);
    cancelAnimationFrame(s.moveRaf);
    cancelAnimationFrame(s.scrollRaf);
    try {
      s.thumb.releasePointerCapture?.(s.pointerId);
    } catch {
      /* ignore */
    }
    document.body.classList.remove("thumb-dragging");
    if (!s.lifted) return;
    suppressClickJump = true;
    if (cancelled && s.originNext !== s.thumb.nextElementSibling) {
      const first = rectsOf([...thumbsEl.querySelectorAll(".thumb")], thumbsEl);
      thumbsEl.insertBefore(s.thumb, s.originNext && s.originNext.isConnected ? s.originNext : null);
      flipFrom(first);
    }
    const toPage = [...thumbsEl.querySelectorAll(".thumb")].indexOf(s.thumb) + 1;
    settleGhost(s.ghost, s.thumb);
    setTimeout(() => s.thumb.classList.remove("thumbGap"), prefersReducedMotion() ? 0 : 180);
    if (!cancelled && toPage >= 1 && toPage !== s.fromPage) void movePageTo(s.fromPage, toPage);
  };

  thumbsEl.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || session) return;
    if (e.target.closest?.("[data-thumb-action]")) return;
    const thumb = e.target.closest?.(".thumb");
    if (!thumb || !thumbsEl.contains(thumb) || !state.pdfDoc) return;
    session = {
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      thumb,
      fromPage: Number(thumb.dataset.page),
      startX: e.clientX,
      startY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      lifted: false,
      pressTimer: 0,
      moveRaf: 0,
      scrollRaf: 0,
    };
    if (e.pointerType === "touch") {
      // Touch: a still long-press picks the page up; moving first is a scroll.
      session.pressTimer = setTimeout(() => {
        if (session && !session.lifted) {
          navigator.vibrate?.(10);
          lift(e);
        }
      }, 250);
    }
  });

  thumbsEl.addEventListener("pointermove", (e) => {
    if (!session || e.pointerId !== session.pointerId) return;
    if (session.lifted) {
      e.preventDefault();
      track(e.clientX, e.clientY);
      return;
    }
    const dx = e.clientX - session.startX;
    const dy = e.clientY - session.startY;
    if (dx * dx + dy * dy < DRAG_THRESHOLD_PX * DRAG_THRESHOLD_PX) return;
    if (session.pointerType === "touch") {
      endSession({ cancelled: true });
      return;
    }
    e.preventDefault();
    lift(e);
  });

  thumbsEl.addEventListener("pointerup", (e) => {
    if (!session || e.pointerId !== session.pointerId) return;
    endSession();
  });

  thumbsEl.addEventListener("pointercancel", () => endSession({ cancelled: true }));

  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape" && session?.lifted) {
        e.preventDefault();
        e.stopPropagation();
        endSession({ cancelled: true });
      }
    },
    true,
  );

  // A lifted page follows touch moves; without this the sidebar would scroll instead.
  thumbsEl.addEventListener(
    "touchmove",
    (e) => {
      if (session?.lifted) e.preventDefault();
    },
    { passive: false },
  );
}

/**
 * Layout all page placeholders (correct scroll height), then virtualize
 * canvas paints for pages near the viewport (buffer from perf budgets, typically ±2).
 */
function renderPages(opts = {}) {
  if (!state.pdfDoc) return Promise.resolve();
  cancelActivePageRender();
  renderGate.bump();
  return runPageRender(async (_id, isLatest) => {
    if (!isLatest() || !state.pdfDoc) return;
    const token = renderGate.bump();
    cancelActivePageRender();
    beginLayoutSyncSuppress();
    try {
      const skipThumbs = Boolean(opts.skipThumbs);
      const existingShells = [...(pagesEl?.querySelectorAll(".pageShell") || [])];
      const canInPlace =
        Boolean(opts.inPlace) &&
        existingShells.length === state.pdfDoc.numPages &&
        existingShells.every((shell, i) => Number(shell.dataset.page) === i + 1 && !shell.dataset.stale) &&
        state.basePageSizes.length === state.pdfDoc.numPages;

      await renderPagesVirtualized({
        token,
        isLatest,
        skipThumbs,
        deferThumbs: Boolean(opts.deferThumbs) && !skipThumbs,
        scroll: opts.scroll,
        centerScroll: Boolean(opts.centerScroll),
        inPlace: canInPlace,
        shells: existingShells,
      });
    } finally {
      endLayoutSyncSuppress();
      if (viewerLayoutSyncQueued) scheduleViewerLayoutSync();
    }
  });
}

async function renderPagesVirtualized({
  token,
  isLatest,
  skipThumbs,
  deferThumbs,
  scroll,
  centerScroll,
  inPlace,
  shells,
}) {
  if (!isLatest() || !state.pdfDoc) return;
  const prevScroll = viewer
    ? {
        top: viewer.scrollTop,
        left: viewer.scrollLeft,
        height: viewer.scrollHeight,
        width: viewer.scrollWidth,
        clientHeight: viewer.clientHeight,
        clientWidth: viewer.clientWidth,
      }
    : null;

  const needBase =
    !inPlace ||
    state.basePageSizes.length !== state.pdfDoc.numPages ||
    state.basePageSizes.some((s, i) => s.page !== i + 1);

  if (needBase) {
    let measured = null;
    if (isPdfiumPaintActive() && typeof viewerBackend.getBasePageSizes === "function") {
      const fromPdfium = viewerBackend.getBasePageSizes();
      if (Array.isArray(fromPdfium) && fromPdfium.length === state.pdfDoc.numPages) {
        measured = fromPdfium;
      }
    }
    if (!measured) {
      measured = await measureBasePageSizes(state.pdfDoc, state.rotation, {
        isLatest: () => isLatest() && renderGate.isCurrent(token),
        yieldFn: yieldToMain,
      });
    }
    if (!measured || !isLatest() || !renderGate.isCurrent(token)) return;
    state.basePageSizes = measured;
  }

  if (!isLatest() || !renderGate.isCurrent(token)) return;

  const sizes = sizesAtScale(state.basePageSizes, state.zoom);
  state.pageInfo = sizes.map((s) => ({ page: s.page, width: s.width, height: s.height }));

  // Drop live zoom transform before applying real layout sizes.
  pagesEl.style.transform = "";
  pagesEl.style.transformOrigin = "";
  pagesEl.style.marginRight = "";
  pagesEl.style.marginBottom = "";
  pagesEl.style.marginLeft = "";
  pagesEl.style.marginTop = "";
  pagesEl.classList.remove("zoom-live");

  const nextShells = applyPagePlaceholders({
    pagesEl,
    sizes,
    twoPage: state.twoPage,
    existingShells: inPlace ? shells : null,
    onOverlay: wirePageOverlay,
  });

  // Full rebuild starts blank; in-place zoom keeps the last paint until two-pass swaps.
  if (!inPlace) {
    for (const shell of nextShells) clearPageSlot(shell);
  }

  if (!isLatest() || !renderGate.isCurrent(token)) return;

  applyRenderScroll({ scroll, centerScroll }, prevScroll);

  // Zoom/scroll: bump Pdfium tile gens and sync scale after scroll is applied.
  syncPdfiumViewTransform();

  const virt = ensurePageVirtualizer();
  virt.refresh({ immediate: true, preservePaint: Boolean(inPlace) });

  observePages();
  renderAnnotations();
  applyPointerMode();

  // The sidebar has its own resumable builder; it never blocks or is lost to a page re-render.
  if (!skipThumbs) {
    if (deferThumbs) setTimeout(scheduleThumbnails, 120);
    else scheduleThumbnails();
  }
}

function applyRenderScroll(opts, prevScroll) {
  if (!viewer) return;
  if (openLandingPage) {
    const shell = pagesEl?.querySelector(`.pageShell[data-page="${openLandingPage}"]:not([data-stale])`);
    openLandingPage = 0;
    if (shell) {
      viewer.scrollTop = computeShellScrollTop(viewer, shell);
      // Keeps the scroll above (it only resets a viewer still near the top).
      if (opts.centerScroll) centerViewerOnOpen();
      return;
    }
  }
  if (opts.centerScroll) {
    centerViewerOnOpen();
    return;
  }
  if (opts.scroll === "none") return;
  if (opts.scroll && typeof opts.scroll === "object") {
    viewer.scrollLeft = Number(opts.scroll.left) || 0;
    viewer.scrollTop = Number(opts.scroll.top) || 0;
    return;
  }
  if (opts.scroll === "center") {
    if (prevScroll) {
      viewer.scrollTop = computePreservedScrollTop(
        prevScroll.top,
        prevScroll.height,
        prevScroll.clientHeight,
        viewer.scrollHeight,
        viewer.clientHeight,
      );
    }
    centerViewerHorizontally({ reason: "zoom" });
    return;
  }
  if (prevScroll) {
    viewer.scrollTop = computePreservedScrollTop(
      prevScroll.top,
      prevScroll.height,
      prevScroll.clientHeight,
      viewer.scrollHeight,
      viewer.clientHeight,
    );
    // Preserve horizontal pan across re-renders (do not force recenter).
    if (Number.isFinite(prevScroll.left)) {
      const maxLeft = Math.max(0, viewer.scrollWidth - viewer.clientWidth);
      viewer.scrollLeft = Math.max(0, Math.min(maxLeft, Number(prevScroll.left) || 0));
    }
  }
}

function addTextAt(page, x, y) {
  const z = Math.max(state.zoom, 0.01);
  const id = uid();
  executeCommand({
    type: "add",
    annotation: {
      id,
      type: "text",
      page,
      x,
      y,
      w: 190 / z,
      h: 36 / z,
      text: "",
      color: toolColor("text"),
      fontSize: layoutToPage(Number(inkSizeByRole.text) || 16, z),
      ...textStyleDefaults,
    },
  });
  state.pendingFocusAnnId = id;
  selectAnnotation(id, { focus: true });
}

function addNoteAt(page, x, y) {
  const z = Math.max(state.zoom, 0.01);
  const id = uid();
  executeCommand({
    type: "add",
    annotation: {
      id,
      type: "note",
      page,
      x,
      y,
      w: 190 / z,
      h: 110 / z,
      text: "",
      color: "#111827",
      fontSize: layoutToPage(14, z),
      ...textStyleDefaults,
    },
  });
  state.pendingFocusAnnId = id;
  selectAnnotation(id, { focus: true });
}

function addSignatureAt(page, x, y) {
  if (!state.savedSignature) {
    openSignatureModal();
    return;
  }
  const z = Math.max(state.zoom, 0.01);
  executeCommand({
    type: "add",
    annotation: {
      id: uid(),
      type: "signature",
      page,
      x,
      y,
      w: 190 / z,
      h: 72 / z,
      imageDataUrl: state.savedSignature,
    },
  });
}

function addImageAt(page, x, y, size = null) {
  if (!state.savedImage) {
    $("imageFileInput")?.click();
    status("Pick an image first, then click the PDF to place it.");
    return;
  }
  const z = Math.max(state.zoom, 0.01);
  const w = Math.max(24, Number(size?.w) || 180) / z;
  const h = Math.max(24, Number(size?.h) || 140) / z;
  const id = uid();
  executeCommand({
    type: "add",
    annotation: { id, type: "image", page, x, y, w, h, imageDataUrl: state.savedImage },
  });
  selectAnnotation(id);
  status("Image placed. Drag to move, or drag the corner dot to resize.");
  return id;
}

let overlayDownHitAnn = false;
let docOpening = false;
let docOpeningGen = 0;

function handleOverlayClick(event, page, overlay) {
  if (docOpening) return;
  // The press selected a drawing by its stroke; this click must not deselect it again.
  if (overlayDownHitAnn) {
    overlayDownHitAnn = false;
    return;
  }
  if (event.target !== overlay) return;
  const point = pagePointFromEvent(event, overlay);
  // With a box selected, a click on empty page only deselects; the next click creates.
  if ((state.tool === "text" || state.tool === "note") && state.selectedId) {
    selectAnnotation(null);
    return;
  }
  if (state.tool === "text") addTextAt(page, point.x, point.y);
  else if (state.tool === "note") addNoteAt(page, point.x, point.y);
  else if (state.tool === "signature") addSignatureAt(page, point.x, point.y);
  else if (state.tool === "image") addImageAt(page, point.x, point.y);
  else if (state.tool === "select") selectAnnotation(null);
}

function drawingBounds(drawing) {
  const xs = drawing.points.map((p) => p.x);
  const ys = drawing.points.map((p) => p.y);
  const stroke = maxPointStroke(drawing.points, drawing.stroke || 3);
  return {
    x: Math.min(...xs) - stroke - 2,
    y: Math.min(...ys) - stroke - 2,
    w: Math.max(10, Math.max(...xs) - Math.min(...xs) + stroke * 2 + 4),
    h: Math.max(10, Math.max(...ys) - Math.min(...ys) + stroke * 2 + 4),
  };
}

function addHighlightsFromSelection() {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return false;
  const range = selection.getRangeAt(0);
  const rects = [...range.getClientRects()].filter((r) => r.width > 2 && r.height > 2);
  if (!rects.length) return false;
  const z = Math.max(state.zoom, 0.01);
  const kind = currentMarkup();
  const style =
    kind === "highlight"
      ? { color: toolColor("highlight"), opacity: 0.35 }
      : { markup: kind, color: toolColor("markup") || DEFAULT_MARKUP_COLOR, opacity: 1 };
  const additions = [];
  for (const rect of rects) {
    const shell = document.elementFromPoint(rect.left + 1, rect.top + 1)?.closest(".pageShell");
    if (!shell) continue;
    const page = Number(shell.dataset.page);
    const shellRect = shell.getBoundingClientRect();
    additions.push(
      cleanAnnotation({
        id: uid(),
        type: "highlight",
        page,
        x: (rect.left - shellRect.left) / z,
        y: (rect.top - shellRect.top) / z,
        w: rect.width / z,
        h: rect.height / z,
        ...style,
      }),
    );
  }
  const created = additions.filter(Boolean).length;
  if (!created) return false;
  pushHistory();
  for (const ann of additions) {
    if (ann) state.annotations.push(ann);
  }
  sanitizeAllAnnotations();
  scheduleRenderAnnotations();
  selection.removeAllRanges();
  noteAnnotationsChanged();
  return true;
}

function collectSelectionPageBoxes() {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const selectedText = selection.toString();
  const range = selection.getRangeAt(0);
  const rects = [...range.getClientRects()].filter((r) => r.width > 2 && r.height > 2);
  if (!rects.length) return null;
  const z = Math.max(state.zoom, 0.01);
  const byPage = new Map();
  for (const rect of rects) {
    const shell = document.elementFromPoint(rect.left + 1, rect.top + 1)?.closest(".pageShell");
    if (!shell) continue;
    const page = Number(shell.dataset.page);
    const shellRect = shell.getBoundingClientRect();
    const box = {
      x: (rect.left - shellRect.left) / z,
      y: (rect.top - shellRect.top) / z,
      w: rect.width / z,
      h: rect.height / z,
    };
    if (!byPage.has(page)) byPage.set(page, []);
    byPage.get(page).push(box);
  }
  if (!byPage.size) return null;
  return { selectedText, byPage, selection };
}

function unionBoxes(boxes) {
  const minX = Math.min(...boxes.map((b) => b.x));
  const minY = Math.min(...boxes.map((b) => b.y));
  const maxX = Math.max(...boxes.map((b) => b.x + b.w));
  const maxY = Math.max(...boxes.map((b) => b.y + b.h));
  return { x: minX, y: minY, w: Math.max(8, maxX - minX), h: Math.max(8, maxY - minY) };
}

function addChangeTextFromSelection() {
  const packed = collectSelectionPageBoxes();
  if (!packed) return false;
  const { selectedText, byPage, selection } = packed;
  const additions = [];
  let firstId = null;
  let pageIndex = 0;
  for (const [page, boxes] of byPage.entries()) {
    const union = unionBoxes(boxes);
    const avgH = boxes.reduce((s, b) => s + b.h, 0) / boxes.length;
    const id = uid();
    if (pageIndex === 0) {
      firstId = id;
      additions.push(
        cleanAnnotation({
          id,
          type: "changetext",
          page,
          x: union.x,
          y: union.y,
          w: Math.max(union.w, 40 / Math.max(state.zoom, 0.01)),
          h: Math.max(union.h, avgH),
          text: selectedText,
          color: toolColor("text"),
          coverColor: "#ffffff",
          fontSize: layoutToPage(Math.max(10, Math.min(48, Math.round(avgH * state.zoom * 0.92))), state.zoom),
        }),
      );
    } else {
      // Extra pages get white covers too — never secure-redact from Change Text.
      additions.push(
        cleanAnnotation({
          id,
          type: "changetext",
          page,
          x: union.x,
          y: union.y,
          w: Math.max(union.w, 8 / Math.max(state.zoom, 0.01)),
          h: Math.max(union.h, 8 / Math.max(state.zoom, 0.01)),
          text: "",
          color: toolColor("text"),
          coverColor: "#ffffff",
          fontSize: layoutToPage(Math.max(10, Math.min(48, Math.round(avgH * state.zoom * 0.92))), state.zoom),
        }),
      );
    }
    pageIndex += 1;
  }
  if (!additions.filter(Boolean).length) return false;
  pushHistory();
  for (const ann of additions) {
    if (ann) state.annotations.push(ann);
  }
  sanitizeAllAnnotations();
  state.pendingFocusAnnId = firstId;
  state.selectedId = firstId;
  scheduleRenderAnnotations();
  selection.removeAllRanges();
  noteAnnotationsChanged();
  status("Text covered. Edit the replacement (tool stays on Change Text).");
  return true;
}

function beginDragRectAnnotation(event, page, overlay, type, extra = {}) {
  event.preventDefault();
  const point = pagePointFromEvent(event, overlay);
  const id = uid();
  const startX = point.x;
  const startY = point.y;
  const z = Math.max(state.zoom, 0.01);
  const layoutExtras = { ...extra };
  if (Number.isFinite(layoutExtras.fontSize)) {
    layoutExtras.fontSize = layoutToPage(layoutExtras.fontSize, z);
  }
  executeCommand({
    type: "add",
    annotation: {
      id,
      type,
      page,
      x: startX,
      y: startY,
      w: 1 / z,
      h: 1 / z,
      ...layoutExtras,
    },
  });
  const pid = event.pointerId;
  try {
    overlay.setPointerCapture(pid);
  } catch {
    /* ignore */
  }
  function move(eventMove) {
    const p = pagePointFromEvent(eventMove, overlay);
    const current = state.annotations.find((a) => a.id === id);
    if (!current) return;
    current.x = Math.min(startX, p.x);
    current.y = Math.min(startY, p.y);
    current.w = Math.max(4 / z, Math.abs(p.x - startX));
    current.h = Math.max(4 / z, Math.abs(p.y - startY));
    scheduleRenderAnnotations();
  }
  function stop() {
    try {
      overlay.releasePointerCapture(pid);
    } catch {
      /* ignore */
    }
    overlay.removeEventListener("pointermove", move);
    overlay.removeEventListener("pointerup", stop);
    overlay.removeEventListener("pointercancel", stop);
    const current = state.annotations.find((a) => a.id === id);
    if (current && (current.w * z < 6 || current.h * z < 6)) {
      // Revert tiny gesture without a second undo step.
      state.annotations = state.annotations.filter((a) => a.id !== id);
      if (state.history.length) state.history.pop();
      scheduleRenderAnnotations();
    } else {
      if (type === "formtext" || type === "sigfield") {
        state.selectedId = id;
        state.pendingFocusAnnId = type === "formtext" ? id : null;
        scheduleRenderAnnotations();
      }
      noteAnnotationsChanged();
    }
  }
  overlay.addEventListener("pointermove", move);
  overlay.addEventListener("pointerup", stop);
  overlay.addEventListener("pointercancel", stop);
}

// ---------- Snip tool / page as image ----------

let snipPending = null;

function closeSnipMenu() {
  const menu = $("snipMenu");
  if (menu) menu.hidden = true;
  snipPending?.box?.remove();
  snipPending = null;
}

function overlayForPage(page) {
  return pagesEl?.querySelector(`.overlay[data-page="${page}"]`) || null;
}

function renderSnipCanvas(page, rect) {
  return renderPageRegion({
    pdfDoc: state.pdfDoc,
    pageNumber: page,
    rotation: state.rotation,
    rect,
    scale: 3,
    overlay: overlayForPage(page),
    zoom: state.zoom,
  });
}

function beginSnip(event, page, overlay) {
  event.preventDefault();
  closeSnipMenu();
  const z = Math.max(state.zoom, 0.01);
  const start = pagePointFromEvent(event, overlay);
  const box = document.createElement("div");
  box.className = "snipRect";
  overlay.append(box);
  let rect = { x: start.x, y: start.y, w: 0, h: 0 };
  const pid = event.pointerId;
  try {
    overlay.setPointerCapture(pid);
  } catch {
    /* ignore */
  }
  function move(eventMove) {
    const p = pagePointFromEvent(eventMove, overlay);
    rect = { x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) };
    Object.assign(box.style, { left: `${rect.x * z}px`, top: `${rect.y * z}px`, width: `${rect.w * z}px`, height: `${rect.h * z}px` });
  }
  function stop(eventUp) {
    try {
      overlay.releasePointerCapture(pid);
    } catch {
      /* ignore */
    }
    overlay.removeEventListener("pointermove", move);
    overlay.removeEventListener("pointerup", stop);
    overlay.removeEventListener("pointercancel", stop);
    if (eventUp.type === "pointercancel" || rect.w * z < 6 || rect.h * z < 6) {
      box.remove();
      return;
    }
    snipPending = { page, rect, box };
    const menu = $("snipMenu");
    menu.hidden = false;
    const w = menu.offsetWidth;
    const h = menu.offsetHeight;
    menu.style.left = `${Math.max(8, Math.min(eventUp.clientX - w / 2, window.innerWidth - w - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(eventUp.clientY + 12, window.innerHeight - h - 8))}px`;
    $("snipCopyBtn")?.focus({ preventScroll: true });
  }
  overlay.addEventListener("pointermove", move);
  overlay.addEventListener("pointerup", stop);
  overlay.addEventListener("pointercancel", stop);
}

/** Clipboard + temp stage so AI (snip_get / snip_list) can reuse the same PNG. */
async function copyPageImage(page, rect = null) {
  const canvas = await renderSnipCanvas(page, rect);
  const blob = await canvasToPngBlob(canvas);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  await copyPngToClipboard(blob, window.electronAPI);
  let staged = null;
  if (window.electronAPI?.snipStage) {
    staged = await window.electronAPI.snipStage({
      buffer: bytes,
      name: snipFileName(state.pdfName, page),
      page,
      pdfName: state.pdfName || "",
      pdfPath: state.pdfSourcePath || "",
      source: "snip",
    });
  }
  if (staged?.ok) {
    status(rect ? `Copied snip from page ${page} (clipboard + staged for AI).` : `Copied page ${page} (clipboard + staged for AI).`);
  } else {
    status(rect ? `Copied the snip from page ${page}.` : `Copied page ${page} as an image.`);
  }
}

/** Write a file into the PDF's folder (asking before replacing), else download it. */
async function saveBesidePdfOrDownload(name, { blob = null, text = null } = {}) {
  const api = window.electronAPI;
  if (api?.writeBesidePdf && state.pdfSourcePath) {
    const payload = { pdfPath: state.pdfSourcePath, name };
    if (text != null) payload.text = text;
    else payload.buffer = new Uint8Array(await blob.arrayBuffer());
    let res = await api.writeBesidePdf(payload);
    if (res?.exists) {
      if (!window.confirm(`“${name}” is already in this folder. Replace it?`)) return null;
      res = await api.writeBesidePdf({ ...payload, overwrite: true });
    }
    status(`Saved “${name}” next to the PDF.`);
    return res?.path || null;
  }
  downloadBlob(blob || new Blob([text ?? ""], { type: "text/markdown" }), name);
  status(`Downloaded “${name}”.`);
  return null;
}

async function saveSnip(page, rect) {
  const blob = await canvasToPngBlob(await renderSnipCanvas(page, rect));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  await saveBesidePdfOrDownload(snipFileName(state.pdfName, page), { blob });
  if (window.electronAPI?.snipStage) {
    await window.electronAPI.snipStage({
      buffer: bytes,
      name: snipFileName(state.pdfName, page),
      page,
      pdfName: state.pdfName || "",
      pdfPath: state.pdfSourcePath || "",
      source: "snip-save",
    });
  }
}

let lastNoteSurface = null;
document.addEventListener("focusin", () => {
  const which = noteSurfaces.focusedNote();
  if (which) lastNoteSurface = which;
});

/** The open .md note a snip goes into: the one last typed in, else the side note, else the note tab. */
function snipTargetNote() {
  const usable = (which) => {
    const openWhich =
      which === "side" ? noteSurfaces.isSideOpen() : which === "split" ? noteSurfaces.isSplitNoteOpen() : noteSurfaces.isDocOpen();
    const v = noteSurfaces.view(which);
    return openWhich && v?.path && /\.(md|markdown)$/i.test(v.path) ? v : null;
  };
  return (lastNoteSurface && usable(lastNoteSurface)) || usable("side") || usable("split") || usable("doc");
}

async function insertSnipIntoNote(page, rect) {
  const view = snipTargetNote();
  if (!view) {
    status("Open a .md note beside the PDF first (Notes pane), then insert the snip.");
    return;
  }
  const blob = await canvasToPngBlob(await renderSnipCanvas(page, rect));
  const stem = snipFileName(state.pdfName, page).replace(/\.png$/i, "");
  const pdfFile = state.pdfSourcePath ? state.pdfSourcePath.split(/[\\/]/).pop() : "";
  const label = `${(state.pdfName || "PDF").replace(/\.pdf$/i, "")}, p. ${page}`;
  const link = pdfFile ? `[[${pdfFile}#page=${page}|${label}]]` : "";
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (window.electronAPI?.snipStage) {
    await window.electronAPI.snipStage({
      buffer: bytes,
      name: `${stem}.png`,
      page,
      pdfName: state.pdfName || "",
      pdfPath: state.pdfSourcePath || "",
      source: "snip-note",
    });
  }
  const saved = await view.insertImage(bytes, stem, link);
  status(`Added ${saved.name} to “${view.title}”.`);
}

async function exportTextAsMarkdown() {
  if (!state.pdfDoc || isBoardMode()) return status("Open a PDF first.");
  await ensurePageText();
  const pages = [...state.pageTextCache].sort((a, b) => a.page - b.page).map(aiPageEntry);
  if (!pages.some((p) => p.text.trim())) {
    status("This PDF has no text yet. Run OCR first (More → OCR All), then export.");
    return;
  }
  const md = pagesToMarkdown(state.pdfName, pages);
  await saveBesidePdfOrDownload(textNoteName(state.pdfName), { text: md });
}

function snipAction(run, failMessage) {
  return async () => {
    const pending = snipPending;
    if (!pending) return;
    $("snipMenu").hidden = true;
    try {
      await run(pending.page, pending.rect);
    } catch (error) {
      handleError(error, failMessage);
    } finally {
      pending.box?.remove();
      if (snipPending === pending) snipPending = null;
    }
  };
}

/**
 * Highlight tool on the text layer: a mouse press on a word falls through to native
 * text selection (highlighted on release); pen, touch, Alt+drag, or a press on
 * blank page area draws a freeform highlighter stroke instead.
 */
function handleHighlightDown(event, page, overlay, textLayer) {
  if (state.tool !== "highlight") return;
  if (event.pointerType === "mouse" && event.button !== 0) return;
  if (!shouldAcceptInkPointer(event)) return;
  const span = event.target?.closest?.("span");
  const onText = Boolean(span && textLayer.contains(span) && span.textContent.trim());
  const freeform = event.pointerType === "pen" || event.pointerType === "touch" || event.altKey || !onText;
  if (!freeform) return;
  event.preventDefault();
  window.getSelection()?.removeAllRanges();
  if (event.pointerType === "pen") {
    cancelActiveInkGesture();
    notePenPointerDown(event.pointerId);
  }
  const id = uid();
  const start = pageInkPointFromEvent(event, overlay);
  const lineMode = currentMarkup() !== "highlight";
  const stroke = layoutToPage(lineMode ? 2 : resolveDrawStrokeSize("highlight"), state.zoom);
  const base = lineMode
    ? { id, type: "drawing", page, color: toolColor("markup") || DEFAULT_MARKUP_COLOR, stroke }
    : { id, type: "drawing", highlighter: true, page, color: toolColor("highlight"), opacity: 0.38, stroke };
  executeCommand({
    type: "add",
    annotation: { ...base, points: [start], ...drawingBounds({ stroke, points: [start] }) },
  });
  activeDraw = id;
  const pid = event.pointerId;
  try {
    textLayer.setPointerCapture(pid);
  } catch {
    /* ignore */
  }
  function move(eventMove) {
    if (activeDraw !== id) return;
    if (!shouldAcceptInkPointer(eventMove, { activePointerId: pid })) return;
    if (eventMove.pointerType === "pen") notePenActivity();
    const current = state.annotations.find((a) => a.id === id);
    if (!current) return;
    current.points.push(pageInkPointFromEvent(eventMove, overlay));
    Object.assign(current, drawingBounds(current));
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed) selection.removeAllRanges();
    paintLiveAnnotation(current);
  }
  function detach() {
    activeDraw = null;
    activeDrawCleanup = null;
    try {
      textLayer.releasePointerCapture(pid);
    } catch {
      /* ignore */
    }
    textLayer.removeEventListener("pointermove", move);
    textLayer.removeEventListener("pointerup", stop);
    textLayer.removeEventListener("pointercancel", stop);
  }
  function stop(eventUp) {
    if (eventUp && eventUp.pointerId !== pid) return;
    if (event.pointerType === "pen") notePenPointerUp(pid);
    detach();
    window.getSelection()?.removeAllRanges();
    const current = state.annotations.find((a) => a.id === id);
    if (!current) return;
    const xs = current.points.map((p) => p.x);
    const ys = current.points.map((p) => p.y);
    const extent = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    if (extent * state.zoom < 3) {
      // A click without a drag shouldn't leave a dot behind.
      state.annotations = state.annotations.filter((a) => a.id !== id);
      if (state.history.length) state.history.pop();
      scheduleRenderAnnotations();
      return;
    }
    if (current.points.length >= 3) current.points = smoothStroke(current.points, 1);
    Object.assign(current, drawingBounds(current));
    paintLiveAnnotation(current);
    noteAnnotationsChanged();
  }
  activeDrawCleanup = () => {
    if (event.pointerType === "pen") notePenPointerUp(pid);
    detach();
  };
  textLayer.addEventListener("pointermove", move);
  textLayer.addEventListener("pointerup", stop);
  textLayer.addEventListener("pointercancel", stop);
}

/**
 * Eraser — one undo step per gesture. Whole-object mode deletes every mark the path touches;
 * partial mode cuts pen and highlighter strokes where the eraser passes and leaves other marks.
 */
function beginEraseGesture(event, page, overlay) {
  event.preventDefault();
  const radius = layoutToPage(toolPrefs.eraserSize, state.zoom);
  const partial = toolPrefs.eraserMode === "partial";
  const pid = event.pointerId;
  let historyPushed = false;
  let last = pagePointFromEvent(event, overlay);
  function remember() {
    if (historyPushed) return;
    pushHistory();
    historyPushed = true;
  }
  let erasePaintQueued = false;
  function queueErasePaint() {
    if (erasePaintQueued) return;
    erasePaintQueued = true;
    requestAnimationFrame(() => {
      erasePaintQueued = false;
      scheduleRenderAnnotations();
    });
  }
  function eraseAt(pt) {
    const ids = annotationIdsUnderEraser(state.annotations, page, pt, radius);
    if (!ids.length) return;
    const hit = new Set(ids);
    if (!partial) {
      remember();
      state.annotations = state.annotations.filter((a) => !hit.has(a.id));
      if (hit.has(state.selectedId)) state.selectedId = null;
      queueErasePaint();
      return;
    }
    let changed = false;
    const next = [];
    for (const ann of state.annotations) {
      if (!hit.has(ann.id) || ann.type !== "drawing" || !Array.isArray(ann.points)) {
        next.push(ann);
        continue;
      }
      const runs = eraseStrokeNearPoint(ann.points, pt, radius + (Number(ann.stroke) || 3) / 2);
      if (runs.length === 1 && runs[0].length === ann.points.length && runs[0].every((p, i) => p === ann.points[i])) {
        next.push(ann);
        continue;
      }
      changed = true;
      runs.forEach((points, i) => {
        const piece = { ...ann, id: i === 0 ? ann.id : uid(), points };
        delete piece.shape;
        next.push({ ...piece, ...drawingBounds(piece) });
      });
      if (!runs.length && ann.id === state.selectedId) state.selectedId = null;
    }
    if (!changed) return;
    remember();
    state.annotations = next;
    queueErasePaint();
  }
  function eraseAlong(to) {
    // Sample between pointer events so a fast swipe can't skip over a thin line.
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - last.x, to.y - last.y) / (radius / 2)));
    for (let i = 1; i <= steps; i += 1) {
      eraseAt({ x: last.x + ((to.x - last.x) * i) / steps, y: last.y + ((to.y - last.y) * i) / steps });
    }
    last = to;
  }
  eraseAt(last);
  try {
    overlay.setPointerCapture(pid);
  } catch {
    /* ignore */
  }
  function move(eventMove) {
    if (!shouldAcceptInkPointer(eventMove, { activePointerId: pid })) return;
    if (eventMove.pointerType === "pen") notePenActivity();
    eraseAlong(pagePointFromEvent(eventMove, overlay));
  }
  function detach() {
    activeDrawCleanup = null;
    try {
      overlay.releasePointerCapture(pid);
    } catch {
      /* ignore */
    }
    overlay.removeEventListener("pointermove", move);
    overlay.removeEventListener("pointerup", stop);
    overlay.removeEventListener("pointercancel", stop);
  }
  function stop(eventUp) {
    if (eventUp && eventUp.pointerId !== pid) return;
    if (event.pointerType === "pen") notePenPointerUp(pid);
    detach();
    if (historyPushed) noteAnnotationsChanged();
  }
  activeDrawCleanup = () => {
    if (event.pointerType === "pen") notePenPointerUp(pid);
    detach();
  };
  overlay.addEventListener("pointermove", move);
  overlay.addEventListener("pointerup", stop);
  overlay.addEventListener("pointercancel", stop);
}

function handleOverlayDown(event, page, overlay) {
  overlayDownHitAnn = false;
  if (docOpening) return;
  if (state.tool === "highlight" || state.tool === "changetext") return;
  if (event.target !== overlay) return;
  if (event.pointerType === "mouse" && event.button !== 0) return;
  if (!shouldAcceptInkPointer(event)) return;
  if (state.tool === "select") {
    // Drawing boxes are click-through in select mode: pick the stroke actually under the pointer.
    const hit = inkAnnotationAt(page, pagePointFromEvent(event, overlay));
    if (hit) {
      overlayDownHitAnn = true;
      const node = annNode(hit.id);
      beginMoveOrResize(event, hit, node?.querySelector(".resize") || null, node || overlay);
    }
    return;
  }
  if (event.pointerType === "pen") {
    cancelActiveInkGesture();
    notePenPointerDown(event.pointerId);
  }
  if (state.tool === "erase") {
    beginEraseGesture(event, page, overlay);
    return;
  }
  if (state.tool === "snip") {
    beginSnip(event, page, overlay);
    return;
  }
  const point = state.tool === "draw" || state.tool === "shape"
    ? pageInkPointFromEvent(event, overlay)
    : pagePointFromEvent(event, overlay);
  if (state.tool === "redact") {
    beginDragRectAnnotation(event, page, overlay, "redact", { color: "#111827", opacity: 1 });
    return;
  }
  if (state.tool === "sticker") {
    beginDragRectAnnotation(event, page, overlay, "sticker", {
      covered: true,
      label: "Tap to reveal",
      color: "#c67139",
    });
    return;
  }
  if (state.tool === "formtext") {
    beginDragRectAnnotation(event, page, overlay, "formtext", { text: "", fontSize: 13 });
    return;
  }
  if (state.tool === "formcheck") {
    beginDragRectAnnotation(event, page, overlay, "formcheck", { checked: false });
    return;
  }
  if (state.tool === "sigfield") {
    beginDragRectAnnotation(event, page, overlay, "sigfield", { label: "Sign here" });
    return;
  }
  if (state.tool === "shape") {
    event.preventDefault();
    setShapeMenuOpen(false);
    const shape = state.shapeKind;
    const id = uid();
    const start = pagePointFromEvent(event, overlay);
    const stroke = layoutToPage(resolveDrawStrokeSize(), state.zoom);
    const shapeColor = toolColor("draw");
    const draft = shapeDrawingFromDrag(shape, {
      id,
      page,
      color: shapeColor,
      stroke,
    }, start, start);
    executeCommand({ type: "add", annotation: draft });
    const pid = event.pointerId;
    try {
      overlay.setPointerCapture(pid);
    } catch {
      /* ignore */
    }
    let end = start;
    function move(eventMove) {
      const raw = pagePointFromEvent(eventMove, overlay);
      end = eventMove.shiftKey ? constrainShapeEnd(shape, start, raw) : raw;
      const current = state.annotations.find((a) => a.id === id);
      if (!current) return;
      Object.assign(
        current,
        shapeDrawingFromDrag(shape, { id, page, color: shapeColor, stroke }, start, end)
      );
      paintLiveAnnotation(current);
    }
    function stop() {
      try {
        overlay.releasePointerCapture(pid);
      } catch {
        /* ignore */
      }
      overlay.removeEventListener("pointermove", move);
      overlay.removeEventListener("pointerup", stop);
      overlay.removeEventListener("pointercancel", stop);
      if (Math.hypot(end.x - start.x, end.y - start.y) * state.zoom < 4) {
        state.annotations = state.annotations.filter((a) => a.id !== id);
        if (state.history.length) state.history.pop();
        scheduleRenderAnnotations();
        return;
      }
      noteAnnotationsChanged();
    }
    overlay.addEventListener("pointermove", move);
    overlay.addEventListener("pointerup", stop);
    overlay.addEventListener("pointercancel", stop);
    return;
  }
  if (state.tool === "draw") {
    event.preventDefault();
    const id = uid();
    const stroke = layoutToPage(resolveDrawStrokeSize(), state.zoom);
    executeCommand({
      type: "add",
      annotation: {
        id,
        type: "drawing",
        page,
        x: point.x,
        y: point.y,
        w: 1 / Math.max(state.zoom, 0.01),
        h: 1 / Math.max(state.zoom, 0.01),
        color: toolColor("draw"),
        stroke,
        points: [point],
      },
    });
    activeDraw = id;
    const startAnn = state.annotations.find((a) => a.id === id);
    if (!startAnn) return;
    const pid = event.pointerId;
    try {
      overlay.setPointerCapture(pid);
    } catch {
      /* ignore */
    }
    function move(eventMove) {
      if (!activeDraw || activeDraw !== id) return;
      if (!shouldAcceptInkPointer(eventMove, { activePointerId: pid })) return;
      if (eventMove.pointerType === "pen") notePenActivity();
      const p = pageInkPointFromEvent(eventMove, overlay);
      const current = state.annotations.find((a) => a.id === activeDraw);
      if (!current) return;
      current.points.push(p);
      Object.assign(current, drawingBounds(current));
      paintLiveAnnotation(current);
    }
    function stop(eventUp) {
      if (eventUp && eventUp.pointerId !== pid) return;
      if (eventUp?.pointerType === "pen" || event.pointerType === "pen") notePenPointerUp(pid);
      activeDraw = null;
      activeDrawCleanup = null;
      try {
        overlay.releasePointerCapture(pid);
      } catch {
        /* ignore */
      }
      overlay.removeEventListener("pointermove", move);
      overlay.removeEventListener("pointerup", stop);
      overlay.removeEventListener("pointercancel", stop);
      const current = state.annotations.find((a) => a.id === id);
      if (current?.points?.length >= 3) {
        current.points = smoothStroke(current.points, 1);
      }
      if (current) {
        Object.assign(current, drawingBounds(current));
        paintLiveAnnotation(current);
      }
      noteAnnotationsChanged();
    }
    activeDrawCleanup = () => {
      if (event.pointerType === "pen") notePenPointerUp(pid);
      activeDraw = null;
      try {
        overlay.releasePointerCapture(pid);
      } catch {
        /* ignore */
      }
      overlay.removeEventListener("pointermove", move);
      overlay.removeEventListener("pointerup", stop);
      overlay.removeEventListener("pointercancel", stop);
      // An interrupted stroke (tool switch, undo, palm) keeps what was drawn — save it too.
      const current = state.annotations.find((a) => a.id === id);
      if (current) {
        Object.assign(current, drawingBounds(current));
        noteAnnotationsChanged();
      }
    };
    overlay.addEventListener("pointermove", move);
    overlay.addEventListener("pointerup", stop);
    overlay.addEventListener("pointercancel", stop);
  }
}

/* ---------- Page text ----------
 * Every page's text (search, study tools, AI, Home's index) is read in the background after the
 * document is on screen, the page in view first. Until then a page's entry has
 * `textPending: true` and empty text; anything that needs the whole document awaits
 * `ensurePageText()`. Page edits renumber entries meanwhile, so each page is looked up by its
 * entry's current number against the current document. */
const pageTextJob = { runner: null };

async function readPageText(doc, pageNumber) {
  // Line breaks are kept: they're what separates slide bullets for the study question builder.
  // Shared with Ctrl+F through the page-text store (and its saved copy for big documents).
  return plainText(await pdfTextStore.pieces(doc, pageNumber));
}

function pageTextComplete() {
  return !state.pageTextCache.some((t) => t.textPending);
}

/** Lay out an empty entry per page and start reading them (not awaited by the open). */
function startPageTextExtraction() {
  const n = state.pdfDoc?.numPages || 0;
  state.pageTextCache = Array.from({ length: n }, (_, i) => ({ page: i + 1, text: "", ocrText: "", textPending: true }));
  pageTextJob.runner = null;
  void ensurePageText().catch(() => {});
}

/** Resolves once every page's text is in `state.pageTextCache` (or the document changed). */
function ensurePageText() {
  if (pageTextJob.runner) return pageTextJob.runner;
  if (!state.pdfDoc || pageTextComplete()) return Promise.resolve();
  const run = readAllPageText(openGeneration).finally(() => {
    if (pageTextJob.runner === run) pageTextJob.runner = null;
  });
  pageTextJob.runner = run;
  return run;
}

async function readAllPageText(gen) {
  const timer = perfTimer("pageText");
  let read = 0;
  let total = 0;
  // Measured once: getVisiblePage() lays out every page shell, a long task mid-scroll.
  const first = Number(getVisiblePage()) || 1;
  for (;;) {
    if (gen !== openGeneration || !state.pdfDoc) return;
    if (pageStructurePending || pageVirtualizer?.isScrollingFast?.()) {
      await pause(120);
      continue;
    }
    const entry =
      state.pageTextCache.find((t) => t.textPending && t.page >= first) || state.pageTextCache.find((t) => t.textPending);
    if (!entry) break;
    const doc = state.pdfDoc;
    let text = "";
    try {
      text = await readPageText(doc, entry.page);
    } catch {
      text = "";
    }
    if (gen !== openGeneration) return;
    // Renumbered by a page edit meanwhile: read it again against the new numbering.
    if (state.pdfDoc !== doc || pageStructurePending || !state.pageTextCache.includes(entry)) continue;
    entry.text = text;
    delete entry.textPending;
    read += 1;
    total += text.length;
    await yieldToMain();
  }
  timer.end();
  if (read === (state.pdfDoc?.numPages || 0) && total < 20) status("Search text is limited; this may be scanned/image-only.");
}

function ocrSkipSet() {
  if (!state.ocrCarrySkip) state.ocrCarrySkip = new Set();
  return state.ocrCarrySkip;
}

function noteOcrCarry(plan) {
  const effect = carryEffect(plan);
  if (effect.broken) {
    state.ocrCarryBroken = true;
    return;
  }
  for (const page of effect.skip) ocrSkipSet().add(page);
}

function ocrEncrypted() {
  return Boolean(state.pdfPassword) || isEncryptedPdf(state.pdfBytes);
}

function upsertOcrText(pageNumber, ocrText, words, engine, blocks) {
  const idx = state.pageTextCache.findIndex((p) => p.page === pageNumber);
  const entry = idx < 0 ? { page: pageNumber, text: "", ocrText } : state.pageTextCache[idx];
  entry.ocrText = ocrText || "";
  if (Array.isArray(blocks) && blocks.length) entry.ocrBlocks = blocks;
  if (idx < 0) state.pageTextCache.push(entry);
  if (!state.ocrWords) state.ocrWords = {};
  if (Array.isArray(words) && words.length) state.ocrWords[pageNumber] = words;
  updateHomeStats({ ocrPages: ocrPageCount() });
  const loc = currentHomeLocation();
  if (loc) addOcrText(loc.root.id, loc.rel, pageNumber, ocrText).catch(() => {});
  const api = window.electronAPI;
  if (api?.ocrCacheWrite && state.pdfSourcePath && !isBoardMode() && !ocrEncrypted()) {
    const page = {
      text: ocrText || "",
      words: words || [],
      engine: engine || (words?.length ? "tesseract.js@5" : "textdetector"),
      lang: $("ocrLangSelect")?.value || "eng",
    };
    if (Array.isArray(blocks) && blocks.length) page.blocks = blocks;
    api.ocrCacheWrite({
      filePath: state.pdfSourcePath,
      pageCount: state.pdfDoc?.numPages || 0,
      pages: { [pageNumber]: page },
    }).then((res) => {
      if (res?.sha && !state.ocrSourceSha) state.ocrSourceSha = res.sha;
    }).catch(() => {});
  }
}

/**
 * OCR text Organizer's hub already made for this exact file (shared cache, keyed by its bytes),
 * for pages whose own text layer is too thin: scanned slides become searchable and readable by
 * the AI and the recorder without running Tesseract here.
 */
let visibleOcrTimer = 0;

function scheduleVisiblePageOcr() {
  clearTimeout(visibleOcrTimer);
  if (!state.pdfDoc || isBoardMode() || !state.pdfSourcePath || ocrEncrypted()) return;
  const gen = openGeneration;
  const page = Number(getVisiblePage()) || 0;
  if (!page) return;
  visibleOcrTimer = setTimeout(() => {
    void ocrVisiblePage(gen, page);
  }, 1500);
}

async function ocrVisiblePage(gen, page) {
  if (gen !== openGeneration || editorOcrRunning || isBoardMode() || !state.pdfDoc) return;
  if ((Number(getVisiblePage()) || 0) !== page || ocrEncrypted()) return;
  await ensurePageText();
  if (gen !== openGeneration) return;
  const entry = state.pageTextCache.find((p) => p.page === page);
  if (!entry || !needsOcr(entry.text) || String(entry.ocrText || "").trim()) return;
  editorOcrRunning = true;
  try {
    const pdfPage = await state.pdfDoc.getPage(page);
    if (gen !== openGeneration) return;
    const rotate = ((Number(pdfPage.rotate) || 0) % 360 + 360) % 360;
    const canvas = await renderPageToCanvas(state.pdfDoc, page, 2);
    if (gen !== openGeneration) return;
    const found = await recognizeCanvas(canvas, $("ocrLangSelect")?.value || "eng", rotate, { boxes: true });
    if (gen !== openGeneration) return;
    upsertOcrText(page, found.text, found.words, found.engine, found.blocks);
  } catch (error) {
    if (gen === openGeneration) status(`OCR failed: ${error?.message || "Unknown error"}`);
  } finally {
    editorOcrRunning = false;
  }
}

async function adoptSharedOcr(gen) {
  clearTimeout(visibleOcrTimer);
  state.ocrSourceSha = "";
  state.ocrCarrySkip = new Set();
  state.ocrCarryBroken = false;
  state.ocrWords = {};
  const api = window.electronAPI;
  const filePath = state.pdfSourcePath;
  if (!api?.ocrCacheRead || !filePath || isBoardMode() || ocrEncrypted()) return;
  const res = await api.ocrCacheRead(filePath).catch(() => null);
  if (gen !== openGeneration || !res) return;
  if (res.sha) state.ocrSourceSha = res.sha;
  for (const [key, words] of Object.entries(res.words || {})) {
    if (Array.isArray(words) && words.length) state.ocrWords[Number(key)] = words;
  }
  await ensurePageText();
  if (gen !== openGeneration) return;
  const loc = currentHomeLocation();
  let adopted = 0;
  for (const { page, text } of pagesToAdopt(state.pageTextCache, res.pages || {})) {
    const entry = state.pageTextCache.find((p) => p.page === page);
    if (!entry || !needsOcr(entry.text)) continue;
    entry.ocrText = text;
    if (Array.isArray(res.blocks?.[page]) && res.blocks[page].length) entry.ocrBlocks = res.blocks[page];
    adopted += 1;
    if (loc) addOcrText(loc.root.id, loc.rel, page, text).catch(() => {});
  }
  if (adopted) updateHomeStats({ ocrPages: ocrPageCount() });
  const missing = state.pageTextCache.some((p) => needsOcr(p.text) && !String(p.ocrText || "").trim());
  if (!missing) return;
  api.ocrHubEnqueue?.({ paths: [filePath], priority: 0 }).catch(() => {});
  scheduleVisiblePageOcr();
}

async function carryOcrAfterSave(filePath) {
  const fromSha = state.ocrSourceSha;
  const api = window.electronAPI;
  if (!fromSha || !filePath || state.ocrCarryBroken || !api?.ocrCacheCarry || ocrEncrypted()) return;
  const res = await api.ocrCacheCarry({
    filePath,
    fromSha,
    skipPages: [...(state.ocrCarrySkip || [])],
  }).catch(() => null);
  if (res?.sha) {
    state.ocrSourceSha = res.sha;
    state.ocrCarrySkip = new Set();
  }
}

/** Invisible text from word boxes, written to a new file. Pages that already have a text layer are left alone. */
async function saveSearchablePdf() {
  if (isBoardMode() || !state.pdfBytes) return status("Open a PDF first.");
  if (ocrEncrypted()) return status("Searchable PDF isn't available for password-protected files.");
  await ensurePageText();
  const words = { ...(state.ocrWords || {}) };
  const api = window.electronAPI;
  if (api?.ocrCacheRead && state.pdfSourcePath) {
    const res = await api.ocrCacheRead(state.pdfSourcePath).catch(() => null);
    for (const [key, list] of Object.entries(res?.words || {})) {
      if (!words[Number(key)]?.length && Array.isArray(list) && list.length) words[Number(key)] = list;
    }
  }
  const pageWords = {};
  let skipped = 0;
  for (const entry of state.pageTextCache) {
    if (!needsOcr(entry.text)) continue;
    const list = words[entry.page];
    if (!list?.length) {
      skipped += 1;
      continue;
    }
    pageWords[entry.page] = list;
  }
  const ready = Object.keys(pageWords);
  if (!ready.length) {
    return status(skipped ? "No word boxes yet. Run OCR, or leave a scanned page on screen for a moment." : "Every page already has text.");
  }
  status("Building searchable PDF…");
  const { bytes, pagesPlaced } = await addInvisibleOcrText(state.pdfBytes, pageWords, PDFLib);
  if (!pagesPlaced) return status("Couldn't place OCR text on this PDF.");
  const name = `${(state.pdfName || "document.pdf").replace(/\.pdf$/i, "")}-searchable.pdf`;
  const note = skipped ? ` ${skipped} page${skipped === 1 ? "" : "s"} had no word boxes.` : "";
  if (api?.savePdfAs) {
    const dir = state.pdfSourcePath ? state.pdfSourcePath.replace(/[\\/][^\\/]*$/, "") : "";
    const res = await api.savePdfAs({ defaultPath: dir ? `${dir}\\${name}` : name, buffer: bytes });
    if (!res) return status("Save cancelled.");
    if (res.ok === false) throw new Error(res.error || "Save failed.");
    status(`Saved searchable PDF to ${res.path}.${note}`);
    return;
  }
  downloadBlob(new Blob([bytes], { type: "application/pdf" }), name);
  status(`Downloaded ${name}.${note}`);
}

/* ---------- Bookmarks (Outline tab) ---------- */

function outlineEditable() {
  return Boolean(state.pdfDoc && state.pdfBytes && !isBoardMode());
}

function currentOutlineItems() {
  if (!state.pdfDoc || isBoardMode()) return null;
  return state.outline?.gen === openGeneration ? state.outline.items : [];
}

/** Edited bookmarks to write into the file, or null to keep the file's own outline. */
function outlineForFile() {
  return state.outline?.dirty && state.outline.gen === openGeneration ? state.outline.items : null;
}

function bookmarkTitleSuggestion(page) {
  const sel = window.getSelection?.();
  const text = sel && !sel.isCollapsed && pagesEl.contains(sel.anchorNode) ? sel.toString().replace(/\s+/g, " ").trim() : "";
  if (text) return text.length > 90 ? `${text.slice(0, 87).trimEnd()}…` : text;
  return `Page ${page}`;
}

async function bookmarkPage(node) {
  if (node.page) return node.page;
  if (node.dest == null || !state.pdfDoc) return null;
  return resolveOutlineDestPage(state.pdfDoc, node.dest);
}

function commitOutline(items, undoLabel = "") {
  if (!state.outline || state.outline.gen !== openGeneration) return;
  const before = state.outline;
  state.outline = { ...before, items, dirty: true };
  outlineEditor.render();
  markDirty();
  if (undoLabel) {
    showUndoToast(undoLabel, () => {
      if (state.outline?.gen !== before.gen) return;
      state.outline = { ...before, dirty: true };
      outlineEditor.render();
      markDirty();
    });
  }
}

const outlineEditor = createOutlineEditor({
  container: outlineEl,
  getItems: currentOutlineItems,
  canEdit: outlineEditable,
  commit: commitOutline,
  setView: (items) => {
    if (state.outline?.gen !== openGeneration) return;
    state.outline = { ...state.outline, items };
    outlineEditor.render();
  },
  navigate: async (node) => {
    const page = await bookmarkPage(node).catch(() => null);
    if (page) scrollToPage(page);
    else if (node.url) status(`This bookmark is a web link: ${node.url}`);
    else status("Could not navigate to outline item.");
  },
  currentPage: () => Number(getVisiblePage()) || 1,
  defaultTitle: bookmarkTitleSuggestion,
  pageOf: (node) => bookmarkPage(node).catch(() => null),
  status,
});

/** Bookmarks from the file, unless this document's were edited (then they stay as edited). */
async function buildOutline() {
  const gen = openGeneration;
  try {
    if (state.outline?.gen !== gen) outlineEditor.reset();
    if (state.pdfDoc && !isBoardMode() && !(state.outline?.dirty && state.outline.gen === gen)) {
      const doc = state.pdfDoc;
      let raw = [];
      try {
        raw = (await doc.getOutline()) || [];
      } catch {
        raw = [];
      }
      if (gen !== openGeneration || doc !== state.pdfDoc) return;
      if (!(state.outline?.dirty && state.outline.gen === gen)) {
        const open = new Map();
        if (state.outline?.gen === gen) {
          // Keep what the user expanded or collapsed when the same outline is re-read after a page edit.
          const walk = (list, path) => list.forEach((n, i) => (open.set(`${path}${i}`, n.open), walk(n.items, `${path}${i}.`)));
          walk(state.outline.items, "");
        }
        const items = outlineFromPdfJs(raw);
        if (open.size) {
          const walk = (list, path) => list.forEach((n, i) => {
            if (open.has(`${path}${i}`)) n.open = open.get(`${path}${i}`);
            walk(n.items, `${path}${i}.`);
          });
          walk(items, "");
        }
        state.outline = { items, dirty: false, gen };
      }
    }
    outlineEditor.render();
  } catch (error) {
    handleError(error, "Could not read outline.");
  }
}

function addBookmarkFromMenu() {
  if (!outlineEditable()) return status("Open a PDF first.");
  showSidebarTab("outline");
  if (!isSidebarCurrentlyOpen()) setSidebarOpen(true);
  void outlineEditor.addBookmark();
}

function scaleAnnotations(_scale) {
  // Phase 1: annotations live in page points — zoom is camera-only (no-op).
}

function rotateAnnotationsClockwise90() {
  // Transform overlay coords when page shell rotates +90° (top-left origin, page points).
  // Undo/redo snapshots must follow, or Ctrl+Z restores marks in the old orientation.
  const turnList = (list) => list.map(turnOne);
  state.annotations = turnList(state.annotations);
  state.history = state.history.map(turnList);
  state.redoStack = state.redoStack.map(turnList);
  function turnOne(ann) {
    const base =
      state.basePageSizes.find((p) => p.page === ann.page) ||
      getPageInfo(ann.page);
    if (!base) return ann;
    // Prefer scale=1 size; if only layout size available, convert.
    const pageSize =
      state.basePageSizes.find((p) => p.page === ann.page) ||
      {
        width: layoutToPage(base.width, state.zoom),
        height: layoutToPage(base.height, state.zoom),
      };
    const next = rotateAnnotationClockwise90(ann, pageSize);
    if (ann.type === "drawing" && next.points?.length) {
      Object.assign(next, drawingBounds(next));
    }
    return next;
  }
}

function syncZoomSelect() {
  const label = $("zoomMenuLabel");
  if (label) label.textContent = `${Math.round(state.zoom * 100)}%`;
  const select = $("zoomSelect");
  if (!select) return;
  const z = state.zoom;
  const options = [...select.options].map((o) => Number(o.value));
  let best = options[0];
  let bestDiff = Math.abs(z - best);
  for (const opt of options) {
    const d = Math.abs(z - opt);
    if (d < bestDiff) {
      best = opt;
      bestDiff = d;
    }
  }
  if (bestDiff < 0.06) {
    select.value = String(best);
  } else {
    let custom = [...select.options].find((o) => o.dataset.custom === "1");
    if (!custom) {
      custom = document.createElement("option");
      custom.dataset.custom = "1";
      select.append(custom);
    }
    custom.value = String(z);
    custom.textContent = `${Math.round(z * 100)}%`;
    select.value = custom.value;
  }
}

async function setZoom(zoom, { deferThumbs = true, fitMode = "manual", scroll = "center" } = {}) {
  const old = state.zoom;
  state.zoom = Math.max(0.25, Math.min(3, zoom));
  state.viewerFitMode = fitMode === "width" || fitMode === "page" ? fitMode : "manual";
  // Page-point annotations: no scaleAnnotations — zoom is camera-only.
  void old;
  syncZoomSelect();
  if (state.pdfDoc) {
    // Thumbnails don't depend on zoom; this only resumes a build a resize interrupted.
    await renderPages({
      deferThumbs,
      scroll,
      inPlace: true,
    });
  }
  if (scroll === "center") centerViewerHorizontally({ reason: "zoom" });
  else if (scroll && typeof scroll === "object" && viewer) {
    viewer.scrollLeft = Number(scroll.left) || 0;
    viewer.scrollTop = Number(scroll.top) || 0;
  }
}

/**
 * Phase 3 settle: clear live CSS scale, resize placeholders to the new zoom,
 * restore the scroll anchor, then re-rasterize visible pages (two-pass).
 * Does not re-rasterize during the gesture — only after zoom input settles.
 */
async function settleZoomTo(nextZoom, { focal = null, fitMode = "manual" } = {}) {
  const old = state.zoom;
  const next = Math.max(0.25, Math.min(3, Number(nextZoom) || old));
  const ratio = next / Math.max(old, 0.0001);

  // Read while the live transform is still applied so the anchor matches what's on screen.
  const pageAnchor =
    focal && pagesEl ? capturePageAnchor(pagesEl, focal.clientX, focal.clientY) : null;

  state.zoom = next;
  state.viewerFitMode = fitMode === "width" || fitMode === "page" ? fitMode : "manual";
  syncZoomSelect();

  if (!state.pdfDoc || !pagesEl) {
    pagesEl?.classList.remove("zoom-live");
    if (pagesEl) {
      pagesEl.style.transform = "";
      pagesEl.style.transformOrigin = "";
      pagesEl.style.marginRight = "";
      pagesEl.style.marginBottom = "";
      pagesEl.style.marginLeft = "";
      pagesEl.style.marginTop = "";
    }
    return;
  }

  beginLayoutSyncSuppress();
  try {
    const needBase =
      state.basePageSizes.length !== state.pdfDoc.numPages ||
      state.basePageSizes.some((s, i) => s.page !== i + 1);
    if (needBase) {
      const measured = await measureBasePageSizes(state.pdfDoc, state.rotation, {
        yieldFn: yieldToMain,
      });
      if (measured) state.basePageSizes = measured;
    }

    const sizes = sizesAtScale(state.basePageSizes, state.zoom);
    state.pageInfo = sizes.map((s) => ({ page: s.page, width: s.width, height: s.height }));

    // Same frame: drop live CSS transform and apply real placeholder sizes.
    pagesEl.style.transition = "";
    pagesEl.style.transform = "";
    pagesEl.style.transformOrigin = "";
    pagesEl.style.marginRight = "";
    pagesEl.style.marginBottom = "";
    pagesEl.style.marginLeft = "";
    pagesEl.style.marginTop = "";
    pagesEl.classList.remove("zoom-live");

    const existing = [...pagesEl.querySelectorAll(".pageShell")];
    applyPagePlaceholders({
      pagesEl,
      sizes,
      twoPage: state.twoPage,
      existingShells: existing.length === sizes.length && !existing.some((s) => s.dataset.stale) ? existing : null,
      onOverlay: wirePageOverlay,
    });

    let residual = null;
    if (pageAnchor) {
      residual = restorePageAnchor(viewer, pagesEl, pageAnchor);
    } else if (focal) {
      restoreZoomAnchorAfterResize(viewer, pagesEl, focal, ratio);
    } else {
      centerViewerHorizontally({ reason: "zoom" });
    }

    syncPdfiumViewTransform();

    // Re-raster visible pages at currentScale × dpr; existing paint stays as placeholder.
    ensurePageVirtualizer().refresh({ immediate: true, preservePaint: true });
    renderAnnotations();
    applyPointerMode();
    observePages();
    easeResidualOffset(pagesEl, residual);
  } finally {
    endLayoutSyncSuppress();
    if (viewerLayoutSyncQueued) scheduleViewerLayoutSync();
  }
}

function measureViewerFitChrome() {
  if (!viewer) return { contentWidth: 800, padding: 8, gap: 26 };
  const cs = getComputedStyle(viewer);
  const padL = parseFloat(cs.paddingLeft) || 0;
  const padR = parseFloat(cs.paddingRight) || 0;
  const contentWidth = Math.max(40, viewer.clientWidth - padL - padR);
  let gap = 26;
  if (pagesEl) {
    const pcs = getComputedStyle(pagesEl);
    const g = parseFloat(pcs.columnGap || pcs.gap);
    if (Number.isFinite(g) && g >= 0) gap = g;
  }
  return { contentWidth, padding: 8, gap };
}

async function fitWidthToViewer({ keepMode = false } = {}) {
  if (!state.pdfDoc) return;
  const page = await state.pdfDoc.getPage(1);
  const viewport = page.getViewport({ scale: 1, rotation: effectiveRotation(page, state.rotation) });
  const { contentWidth, padding, gap } = measureViewerFitChrome();
  const next = computeFitWidthZoom(contentWidth, viewport.width, {
    twoPage: state.twoPage,
    padding,
    gap,
  });
  await setZoom(next, { deferThumbs: true, fitMode: "width" });
  if (!keepMode) centerViewerHorizontally({ reason: "fit" });
}

async function fitPageToViewer({ keepMode = false } = {}) {
  if (!state.pdfDoc) return;
  const page = await state.pdfDoc.getPage(1);
  const viewport = page.getViewport({ scale: 1, rotation: effectiveRotation(page, state.rotation) });
  const { contentWidth, padding, gap } = measureViewerFitChrome();
  const cs = viewer ? getComputedStyle(viewer) : null;
  const padY = cs ? (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0) : 0;
  const contentHeight = Math.max(40, (viewer?.clientHeight || 600) - padY);
  const next = computeFitPageZoom(contentWidth, contentHeight, viewport.width, viewport.height, {
    padding,
    twoPage: state.twoPage,
    gap,
  });
  await setZoom(next, { deferThumbs: true, fitMode: "page" });
  if (!keepMode) centerViewerHorizontally({ reason: "fit" });
}

/** Interactive zoom API for dual-pane agents: begin/commit via interactiveZoomController. */
window.pdfEditorZoom = {
  getZoom: () => state.zoom,
  getLiveZoom: () => interactiveZoomController?.getEffectiveZoom?.() ?? state.zoom,
  setZoom: (z) => setZoom(z),
  settleZoom: (z, focal) => settleZoomTo(z, { focal }),
  beginInteractiveZoom: () => interactiveZoomController?.beginInteractiveZoom?.(),
  commitInteractiveZoom: () => interactiveZoomController?.commitInteractiveZoom?.(),
};

function readSidebarPref() {
  try {
    const v = localStorage.getItem(SIDEBAR_PREF_KEY);
    if (v === null || v === undefined) return true;
    return v === "1" || v === "true";
  } catch {
    return true;
  }
}

function writeSidebarPref(open) {
  try {
    localStorage.setItem(SIDEBAR_PREF_KEY, open ? "1" : "0");
  } catch {
    /* ignore quota */
  }
}

function isDrawerSidebarMode(profile = getDeviceProfile?.() || {}) {
  return Boolean(profile.isNarrow || profile.isTabletLike);
}

/** Open docked sidebar from pref; keep drawer closed so it doesn't cover the canvas. */
function applySidebarForDocumentSurface({ persist = false } = {}) {
  if (isDrawerSidebarMode()) {
    setSidebarOpen(false, { persist: false });
    return;
  }
  setSidebarOpen(readSidebarPref(), { persist });
}

function isSidebarCurrentlyOpen() {
  if (isDrawerSidebarMode()) return document.body.classList.contains("sidebar-open");
  return !document.body.classList.contains("sidebar-collapsed");
}

function syncSidebarEdgeChrome() {
  const showEdge =
    !document.body.classList.contains("libraryHome")
    && !document.body.classList.contains("presentation")
    && !isFocusModeOn()
    && !isSidebarCurrentlyOpen()
    && isDrawerSidebarMode();
  document.body.classList.toggle("sidebar-edge-visible", showEdge);
  const toolbarBtn = $("sidebarToggle");
  if (toolbarBtn) toolbarBtn.setAttribute("aria-expanded", isSidebarCurrentlyOpen() ? "true" : "false");
}

function clearSidebarDragTransform() {
  const sidebar = $("sidebar");
  if (!sidebar) return;
  sidebar.style.transform = "";
  document.body.classList.remove("sidebar-dragging");
}

let sidebarLayoutSyncToken = 0;
let sidebarLayoutSyncCleanup = null;

function clearSidebarLayoutSyncPending() {
  if (typeof sidebarLayoutSyncCleanup === "function") {
    sidebarLayoutSyncCleanup();
    sidebarLayoutSyncCleanup = null;
  }
}

function setSidebarOpen(open, { persist = true } = {}) {
  const wantOpen = Boolean(open);
  clearSidebarDragTransform();
  if (isDrawerSidebarMode()) {
    document.body.classList.toggle("sidebar-open", wantOpen);
    document.body.classList.remove("sidebar-collapsed");
  } else {
    document.body.classList.toggle("sidebar-collapsed", !wantOpen);
    document.body.classList.remove("sidebar-open");
  }
  if (persist && !document.body.classList.contains("libraryHome")) {
    writeSidebarPref(wantOpen);
  }
  syncSidebarEdgeChrome();

  const sidebar = $("sidebar");
  if (!sidebar) {
    clearSidebarLayoutSyncPending();
    scheduleViewerLayoutSync();
    return;
  }

  // Desktop: width/padding. Drawer (narrow/tablet): transform. Wait for transitionend
  // before layout sync so mid-slide refits don't glitch (bug 5 — all surfaces).
  const drawer = isDrawerSidebarMode();
  const endProps = drawer
    ? new Set(["transform"])
    : new Set(["width", "padding"]);
  clearSidebarLayoutSyncPending();
  const token = ++sidebarLayoutSyncToken;
  beginLayoutSyncSuppress();
  let finished = false;
  const finish = () => {
    if (finished || token !== sidebarLayoutSyncToken) return;
    finished = true;
    sidebarLayoutSyncCleanup = null;
    sidebar.removeEventListener("transitionend", onEnd);
    window.clearTimeout(fallbackTimer);
    endLayoutSyncSuppress();
    // reason "sidebar" is a no-op for horizontal recenter (does not fight pan).
    centerViewerHorizontally({ reason: "sidebar" });
    scheduleViewerLayoutSync();
  };
  const onEnd = (event) => {
    if (event.target !== sidebar) return;
    if (!endProps.has(event.propertyName)) return;
    finish();
  };
  const fallbackTimer = window.setTimeout(finish, 280);
  sidebar.addEventListener("transitionend", onEnd);
  sidebarLayoutSyncCleanup = () => {
    if (finished) return;
    finished = true;
    sidebar.removeEventListener("transitionend", onEnd);
    window.clearTimeout(fallbackTimer);
    endLayoutSyncSuppress();
  };
}

function toggleSidebar() {
  setSidebarOpen(!isSidebarCurrentlyOpen());
}

function setFocusEnabled(enabled, { announce = true } = {}) {
  if (enabled && !canUseFocusMode()) {
    if (announce) status("Focus mode is available when a PDF, board, or note is open.");
    return false;
  }
  const wasOn = isFocusModeOn();
  const isNowOn = setFocusModeState(enabled);
  syncSidebarEdgeChrome();
  if (wasOn !== isNowOn) scheduleViewerLayoutSync();
  if (announce) status(isNowOn ? "Focus mode on. Press F8 or Esc to exit." : "Focus mode off.");
  return isNowOn;
}

function toggleFocusEnabled() {
  if (!isFocusModeOn() && !canUseFocusMode()) {
    status("Focus mode is available when a PDF, board, or note is open.");
    return false;
  }
  const wasOn = isFocusModeOn();
  const isNowOn = toggleFocusModeState();
  syncSidebarEdgeChrome();
  if (wasOn !== isNowOn) scheduleViewerLayoutSync();
  status(isNowOn ? "Focus mode on. Press F8 or Esc to exit." : "Focus mode off.");
  return isNowOn;
}

function exitPresentation() {
  const wasPresent = document.body.classList.contains("presentation");
  document.body.classList.remove("presentation");
  if (document.fullscreenElement) {
    document.exitFullscreen?.().catch(() => {});
  }
  syncSidebarEdgeChrome();
  if (wasPresent) scheduleViewerLayoutSync();
}

async function enterPresentation() {
  document.body.classList.add("presentation");
  setSidebarOpen(false, { persist: false });
  syncSidebarEdgeChrome();
  try {
    const req = document.documentElement.requestFullscreen?.();
    if (req && typeof req.then === "function") await req;
  } catch {
    status("Presentation mode (fullscreen unavailable). Press Esc or the X to exit.");
  }
  scheduleViewerLayoutSync();
}

function wireSidebarEdgeGestures() {
  const strip = $("sidebarEdgeStrip");
  const sidebar = $("sidebar");
  if (!strip || !sidebar || strip.dataset.edgeWired === "1") return;
  strip.dataset.edgeWired = "1";

  const inkTools = new Set(["draw", "erase", "highlight", "redact", "sticker", "formtext", "formcheck", "sigfield"]);
  let tracking = false;
  let mode = null; // "open" | "close"
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastT = 0;
  let velocity = 0;
  let pointerId = null;
  let sidebarWidth = 280;

  const drawerOk = () => isDrawerSidebarMode()
    && !document.body.classList.contains("libraryHome")
    && !document.body.classList.contains("presentation")
    && !isFocusModeOn();

  const measureWidth = () => {
    const rect = sidebar.getBoundingClientRect();
    sidebarWidth = Math.max(180, rect.width || Math.min(320, window.innerWidth * 0.88));
  };

  const setDragX = (tx) => {
    const clamped = Math.max(-sidebarWidth, Math.min(0, tx));
    sidebar.style.transform = `translateX(${clamped}px)`;
    document.body.classList.add("sidebar-dragging");
  };

  const endListeners = () => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
  };

  const finishDrag = (shouldOpen) => {
    tracking = false;
    mode = null;
    pointerId = null;
    endListeners();
    clearSidebarDragTransform();
    setSidebarOpen(shouldOpen);
  };

  const onMove = (event) => {
    if (!tracking || event.pointerId !== pointerId) return;
    const now = performance.now();
    const dt = Math.max(1, now - lastT);
    velocity = (event.clientX - lastX) / dt;
    lastX = event.clientX;
    lastT = now;
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    if (Math.abs(dy) > Math.abs(dx) * 1.4 && Math.abs(dy) > 24) {
      // Vertical scroll intent — cancel drawer drag.
      finishDrag(mode === "close");
      return;
    }
    if (mode === "open") {
      setDragX(-sidebarWidth + Math.max(0, dx));
    } else if (mode === "close") {
      setDragX(Math.min(0, dx));
    }
  };

  const onUp = (event) => {
    if (!tracking || event.pointerId !== pointerId) return;
    const dx = event.clientX - startX;
    const progress = mode === "open"
      ? Math.max(0, dx) / sidebarWidth
      : Math.max(0, -dx) / sidebarWidth;
    const flickOpen = velocity > 0.45;
    const flickClose = velocity < -0.45;
    let shouldOpen = isSidebarCurrentlyOpen();
    if (mode === "open") shouldOpen = flickOpen || progress > 0.32;
    if (mode === "close") shouldOpen = !(flickClose || progress > 0.32);
    try {
      (event.target === strip ? strip : sidebar).releasePointerCapture?.(event.pointerId);
    } catch {
      /* ignore */
    }
    finishDrag(shouldOpen);
  };

  const begin = (event, nextMode) => {
    if (!drawerOk()) return;
    if (event.pointerType === "pen" && inkTools.has(state.tool)) return;
    tracking = true;
    mode = nextMode;
    pointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    lastX = event.clientX;
    lastT = performance.now();
    velocity = 0;
    measureWidth();
    document.body.classList.add("sidebar-dragging");
    if (nextMode === "open") setDragX(-sidebarWidth);
    else setDragX(0);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  strip.addEventListener("pointerdown", (event) => {
    if (isSidebarCurrentlyOpen()) return;
    begin(event, "open");
  });

  sidebar.addEventListener("pointerdown", (event) => {
    if (!drawerOk() || !isSidebarCurrentlyOpen()) return;
    // Don't steal capture from thumb jump/reorder or other interactive chrome.
    if (event.target.closest("button,input,a,.thumb,.thumb-handle,#thumbs,#outline,#searchResults,#recentSidebarList,#driveSidebarList")) {
      return;
    }
    begin(event, "close");
  });
}

/** `view`: where to land (a tab switch): `{ page, zoom, fitMode, snapshot }`. */
async function loadPdf(arrayBuffer, password = "", { view = null } = {}) {
  setDebugStage("loadPdf:start");
  openSnapshot = null;
  beginLayoutSyncSuppress();
  window.clearTimeout(viewerLayoutSyncTimer);
  if (viewerLayoutSyncRaf) {
    cancelAnimationFrame(viewerLayoutSyncRaf);
    viewerLayoutSyncRaf = 0;
  }
  // Drop any leftover pinch/wheel live transform so open fit uses real layout size.
  try {
    interactiveZoomController?.clearLiveTransform?.();
  } catch {
    /* ignore */
  }
  if (pagesEl) {
    pagesEl.classList.remove("zoom-live");
    pagesEl.style.transform = "";
    pagesEl.style.transformOrigin = "";
    pagesEl.style.marginRight = "";
    pagesEl.style.marginBottom = "";
    pagesEl.style.marginLeft = "";
    pagesEl.style.marginTop = "";
  }
  const gen = openGeneration;
  const loadTimer = perfTimer("loadPdf");
  try {
    hideDriveLibraryView();
    applySidebarForDocumentSurface();
    resetPageEdits();
    destroyPageVirtualizer();
    cancelThumbnails();
    viewerDocSerial += 1;
    await parkViewerBackend();
    state.basePageSizes = [];
    // The old pages stay on screen (inert) until the new layout replaces them in one step,
    // so switching documents never shows an empty viewer.
    for (const shell of pagesEl.querySelectorAll(".pageShell")) shell.dataset.stale = "1";
    pagesEl.classList.add("doc-swapping");
    resultsEl.innerHTML = "";
    findBar.closeIf("pdf");
    status("Opening PDF...");
    loadTimer.lap("teardown");
    const prevDoc = state.pdfDoc;
    // Pdfium underlay (Electron); pdf.js stays for text/outline/thumbs. Fail → pdf.js paint.
    // Both parse the file at once, in their own workers; Pdfium starts painting once pdf.js
    // has the document too.
    const wantedPdfium =
      resolveViewerBackendKind({
        nativeViewer: isFeatureEnabled("nativeViewer"),
        pdfiumViewer: isFeatureEnabled("pdfiumViewer"),
      }) === "pdfium";
    const pdfiumOpening = tryOpenPdfiumBackend(arrayBuffer, password, { activate: false });
    const loadingTask = pdfjsLib.getDocument({
      data: arrayBuffer.slice(0),
      password: password || undefined,
      worker: sharedPdfjsWorker(),
    });
    let loadedDoc;
    try {
      loadedDoc = await loadingTask.promise;
    } catch (error) {
      // Wrong password etc.: let the Pdfium open settle so a retry starts from a clean slate.
      await pdfiumOpening.catch(() => false);
      throw error;
    }
    loadTimer.lap("pdfjsParse");
    if (gen !== openGeneration) {
      // A newer open started while this one loaded; drop ours so it can't overwrite the newer document.
      loadedDoc.destroy?.().catch?.(() => {});
      throw Object.assign(new Error("Superseded by a newer open."), { name: "StaleOpenError" });
    }
    if (password) passwordDocs.add(loadedDoc);
    // The same file rewritten in place (page edits, OCR, undo): its saved page text is out of date.
    if (prevDoc && prevDoc !== loadedDoc && pdfTextStore.sameFile(prevDoc, loadedDoc)) {
      pdfTextStore.discard(prevDoc);
    }
    state.pdfDoc = loadedDoc;
    syncDocChrome();
    // Page 1's thumbnail first: the first page layout blits it in, so page 1 is never blank.
    await seedFirstThumb(loadedDoc);
    loadTimer.lap("firstThumb");
    if (gen !== openGeneration) throw Object.assign(new Error("Superseded by a newer open."), { name: "StaleOpenError" });
    if (viewer) {
      viewer.scrollTop = 0;
      viewer.scrollLeft = 0;
    }
    if (prevDoc && prevDoc !== loadedDoc) {
      // In-place reloads (page ops) keep the old proxy briefly for in-flight thumbnail renders.
      setTimeout(() => prevDoc.destroy?.().catch?.(() => {}), 3000);
    }
    setDebugStage(`loadPdf:opened:${state.pdfDoc?.numPages || 0}p`);

    const pdfiumOk = await pdfiumOpening;
    if (gen !== openGeneration) throw Object.assign(new Error("Superseded by a newer open."), { name: "StaleOpenError" });
    if (pdfiumOk && viewerBackend) pdfiumSessionOk = true;
    loadTimer.lap("pdfiumOpen");

    // A tab coming back lays out at its page and zoom straight away rather than at page 1.
    const landing = view?.page > 1 && view.page <= loadedDoc.numPages ? Math.round(view.page) : 0;
    if (view?.fitMode === "manual" && Number(view.zoom) > 0) {
      state.viewerFitMode = "manual";
      state.zoom = Math.max(0.25, Math.min(3, Number(view.zoom)));
      syncZoomSelect();
    }
    if (view?.snapshot?.pages?.size) openSnapshot = { doc: loadedDoc, pages: new Map(view.snapshot.pages) };
    openLandingPage = landing;
    const openPolicy = planOpenRecenter(state.viewerFitMode);
    if (openPolicy.fit === "width") {
      await fitWidthToViewer({ keepMode: true });
      if (openPolicy.centerOnOpen) centerViewerOnOpen();
    } else if (openPolicy.fit === "page") {
      await fitPageToViewer({ keepMode: true });
      if (openPolicy.centerOnOpen) centerViewerOnOpen();
    } else {
      await renderPages({ centerScroll: openPolicy.centerScroll });
    }
    openLandingPage = 0;
    // Phase 5: first-screen tile/page prefetch after open settle.
    const budgets = resolvePerfBudgets(getDeviceProfile());
    if (budgets.prefetchFirstScreen) {
      ensurePageVirtualizer().refresh({ immediate: true, preservePaint: true });
      if (pdfiumOk && isPdfiumPaintActive()) {
        const first = landing || 1;
        void paintPdfiumTiles([first, first + 1, first + 2].filter((p) => p <= (state.pdfDoc?.numPages || 0)), "prefetch");
      }
    }
    loadTimer.lap("layout");
    startPageTextExtraction();
    void adoptSharedOcr(openGeneration).catch(() => {});
    // Outline can fill after first paint — awaiting it held the open behind bookmarks.
    void buildOutline().then(() => loadTimer.lap("outline"));
    loadTimer.end();
    if (wantedPdfium && !pdfiumOk) {
      status(
        `Opened ${state.pdfName || "PDF"} · ${state.pdfDoc.numPages} page(s). Pdfium unavailable — using pdf.js.`
      );
    } else {
      const paintNote = pdfiumOk ? " · Pdfium" : "";
      status(`Opened ${state.pdfName || "PDF"} · ${state.pdfDoc.numPages} page(s).${paintNote}`);
    }
  } catch (error) {
    // A failed open mustn't leave the previous document's pages looking open.
    if (gen === openGeneration && error?.name !== "StaleOpenError") {
      for (const shell of pagesEl.querySelectorAll('.pageShell[data-stale="1"]')) shell.remove();
      if (!pagesEl.querySelector(".pageShell")) thumbsEl.replaceChildren();
    }
    throw error;
  } finally {
    if (gen === openGeneration) openLandingPage = 0;
    pagesEl.classList.remove("doc-swapping");
    endLayoutSyncSuppress();
  }
}

async function seedFirstThumb(doc) {
  thumbsEl.replaceChildren();
  thumbsEl.dataset.rotation = String(state.rotation || 0);
  try {
    const page = await doc.getPage(1);
    const viewport = page.getViewport({ scale: THUMB_SCALE, rotation: effectiveRotation(page, state.rotation) });
    const thumb = createThumbShell(1, Math.floor(viewport.width), Math.floor(viewport.height));
    thumb.dataset.painted = "0";
    thumbsEl.append(thumb);
    await paintThumb(thumb, doc, () => state.pdfDoc === doc);
  } catch (error) {
    console.warn("[pdf-editor] first thumbnail", error);
  }
}

function showSidebarTab(name) {
  thumbsEl.classList.toggle("hidden", name !== "thumbs");
  outlineEl.classList.toggle("hidden", name !== "outline");
  resultsEl.classList.toggle("hidden", name !== "results");
  $("recentSidebarList")?.classList.toggle("hidden", name !== "recent");
  $("driveSidebarList")?.classList.toggle("hidden", name !== "drive");
  $("thumbTab").classList.toggle("active", name === "thumbs");
  $("outlineTab").classList.toggle("active", name === "outline");
  $("resultsTab")?.classList.toggle("active", name === "results");
  $("recentTab")?.classList.toggle("active", name === "recent");
  $("driveTab")?.classList.toggle("active", name === "drive");
  // Results stays out of the primary pill until Find is used.
  $("resultsTab")?.classList.toggle("hidden", name !== "results");
  const hint = $("dragHint");
  if (hint) hint.classList.toggle("hidden", name !== "thumbs");
  if (name === "drive") refreshDriveLibraryViews({ quiet: true }).catch(() => {});
  if (name === "recent") renderRecentSidebarList();
}

function syncLibrarySidebarVisibility() {
  const hide = shouldHideSidebarForLibraryHome({
    libraryVisible: state.libraryVisible,
    hasPdfDoc: Boolean(state.pdfDoc),
    isBoardMode: isBoardMode(),
  });
  document.body.classList.toggle("libraryHome", hide);
  if (hide && !document.body.classList.contains("note-doc-open") && isFocusModeOn()) {
    setFocusEnabled(false, { announce: false });
  }
  syncDocChrome();
  if (hide) setSidebarOpen(false, { persist: false });
  else syncSidebarEdgeChrome();
}

function showDriveLibraryView({ refresh = true, keepNote = false } = {}) {
  if (!keepNote) noteSurfaces.closeDoc();
  fileViewer.close().catch(() => {});
  findBar.closeIf("pdf");
  state.libraryVisible = true;
  emptyEl.classList.remove("hidden");
  pagesEl.classList.add("hidden");
  const boardEl = $("board");
  if (boardEl) boardEl.classList.add("hidden");
  document.body.classList.remove("boardMode");
  markLastSessionLibrary();
  syncLibrarySidebarVisibility();
  homeBrowser?.show();
  docTabs.refresh();
  if (refresh && isDriveConnected()) refreshDriveLibraryViews({ quiet: true }).catch(() => {});
  status("Home");
  syncDocFolderNav();
}

function hideDriveLibraryView() {
  state.libraryVisible = false;
  homeBrowser?.hide();
  emptyEl.classList.add("hidden");
  if (!isBoardMode()) pagesEl.classList.remove("hidden");
  syncLibrarySidebarVisibility();
  applySidebarForDocumentSurface();
  scheduleViewerLayoutSync();
  docTabs.refresh();
  syncDocFolderNav();
}

async function continueFromLibrary() {
  if (state.pdfDoc) {
    // A note open over the PDF would otherwise stay on screen while only the sidebar switched.
    if (noteSurfaces.isDocOpen()) noteSurfaces.closeDoc();
    hideDriveLibraryView();
    showSidebarTab("thumbs");
    status(`Continuing ${state.pdfName || "document"}.`);
    return;
  }
  const meta = peekBoardSessionMeta();
  if (meta?.columns?.length) {
    const data = await loadBoardSession();
    if (data?.columns?.length) {
      hideDriveLibraryView();
      await enterBoardMode({ restore: data });
      status(`Continuing board “${data.name || "Untitled board"}”.`);
      return;
    }
  }
  const last = navHistory?.last;
  if (last && (await openNavPlace(last))) {
    status(`Continuing ${last.title || "where you left off"}.`);
    return;
  }
  status("Nothing to continue — open a document or board.");
}

function updateDriveLibraryChrome() {
  if (state.libraryVisible) homeBrowser?.render();
}

function homeDriveState() {
  const account = getDriveAccount();
  const connected = isDriveConnected();
  let statusText = state.driveStatusText;
  if (!statusText) {
    if (connected && account) statusText = `Signed in as ${account.email}`;
    else if (account?.email) statusText = `Signed in as ${account.email} — refreshing…`;
  }
  return {
    connected,
    available: canUseGoogleDrive() || Boolean(window.electronAPI),
    docs: state.driveDocs || [],
    boards: state.driveBoards || [],
    usage: state.driveUsage || null,
    remoteRoots: driveRootsCache,
    email: account?.email || "",
    statusText: statusText || "",
  };
}

const DRIVE_LIBRARY_CACHE_KEY = "drive:library";
const DEVICE_LABEL_KEY = "chromeLikePdf.home.deviceLabel";
/** Pinned folders every device has listed in Drive's roots.json. */
let driveRootsCache = [];

/** Last Drive listing from this account, so Drive copies show in folders offline and before the first refresh. */
async function loadDriveLibraryCache() {
  const account = getDriveAccount();
  if (!account || (state.driveDocs || []).length) return;
  const cached = await homeGet("scans", DRIVE_LIBRARY_CACHE_KEY).catch(() => null);
  if (!Array.isArray(cached?.docs) || (cached.email && account.email && cached.email !== account.email)) return;
  if ((state.driveDocs || []).length) return;
  state.driveDocs = cached.docs;
  state.driveBoards = cached.boards || [];
  state.driveUsage = cached.usage || null;
  renderDriveLibraryGrid();
  renderDriveSidebarList();
}

function deviceLabel() {
  let label = localStorage.getItem(DEVICE_LABEL_KEY);
  if (!label) {
    const kind = window.electronAPI ? "desktop" : /Android/i.test(navigator.userAgent || "") ? "tablet" : "browser";
    label = `${kind}-${Math.random().toString(36).slice(2, 6)}`;
    localStorage.setItem(DEVICE_LABEL_KEY, label);
  }
  return label;
}

/**
 * Keep roots.json in the Drive app folder current and auto-link pinned
 * folders that another device pinned under the same name, so Drive copies
 * land in the same folder on every device.
 */
async function syncDriveRoots() {
  if (!isDriveConnected()) return;
  const remote = await readDriveRoots();
  driveRootsCache = remote.roots;
  const links = matchRootLinks(listRoots(), remote.roots);
  for (const link of links) updateRoot(link.localId, { linkId: link.remoteId });
  const merged = mergeRootLists(remote.roots, listRoots(), { device: deviceLabel() });
  if (merged.changed) {
    await writeDriveRoots(merged.roots, remote.fileId);
    driveRootsCache = merged.roots;
  }
  if (links.length) {
    status(links.length === 1 ? `Linked “${links[0].name}” to the same folder on your other device.` : `Linked ${links.length} folders to the same folders on your other devices.`);
    homeBrowser?.render();
  }
}

/** Manually pair a pinned folder with another device's (remoteId), or unlink it (null). */
async function linkHomeRoot(rootId, remoteId) {
  updateRoot(rootId, { linkId: remoteId || null });
  homeBrowser?.render();
  await syncDriveRoots();
}

async function trashHomeDriveFiles(fileIds) {
  const done = await trashDriveFiles(fileIds);
  await refreshDriveLibraryViews({ quiet: true }).catch(() => {});
  return done;
}

function homeContinueTarget() {
  if (state.pdfDoc) return { title: state.pdfName || "Current document", kind: "pdf" };
  const meta = peekBoardSessionMeta();
  if (meta?.columns?.length) return { title: meta.name || "Untitled board", kind: "board" };
  // The last note or PDF you were in (kept across relaunches), at the line or page you left.
  const last = navHistory?.last;
  if (last) {
    const name = last.title || last.path.split(/[\\/]/).pop().replace(/\.md$/i, "");
    return { title: last.line ? `${name} · line ${last.line}` : last.page ? `${name} · page ${last.page}` : name, kind: last.kind === "note" ? "note" : "pdf" };
  }
  return null;
}

/** `page`/`query` come from a search hit on Home: land on that page with the words found. */
/**
 * Opening from Home: until page 1 has painted, show the card's thumbnail on it, so the switch
 * from Home to the editor never shows a blank first page.
 */
function showHomePreviewOnFirstPage(url) {
  const shell = pagesEl.querySelector('.pageShell[data-page="1"]:not([data-stale])');
  if (!url || !shell) return;
  // Pdfium holds a page's tiles hidden until the whole page is there.
  const painted = () =>
    shell.querySelector("canvas.pdfCanvas, .pdfTileLayer img") ||
    [...shell.querySelectorAll(".pdfTileLayer canvas")].some((c) => c.style.visibility !== "hidden");
  if (painted()) return;
  const img = document.createElement("img");
  img.className = "pageHomePreview";
  img.alt = "";
  img.src = url;
  shell.append(img);
  const done = () => {
    observer.disconnect();
    clearTimeout(timer);
    img.remove();
  };
  const observer = new MutationObserver(() => {
    if (painted() || !shell.isConnected) done();
  });
  observer.observe(shell, { childList: true, subtree: true, attributes: true, attributeFilter: ["style"] });
  const timer = setTimeout(done, 8000);
}

async function openHomeFile(root, file, { page = 0, query = "" } = {}) {
  const target = await getOpenTarget(root, file.rel);
  if (target.kind === "electron" && target.absPath) {
    if (await focusExistingTab({ sourcePath: target.absPath })) {
      if (page || query) revealSearchHit(page, query);
      return;
    }
  }
  if (target.kind === "electron") {
    await openDocumentFromElectronRead(target.read, target.absPath);
  } else {
    await openPdfFromFile(target.file, "", { fileHandle: target.handle, sourcePath: "" });
  }
  if (!state.pdfDoc || state.pdfName !== file.name) return;
  state.homeSource = { rootId: root.id, rel: file.rel };
  studyPanel.documentChanged();
  showHomePreviewOnFirstPage(peekHomeThumb(homeThumbKey(root.id, file))?.url);
  hideDriveLibraryView();
  showSidebarTab("thumbs");
  recordRecentPdf({ edited: false, cacheBytes: true }).catch(() => {});
  await trackHomeOpen({ waitForIndex: Boolean(page || query) });
  pullNewerDriveNotes().catch(() => {});
  if (page || query) revealSearchHit(page, query);
}

function revealSearchHit(page, query) {
  const q = String(query || "").trim();
  if (q) {
    searchInput.value = q;
    searchPdf();
    const words = q.split(/\s+/).filter(Boolean);
    if (words.length > 1 && !resultsEl.querySelector(".resultItem")) {
      searchInput.value = [...words].sort((a, b) => b.length - a.length)[0];
      searchPdf();
    }
  }
  if (page > 0 && page <= (state.pdfDoc?.numPages || 0)) requestAnimationFrame(() => scrollToPage(page));
}

/**
 * A file that's only on Drive so far: save it into its folder (then Syncthing
 * carries it to the other devices) and open it from there. If the folder
 * can't be written, open the Drive copy directly.
 */
async function openHomeCloudFile(root, file, opts = {}) {
  const doc = file.cloud;
  if (!doc?.id) return;
  status(`Downloading “${file.name}” from Drive…`);
  const bytes = await downloadDriveFile(doc.id);
  const local = { ...file, cloud: undefined };
  try {
    await writeNewRootFile(root, file.rel, bytes.slice(0));
  } catch (error) {
    if (!(error instanceof FileExistsError)) {
      await openDriveDocInEditor(doc);
      status(`Opened “${file.name}” from Drive — couldn't save it into “${root.name}”: ${error?.message || error}`);
      return;
    }
  }
  await openHomeFile(root, local, opts);
  homeBrowser?.rescanRoot(root.id);
  const folder = file.rel.includes("/") ? file.rel.slice(0, file.rel.lastIndexOf("/")).split("/").join(" / ") : root.name;
  status(`Downloaded “${file.name}” into ${folder}.`);
}

/** Where the open PDF lives inside a pinned folder on this device. */
function currentHomeLocation() {
  if (state.homeSource) {
    const root = getRoot(state.homeSource.rootId);
    if (root) return { root, rel: state.homeSource.rel };
  }
  if (state.pdfSourcePath) {
    const match = matchSourcePath(state.pdfSourcePath);
    if (match?.root && match.rel) return match;
  }
  return null;
}

/** Absolute path of the active note or PDF (for next/prev sibling nav). */
function currentOpenAbsPath() {
  if (noteSurfaces.isDocOpen()) {
    const path = noteSurfaces.view("doc")?.path;
    if (path) return path;
  }
  return state.pdfSourcePath || "";
}

/** Active note or PDF path inside a pinned Home folder (for next/prev sibling nav). */
function currentNavLocation() {
  const abs = currentOpenAbsPath();
  if (abs) {
    const match = matchSourcePath(abs);
    if (match?.root && match.rel) return match;
  }
  return currentHomeLocation();
}

function toOsPath(p) {
  const s = String(p || "");
  if (/^[A-Za-z]:\//.test(s)) return s.replace(/\//g, "\\");
  return s;
}

async function openFolderSibling(root, file) {
  if (/\.(md|markdown|txt)$/i.test(file.name || "")) {
    const abs = absPathFor(root, file.rel);
    if (abs && window.electronAPI?.readTextFile) {
      await noteSurfaces.openDoc(abs);
      return;
    }
    status("Notes open in the desktop app.");
    return;
  }
  await openHomeFile(root, file);
}

async function openAbsSibling(absPath, name) {
  if (isNoteFile(name || absPath)) {
    if (!window.electronAPI?.readTextFile) {
      status("Notes open in the desktop app.");
      return;
    }
    await noteSurfaces.openDoc(absPath);
    return;
  }
  if (!window.electronAPI?.readPdfFile) {
    status("Opening files needs the desktop app.");
    return;
  }
  const read = await window.electronAPI.readPdfFile(absPath);
  await openDocumentFromElectronRead(read, absPath);
}

function noteBaseName(p) {
  return String(p || "").split(/[\\/]/).pop() || String(p || "");
}

/** Note-header path crumb (root › … › folder); title stays on `#noteDocTitle`. */
function updateNoteDocCrumb(absPath) {
  const crumb = $("noteDocCrumb");
  if (!crumb) return;
  crumb.replaceChildren();
  if (!absPath) {
    crumb.hidden = true;
    return;
  }
  const hit = matchSourcePath(absPath);
  if (!hit?.root) {
    crumb.hidden = true;
    return;
  }
  const parentRel = String(hit.rel || "").includes("/")
    ? String(hit.rel).replace(/\/[^/]+$/, "")
    : "";
  const segs = pathSegments(hit.root.name, parentRel);
  if (segs.length <= 1 && !parentRel) {
    // Still show the vault root so the bar isn't empty for top-level notes.
  }
  const parts = collapseSegments(segs, 3);
  for (let i = 0; i < parts.length; i += 1) {
    if (i) crumb.append(Object.assign(document.createElement("span"), { className: "noteDocCrumbSep", textContent: "/" }));
    const part = parts[i];
    if (part.type === "ellipsis") {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "noteDocCrumbEllipsis";
      btn.textContent = "…";
      btn.title = (part.hidden || []).map((s) => s.name).join(" / ");
      crumb.append(btn);
      continue;
    }
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "noteDocCrumbSeg";
    btn.textContent = part.name;
    btn.title = part.rel ? `${hit.root.name}/${part.rel}` : hit.root.name;
    btn.addEventListener("click", () => {
      showDriveLibraryView({ refresh: false });
      homeBrowser?.render?.();
    });
    crumb.append(btn);
  }
  crumb.hidden = false;
}

async function rebuildNoteBinderNav(notePath) {
  const path = String(notePath || "");
  if (!path || !window.electronAPI?.readTextFile) {
    noteBinderNav = null;
    docChromeNav?.refresh();
    return null;
  }
  const gen = ++noteBinderNavGen;
  try {
    const read = await window.electronAPI.readTextFile(path);
    if (gen !== noteBinderNavGen) return null;
    const text = read?.text || "";
    const { binderTarget, isBinderType } = parseBinderFrontmatter(text);
    const resolve = (from, target) => window.electronAPI.resolveNoteLink(from, target);

    let indexPath = "";
    let indexText = "";
    if (isBinderType) {
      indexPath = path;
      indexText = text;
    } else if (binderTarget) {
      const resolved = await resolve(path, binderTarget).catch(() => null);
      indexPath = resolved?.path || "";
      if (!indexPath) {
        noteBinderNav = null;
        docChromeNav?.refresh();
        return null;
      }
      const indexRead = await window.electronAPI.readTextFile(indexPath);
      if (gen !== noteBinderNavGen) return null;
      indexText = indexRead?.text || "";
    } else {
      noteBinderNav = null;
      docChromeNav?.refresh();
      return null;
    }

    const chapters = await resolveLinkListItems(indexPath, indexText, resolve);
    if (gen !== noteBinderNavGen) return null;
    noteBinderNav = {
      indexPath,
      indexName: noteBaseName(indexPath).replace(/\.md$/i, ""),
      chapters,
    };
    docChromeNav?.refresh();
    return noteBinderNav;
  } catch {
    if (gen === noteBinderNavGen) noteBinderNav = null;
    docChromeNav?.refresh();
    return null;
  }
}

async function navigateBinderChapter(direction) {
  if (!noteBinderNav?.chapters?.length) {
    status("This note isn't in a binder.");
    return;
  }
  const abs = currentOpenAbsPath();
  if (!abs) return;
  const step = stepBinderChapter(noteBinderNav.chapters, abs, direction, {
    indexPath: noteBinderNav.indexPath,
  });
  if (!step.ok) {
    status(step.message);
    return;
  }
  await noteSurfaces.openDoc(step.file.path, "", { navigated: true });
  syncDocFolderNav();
}

async function createWikilinkSiblingNote({ view, name } = {}) {
  const stem = String(name || "").trim();
  if (!stem) return;
  if (!view?.path || !view.canWrite) {
    status("Open a writable note first.");
    return;
  }
  const hit = matchSourcePath(view.path);
  if (!hit?.root || !homeBrowser?.saveSiblingNote) {
    status("That note isn't in a pinned Home folder.");
    return;
  }
  const made = await homeBrowser.saveSiblingNote(hit.root.id, hit.rel, stem, blankNoteText());
  if (!made) {
    status("Couldn't create the note.");
    return;
  }
  noteSurfaces.invalidateWikilinkNames?.();
  status(`Created “${made.name.replace(/\.md$/i, "")}”.`);
  docChromeNav?.refresh();
}

async function splitHeadingToSiblingNote({ view, headingOffset } = {}) {
  if (!view?.path || !view.canWrite) {
    status("Open a writable note first.");
    return;
  }
  const plan = splitHeadingNote(view.liveText?.() || "", headingOffset);
  if (!plan) {
    status("Put the caret on a heading to split it into a new note.");
    return;
  }
  const hit = matchSourcePath(view.path);
  if (!hit?.root || !homeBrowser?.saveSiblingNote) {
    status("That note isn't in a pinned Home folder.");
    return;
  }
  const childBody = plan.sectionBody.startsWith("#")
    ? plan.sectionBody
    : `# ${plan.title}\n\n${plan.sectionBody}`;
  const made = await homeBrowser.saveSiblingNote(hit.root.id, hit.rel, plan.suggestedStem || plan.title, childBody);
  if (!made) {
    status("Couldn't create the child note.");
    return;
  }
  await view.applyExternalText(plan.before);
  status(`Split into “${made.name}”.`);
  docChromeNav?.refresh();
}

async function rebuildNoteLinkNav(sourcePath) {
  const source = String(sourcePath || "").trim();
  if (!source || !window.electronAPI?.readTextFile || !window.electronAPI?.resolveNoteLink) {
    noteLinkNav = null;
    return null;
  }
  const gen = ++noteLinkNavGen;
  noteLinkNav = { sourcePath: source, items: [] };
  try {
    const read = await window.electronAPI.readTextFile(source);
    if (gen !== noteLinkNavGen) return null;
    const items = await resolveLinkListItems(source, read?.text || "", (from, target) =>
      window.electronAPI.resolveNoteLink(from, target),
    );
    if (gen !== noteLinkNavGen) return null;
    noteLinkNav = { sourcePath: source, items };
    syncDocFolderNav();
    return noteLinkNav;
  } catch {
    if (gen === noteLinkNavGen) noteLinkNav = null;
    return null;
  }
}

/**
 * List same-folder navigable siblings. Prefer Home scan (matches Home order);
 * fall back to a direct disk listing so next/prev works even before a rescan.
 */
async function listFolderSiblingEntries(absPath) {
  const hit = absPath ? matchSourcePath(absPath) : null;
  if (hit?.root && homeBrowser?.siblingFiles) {
    let files = homeBrowser.siblingFiles(hit.root.id, hit.rel);
    if (!files.length) {
      const scan = homeBrowser.rescanRoot(hit.root.id);
      if (scan) await scan.catch(() => {});
      files = homeBrowser.siblingFiles(hit.root.id, hit.rel);
    }
    if (files.length) {
      return { mode: "home", root: hit.root, current: hit.rel, files };
    }
  }
  if (absPath && window.electronAPI?.listSiblingDocs) {
    const disk = await window.electronAPI.listSiblingDocs(absPath).catch(() => []);
    const files = (disk || []).map((f) => ({
      name: f.name,
      rel: String(f.path || "").replace(/\\/g, "/"),
    }));
    if (files.length) {
      return { mode: "disk", root: null, current: String(absPath).replace(/\\/g, "/"), files };
    }
  }
  return { mode: "none", root: null, current: "", files: [] };
}

/** True when `abs` is the parent note or one of its ordered link kids. */
function pathInNoteLinkNav(abs) {
  if (!noteLinkNav?.sourcePath || !abs) return false;
  const key = notePathKey(abs);
  if (key === notePathKey(noteLinkNav.sourcePath)) return true;
  return (noteLinkNav.items || []).some((item) => notePathKey(item.path) === key);
}

/** Ordered note list the open note steps through: opened-from links first, else its binder's chapters. */
function activeNoteStepList(abs) {
  if (noteLinkNav?.items?.length && pathInNoteLinkNav(abs)) {
    return { items: noteLinkNav.items, sourcePath: noteLinkNav.sourcePath, kind: "links" };
  }
  if (noteBinderNav?.chapters?.length) {
    const key = notePathKey(abs);
    const inBinder =
      key === notePathKey(noteBinderNav.indexPath) || noteBinderNav.chapters.some((c) => notePathKey(c.path) === key);
    if (inBinder) return { items: noteBinderNav.chapters, sourcePath: noteBinderNav.indexPath, kind: "binder" };
  }
  return null;
}

/** Palette + chrome: next/prev in the opened-from note's link list, else same-folder siblings. */
async function navigateFolderSibling(direction) {
  const abs = currentOpenAbsPath();
  if (!abs) {
    status("Open a file from a folder first.");
    return;
  }

  // Notes: follow the ordered [[wikilinks]] in the parent note (document order), never A–Z.
  if (noteSurfaces.isDocOpen() && isNoteFile(abs)) {
    if (!noteLinkNav?.items?.length && noteLinkNav?.sourcePath) {
      await rebuildNoteLinkNav(noteLinkNav.sourcePath);
    }
    const list = activeNoteStepList(abs);
    if (list) {
      const step = stepLinkList(list.items, abs, direction, { sourcePath: list.sourcePath });
      if (!step.ok) {
        status(step.message);
        syncDocFolderNav();
        return;
      }
      // Keep the same parent list across every next/prev (openDoc used to clear it).
      await noteSurfaces.openDoc(step.file.path, "", { navigated: true });
      syncDocFolderNav();
      return;
    }
  }

  const listed = await listFolderSiblingEntries(abs);
  if (!listed.files.length) {
    status("No navigable files in this folder.");
    return;
  }
  const result = direction === "next" ? nextFile(listed.files, listed.current) : prevFile(listed.files, listed.current);
  if (!result.ok) {
    status(result.message);
    syncDocFolderNav();
    return;
  }
  if (listed.mode === "home" && listed.root) {
    await openFolderSibling(listed.root, { name: result.file.name, rel: result.file.path });
  } else {
    await openAbsSibling(toOsPath(result.file.path), result.file.name);
  }
  syncDocFolderNav();
}

/**
 * Backspace (Reading): kid → parent note → Home/menu.
 * Does nothing while typing in Live/Word/Source.
 */
async function navigateNoteHierarchyBack() {
  if (!noteSurfaces.isDocOpen()) return false;
  const abs = currentOpenAbsPath();
  if (!abs) return false;

  if (noteLinkNav?.sourcePath && pathInNoteLinkNav(abs)) {
    const onParent = notePathKey(abs) === notePathKey(noteLinkNav.sourcePath);
    if (!onParent) {
      await noteSurfaces.openDoc(noteLinkNav.sourcePath, "", { navigated: true });
      syncDocFolderNav();
      return true;
    }
  }

  noteLinkNav = null;
  noteLinkNavPendingSource = null;
  if (docTabs.shownId) docTabs.close();
  else await noteSurfaces.closeDoc({ dismiss: true });
  syncDocFolderNav();
  return true;
}

function stepVisiblePage(delta) {
  if (!state.pdfDoc || noteSurfaces.isDocOpen()) return;
  const cur = Number(getVisiblePage()) || 1;
  const next = Math.min(state.pdfDoc.numPages, Math.max(1, cur + delta));
  if (next === cur) return;
  scrollToPage(next);
  syncDocFolderNav();
}

let docFolderNavPageTimer = 0;
let docFolderNavListGen = 0;

/** Keep the floating strip centered over the viewer pane. */
function placeDocFolderNav() {
  const nav = $("docFolderNav");
  const host = $("viewer");
  if (!nav || nav.hidden || !host) return;
  const rect = host.getBoundingClientRect();
  if (rect.width < 40 || rect.height < 40) return;
  nav.style.left = `${Math.round(rect.left + rect.width / 2)}px`;
  nav.style.bottom = `${Math.max(12, Math.round(window.innerHeight - rect.bottom + 16))}px`;
}

/** Faint page + folder-file controls at the bottom of the viewer. */
async function syncDocFolderNav() {
  const nav = $("docFolderNav");
  if (!nav) return;
  const abs = currentOpenAbsPath();
  const noteOpen = noteSurfaces.isDocOpen();
  // Notes open over Home without clearing libraryVisible — still show the strip.
  const pdfOpen = Boolean(state.pdfDoc) && !state.libraryVisible;
  if (isBoardMode() || (!noteOpen && !pdfOpen) || !abs) {
    nav.hidden = true;
    return;
  }
  nav.hidden = false;
  placeDocFolderNav();
  const pageLabel = $("docFolderNavPage");
  const prevPageBtn = $("prevPageBtn");
  const nextPageBtn = $("nextPageBtn");
  const prevFileBtn = $("prevFileBtn");
  const nextFileBtn = $("nextFileBtn");
  const showPages = pdfOpen && !noteOpen;
  if (pageLabel) {
    if (showPages) {
      const cur = Number(getVisiblePage()) || 1;
      const total = state.pdfDoc?.numPages || 1;
      pageLabel.textContent = `${cur} / ${total}`;
    } else {
      pageLabel.textContent = "";
    }
  }
  if (prevPageBtn) prevPageBtn.disabled = !showPages || (Number(getVisiblePage()) || 1) <= 1;
  if (nextPageBtn) {
    const cur = Number(getVisiblePage()) || 1;
    nextPageBtn.disabled = !showPages || cur >= (state.pdfDoc?.numPages || 1);
  }
  const gen = ++docFolderNavListGen;
  let canPrev = false;
  let canNext = false;
  try {
    const stepList = noteOpen ? activeNoteStepList(abs) : null;
    if (stepList) {
      canPrev = stepLinkList(stepList.items, abs, "prev", { sourcePath: stepList.sourcePath }).ok;
      canNext = stepLinkList(stepList.items, abs, "next", { sourcePath: stepList.sourcePath }).ok;
    }
    if (!stepList) {
      const listed = await listFolderSiblingEntries(abs);
      if (gen !== docFolderNavListGen) return;
      if (listed.files.length) {
        canPrev = prevFile(listed.files, listed.current).ok;
        canNext = nextFile(listed.files, listed.current).ok;
      }
    }
  } catch {
    /* ignore */
  }
  if (gen !== docFolderNavListGen) return;
  const linkMode = Boolean(noteOpen && activeNoteStepList(abs));
  if (prevFileBtn) {
    prevFileBtn.disabled = !canPrev;
    prevFileBtn.title = linkMode ? "Previous note in the list you opened from" : "Previous file in folder";
  }
  if (nextFileBtn) {
    nextFileBtn.disabled = !canNext;
    nextFileBtn.title = linkMode ? "Next note in the list you opened from" : "Next file in folder";
  }
}

function scheduleDocFolderNavPageSync() {
  window.clearTimeout(docFolderNavPageTimer);
  docFolderNavPageTimer = window.setTimeout(() => {
    const nav = $("docFolderNav");
    if (!nav || nav.hidden || noteSurfaces.isDocOpen() || !state.pdfDoc) return;
    const pageLabel = $("docFolderNavPage");
    const cur = Number(getVisiblePage()) || 1;
    const total = state.pdfDoc.numPages || 1;
    if (pageLabel) pageLabel.textContent = `${cur} / ${total}`;
    const prevPageBtn = $("prevPageBtn");
    const nextPageBtn = $("nextPageBtn");
    if (prevPageBtn) prevPageBtn.disabled = cur <= 1;
    if (nextPageBtn) nextPageBtn.disabled = cur >= total;
    placeDocFolderNav();
  }, 80);
}

function wireDocFolderNav() {
  $("prevFileBtn")?.addEventListener("click", () => {
    navigateFolderSibling("prev").catch((error) => handleError(error, "Couldn't open the previous file."));
  });
  $("nextFileBtn")?.addEventListener("click", () => {
    navigateFolderSibling("next").catch((error) => handleError(error, "Couldn't open the next file."));
  });
  $("prevPageBtn")?.addEventListener("click", () => stepVisiblePage(-1));
  $("nextPageBtn")?.addEventListener("click", () => stepVisiblePage(1));
  window.addEventListener("resize", () => placeDocFolderNav(), { passive: true });
  viewer?.addEventListener("scroll", () => scheduleDocFolderNavPageSync(), { passive: true });
}

function ocrPageCount() {
  return (state.pageTextCache || []).filter((p) => String(p.ocrText || "").trim()).length;
}

function updateHomeStats(patch) {
  const loc = currentHomeLocation();
  if (loc) updateStats(loc.root.id, loc.rel, patch);
}

/** `waitForIndex`: also wait for Home's index (and OCR it brings back), e.g. to show a search hit. */
async function trackHomeOpen({ waitForIndex = false } = {}) {
  const loc = currentHomeLocation();
  if (!loc || !state.pdfDoc) return;
  recordOpen(loc.root.id, loc.rel, {
    fingerprint: state.pdfFingerprint,
    pageCount: state.pdfDoc.numPages || 0,
    size: state.pdfBytes?.byteLength || 0,
  });
  resumeReadingPosition(loc).catch(() => {});
  const driveId = state._drivePdfFileId || getLinkForFingerprint(state.pdfFingerprint)?.pdfFileId || null;
  updateStats(loc.root.id, loc.rel, {
    annotationCount: (state.annotations || []).length,
    unsaved: false,
    ocrPages: ocrPageCount(),
    ...(driveId ? { driveId } : {}),
  });
  const indexing = indexOpenDocument(loc).catch(() => {});
  if (waitForIndex) await indexing;
}

/** Give Home's search the text this PDF just yielded, and bring back OCR done on an earlier visit. */
async function indexOpenDocument(loc) {
  const fp = state.pdfFingerprint;
  await ensurePageText();
  if (state.pdfFingerprint !== fp) return;
  const onDisk = homeBrowser?.fileInfo(loc.root.id, loc.rel);
  const pages = [];
  for (const p of state.pageTextCache) pages[p.page - 1] = p.text || "";
  const ocr = await captureDocument(loc.root.id, loc.rel, {
    name: state.pdfName,
    pages: Array.from(pages, (t) => t || ""),
    pageCount: state.pdfDoc.numPages || 0,
    size: onDisk?.size || state.pdfBytes?.byteLength || 0,
  });
  if (state.pdfFingerprint !== fp) return;
  let restored = 0;
  for (const [page, text] of Object.entries(ocr || {})) {
    const entry = state.pageTextCache.find((p) => p.page === Number(page));
    if (entry && !entry.ocrText && text) {
      entry.ocrText = text;
      restored += 1;
    }
  }
  if (restored) updateHomeStats({ ocrPages: ocrPageCount() });
}

let statsPageTimer = 0;
/** The page waiting to be recorded, bound to the file it was read in so a close or switch can't misfile it. */
let pendingStatsPage = null;
/** Page tracking starts only once the saved position was applied, or the first paint at page 1 would overwrite it. */
let statsPageGen = -1;
let resumedGen = -1;
let pageJumps = 0;

function scheduleStatsPage(page) {
  if (state.pdfDoc && page) ambientControl.notePage(state.pdfFingerprint || state.pdfName, page);
  if (!state.pdfDoc || statsPageGen !== openGeneration || !page) return;
  if (!pagesEl.querySelector(".pageShell")) return;
  if (pendingStatsPage?.gen !== openGeneration) {
    const loc = currentHomeLocation();
    if (!loc) return;
    pendingStatsPage = { gen: openGeneration, rootId: loc.root.id, rel: loc.rel };
  }
  pendingStatsPage.lastPage = page;
  pendingStatsPage.pageCount = state.pdfDoc.numPages || 0;
  clearTimeout(statsPageTimer);
  statsPageTimer = setTimeout(flushStatsPage, 1200);
}

function flushStatsPage() {
  clearTimeout(statsPageTimer);
  statsPageTimer = 0;
  const p = pendingStatsPage;
  pendingStatsPage = null;
  if (p?.lastPage) updateStats(p.rootId, p.rel, { lastPage: p.lastPage, pageCount: p.pageCount });
}

/** Reopen at the page last read; a jump the opener asked for (tab, search hit, link) wins. */
async function resumeReadingPosition(loc) {
  const gen = openGeneration;
  if (resumedGen === gen) return;
  resumedGen = gen;
  const jumps = pageJumps;
  await loadStats();
  if (gen !== openGeneration || !state.pdfDoc) return;
  const last = Number(getStats(loc.root.id, loc.rel)?.lastPage) || 0;
  if (pageJumps === jumps && last > 1 && last <= state.pdfDoc.numPages && Number(getVisiblePage()) <= 1) {
    scrollToPage(last);
  }
  statsPageGen = gen;
}

/**
 * Notes saved for this exact PDF on another device (the tablet) reach Drive's
 * sidecar first. When that copy is newer than the local notes, take it.
 */
async function pullNewerDriveNotes() {
  if (!isDriveConnected() || (typeof navigator !== "undefined" && navigator.onLine === false) || !state.pdfDoc) return;
  const fp = state.pdfFingerprint;
  const doc = (state.driveDocs || []).find((d) => d.appProperties?.fingerprint === fp);
  const projectFileId = doc?.projectFileId || getLinkForFingerprint(fp)?.projectFileId;
  if (!projectFileId) return;
  const remote = await fetchDriveNotes(projectFileId);
  if (!remote || state.pdfFingerprint !== fp || state.dirty) return;
  const local = readNotes(fp);
  if (resolveProjectMerge(local, remote) !== remote || !Array.isArray(remote.annotations)) return;
  if (local && JSON.stringify(local.annotations || []) === JSON.stringify(remote.annotations)) return;
  applyProjectAnnotationsQuiet(remote);
  try {
    writeNotes(fp, buildProjectData());
  } catch {
    /* ignore quota */
  }
  if (doc?.id) state._drivePdfFileId = doc.id;
  state._driveProjectFileId = projectFileId;
  updateHomeStats({ annotationCount: (state.annotations || []).length });
  status("Loaded newer notes for this PDF from Drive (saved on another device).");
}

function openDriveDocFromHome(doc) {
  const fp = doc.appProperties?.fingerprint || "";
  if (state.pdfDoc && (doc.id === state._drivePdfFileId || (fp && fp === state.pdfFingerprint))) {
    hideDriveLibraryView();
    showSidebarTab("thumbs");
    status(`${doc.name || "PDF"} is already open.`);
    return Promise.resolve();
  }
  return openDriveDocInEditor(doc);
}

function openDriveBoardFromHome(board) {
  if (isBoardMode() && getBoard()?.driveFolderId && board.id === getBoard().driveFolderId) {
    hideDriveLibraryView();
    status(`Board “${board.name || "Untitled board"}” is already open.`);
    return Promise.resolve();
  }
  return openDriveBoardInEditor(board);
}

function initHomeBrowser() {
  homeBrowser = initHome({
    openLocalFile: openHomeFile,
    viewNote: ({ path, text, name }) =>
      path && window.electronAPI?.readTextFile ? noteSurfaces.openDoc(path) : noteSurfaces.openDocText(text || "", name),
    openDocxBytes: (name, bytes, path) => openDocxFromBytes(name, bytes, path),
    /** A working copy from an online account. True when it opened inside Kula. */
    openOnlineFile: async (path, { ownApp = false } = {}) => {
      const kind = openKindForName(path);
      if (ownApp || kind === "other" || kind === "unsafe" || kind === "epub") {
        await window.electronAPI.openPathDefault(path);
        return false;
      }
      await openPdfPathAt(path);
      return true;
    },
    openViewerBytes: (name, bytes, meta) => openViewerFromBytes(name, bytes, meta || {}),
    openRecent: (item) => openRecentPdf(item),
    openDriveDoc: openDriveDocFromHome,
    openDriveBoard: openDriveBoardFromHome,
    continueEditing: () => continueFromLibrary(),
    canContinue: homeContinueTarget,
    newBoard: () => startNewBoard(),
    openFilePicker: () => document.querySelector('label[for="pdfFile"]')?.click(),
    openAccount: () => {
      openModal("accountModal");
      updateAccountStatus();
      if (isDriveConnected()) refreshDriveLibraryViews({ quiet: true }).catch(() => {});
    },
    listRecent: () => listRecentPdfs(),
    getDriveState: homeDriveState,
    refreshDrive: () => (isDriveConnected() ? refreshDriveLibraryViews({ quiet: true }) : Promise.resolve([])),
    handleError,
    status,
    addToBoard: addHomeFileToBoard,
    isModalOpen: () => noteSurfaces.isDocOpen() || fileViewer.isOpen() || PANEL_MODAL_IDS.some((id) => isPanelModalOpen(id)),
    openCloudFile: openHomeCloudFile,
    downloadDrive: (doc) => downloadDriveFile(doc.id),
    trashDriveFiles: trashHomeDriveFiles,
    linkRoot: linkHomeRoot,
    isBusy: () => editorOcrRunning || getTasks().some((t) => t.status === "running"),
    runTask: (kind, run) => runTask(kind, run),
    ai: {
      config: () => aiPanel.config(),
      saveConsent: () => aiPanel.saveConsent(),
      engineText: () => aiPanel.engineText(),
      confirmOnline: (c, opts) => aiPanel.confirmOnlineSend(c, opts),
      openSettings: () => aiPanel.open("", { tab: "settings" }),
    },
    /** Home's "Study this note / folder / Study from notes…": opens Study on those notes (the picker when none). */
    studyNotes: async (sources) => {
      await studyPanel.openQuiz(sources);
      if (!sources.length) studyPanel.changeSources();
    },
    beforeFileOps: beforeHomeFileOps,
    fileMoved: onHomeFileMoved,
    fileDeleted: onHomeFileDeleted,
    onVaultFilesChanged: () => noteSurfaces.invalidateWikilinkNames(),
  });
  loadDriveLibraryCache().catch(() => {});
}

/** The open PDF is `rel` (or inside folder `rel`) of a pinned folder Home is about to change. */
function openPdfUnder(root, rel, path) {
  if (!state.pdfDoc || isBoardMode()) return false;
  if (path && state.pdfSourcePath) return movedPath(state.pdfSourcePath, path, path) != null;
  const src = state.homeSource;
  return Boolean(src && src.rootId === root.id && movedRel(src.rel, rel, rel) != null);
}

/** Open notes whose file is `path` or inside it: [["doc"|"side", notePath]]. */
function notesUnder(path) {
  if (!path) return [];
  return [["doc", noteSurfaces.docPath], ["side", noteSurfaces.sidePath]].filter(([, p]) => p && movedPath(p, path, path) != null);
}

/** Save the open PDF and notes Home is about to move or delete, so the file on disk has every edit. */
async function beforeHomeFileOps(entries) {
  if (entries.some((e) => openPdfUnder(e.root, e.rel, e.path))) await flushDocumentSave();
  if (entries.some((e) => notesUnder(e.path).length)) await noteSurfaces.saveAll();
}

function onHomeFileMoved({ fromRoot, fromRel, fromPath, toRoot, toRel, toPath, handle }) {
  if (fromPath && toPath) {
    retargetRecentPaths(fromPath, toPath);
    docTabs.pathsMoved((p) => movedPath(p, fromPath, toPath));
    for (const [which, p] of notesUnder(fromPath)) {
      const next = movedPath(p, fromPath, toPath);
      (which === "doc" ? noteSurfaces.openDoc(next) : noteSurfaces.openSide(next)).catch(() => {});
    }
  }
  if (!openPdfUnder(fromRoot, fromRel, fromPath)) return;
  if (state.pdfSourcePath && fromPath && toPath) {
    state.pdfSourcePath = movedPath(state.pdfSourcePath, fromPath, toPath);
    state.pdfName = state.pdfSourcePath.split(/[\\/]/).pop() || state.pdfName;
  } else if (handle) {
    state.pdfFileHandle = handle;
    state.fileHandleWritable = true;
    if (handle.name) state.pdfName = handle.name;
    rememberFileHandle(handle).catch(() => {});
  }
  const src = state.homeSource;
  const rel = src?.rootId === fromRoot.id ? movedRel(src.rel, fromRel, toRel) : null;
  if (rel != null) state.homeSource = { rootId: toRoot.id, rel };
  updateFileNameLabel();
  docTabs.retarget(currentTabInfo());
  persistSession().catch(() => {});
}

/** The open PDF's file is gone: keep the document and its edits open, unlinked, until Save As. */
function onHomeFileDeleted({ root, rel, path }) {
  if (path) {
    forgetRecentPath(path);
    docTabs.pathsDeleted((p) => movedPath(p, path, path) != null);
    for (const [which] of notesUnder(path)) (which === "doc" ? noteSurfaces.closeDoc() : noteSurfaces.closeSide()).catch(() => {});
  }
  if (!openPdfUnder(root, rel, path)) return;
  const name = state.pdfName || "This PDF";
  state.pdfSourcePath = "";
  state.pdfFileHandle = null;
  state.fileHandleKey = "";
  state.fileMtime = 0;
  state.fileSize = 0;
  state.homeSource = null;
  state.dirty = true;
  updateFileNameLabel();
  docTabs.retarget(currentTabInfo());
  docTabs.setDirty(true);
  renderSaveStatus({ status: "unlinked" });
  const where = root.kind === "electron" ? "moved to the Recycle Bin" : "deleted";
  showDocBanner(
    `“${name}” was ${where}. It's still open here with your edits; use Save As to keep it.`,
    [{ label: "Save As…", run: () => saveAnnotatedPdfAs({ forcePicker: true }) }],
    { kind: "save" },
  );
  persistSession({ bytes: true }).catch(() => {});
}

function filteredDriveDocs() {
  const q = String(state.driveLibraryQuery || "").trim().toLowerCase();
  if (!q) return state.driveDocs || [];
  return (state.driveDocs || []).filter((doc) => String(doc.name || "").toLowerCase().includes(q));
}

async function openDriveDocInEditor(doc) {
  if (!doc?.id) return;
  return runTask("driveOpen", async () => {
    const opened = await openDriveDocument(doc);
    await openPdfFromArrayBuffer(opened.pdfName, opened.pdfBytes);
    let localProject = null;
    try {
      localProject = readNotes(state.pdfFingerprint);
    } catch {
      localProject = null;
    }
    const winner = resolveProjectMerge(localProject, opened.project || null);
    applyProjectAnnotationsQuiet(winner);
    if (winner) {
      try {
        writeNotes(state.pdfFingerprint, buildProjectData());
      } catch {
        /* ignore quota */
      }
    }
    state.dirty = false;
    state._drivePdfFileId = opened.pdfFileId;
    state._driveProjectFileId = opened.projectFileId;
    hideDriveLibraryView();
    showSidebarTab("thumbs");
    status(`Opened ${opened.pdfName} from Google Drive.`);
    closeModal("accountModal");
    renderDriveSidebarList();
    recordRecentPdf({ edited: false, cacheBytes: true }).catch(() => {});
  });
}

function filteredDriveBoards() {
  const q = String(state.driveLibraryQuery || "").trim().toLowerCase();
  const boards = state.driveBoards || [];
  if (!q) return boards;
  return boards.filter((b) => String(b.name || "").toLowerCase().includes(q));
}

async function openDriveBoardInEditor(boardMeta) {
  if (!boardMeta?.id) return;
  return runTask("driveOpenBoard", async () => {
    if (state.pdfDoc || state.pdfBytes) {
      const ok = !state.dirty || window.confirm("Leave the current PDF and open this board?");
      if (!ok) return;
    }
    if (isBoardMode() && isBoardDirty()) {
      const ok = window.confirm("Replace the current board with the Drive board? Unsaved board changes stay in local session until saved.");
      if (!ok) return;
    }
    const opened = await openBoardFromDrive(boardMeta.id);
    if (isBoardMode()) await exitBoardMode({ clearSession: false });
    await flushDocumentSave();
    openGeneration += 1;
    await resetForNewPdf();
    state.pdfBytes = null;
    state.pdfDoc = null;
    state.pdfName = "";
    state.pdfFingerprint = "";
    state.docId = "";
    state.contentHash = "";
    state._drivePdfFileId = null;
    state._driveProjectFileId = null;
    updateFileNameLabel();
    pagesEl.innerHTML = "";
    thumbsEl.innerHTML = "";
    hideDriveLibraryView();
    await enterBoardMode({ restore: opened });
    status(`Opened board “${opened.name}” from Google Drive.`);
    closeModal("accountModal");
  });
}

function renderDriveLibraryGrid() {
  if (state.libraryVisible) homeBrowser?.render();
}

function renderDriveSidebarList() {
  const list = $("driveSidebarList");
  if (!list) return;
  const docs = filteredDriveDocs();
  const boards = filteredDriveBoards();
  list.innerHTML = "";
  if (!isDriveConnected()) {
    list.innerHTML = `<p id="driveSidebarEmpty" class="mini">Connect sync in Account (or Home) to see documents here.</p>`;
    return;
  }
  if (!(state.driveDocs || []).length && !(state.driveBoards || []).length) {
    list.innerHTML = `<p id="driveSidebarEmpty" class="mini">No Drive PDFs or boards yet. Save a document or board to Drive to start your library.</p>`;
    return;
  }
  if (!docs.length && !boards.length) {
    list.innerHTML = `<p id="driveSidebarEmpty" class="mini">No matches for “${state.driveLibraryQuery}”.</p>`;
    return;
  }
  for (const board of boards) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "driveSideRow";
    row.innerHTML = `<div class="driveSideName"></div><div class="driveSideMeta"></div>`;
    row.querySelector(".driveSideName").textContent = board.name || "Untitled board";
    row.querySelector(".driveSideMeta").textContent = `${board.modifiedTime ? new Date(board.modifiedTime).toLocaleDateString() : ""} · board`;
    row.onclick = () => {
      openDriveBoardInEditor(board).catch((error) => handleError(error, "Failed to open Drive board."));
    };
    list.append(row);
  }
  for (const doc of docs) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "driveSideRow";
    if (doc.id && doc.id === state._drivePdfFileId) row.classList.add("active");
    row.innerHTML = `<div class="driveSideName"></div><div class="driveSideMeta"></div>`;
    row.querySelector(".driveSideName").textContent = doc.name || "Untitled.pdf";
    row.querySelector(".driveSideMeta").textContent = `${doc.modifiedTime ? new Date(doc.modifiedTime).toLocaleDateString() : ""} · ${formatDriveBytes(doc.size)}${doc.projectFileId ? " · editable" : ""}`;
    row.onclick = () => {
      if (doc.id === state._drivePdfFileId && state.pdfDoc) {
        status(`${doc.name} is already open.`);
        return;
      }
      openDriveDocInEditor(doc).catch((error) => handleError(error, "Failed to open Drive PDF."));
    };
    list.append(row);
  }
}

function renderAccountDriveFileList() {
  const listEl = $("driveFileList");
  if (!listEl) return;
  if (!isDriveConnected()) {
    listEl.innerHTML = `<p class="mini">${canUseGoogleDrive() || window.electronAPI ? "Connect Drive to see synced PDFs." : "Use the desktop app or Start-Web.bat for Drive sync."}</p>`;
    return;
  }
  const docs = state.driveDocs || [];
  if (!docs.length) {
    listEl.innerHTML = `<p class="mini">No PDFs in Drive yet. Open a PDF and click “Save current PDF to Drive”.</p>`;
    return;
  }
  listEl.innerHTML = "";
  docs.forEach((doc) => {
    const row = document.createElement("div");
    row.className = "resultItem";
    row.style.display = "flex";
    row.style.justifyContent = "space-between";
    row.style.alignItems = "center";
    row.style.gap = "8px";
    const meta = document.createElement("div");
    meta.innerHTML = `<strong></strong><div class="mini"></div>`;
    meta.querySelector("strong").textContent = doc.name || "Untitled.pdf";
    meta.querySelector(".mini").textContent = `${doc.modifiedTime ? new Date(doc.modifiedTime).toLocaleString() : ""} · ${formatDriveBytes(doc.size)}${doc.projectFileId ? " · editable" : ""}`;
    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "primary";
    openBtn.textContent = "Open";
    openBtn.onclick = () => {
      openDriveDocInEditor(doc).catch((error) => handleError(error, "Failed to open Drive PDF."));
    };
    row.append(meta, openBtn);
    listEl.append(row);
  });
}

async function refreshDriveLibraryViews({ quiet = false } = {}) {
  if (!isDriveConnected()) {
    state.driveDocs = [];
    state.driveBoards = [];
    state.driveStatusText = "";
    renderDriveLibraryGrid();
    renderDriveSidebarList();
    renderAccountDriveFileList();
    return [];
  }
  if (!quiet) {
    const listEl = $("driveFileList");
    if (listEl) listEl.innerHTML = `<p class="mini">Loading Drive files…</p>`;
  }
  try {
    const cfg = getRuntimeConfig();
    await ensureAccessToken(cfg.googleClientId, { interactive: !quiet });
    const [library, boards] = await Promise.all([listDriveLibrary(), listDriveBoards().catch(() => [])]);
    const docs = library.docs;
    state.driveDocs = docs;
    state.driveBoards = boards;
    state.driveUsage = library.usage;
    const account = getDriveAccount();
    state.driveStatusText = `${docs.length} PDF${docs.length === 1 ? "" : "s"} · ${boards.length} board${boards.length === 1 ? "" : "s"}${account?.email ? ` · ${account.email}` : ""}`;
    homePut("scans", DRIVE_LIBRARY_CACHE_KEY, { docs, boards, usage: library.usage, email: account?.email || "", at: Date.now() }).catch(() => {});
    syncDriveRoots().catch(() => {});
    renderDriveLibraryGrid();
    renderDriveSidebarList();
    renderAccountDriveFileList();
    return docs;
  } catch (error) {
    const msg = error?.message || String(error);
    state.driveStatusText = `Could not load Drive: ${msg}`;
    updateDriveLibraryChrome();
    const listEl = $("driveFileList");
    if (listEl) listEl.innerHTML = `<p class="mini">Could not list Drive files: ${msg}</p>`;
    throw error;
  }
}

async function refreshDriveFileList() {
  return refreshDriveLibraryViews();
}

function buildProjectData() {
  pruneEmptyTextAnnotations();
  return buildV5ProjectData({
    pdfName: state.pdfName,
    pdfFingerprint: state.pdfFingerprint,
    zoom: state.zoom,
    rotation: state.rotation,
    twoPage: state.twoPage,
    annotations: state.annotations,
  });
}

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function putDb(key, value) {
  const db = await openDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

async function getDb(key) {
  const db = await openDb();
  const value = await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return value;
}

async function deleteDb(key) {
  const db = await openDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

function currentRecentMeta({ edited = false } = {}) {
  if (!state.pdfFingerprint) return null;
  const link = getLinkForFingerprint(state.pdfFingerprint) || {};
  return {
    fingerprint: state.pdfFingerprint,
    docId: state.docId || "",
    sourcePath: state.pdfSourcePath || "",
    contentHash: state.contentHash || "",
    fileHandleKey: state.fileHandleKey || "",
    pdfName: state.pdfName || "Untitled.pdf",
    drivePdfFileId: state._drivePdfFileId || link.pdfFileId || null,
    driveProjectFileId: state._driveProjectFileId || link.projectFileId || null,
    edited,
  };
}

/** Notes (and any path-backed non-PDF) land in the same Recents list as PDFs on open. */
function recordRecentOpenPath(sourcePath, name) {
  const path = String(sourcePath || "").trim();
  if (!path) return;
  const fileName = name || path.split(/[\\/]/).pop() || "Untitled";
  const key = path.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
  const existing = listRecentPdfs().find((item) => String(item.sourcePath || "").replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase() === key);
  upsertRecentPdf({
    fingerprint: existing?.fingerprint || `path:${key}`,
    docId: existing?.docId || "",
    sourcePath: path,
    fileHandleKey: existing?.fileHandleKey || "",
    pdfName: fileName,
    cached: false,
  });
  if ($("recentTab")?.classList.contains("active")) renderRecentSidebarList();
  homeBrowser?.render?.();
}

async function cacheRecentPdfBytes(fingerprint, bytes) {
  if (!fingerprint || !bytes) return;
  const toEvict = fingerprintsToEvictFromCache(fingerprint);
  for (const fp of toEvict) {
    try {
      await deleteDb(recentCacheKey(fp));
      markRecentCached(fp, false);
    } catch {
      /* ignore eviction errors */
    }
  }
  await putDb(recentCacheKey(fingerprint), bytes instanceof ArrayBuffer ? bytes.slice(0) : bytes);
  markRecentCached(fingerprint, true);
}

async function recordRecentPdf({ edited = false, cacheBytes = true } = {}) {
  const meta = currentRecentMeta({ edited });
  if (!meta) return;
  upsertRecentPdf(meta, { edited });
  if (cacheBytes && state.pdfBytes) {
    try {
      await cacheRecentPdfBytes(meta.fingerprint, state.pdfBytes);
      upsertRecentPdf({ ...meta, cached: true }, { edited });
    } catch {
      /* cache is best-effort */
    }
  }
  if ($("recentTab")?.classList.contains("active")) renderRecentSidebarList();
}

function renderRecentSidebarList() {
  const list = $("recentSidebarList");
  if (!list) return;
  const items = listRecentPdfs();
  list.innerHTML = "";
  if (!items.length) {
    list.innerHTML = `<p id="recentSidebarEmpty" class="mini">Recently opened files will show up here.</p>`;
    return;
  }
  for (const item of items) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "driveSideRow";
    if (item.fingerprint && item.fingerprint === state.pdfFingerprint) row.classList.add("active");
    const when = formatRecentWhen(item.lastEditedAt || item.lastOpenedAt);
    const bits = [];
    if (when) bits.push(when);
    if (item.drivePdfFileId) bits.push("Drive");
    if (item.cached) bits.push("offline");
    row.innerHTML = `<div class="driveSideName"></div><div class="driveSideMeta"></div>`;
    row.querySelector(".driveSideName").textContent = item.pdfName || "Untitled.pdf";
    row.querySelector(".driveSideMeta").textContent = bits.join(" · ") || "Recent";
    row.onclick = () => {
      openRecentPdf(item).catch((error) => handleError(error, "Could not reopen recent file."));
    };
    list.append(row);
  }
}

/** Read the real file behind a Recent/session entry: path (desktop) or remembered handle (browser). */
const TAB_PREFETCH_MS = 15000;
/** A file read started by hovering its tab: `{ path, reading, at }`. */
let tabPrefetch = null;

function prefetchTabFile(tab) {
  if (!tab?.sourcePath || !window.electronAPI?.readPdfFile || !isPdfFile(tab.sourcePath)) return;
  if (tabPrefetch && samePath(tabPrefetch.path, tab.sourcePath) && Date.now() - tabPrefetch.at < TAB_PREFETCH_MS) return;
  const reading = window.electronAPI.readPdfFile(tab.sourcePath);
  reading.catch(() => {});
  const entry = { path: tab.sourcePath, reading, at: Date.now() };
  tabPrefetch = entry;
  setTimeout(() => {
    if (tabPrefetch === entry) tabPrefetch = null;
  }, TAB_PREFETCH_MS);
}

/** The hovered tab's read, if it's this file and the file hasn't changed since (`st`: its stat now). */
async function takePrefetchedRead(sourcePath, st) {
  const p = tabPrefetch;
  if (!p || !samePath(p.path, sourcePath) || Date.now() - p.at > TAB_PREFETCH_MS) return null;
  tabPrefetch = null;
  const read = await p.reading.catch(() => null);
  if (!read?.buffer || !st?.exists || Math.abs((read.mtimeMs || 0) - st.mtimeMs) > 1 || read.size !== st.size) return null;
  return read;
}

async function openFromDiskLocation({ sourcePath = "", fileHandleKey = "", interactive = true, rotation = 0 } = {}) {
  if (sourcePath && isNoteFile(sourcePath) && window.electronAPI?.readTextFile) {
    const st = window.electronAPI.statFile ? await window.electronAPI.statFile(sourcePath).catch(() => null) : null;
    if (st && st.exists === false) return { opened: false, missing: true };
    await noteSurfaces.openDoc(sourcePath);
    return { opened: noteSurfaces.isDocOpen() };
  }
  if (sourcePath && window.electronAPI?.readPdfFile) {
    const st = window.electronAPI.statFile ? await window.electronAPI.statFile(sourcePath).catch(() => null) : null;
    if (st && st.exists === false) return { opened: false, missing: true };
    const read = (await takePrefetchedRead(sourcePath, st)) || (await window.electronAPI.readPdfFile(sourcePath));
    await openDocumentFromElectronRead(read, sourcePath, { rotation });
    return { opened: true };
  }
  if (fileHandleKey) {
    const handle = await recallFileHandle(fileHandleKey);
    if (!handle) return { opened: false };
    let perm = handle.queryPermission ? await handle.queryPermission({ mode: "readwrite" }) : "granted";
    if (perm === "prompt" && interactive && handle.requestPermission) perm = await handle.requestPermission({ mode: "readwrite" });
    if (perm === "denied") return { opened: false };
    if (perm !== "granted") {
      const readPerm = handle.queryPermission ? await handle.queryPermission({ mode: "read" }) : "granted";
      if (readPerm !== "granted") return { opened: false, needsClick: true, handle, name: handle.name };
    }
    const file = await handle.getFile();
    await openPdfFromFile(file, "", { fileHandle: handle, sourcePath: "", fileHandleKey, rotation });
    if (perm !== "granted") {
      state.fileHandleWritable = false;
      renderSaveStatus({ status: "unlinked", message: `Click to re-enable saving to ${handle.name}.` });
    }
    return { opened: true };
  }
  return { opened: false };
}

async function locateMissingFile(item) {
  if (!window.electronAPI?.pickPdfFile) return false;
  if (!window.confirm(`${item.pdfName} isn't at ${item.sourcePath} anymore. Locate it?`)) return false;
  const filePath = await window.electronAPI.pickPdfFile();
  if (!filePath) return false;
  const read = await window.electronAPI.readPdfFile(filePath);
  await openDocumentFromElectronRead(read, filePath);
  return true;
}

async function openRecentPdf(item) {
  if (!item?.fingerprint) return;
  if (
    await focusExistingTab({
      sourcePath: item.sourcePath || "",
      fileHandleKey: item.fileHandleKey || "",
      docId: item.docId || item.fingerprint || "",
    })
  ) {
    return;
  }
  if (item.fingerprint === state.pdfFingerprint && state.pdfDoc && !isNoteFile(item.sourcePath || item.pdfName || "")) {
    status(`${item.pdfName} is already open.`);
    hideDriveLibraryView();
    showSidebarTab("thumbs");
    return;
  }

  // Notes reopen in the note view (not through the PDF reader).
  if (item.sourcePath && isNoteFile(item.sourcePath || item.pdfName || "")) {
    try {
      const res = await openFromDiskLocation({ sourcePath: item.sourcePath });
      if (res.opened) {
        hideDriveLibraryView();
        return;
      }
      if (res.missing) status(`${item.pdfName} isn't at that path anymore.`);
    } catch (error) {
      handleError(error, "Could not reopen recent note.");
    }
    return;
  }

  // The file itself first: edits keep saving into it.
  if (item.sourcePath || item.fileHandleKey) {
    try {
      const res = await openFromDiskLocation({ sourcePath: item.sourcePath, fileHandleKey: item.fileHandleKey });
      if (res.opened) {
        hideDriveLibraryView();
        showSidebarTab("thumbs");
        return;
      }
      if (res.missing && (await locateMissingFile(item))) {
        hideDriveLibraryView();
        showSidebarTab("thumbs");
        return;
      }
    } catch (error) {
      console.warn("Recent: reading from disk failed", error);
    }
  }

  const openFromCache = async () => {
    const cached = await getDb(recentCacheKey(item.fingerprint));
    if (cached instanceof ArrayBuffer || cached?.buffer instanceof ArrayBuffer) {
      const arrayBuffer = cached instanceof ArrayBuffer ? cached : cached.buffer;
      state._drivePdfFileId = item.drivePdfFileId || null;
      state._driveProjectFileId = item.driveProjectFileId || null;
      await openPdfFromArrayBuffer(item.pdfName || "Recent.pdf", arrayBuffer.slice(0), "", { docIdHint: item.docId || "" });
      hideDriveLibraryView();
      showSidebarTab("thumbs");
      status(`Reopened ${item.pdfName} from this device's cache — not linked to a file; use Save As to keep edits in a file.`);
      return true;
    }
    return false;
  };

  const openFromSessionBytes = async () => {
    const sessionRaw = localStorage.getItem("chromeLikePdf.lastSession");
    if (!sessionRaw) return false;
    try {
      const session = JSON.parse(sessionRaw);
      if (session.pdfFingerprint === item.fingerprint) {
        const bytes = await getDb("lastPdfBytes");
        if (bytes instanceof ArrayBuffer || bytes?.buffer instanceof ArrayBuffer) {
          const arrayBuffer = bytes instanceof ArrayBuffer ? bytes : bytes.buffer;
          await openPdfFromArrayBuffer(item.pdfName || session.pdfName || "Recent.pdf", arrayBuffer.slice(0), "", {
            docIdHint: item.docId || session.docId || "",
          });
          hideDriveLibraryView();
          showSidebarTab("thumbs");
          status(`Reopened ${item.pdfName} from local session — not linked to a file; use Save As to keep edits in a file.`);
          return true;
        }
      }
    } catch {
      /* continue */
    }
    return false;
  };

  // Prefer Drive when online and linked; fall through to cache on failure/offline.
  const online = typeof navigator === "undefined" || navigator.onLine !== false;
  if (item.drivePdfFileId && isDriveConnected() && online) {
    try {
      await openDriveDocInEditor({
        id: item.drivePdfFileId,
        name: item.pdfName,
        projectFileId: item.driveProjectFileId || null,
      });
      return;
    } catch (error) {
      status("Drive reopen failed — trying local cache…");
      if (await openFromCache()) return;
      if (await openFromSessionBytes()) return;
      throw error;
    }
  }

  if (await openFromCache()) return;
  if (await openFromSessionBytes()) return;

  if (item.drivePdfFileId) {
    throw new Error("Connect Google Drive to reopen this file, or open it from the Drive tab.");
  }
  if (item.sourcePath) throw new Error(`Couldn't open ${item.sourcePath}. Open it again from disk.`);
  throw new Error("This recent PDF is no longer cached here. Open it again from disk or Drive.");
}

/**
 * Session bookkeeping after a change. Cheap by default (annotation journal + small metadata);
 * pass `bytes: true` only when the PDF bytes themselves changed (open, page operations).
 */
async function persistSession({ bytes = false } = {}) {
  if (!state.pdfBytes || !state.docId) return;
  if (bytes) await persistBytes();
  writeLastSessionMeta();
  writeAnnotationJournal();
  scheduleDriveAutoSave();
  recordRecentPdf({ edited: Boolean(state.dirty), cacheBytes: bytes }).catch(() => {});
  updateHomeStats({ annotationCount: (state.annotations || []).length, unsaved: Boolean(state.dirty) });
}

/** Base PDF bytes for restore when the file on disk can't be reached. */
async function persistBytes() {
  if (!state.pdfBytes) return;
  // IndexedDB stores a structured clone, so no extra copy is needed here.
  await putDb("lastPdfBytes", state.pdfBytes);
}

function writeLastSessionMeta() {
  localStorage.setItem("chromeLikePdf.lastSession", JSON.stringify({
    pdfName: state.pdfName,
    pdfFingerprint: state.pdfFingerprint,
    docId: state.docId,
    contentHash: state.contentHash,
    sourcePath: state.pdfSourcePath || "",
    fileHandleKey: state.fileHandleKey || "",
    zoom: state.zoom,
    rotation: state.rotation,
    twoPage: state.twoPage,
    viewerFitMode: state.viewerFitMode || "manual",
  }));
}

function readJournal(docId) {
  try {
    return readNotes(docId);
  } catch (error) {
    handleError(error, "Saved local edits are corrupted. Ignored.");
    return null;
  }
}

/** Move data older versions keyed by the byte hash / pdf.js fingerprint over to the document id. */
function migrateLegacyDocData(legacyKeys, docId) {
  for (const key of legacyKeys || []) {
    try {
      migrateNotes(key, docId);
      migrateRecentPdf(key, docId);
      migrateDriveLink(key, docId);
    } catch (error) {
      console.warn("Legacy data migration failed", key, error);
    }
  }
}

/** Apply project annotations without pushHistory / dirty (open & restore paths). */
function applyProjectAnnotationsQuiet(project) {
  if (!project) {
    state.annotations = [];
    state.history = [];
    state.redoStack = [];
    state.selectedId = null;
    state.dirty = false;
    scheduleRenderAnnotations();
    return;
  }
  const migrated = migrateProjectToV5(project);
  state.annotations = (migrated.annotations || []).map(cleanAnnotation).filter(Boolean);
  state.history = [];
  state.redoStack = [];
  state.selectedId = null;
  state.dirty = false;
  sanitizeAllAnnotations();
  scheduleRenderAnnotations();
}

/**
 * Reopen last session's document: from its file on disk when reachable (so edits keep saving
 * into it), else from the cached base bytes + annotation journal (not linked to a file).
 */
/** @returns {Promise<boolean|null>} null when the user opened something else meanwhile. */
async function restoreLastSession() {
  const rawSession = localStorage.getItem("chromeLikePdf.lastSession");
  if (!rawSession) return false;
  // Anything opened while we read from disk/IndexedDB wins over the restore.
  const genAtStart = openGeneration;
  const superseded = () => openGeneration !== genAtStart;
  try {
    const session = JSON.parse(rawSession);
    if (session?.mode === "board" || session?.mode === "library") return false;
    const rotation = Number(session.rotation) || 0;
    state.twoPage = Boolean(session.twoPage);
    $("twoPageBtn").classList.toggle("active", state.twoPage);
    // Fit to the current viewer on restore — a stale manual zoom ignores window size.
    const fitMode = session.viewerFitMode === "page" ? "page" : "width";

    let pendingHandle = null;
    if (session.sourcePath || session.fileHandleKey) {
      try {
        if (superseded()) return null;
        const res = await openFromDiskLocation({
          sourcePath: session.sourcePath,
          fileHandleKey: session.fileHandleKey,
          interactive: false,
          rotation,
        });
        if (res.opened) {
          status(`Restored ${state.pdfName}.`);
          return true;
        }
        if (res.needsClick) pendingHandle = res.handle;
      } catch (error) {
        console.warn("Restore: reading from disk failed", error);
      }
    }

    if (superseded()) return null;
    const bytes = await getDb("lastPdfBytes");
    if (superseded()) return null;
    if (!(bytes instanceof ArrayBuffer) && !(bytes?.buffer instanceof ArrayBuffer)) return false;
    const arrayBuffer = bytes instanceof ArrayBuffer ? bytes : bytes.buffer;
    const opened = await openPdfFromArrayBuffer(session.pdfName || "Restored PDF", arrayBuffer.slice(0), "", {
      docIdHint: session.docId || "",
      fileHandle: pendingHandle,
      fitMode,
      rotation,
    });
    // Not finished = a file opened meanwhile replaced it; Home must not cover that file.
    if (!opened) return null;
    if (!state.pdfDoc) return false;
    if (pendingHandle) {
      state.fileHandleWritable = false;
      renderSaveStatus({ status: "unlinked", message: `Click to re-enable saving to ${pendingHandle.name}.` });
      status(`Restored ${state.pdfName}. Click the save badge to keep saving into the file.`);
    } else if (session.sourcePath) {
      status(`Restored ${state.pdfName} from this device's copy — ${session.sourcePath} couldn't be read. Use Save As to keep edits in a file.`);
    } else {
      status(`Restored ${state.pdfName}.`);
    }
    return true;
  } catch (error) {
    console.warn("Restore failed", error);
    return false;
  }
}

function searchPdf() {
  const query = searchInput.value.trim().toLowerCase();
  resultsEl.innerHTML = "";
  if (!query) return;
  const pending = !pageTextComplete();
  // Still reading page text: show what's in so far, then search again once it's all here.
  if (pending) {
    void ensurePageText().then(() => {
      if (searchInput.value.trim().toLowerCase() === query) searchPdf();
    });
  }
  let count = 0;
  for (const pageText of state.pageTextCache) {
    const sources = [
      { label: "text", value: pageText.text || "" },
      { label: "ocr", value: pageText.ocrText || "" },
    ];
    for (const source of sources) {
      const haystack = source.value.replace(/\n/g, " ").toLowerCase();
      let from = 0;
      while (from < haystack.length) {
        const index = haystack.indexOf(query, from);
        if (index < 0) break;
        count += 1;
        const start = Math.max(0, index - 28);
        const end = Math.min(source.value.length, index + query.length + 28);
        const before = source.value.slice(start, index);
        const match = source.value.slice(index, index + query.length);
        const after = source.value.slice(index + query.length, end);
        const row = document.createElement("div");
        row.className = "resultItem";
        row.innerHTML = `<b>Page ${pageText.page}</b>${source.label === "ocr" ? " · OCR" : ""}<div class="mini">${start > 0 ? "…" : ""}${escapeHtml(before)}<mark>${escapeHtml(match)}</mark>${escapeHtml(after)}${end < source.value.length ? "…" : ""}</div>`;
        row.onclick = () => scrollToPage(pageText.page);
        resultsEl.append(row);
        from = index + query.length;
        if (count >= 80) break;
      }
      if (count >= 80) break;
    }
    if (count >= 80) break;
  }
  if (!count) {
    resultsEl.innerHTML = pending
      ? '<div class="mini searchPending">Reading page text…</div>'
      : '<div class="mini">No matches.</div>';
  } else if (pending) {
    const note = document.createElement("div");
    note.className = "mini searchPending";
    note.textContent = "Reading more pages… results will update.";
    resultsEl.prepend(note);
  }
  showSidebarTab("results");
  status(pending ? `Searching “${query}”… ${count || "no"} so far` : `${count} result(s) for "${query}".`);
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function drawTypedSignaturePreview() {
  const rect = sigTypePreview.getBoundingClientRect();
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  sigTypePreview.width = Math.max(1, Math.floor(rect.width * dpr));
  sigTypePreview.height = Math.max(1, Math.floor(rect.height * dpr || 90 * dpr));
  sigTypeCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  sigTypeCtx.clearRect(0, 0, sigTypePreview.width, sigTypePreview.height);
  const text = sigTypeInput.value.trim() || "Your Name";
  sigTypeCtx.fillStyle = "#111827";
  sigTypeCtx.font = `42px ${sigFontSelect.value}`;
  sigTypeCtx.fillText(text, 14, 62);
}

function saveTypedSignature() {
  drawTypedSignaturePreview();
  return sigTypePreview.toDataURL("image/png");
}

function resizeSignaturePad() {
  const rect = sigPad.getBoundingClientRect();
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  sigPad.width = Math.floor(rect.width * dpr);
  sigPad.height = Math.floor(rect.height * dpr);
  sigCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  sigCtx.lineCap = "round";
  sigCtx.lineJoin = "round";
  sigCtx.lineWidth = 3;
  sigCtx.strokeStyle = "#111827";
}

function openSignatureModal() {
  $("sigModal").style.display = "flex";
  resizeSignaturePad();
  state.sigHasInk = false;
  drawTypedSignaturePreview();
}

function setSignatureMode(mode) {
  state.signatureMode = mode;
  $("sigModeDrawBtn")?.classList.toggle("active", mode === "draw");
  $("sigModeTypeBtn")?.classList.toggle("active", mode === "type");
  $("sigModeUploadBtn")?.classList.toggle("active", mode === "upload");
  $("sigPad")?.classList.toggle("hidden", mode !== "draw");
  $("sigTypedPanel")?.classList.toggle("hidden", mode !== "type");
  $("sigUploadPanel")?.classList.toggle("hidden", mode !== "upload");
}

function getPageNumberOptions() {
  return {
    position: $("pageNumberPosition")?.value || "bottom-right",
    format: $("pageNumberFormat")?.value || "n",
    margin: Number($("pageNumberMargin")?.value) || 24,
    size: Number($("pageNumberSize")?.value) || 11,
  };
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}

/** Every placed image is stored in the PDF (and in the local journal) at full size. */
const MAX_IMAGE_SIDE = 2400;

/**
 * PDFs can only embed PNG and JPEG; anything else (WebP, GIF, BMP, SVG) is redrawn as PNG.
 * Images larger than MAX_IMAGE_SIDE (4K / retina screenshots, phone photos) are scaled down.
 */
async function toEmbeddableImageDataUrl(dataUrl) {
  const url = String(dataUrl || "");
  if (!url) return url;
  const embeddable = /^data:image\/(png|jpe?g)[;,]/i.test(url);
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch (error) {
    if (embeddable) return url;
    throw error;
  }
  const w = Math.max(1, img.naturalWidth || img.width || 1);
  const h = Math.max(1, img.naturalHeight || img.height || 1);
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(w, h));
  if (embeddable && scale === 1) return url;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
  return /^data:image\/jpe?g/i.test(url) ? canvas.toDataURL("image/jpeg", 0.9) : canvas.toDataURL("image/png");
}

async function readImageFileForPdf(file) {
  return toEmbeddableImageDataUrl(await readFileAsDataUrl(file));
}

async function chooseStickerExportMode(annotations = state.annotations) {
  const stickers = annotations.filter((a) => a.type === "sticker");
  if (!stickers.length) return "omit";
  const modal = $("stickerExportModal");
  if (!modal) return "omit";
  return new Promise((resolve) => {
    modal.style.display = "flex";
    const finish = (mode) => {
      modal.style.display = "none";
      $("stickerExportCoversBtn").onclick = null;
      $("stickerExportRevealBtn").onclick = null;
      $("stickerExportOmitBtn").onclick = null;
      $("stickerExportCancelBtn").onclick = null;
      resolve(mode);
    };
    $("stickerExportCoversBtn").onclick = () => finish("covers");
    $("stickerExportRevealBtn").onclick = () => finish("reveal");
    $("stickerExportOmitBtn").onclick = () => finish("omit");
    $("stickerExportCancelBtn").onclick = () => finish(null);
  });
}

async function ensurePlainPdfSourceBytes(pdfBytes) {
  if (!state.pdfPassword && !isEncryptedPdf(pdfBytes)) {
    return pdfBytes instanceof Uint8Array ? pdfBytes : new Uint8Array(pdfBytes);
  }
  if (!state.pdfDoc) {
    throw new Error("This PDF is encrypted. Open it with the password, then export again.");
  }
  status("Decrypting PDF for export (rebuilding plaintext pages)…");
  try {
    return await rebuildPdfAsPlainBytes(pdfBytes, {
      password: state.pdfPassword,
      pdfJsDoc: state.pdfDoc,
      scale: 1.75,
      format: "jpeg",
      quality: 0.92,
    });
  } catch (error) {
    throw new Error(
      error?.message ||
        "Could not decrypt this PDF for export. Check the password and try again.",
    );
  }
}

/**
 * Flattened copy: the same appearances autosave writes (Unicode fonts, wrapping, page rotation),
 * drawn into the page content. Form fields stay fillable. Never written over the opened file.
 */
async function buildAnnotatedPdfBytes({ stickerExport = "omit" } = {}) {
  const hasRedacts = state.annotations.some((a) => a.type === "redact");
  let sourceBytes;
  if (hasRedacts && state.pdfDoc) {
    if (state.rotation) throw new Error("Rotate the view back to 0° before exporting a copy with redactions.");
    status("Secure redacting pages (flattening)…");
    // Pass original bytes; burn rebuilds via pdf.js when encrypted (no ignoreEncryption).
    sourceBytes = await burnRedactedPages({
      pdfBytes: state.pdfBytes,
      pdfJsDoc: state.pdfDoc,
      annotations: scaleRedactAnnsForBurn(state.annotations, 1, 2),
      scale: 2,
      rotation: 0,
      PDFLib,
    });
  } else {
    sourceBytes = await ensurePlainPdfSourceBytes(state.pdfBytes);
  }
  const annotations = annotationsForFlatExport(annotationsForFile(), stickerExport);
  const { bytes, warnings } = await buildPdfFile({
    baseBytes: sourceBytes,
    annotations,
    docId: "",
    studyDeck: null,
    viewRotation: state.rotation || 0,
    flatten: true,
    outline: outlineForFile(),
  });
  if (warnings?.skipped?.length) console.warn("Annotations not drawn into the flattened copy:", warnings.skipped);
  const formFieldCount = annotations.filter((a) => a.type === "formtext" || a.type === "formcheck" || a.type === "sigfield").length;
  return { bytes, formFieldCount };
}

/** Prefer annotated bytes for protect/compress/unlock; Cancel = original only. */
async function resolveBytesForSecurityOp(opName) {
  const hasAnns = (state.annotations || []).length > 0;
  if (!hasAnns) {
    if (state.pdfPassword) {
      return {
        bytes: await ensurePlainPdfSourceBytes(state.pdfBytes),
        source: "plaintext",
      };
    }
    return { bytes: state.pdfBytes, source: "original" };
  }
  const includeAnns = window.confirm(
    `${opName}: include current annotations?\n\nOK = annotated PDF\nCancel = original PDF only`,
  );
  if (!includeAnns) {
    if (state.pdfPassword) {
      return {
        bytes: await ensurePlainPdfSourceBytes(state.pdfBytes),
        source: "plaintext",
      };
    }
    return { bytes: state.pdfBytes, source: "original" };
  }
  if (!confirmSecureRedactExportIfNeeded()) {
    throw new Error(`${opName} cancelled.`);
  }
  status(`Building annotated PDF for ${opName}…`);
  const { bytes } = await buildAnnotatedPdfBytes({ stickerExport: "omit" });
  return { bytes, source: "plaintext" };
}

function buildSigningRequestManifest() {
  const fields = state.annotations
    .filter((a) => a.type === "formtext" || a.type === "formcheck" || a.type === "sigfield")
    .map((a) => ({
      id: a.id,
      type: a.type,
      page: a.page,
      name:
        a.type === "formtext"
          ? `form.text.${a.id}`
          : a.type === "formcheck"
            ? `form.check.${a.id}`
            : `sigreq.${a.id}`,
      label: a.label || a.text || "",
      required: a.type === "sigfield",
    }));
  return {
    version: 1,
    createdAt: new Date().toISOString(),
    pdfName: state.pdfName || "document.pdf",
    fingerprint: state.pdfFingerprint || "",
    instructions: "Open the companion PDF in any AcroForm-capable viewer. Fill text/checkboxes and type or draw in each Sign here field.",
    fields,
  };
}

/** @param {{ type: string, page: number|string }[]} [annotations] page may be a composite key (board: "colId:page") */
function confirmSecureRedactExportIfNeeded(annotations = state.annotations) {
  const redactPages = new Set(annotations.filter((a) => a.type === "redact").map((a) => a.page));
  if (!redactPages.size) return true;
  return confirmHeavyIfNeeded("secureRedactExport", { redactPageCount: redactPages.size });
}

let printing = false;
/** Print the open PDF or board with every annotation drawn in (File › Print, Ctrl+P). */
async function printDocument() {
  if (printing) return;
  if (typeof notePrintPanel !== "undefined" && noteSurfaces.isDocOpen() && noteSurfaces.view("doc")?.kind === "md") {
    notePrintPanel.open();
    return;
  }
  if (!isBoardMode() && !state.pdfBytes) return status("Open a PDF to print it.");
  printing = true;
  try {
    let bytes;
    let title;
    if (isBoardMode()) {
      status("Preparing the board for printing…");
      const built = await buildBoardPdfForExport();
      if (!built) return status("Print cancelled.");
      bytes = built.bytes;
      title = built.board.name || "Board";
    } else {
      pruneEmptyTextAnnotations({ keepSelected: false });
      const stickerExport = await chooseStickerExportMode();
      if (stickerExport == null) return status("Print cancelled.");
      status("Preparing pages for printing…");
      bytes = (await buildAnnotatedPdfBytes({ stickerExport })).bytes;
      title = state.pdfName || "Document";
    }
    const pages = await renderPagesForPrint(pdfjsLib, bytes, {
      onProgress: (n, total) => status(`Preparing page ${n} of ${total} for printing…`),
    });
    status(`Printing ${pages.length} page${pages.length === 1 ? "" : "s"}…`);
    await printPages(pages, { title });
    status("");
  } catch (error) {
    handleError(error, "Couldn't print.");
  } finally {
    printing = false;
  }
}

async function exportPdf() {
  if (isBoardMode()) {
    await downloadBoardPdf();
    return;
  }
  if (!state.pdfBytes) return alert("Open a PDF first.");
  pruneEmptyTextAnnotations({ keepSelected: false });
  const stickerExport = await chooseStickerExportMode();
  if (stickerExport == null) {
    status("Export cancelled.");
    return;
  }
  if (!confirmSecureRedactExportIfNeeded()) {
    status("Export cancelled.");
    return;
  }
  status("Exporting one annotated PDF...");
  try {
    const { bytes, formFieldCount } = await buildAnnotatedPdfBytes({ stickerExport });
    downloadBlob(new Blob([bytes], { type: "application/pdf" }), state.pdfName.replace(/\.pdf$/i, "") + "-annotated.pdf");
    status(
      formFieldCount
        ? `Downloaded annotated PDF with ${formFieldCount} fillable field(s).`
        : "Downloaded annotated PDF."
    );
  } catch (error) {
    handleError(error, "Failed to export PDF.");
  }
}

/**
 * Run the single-document exporter against another document (a board PDF or the board paper)
 * by temporarily swapping it into `state`. The password is cleared so the open single
 * document's password is never applied to (or leaked into) a board export.
 */
async function withExportDocument(doc, fn) {
  const keys = ["pdfBytes", "pdfName", "annotations", "pdfDoc", "pageInfo", "dirty", "pdfFingerprint", "zoom", "rotation", "pdfPassword"];
  const prev = Object.fromEntries(keys.map((k) => [k, state[k]]));
  Object.assign(state, {
    pdfBytes: doc.pdfBytes,
    pdfName: doc.pdfName || "document.pdf",
    annotations: (doc.annotations || []).filter(
      (a) => !["text", "note", "changetext"].includes(a.type) || String(a.text || "").trim().length > 0,
    ),
    pdfDoc: doc.pdfDoc,
    pageInfo: doc.pageInfo || [],
    pdfFingerprint: doc.pdfFingerprint || "",
    zoom: Number(doc.zoom) || 1,
    rotation: Number(doc.rotation) || 0,
    pdfPassword: "",
  });
  try {
    return await fn();
  } finally {
    Object.assign(state, prev);
  }
}

/**
 * One PDF for the whole board: each PDF baked with the full exporter (secure redact, images,
 * fillable fields, Unicode-safe text), then a paper page for freeform items.
 * Prompts once for stickers / secure redaction. Returns null when the user cancels.
 */
async function buildBoardPdfForExport() {
  const board = getBoard();
  if (!board) {
    alert("Open a board first.");
    return null;
  }
  const combined = [
    ...board.columns.flatMap((c) => (c.annotations || []).map((a) => ({ ...a, page: `${c.id}:${a.page}` }))),
    ...(board.items || []).map((a) => ({ ...a, page: "paper" })),
  ];
  const stickerExport = await chooseStickerExportMode(combined);
  if (stickerExport == null) return null;
  if (!confirmSecureRedactExportIfNeeded(combined)) return null;

  const result = await exportBoardPdfBytes({
    buildColumnBytes: (col) => withExportDocument(col, () => buildAnnotatedPdfBytes({ stickerExport })),
    buildPaperBytes: async (paper) => {
      const blank = await PDFLib.PDFDocument.create();
      blank.addPage([paper.width, paper.height]);
      const blankBytes = await blank.save();
      const pdfDoc = await pdfjsLib.getDocument({ data: blankBytes.slice(0) }).promise;
      try {
        return await withExportDocument(
          { pdfBytes: blankBytes, pdfName: "board-paper.pdf", annotations: paper.annotations, pdfDoc },
          () => buildAnnotatedPdfBytes({ stickerExport }),
        );
      } finally {
        pdfDoc.destroy?.();
      }
    },
  });
  const note = result.skipped.length ? ` Skipped (see console): ${result.skipped.join(", ")}.` : "";
  return { ...result, board, note };
}

async function downloadBoardPdf() {
  try {
    status("Building board PDF…");
    const built = await buildBoardPdfForExport();
    if (!built) {
      status("Export cancelled.");
      return;
    }
    const name = (built.board.name || "board").replace(/\.pdf$/i, "");
    downloadBlob(new Blob([built.bytes], { type: "application/pdf" }), `${name}.pdf`);
    status(
      (built.formFieldCount
        ? `Downloaded board PDF with ${built.formFieldCount} fillable field(s).`
        : "Downloaded board PDF.") + built.note,
    );
  } catch (error) {
    handleError(error, "Failed to export board PDF.");
  }
}

/* ------------------------------------------------------------------ saving into the file */

let missingGlyphWarned = false;
let saveRetryTimer = 0;
/** Each failed autosave rebuilds the whole PDF; back off, then wait for Retry. */
const SAVE_RETRY_DELAYS_MS = [10_000, 30_000, 120_000];
let saveErrorStreak = 0;
let skippedWarnedKey = "";
/** Annotations the last build couldn't write; while non-zero the journal stays the source of truth. */
let lastBuildSkipped = 0;
let forceNextSave = false;

/** Can autosave write the open PDF back to where it came from? */
function hasFileSaveTarget() {
  if (!state.pdfBytes || !state.docId || isBoardMode() || state.saveBlocked) return false;
  if (state.pdfSourcePath && window.electronAPI?.writePdfAtomic) return true;
  if (state.pdfFileHandle?.createWritable && state.fileHandleWritable !== false) return true;
  return false;
}

function saveTargetLabel() {
  if (state.pdfSourcePath) return state.pdfSourcePath;
  if (state.pdfFileHandle) return state.pdfFileHandle.name || state.pdfName || "the opened file";
  return "";
}

/** The deck to embed: the Study panel's copy when it's loaded for this document, else what the file had. */
function currentEmbeddedDeck() {
  if (studyStore.deck && studyStore.docId && studyStore.docId === state.docId) {
    return deckToEmbedded(studyStore.deck) || state.embeddedStudyDeck;
  }
  return state.embeddedStudyDeck;
}

function annotationsForFile() {
  return state.annotations.filter(
    (a) => !["text", "note", "changetext"].includes(a.type) || String(a.text || "").trim().length > 0,
  );
}

/** Images placed before PNG conversion existed (e.g. WebP) can't be embedded; convert them in place. */
async function repairUnembeddableImages() {
  const bad = state.annotations.filter(
    (a) => (a.type === "image" || a.type === "signature") && a.imageDataUrl && !/^data:image\/(png|jpe?g)[;,]/i.test(a.imageDataUrl),
  );
  for (const ann of bad) {
    try {
      const fixed = await toEmbeddableImageDataUrl(ann.imageDataUrl);
      state.annotations = state.annotations.map((a) => (a.id === ann.id ? { ...a, imageDataUrl: fixed } : a));
    } catch {
      /* left as-is; reported as skipped below */
    }
  }
}

/** File bytes = base PDF (no editor annotations) + every annotation as a real, editable PDF annotation. */
async function buildCurrentFileBytes(baseBytes = null) {
  await pageEditsIdle();
  await repairUnembeddableImages();
  if (!baseBytes) baseBytes = state.pdfBytes;
  const { bytes, warnings } = await buildPdfFile({
    baseBytes,
    annotations: annotationsForFile(),
    docId: state.docId,
    studyDeck: currentEmbeddedDeck(),
    links: state.embeddedLinks,
    viewRotation: state.rotation || 0,
    outline: outlineForFile(),
  });
  if (warnings?.missingGlyphs && !missingGlyphWarned) {
    missingGlyphWarned = true;
    status(`${warnings.missingGlyphs} character(s) aren't in the bundled font; they were saved as □.`);
  }
  lastBuildSkipped = warnings?.skipped?.length || 0;
  if (warnings?.skipped?.length) {
    console.warn("Annotations not written to the PDF:", warnings.skipped);
    const key = warnings.skipped.join("|");
    if (key !== skippedWarnedKey) {
      skippedWarnedKey = key;
      const n = warnings.skipped.length;
      status(`${n} annotation${n === 1 ? "" : "s"} couldn't be written into the PDF and stay only in the app. Open the console for details.`);
    }
  }
  return bytes;
}

async function ensureHandleWritable(handle, { interactive = false } = {}) {
  if (!handle?.queryPermission) return true;
  const opts = { mode: "readwrite" };
  let perm = await handle.queryPermission(opts);
  if (perm === "prompt" && interactive) perm = await handle.requestPermission(opts);
  return perm === "granted";
}

/** One save of the open document into its file. Called by the save controller only. */
async function saveDocumentToFile() {
  const gen = openGeneration;
  const force = forceNextSave;
  forceNextSave = false;
  if (state.saveBlocked) return { ok: false, status: "readonly", message: state.saveBlocked };
  const bytes = await buildCurrentFileBytes();
  if (gen !== openGeneration) return { ok: true };

  if (state.pdfSourcePath && window.electronAPI?.writePdfAtomic) {
    const target = state.pdfSourcePath;
    const res = await window.electronAPI.writePdfAtomic({
      filePath: target,
      buffer: bytes,
      expectMtime: state.fileMtime || null,
      expectSize: state.fileSize || null,
      docId: state.docId,
      force,
    });
    if (gen !== openGeneration) return { ok: true };
    // Save As switched files while this write was in flight; its path/mtime belong to the old file.
    if (state.pdfSourcePath !== target) return { ok: true };
    if (!res?.ok) {
      if (res?.conflict === "missing") {
        return { ok: false, status: "conflict", conflict: "missing", message: `${state.pdfName} was moved, renamed or deleted.` };
      }
      if (res?.conflict) {
        return { ok: false, status: "conflict", conflict: "changed", message: `${state.pdfName} was changed by another program.` };
      }
      const readonly = res?.code === "EPERM" || res?.code === "EACCES";
      return { ok: false, status: readonly ? "readonly" : "error", code: res?.code || "", message: res?.error || "Save failed." };
    }
    state.fileMtime = res.mtimeMs || 0;
    state.fileSize = res.size || 0;
    if (res.path) state.pdfSourcePath = res.path;
    const loc = currentHomeLocation();
    if (loc && res.size) homeBrowser?.fileWritten?.(loc.root.id, loc.rel, { size: res.size, mtime: Math.round(res.mtimeMs || 0) });
    await carryOcrAfterSave(state.pdfSourcePath);
    return { ok: true };
  }

  if (state.pdfFileHandle?.createWritable) {
    try {
      if (!(await ensureHandleWritable(state.pdfFileHandle))) {
        state.fileHandleWritable = false;
        return { ok: false, status: "unlinked", message: `Click to re-enable saving to ${state.pdfFileHandle.name || state.pdfName}.` };
      }
      await writeToFileHandle(state.pdfFileHandle, bytes);
      return { ok: true };
    } catch (error) {
      if (error?.name === "NotAllowedError" || error?.name === "SecurityError") {
        state.fileHandleWritable = false;
        return { ok: false, status: "unlinked", message: `Click to re-enable saving to ${state.pdfFileHandle.name || state.pdfName}.` };
      }
      return { ok: false, status: "error", message: error?.message || String(error) };
    }
  }
  return { ok: false, status: "unlinked" };
}

/** Write pending edits now (before switching files, closing, Ctrl+S). Never throws. */
async function flushDocumentSave() {
  clearTimeout(journalTimer);
  if (journalTimer) writeAnnotationJournal({ pendingDisk: true });
  journalTimer = 0;
  const needsWrite = docSave.dirty || docSave.saving;
  if (needsWrite) status("Saving…");
  try {
    return await docSave.flush();
  } catch (error) {
    return { ok: false, status: "error", message: error?.message || String(error) };
  }
}

function renderSaveStatus({ status: st, message = "" } = {}) {
  const pill = $("saveStatusPill");
  clearTimeout(saveRetryTimer);
  saveRetryTimer = 0;
  if (st !== "error" && st !== "saving" && st !== "pending") saveErrorStreak = 0;
  if (st === "saved") {
    state.dirty = false;
    writeAnnotationJournal({ pendingDisk: lastBuildSkipped > 0 });
    updateHomeStats({ unsaved: false });
    if ($("docBanner")?.dataset.kind === "save") {
      hideDocBanner();
      syncRedactionBanner();
    }
  }
  if (!pill) return;
  const board = isBoardMode();
  const open = board || Boolean(state.pdfBytes && state.pdfDoc);
  pill.hidden = !open;
  if (!open) return;
  if (board) {
    pill.dataset.state = "board";
    pill.querySelector(".save-pill-text").textContent = "Save";
    pill.title = "Save the board as a PDF (Ctrl+S)";
    pill.setAttribute("aria-label", "Save the board as a PDF");
    return;
  }
  const where = saveTargetLabel();
  const linked = hasFileSaveTarget();
  const unlinkedTip = getCapability("saveAs").available
    ? "This copy isn't tied to a file on disk. Use Save As to choose where it's saved."
    : "This browser can't save into files. Save As downloads a copy with your edits.";
  let text = "";
  let title = "";
  let shown = st;
  switch (st) {
    case "pending":
    case "saving":
      text = "Saving…";
      title = where ? `Saving to ${where}` : "Saving…";
      break;
    case "saved":
      text = "Saved";
      title = `Saved to ${where}. Click to save now (Ctrl+S).`;
      break;
    case "conflict":
      text = "File changed on disk";
      title = message;
      showDocBanner(message || "The file changed on disk.", [
        { label: "Reload from disk", run: reloadFromDisk },
        { label: "Overwrite", run: () => overwriteAfterConflict() },
        { label: "Save a copy…", run: () => saveAnnotatedPdfAs({ forcePicker: true }) },
      ], { kind: "save", tone: "danger" });
      break;
    case "readonly":
      text = "Save As…";
      title = message || "This file can't be written. Use Save As to keep your changes.";
      if (state.dirty) {
        showDocBanner(title, [{ label: "Save As…", run: () => saveAnnotatedPdfAs({ forcePicker: true }) }], { kind: "save" });
      }
      break;
    case "error": {
      const delay = SAVE_RETRY_DELAYS_MS[saveErrorStreak];
      saveErrorStreak += 1;
      text = delay ? "Retrying…" : "Retry";
      title = message || "Save failed.";
      showDocBanner(`Can't save: ${title.replace(/\.?\s*$/, ".")} Your edits are kept in this app.`, [
        { label: "Retry", run: () => docSave.flush({ force: true }) },
        { label: "Save As…", run: () => saveAnnotatedPdfAs({ forcePicker: true }) },
      ], { kind: "save", tone: "danger" });
      if (delay) {
        saveRetryTimer = setTimeout(() => {
          if (docSave.status === "error") docSave.flush({ force: true });
        }, delay);
      }
      break;
    }
    case "unlinked":
      text = message ? "Saving paused" : "Save As…";
      title = message || unlinkedTip;
      break;
    default:
      shown = linked ? "saved" : "unlinked";
      text = linked ? "Saved" : "Save As…";
      title = linked ? `Edits save into ${where} automatically. Click to save now (Ctrl+S).` : unlinkedTip;
  }
  pill.dataset.state = shown;
  pill.querySelector(".save-pill-text").textContent = text;
  pill.title = title;
  pill.setAttribute("aria-label", `${text}. ${title}`);
  void addCloudToSavePill(pill, shown, text, title);
}

try { globalThis.electronAPI?.cloudVault?.onProgress?.((p) => { if (p?.phase === "idle" && $("saveStatusPill")?.dataset.state === "saved") renderSaveStatus(); }); } catch { /* not in the desktop app */ }

/** Online copy: say whether the saved file is also backed up online (only when its folder has a private copy). */
let cloudPillSeq = 0;
async function addCloudToSavePill(pill, shown, text, title) {
  const seq = ++cloudPillSeq;
  delete pill.dataset.cloud;
  const cv = globalThis.electronAPI?.cloudVault;
  const src = state.pdfSourcePath;
  if (!cv || shown !== "saved" || !src) return;
  let where = "off";
  try { where = await cv.fileState(src); } catch { return; }
  if (seq !== cloudPillSeq || pill.dataset.state !== "saved" || where === "off") return;
  const label = where === "online" ? "Saved · backed up" : "Saved · backing up soon";
  const extra = where === "online"
    ? "Saved on this computer and backed up in your private online copy."
    : "Saved on this computer. It goes into your private online copy within about 10 minutes.";
  pill.dataset.cloud = where;
  pill.querySelector(".save-pill-text").textContent = label;
  pill.title = `${extra} Click to save now (Ctrl+S).`;
  pill.setAttribute("aria-label", `${label}. ${extra}`);
}

async function onSavePillClick() {
  const st = $("saveStatusPill")?.dataset.state;
  if (st === "board" || st === "saved") return saveAnnotatedPdfAs();
  if (st === "unlinked" && state.pdfFileHandle && state.fileHandleWritable === false) {
    if (await ensureHandleWritable(state.pdfFileHandle, { interactive: true })) {
      state.fileHandleWritable = true;
      docSave.schedule();
      await docSave.flush({ force: true });
      return;
    }
  }
  if (st === "unlinked" || st === "readonly") return saveAnnotatedPdfAs({ forcePicker: true });
  if (st === "error") return docSave.flush({ force: true });
  if (st === "conflict") return renderSaveStatus({ status: "conflict", message: docSave.message });
}

async function overwriteAfterConflict() {
  forceNextSave = true;
  hideDocBanner();
  docSave.schedule();
  await docSave.flush({ force: true });
}

async function reloadFromDisk() {
  if (!state.pdfSourcePath || !window.electronAPI?.readPdfFile) return;
  if (state.dirty && !window.confirm("Reload the file from disk? Edits made here since the last save will be lost.")) return;
  try {
    const read = await window.electronAPI.readPdfFile(state.pdfSourcePath);
    docSave.reset("idle");
    state.dirty = false;
    writeAnnotationJournal({ pendingDisk: false });
    await openDocumentFromElectronRead(read, state.pdfSourcePath, { reload: true });
  } catch (error) {
    handleError(error, "Couldn't reload the file.");
  }
}

function showDocBanner(text, actions = [], { kind = "", tone = "" } = {}) {
  const el = $("docBanner");
  if (!el) return;
  el.hidden = false;
  el.dataset.kind = kind;
  el.dataset.tone = tone;
  el.querySelector(".doc-banner-text").textContent = text;
  const box = el.querySelector(".doc-banner-actions");
  box.innerHTML = "";
  for (const action of actions) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn-secondary";
    btn.textContent = action.label;
    btn.onclick = () => Promise.resolve(action.run()).catch((error) => handleError(error, `${action.label} failed.`));
    box.append(btn);
  }
}

function hideDocBanner() {
  const el = $("docBanner");
  if (!el) return;
  el.hidden = true;
  el.dataset.kind = "";
}

/**
 * Redaction boxes autosave as visual covers only; the text underneath stays in the file until
 * the user applies them. Save problems keep priority over this banner.
 */
function syncRedactionBanner() {
  const el = $("docBanner");
  if (!el) return;
  const kind = el.hidden ? "" : el.dataset.kind;
  if (kind === "save") return;
  const n = state.pdfDoc && !isBoardMode() ? state.annotations.filter((a) => a.type === "redact").length : 0;
  if (!n) {
    if (kind === "redact") hideDocBanner();
    return;
  }
  showDocBanner(
    `${n} redaction${n === 1 ? "" : "s"} not applied — the text underneath is still in the file.`,
    [{ label: "Apply redactions", run: applyPendingRedactions }],
    { kind: "redact" },
  );
}

/**
 * Files saved by older versions had edits burned into the page (no editable data). They look like
 * pdf-lib output with none of our annotations; say so once per document so it isn't a surprise.
 */
async function maybeNoteFlattenedLegacyFile(opeCount) {
  if (opeCount || !state.pdfDoc || !state.docId) return;
  const key = `pdfEditor.flatNote.${state.docId}`;
  if (localStorage.getItem(key)) return;
  const docId = state.docId;
  let producer = "";
  try {
    const meta = await state.pdfDoc.getMetadata();
    producer = `${meta?.info?.Producer || ""} ${meta?.info?.Creator || ""}`;
  } catch {
    return;
  }
  if (!/pdf-lib/i.test(producer) || docId !== state.docId) return;
  localStorage.setItem(key, "1");
  const el = $("docBanner");
  if (el && !el.hidden) return;
  showDocBanner(
    "Edits saved by an older version of this app are part of the page and can't be selected. New edits stay editable.",
    [{ label: "Got it", run: () => hideDocBanner() }],
    { kind: "legacy" },
  );
}

async function applyPendingRedactions() {
  await pageEditsIdle();
  const redacts = state.annotations.filter((a) => a.type === "redact");
  if (!redacts.length || !state.pdfDoc || !state.pdfBytes) return;
  if (state.rotation) {
    status("Rotate the view back to 0° before applying redactions.");
    return;
  }
  const pages = new Set(redacts.map((a) => a.page)).size;
  const ok = window.confirm(
    `Apply ${redacts.length} redaction${redacts.length === 1 ? "" : "s"}?\n\n` +
      `${pages} page${pages === 1 ? "" : "s"} will be turned into ${pages === 1 ? "an image" : "images"}, so the text under each box is permanently removed. ` +
      "Other edits on those pages stay editable. This can't be undone.",
  );
  if (!ok) return;
  status("Applying redactions…");
  for (const a of redacts) ocrSkipSet().add(a.page);
  const burned = await burnRedactedPages({
    pdfBytes: state.pdfBytes,
    pdfJsDoc: state.pdfDoc,
    annotations: scaleRedactAnnsForBurn(redacts, 1, 2),
    scale: 2,
    rotation: 0,
    PDFLib,
  });
  const ids = new Set(redacts.map((a) => a.id));
  await applyDocOpsBytes(burned, () => {
    state.annotations = state.annotations.filter((a) => !ids.has(a.id));
  });
  syncRedactionBanner();
  status(`Applied ${redacts.length} redaction${redacts.length === 1 ? "" : "s"}.`);
}

/** Ctrl+S / Save: write into the opened file now; Save As (or no file yet) picks a new location. */
async function saveAnnotatedPdfAs({ forcePicker = false } = {}) {
  if (isBoardMode()) {
    return saveBoardAsPdf({ forcePicker });
  }
  if (!state.pdfBytes) return alert("Open a PDF first.");
  pruneEmptyTextAnnotations({ keepSelected: false });
  try {
    if (!forcePicker && hasFileSaveTarget()) {
      docSave.schedule();
      const res = await docSave.flush({ force: true });
      if (res?.ok) status(`Saved to ${saveTargetLabel()}.`);
      return;
    }
    await saveDocumentAsNewFile();
  } catch (error) {
    handleError(error, "Failed to save PDF.");
  }
}

/** Save As: write base + annotations to a new file and keep editing that file. */
async function saveDocumentAsNewFile() {
  await pageEditsIdle();
  const wasLinked = Boolean(state.pdfSourcePath || state.pdfFileHandle);
  const encrypted = Boolean(state.pdfPassword) || isEncryptedPdf(state.pdfBytes);
  const base = encrypted ? await ensurePlainPdfSourceBytes(state.pdfBytes) : state.pdfBytes;
  const prevDocId = state.docId;
  // The copy starts with this file's deck: embedded in it, and as its own study file.
  await studyStore.flush().catch(() => {});
  const deckCopy = currentEmbeddedDeck();
  state.embeddedStudyDeck = deckCopy;
  // A copy of a file that already has an id gets its own, so the two never share notes or a deck.
  if (wasLinked) state.docId = newDocId();
  const bytes = await buildCurrentFileBytes(base);
  const defaultName = state.pdfName || "document.pdf";
  let label = "";
  if (window.electronAPI?.savePdfAs) {
    const dir = state.pdfSourcePath ? state.pdfSourcePath.replace(/[\\/][^\\/]*$/, "") : "";
    const res = await window.electronAPI.savePdfAs({
      defaultPath: dir ? `${dir}\\${defaultName}` : defaultName,
      buffer: bytes,
      docId: state.docId,
    });
    if (!res || res.ok === false) {
      state.docId = prevDocId;
      if (res?.error) throw new Error(res.error);
      status("Save cancelled.");
      return;
    }
    state.pdfSourcePath = res.path;
    state.pdfFileHandle = null;
    state.fileHandleKey = "";
    state.fileMtime = res.mtimeMs || 0;
    state.fileSize = res.size || 0;
    state.pdfName = res.path.split(/[/\\]/).pop() || defaultName;
    label = res.path;
  } else if (canUseSaveFilePicker()) {
    const handle = await pickSavePdfHandleAndWrite({ suggestedName: defaultName, data: new Blob([bytes], { type: "application/pdf" }) });
    if (!handle) {
      state.docId = prevDocId;
      status("Save cancelled.");
      return;
    }
    state.pdfFileHandle = handle;
    state.fileHandleWritable = true;
    state.pdfSourcePath = "";
    state.fileHandleKey = "";
    if (handle.name) state.pdfName = handle.name;
    label = handle.name || defaultName;
  } else {
    state.docId = prevDocId;
    downloadBlob(new Blob([bytes], { type: "application/pdf" }), defaultName);
    status("Downloaded a copy with your edits (this browser can't save into files directly).");
    return;
  }
  if (encrypted) {
    state.pdfBytes = toArrayBuffer(base);
    state.pdfPassword = "";
  }
  state.saveBlocked = "";
  state.pdfFingerprint = state.docId;
  state.homeSource = null;
  if (deckCopy?.markdown && state.pdfSourcePath && window.electronAPI?.studyNoteWrite) {
    // expectMtime 0: never overwrite a study file that's already next to the new name.
    await window.electronAPI.studyNoteWrite(state.pdfSourcePath, deckCopy.markdown, 0).catch(() => {});
  }
  studyPanel.documentChanged();
  updateFileNameLabel();
  docSave.markSaved();
  state.dirty = false;
  writeAnnotationJournal({ pendingDisk: false });
  if (state.pdfFileHandle) await rememberFileHandle(state.pdfFileHandle).catch(() => {});
  docTabs.retarget(currentTabInfo());
  await persistSession({ bytes: true }).catch(() => {});
  if (state.pdfSourcePath) await carryOcrAfterSave(state.pdfSourcePath);
  status(`Saved to ${label}. Edits now save into this file.`);
}

function toArrayBuffer(bytes) {
  if (bytes instanceof ArrayBuffer) return bytes;
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
}

/** Export flattened copy: every edit burned into the page, always written to a new file. */
async function exportFlattenedCopy() {
  if (isBoardMode()) return downloadBoardPdf();
  if (!state.pdfBytes) return alert("Open a PDF first.");
  pruneEmptyTextAnnotations({ keepSelected: false });
  const stickerExport = await chooseStickerExportMode();
  if (stickerExport == null) return status("Export cancelled.");
  if (!confirmSecureRedactExportIfNeeded()) return status("Export cancelled.");
  status("Building flattened copy…");
  try {
    const { bytes } = await buildAnnotatedPdfBytes({ stickerExport });
    const name = `${(state.pdfName || "document.pdf").replace(/\.pdf$/i, "")}-flattened.pdf`;
    if (window.electronAPI?.savePdfAs) {
      const dir = state.pdfSourcePath ? state.pdfSourcePath.replace(/[\\/][^\\/]*$/, "") : "";
      const res = await window.electronAPI.savePdfAs({ defaultPath: dir ? `${dir}\\${name}` : name, buffer: bytes });
      if (!res) return status("Export cancelled.");
      if (res.ok === false) throw new Error(res.error || "Export failed.");
      status(`Exported flattened copy to ${res.path}. You're still editing ${state.pdfName}.`);
      return;
    }
    if (canUseSaveFilePicker()) {
      const handle = await pickSavePdfHandleAndWrite({ suggestedName: name, data: new Blob([bytes], { type: "application/pdf" }) });
      if (!handle) return status("Export cancelled.");
      status(`Exported flattened copy “${handle.name || name}”.`);
      return;
    }
    downloadBlob(new Blob([bytes], { type: "application/pdf" }), name);
    status("Downloaded flattened copy.");
  } catch (error) {
    handleError(error, "Failed to export flattened copy.");
  }
}

/* Browser mode: remember the file handle so a restored session can keep saving into the file. */
const HANDLE_KEY_PREFIX = "fileHandle:";

async function rememberFileHandle(handle) {
  if (!handle || !state.docId) return;
  const key = `${HANDLE_KEY_PREFIX}${state.docId}`;
  try {
    await putDb(key, handle);
    state.fileHandleKey = key;
  } catch {
    /* handles aren't cloneable in every browser */
  }
}

async function recallFileHandle(key) {
  if (!key) return null;
  try {
    const handle = await getDb(key);
    return handle && typeof handle.getFile === "function" ? handle : null;
  } catch {
    return null;
  }
}

/**
 * Board Save — same UX as single-doc Save (Electron overwrite / FSA / Download).
 * Artifact is a PDF; editable layout stays in session / Drive board.json.
 */
async function saveBoardAsPdf({ forcePicker = false } = {}) {
  const board = getBoard();
  if (!board) return alert("Open a board first.");
  status("Saving board as PDF…");
  try {
    const built = await buildBoardPdfForExport();
    if (!built) {
      status("Save cancelled.");
      return;
    }
    const { bytes, formFieldCount, note } = built;
    const fieldsNote = formFieldCount ? ` (${formFieldCount} fillable field(s))` : "";
    const blob = new Blob([bytes], { type: "application/pdf" });
    const defaultName = (board.name || "board").replace(/\.pdf$/i, "") + ".pdf";
    let savedLabel = "";
    let nextPath = getBoardSourcePath();
    // FSA handle lives on the in-memory board only (handles can't go in localStorage).
    let nextHandle = board._saveHandle || null;

    if (!forcePicker && nextPath && window.electronAPI?.writePdfFile) {
      const savedPath = await window.electronAPI.writePdfFile({
        filePath: nextPath,
        buffer: bytes,
      });
      savedLabel = savedPath || nextPath;
      nextPath = savedLabel;
    } else if (window.electronAPI?.savePdfFile) {
      const savedPath = await window.electronAPI.savePdfFile({
        defaultPath: defaultName,
        buffer: bytes,
        filePath: forcePicker ? undefined : nextPath || undefined,
      });
      if (!savedPath) {
        status("Save cancelled.");
        return;
      }
      nextPath = savedPath;
      savedLabel = savedPath;
    } else if (!forcePicker && nextHandle?.createWritable) {
      try {
        await writeToFileHandle(nextHandle, blob);
        savedLabel = nextHandle.name || defaultName;
      } catch (error) {
        if (error?.name === "AbortError") {
          status("Save cancelled.");
          return;
        }
        console.warn("In-place board save failed, trying picker:", error);
        nextHandle = null;
      }
    }

    if (!savedLabel && canUseSaveFilePicker()) {
      const handle = await pickSavePdfHandleAndWrite({
        suggestedName: defaultName,
        data: blob,
      });
      if (!handle) {
        status("Save cancelled.");
        return;
      }
      nextHandle = handle;
      savedLabel = handle.name || defaultName;
      nextPath = "";
    }

    if (!savedLabel) {
      downloadBlob(blob, defaultName.replace(/\.pdf$/i, "") + "-board.pdf");
      board.dirty = false;
      await flushBoardPersist();
      status(`Downloaded board PDF${fieldsNote} (this browser cannot overwrite a known path).${note}`);
      return;
    }

    setBoardSourcePath(nextPath);
    board._saveHandle = nextPath ? null : nextHandle;
    board.dirty = false;
    await flushBoardPersist();
    status(`Saved board PDF${fieldsNote} to ${savedLabel}.${note}`);
  } catch (error) {
    handleError(error, "Failed to save board PDF.");
  }
}

async function exportForSigning() {
  if (!state.pdfBytes) return alert("Open a PDF first.");
  const sigFields = state.annotations.filter((a) => a.type === "sigfield");
  if (!sigFields.length) {
    return alert("Place at least one Sign Field (drag with the Sign Field tool), then export again.");
  }
  pruneEmptyTextAnnotations({ keepSelected: false });
  if (!confirmSecureRedactExportIfNeeded()) {
    status("Export cancelled.");
    return;
  }
  status("Building signature request package…");
  try {
    const { bytes, formFieldCount } = await buildAnnotatedPdfBytes();
    const base = state.pdfName.replace(/\.pdf$/i, "") || "document";
    downloadBlob(new Blob([bytes], { type: "application/pdf" }), `${base}-for-signing.pdf`);
    downloadBlob(
      new Blob([JSON.stringify(buildSigningRequestManifest(), null, 2)], { type: "application/json" }),
      `${base}-signing-request.json`
    );
    status(`Exported fillable form package: PDF + request JSON (${formFieldCount} AcroForm field(s), ${sigFields.length} signature request(s)).`);
  } catch (error) {
    handleError(error, "Failed to export signing package.");
  }
}

async function openPdfFromFile(file, password = "", { fileHandle = null, sourcePath = "", fileHandleKey = "", rotation = 0 } = {}) {
  setDebugStage("openPdfFromFile:entry");
  const arrayBuffer = await file.arrayBuffer();
  setDebugStage(`openPdfFromFile:bytes:${arrayBuffer?.byteLength || 0}`);
  await openPdfFromArrayBuffer(file.name, arrayBuffer, password, { fileHandle, sourcePath, fileHandleKey, rotation });
}

function isHtmlFile(fileOrName) {
  if (!fileOrName) return false;
  if (typeof fileOrName === "string") {
    return /\.html?$/i.test(fileOrName);
  }
  const name = String(fileOrName.name || "");
  const type = String(fileOrName.type || "").toLowerCase();
  return type.includes("text/html") || /\.html?$/i.test(name);
}

function isPdfFile(fileOrName) {
  if (!fileOrName) return false;
  if (typeof fileOrName === "string") {
    return /\.pdf$/i.test(fileOrName);
  }
  const name = String(fileOrName.name || "");
  const type = String(fileOrName.type || "").toLowerCase();
  return type.includes("pdf") || /\.pdf$/i.test(name);
}

/** Markdown, plain text, JSON, YAML, TOML, or HTML: opens in the note viewer/editor (HTML = sandboxed preview). */
function isNoteFile(fileOrName) {
  const name = typeof fileOrName === "string" ? fileOrName : String(fileOrName?.name || "");
  return /\.(md|markdown|txt|json|ya?ml|toml|csv|html|htm)$/i.test(name);
}

function isDocxFile(fileOrName) {
  const name = typeof fileOrName === "string" ? fileOrName : String(fileOrName?.name || "");
  return /\.docx$/i.test(name);
}

/**
 * A Word file on disk opens in the Word editor (js/viewers/wordEditor.js). Without a path there is nowhere to save
 * to, so it opens as a Markdown note, as it always did.
 * @param {string} fileName
 * @param {ArrayBuffer|Uint8Array} bytes
 * @param {string} [path]
 */
async function openDocxFromBytes(fileName, bytes, path = "") {
  if (path && window.electronAPI?.officeInfo) {
    await openViewerFromBytes(fileName, bytes, { path, kind: "docx" });
    return;
  }
  const { docxToMarkdown, suggestMarkdownNameFromDocx } = await import("./core/docxImport.js");
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  const ab = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
  const { markdown } = await docxToMarkdown(ab);
  const mdName = suggestMarkdownNameFromDocx(fileName);
  const head = `---\ntype: note\ndate: ${new Date().toISOString().slice(0, 10)}\nsource: ${JSON.stringify(String(fileName || "document.docx"))}\ntags: [type/note]\n---\n\n`;
  await noteSurfaces.openDocText(head + (markdown || ""), mdName);
  status(`Opened “${fileName || mdName}” as text. Save the note to keep a .md copy.`);
}

/** Open a PDF by path (a link in a note, the pop-out window) and jump to a page. */
async function openPdfPathAt(pdfPath, page = 0) {
  if (!window.electronAPI?.readPdfFile) {
    status("Opening linked PDFs needs the desktop app.");
    return;
  }
  try {
    noteSurfaces.closeDoc();
    if (await focusExistingTab({ sourcePath: pdfPath })) {
      if (page && state.pdfDoc && page <= state.pdfDoc.numPages) scrollToPage(page, true);
      return;
    }
    if (!(state.pdfDoc && samePath(pdfPath, state.pdfSourcePath))) {
      const read = await window.electronAPI.readPdfFile(pdfPath);
      await openDocumentFromElectronRead(read, pdfPath);
    } else {
      hideDriveLibraryView();
    }
    if (page && state.pdfDoc && page <= state.pdfDoc.numPages) scrollToPage(page, true);
  } catch (error) {
    handleError(error, "Couldn't open the linked PDF.");
  }
}

function htmlNameToPdfName(fileName) {
  const base = String(fileName || "document").replace(/\.html?$/i, "");
  return `${base || "document"}.pdf`;
}

async function openHtmlAsPdf(file) {
  const html = await file.text();
  const title = String(file.name || "").replace(/\.html?$/i, "") || "HTML document";
  const bytes = await runTask("htmlToPdf", async (update) =>
    htmlToPdf(html, {
      title,
      pageSize: "letter",
      onProgress: ({ progress, message }) => update({ progress, message }),
    }),
  );
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
  await openPdfFromArrayBuffer(htmlNameToPdfName(file.name), buf);
  status(`Converted HTML to PDF and opened “${htmlNameToPdfName(file.name)}”.`);
}

/** Palette: convert the open HTML note (or a picked .html) to a PDF tab. */
async function convertOpenHtmlToPdf() {
  const note = activeNote();
  const view = note ? noteSurfaces.view(note) : null;
  if (view?.kind === "html") {
    const html = view.liveText?.() ?? "";
    const name = (view.path || view.title || "document").replace(/^.*[\\/]/, "");
    const fileName = /\.html?$/i.test(name) ? name : `${name || "document"}.html`;
    const bytes = await runTask("htmlToPdf", async (update) =>
      htmlToPdf(html, {
        title: String(fileName).replace(/\.html?$/i, "") || "HTML document",
        pageSize: "letter",
        onProgress: ({ progress, message }) => update({ progress, message }),
      }),
    );
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
    await openPdfFromArrayBuffer(htmlNameToPdfName(fileName), buf);
    status(`Converted HTML to PDF and opened “${htmlNameToPdfName(fileName)}”.`);
    return;
  }
  const file = $("htmlToPdfInput")?.files?.[0];
  if (file) {
    await openHtmlAsPdf(file);
    return;
  }
  status("Open an .html file first, or use Tools → HTML to PDF.");
}

async function openDocumentFromFile(file, password = "", { fileHandle = null, sourcePath = "" } = {}) {
  if (!file) return;
  if (isNoteFile(file)) {
    const notePath = sourcePath || window.electronAPI?.getPathForFile?.(file) || "";
    if (notePath && window.electronAPI?.readTextFile) await noteSurfaces.openDoc(notePath);
    else await noteSurfaces.openDocText(await file.text(), file.name, { handle: fileHandle });
    return;
  }
  if (isDocxFile(file)) {
    await openDocxFromBytes(file.name, await file.arrayBuffer(), sourcePath || window.electronAPI?.getPathForFile?.(file) || "");
    return;
  }
  if (isViewerFileName(file.name)) {
    await openViewerFromBytes(file.name, await file.arrayBuffer(), { path: sourcePath, kind: openKindForName(file.name) });
    return;
  }
  if (isPdfFile(file)) {
    await openPdfFromFile(file, password, { fileHandle, sourcePath });
    return;
  }
  throw new Error("Unsupported file type. Open a PDF, Word, PowerPoint, Excel, image, media, Markdown, text or HTML file.");
}

async function openDocumentFromElectronRead(read, sourcePath = "", { reload = false, rotation = 0 } = {}) {
  if (!read?.buffer) return;
  const fileName = read.fileName || "Opened.pdf";
  const bytes = new Uint8Array(read.buffer);
  const kind = read.kind || (isDocxFile(fileName) ? "docx" : isHtmlFile(fileName) ? "html" : isNoteFile(fileName) ? "md" : "pdf");
  if (kind === "docx" || isDocxFile(fileName)) {
    if (!bytes.byteLength) throw new Error("That Word file is empty or couldn't be read.");
    await openDocxFromBytes(fileName, bytes, read.path || sourcePath || "");
    return;
  }
  if (kind === "pptx" || kind === "sheet" || kind === "media" || kind === "image" || isViewerFileName(fileName)) {
    if (!bytes.byteLength) throw new Error("That file is empty or couldn't be read.");
    await openViewerFromBytes(fileName, bytes, { path: read.path || sourcePath || "", kind: kind || openKindForName(fileName) });
    return;
  }
  if (kind === "md" || kind === "txt" || kind === "html" || isNoteFile(fileName)) {
    const notePath = read.path || sourcePath;
    if (notePath && window.electronAPI?.readTextFile) await noteSurfaces.openDoc(notePath);
    else {
      const text = new TextDecoder("utf-8").decode(bytes);
      await noteSurfaces.openDocText(text, fileName);
    }
    return;
  }
  await openPdfFromArrayBuffer(
    fileName,
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    "",
    {
      sourcePath: read.path || sourcePath || "",
      fileMtime: read.mtimeMs || 0,
      fileSize: read.size || 0,
      readOnly: Boolean(read.readOnly),
      reload,
      rotation,
    },
  );
}

function samePath(a, b) {
  return Boolean(a && b) && String(a).replace(/\//g, "\\").toLowerCase() === String(b).replace(/\//g, "\\").toLowerCase();
}

/**
 * Open PDF bytes as the current document.
 * - Our saved annotations are read out of the file and the screen renders a copy without them.
 * - The file's location (path / handle / mtime) is kept so autosave writes back into it.
 * - A newer open started while this one is still loading wins; this one stops.
 */
async function openPdfFromArrayBuffer(
  fileName,
  arrayBuffer,
  password = "",
  { fileHandle = null, sourcePath = "", fileHandleKey = "", fileMtime = 0, fileSize = 0, readOnly = false, docIdHint = "", reload = false, fitMode = "", rotation = 0 } = {},
) {
  const landView = reload ? null : nextOpenView;
  nextOpenView = null;
  if (isBoardMode()) {
    const dirty = isBoardDirty();
    const ok = !dirty || window.confirm("Leave the board and open this PDF? Unsaved board changes are kept in local session until Drive save.");
    if (!ok) return;
    await exitBoardMode({ clearSession: false });
  }
  if (!reload) noteSurfaces.closeDoc();
  if (!reload) {
    const openKey = tabKey({ sourcePath, fileHandleKey, docId: docIdHint || "" });
    const existing = openKey ? docTabs.findByKey(openKey) : null;
    if (sourcePath && state.pdfDoc && samePath(sourcePath, state.pdfSourcePath)) {
      hideDriveLibraryView();
      status(`${state.pdfName} is already open.`);
      return;
    }
    if (!sourcePath && fileHandleKey && state.pdfDoc && fileHandleKey === state.fileHandleKey) {
      hideDriveLibraryView();
      status(`${state.pdfName} is already open.`);
      return;
    }
    // activate→openTab for this tab: continue into the open (do not re-enter focusExistingTab).
    if (existing && docTabs.openingId === existing.id) {
      /* fall through */
    } else if (existing) {
      // Second open of a file already in a tab: focus it; never open a duplicate if focus fails.
      if (await focusExistingTab({ sourcePath, fileHandleKey, docId: docIdHint || "" })) return;
      hideDriveLibraryView();
      status(`${existing.name} is already open.`);
      return;
    }
  }
  const openTimer = perfTimer("open");
  perfOpenStarted(perfClassifyVisiblePages);
  const leavingKey = !reload && currentTabInfo() ? tabKey(currentTabInfo()) : "";
  const leavingDirty = Boolean(currentTabInfo()?.dirty);
  if (!reload) await docTabs.noteLeaving();
  // The current document's edits land in its own file before anything is replaced.
  let leftFlush = null;
  if (!reload) leftFlush = await flushDocumentSave();
  if (leavingKey && leftFlush && leftFlush.ok !== false) docTabs.setTabDirty(leavingKey, false);
  else if (leavingKey && leavingDirty && leftFlush && leftFlush.ok === false) docTabs.setTabDirty(leavingKey, true);
  openTimer.lap("flushPrevious");
  if (!reload) status(`Opening ${fileName}…`);
  const gen = ++openGeneration;
  const stale = () => gen !== openGeneration;

  const original = arrayBuffer.slice(0);
  // Hashing runs off the main thread; read the file's saved edits meanwhile.
  const hashing = sha256(original);
  let opened = { docId: "", annotations: [], studyDeck: null, baseBytes: null, opeCount: 0 };
  let saveBlocked = "";
  // A different file starts upright (like Chrome); a reload of the same file keeps the view's turn.
  const viewRotation = reload ? state.rotation || 0 : ((Math.round((Number(rotation) || 0) / 90) * 90) % 360 + 360) % 360;
  try {
    opened = await openPdfFile(original, { viewRotation });
  } catch (error) {
    if (/encrypt/i.test(error?.message || "")) {
      saveBlocked = "This PDF is encrypted, so edits can't be saved into it. Use Save As to keep an editable copy.";
    } else {
      console.warn("Couldn't read saved edits from this PDF", error);
    }
  }
  // Owner-password files open without a prompt and skip the parse above (no editor markers),
  // but pdf-lib can't write into them; without this every autosave fails and retries forever.
  if (!saveBlocked && isEncryptedPdf(original)) {
    saveBlocked = "This PDF is encrypted, so edits can't be saved into it. Use Save As to keep an editable copy.";
  }
  openTimer.lap("readSavedEdits");
  const contentHash = await hashing;
  openTimer.lap("hash");
  if (stale()) return;
  // The file changed on disk (or turned) since its tab was left: its old pixels would mislead.
  const snap = landView?.snapshot;
  const view = landView && {
    ...landView,
    snapshot: snap && snap.hash === contentHash && snap.rotation === viewRotation ? snap : null,
  };
  const renderBytes = opened.baseBytes ? toArrayBuffer(opened.baseBytes) : original;

  state.homeSource = null;
  state.pdfName = fileName;
  state.rotation = viewRotation;
  updateFileNameLabel();
  await resetForNewPdf();
  openTimer.lap("reset");
  if (stale()) return;
  // `original` is already this open's own copy.
  state.pdfBytes = renderBytes === original ? original : renderBytes.slice(0);
  state.contentHash = contentHash;
  state.pdfFileHandle = fileHandle || null;
  state.pdfSourcePath = sourcePath || "";
  state.fileMtime = Number(fileMtime) || 0;
  state.fileSize = Number(fileSize) || 0;
  state.saveBlocked = saveBlocked || (readOnly ? `${fileName} is read-only. Use Save As to keep your changes.` : "");
  if (fitMode) state.viewerFitMode = fitMode;

  const ident = resolveDocIdentity({
    fileDocId: opened.docId || docIdHint,
    sourcePath,
    contentHash,
    recent: listRecentPdfs(),
  });
  state.docId = ident.docId;
  state.pdfFingerprint = ident.docId;
  migrateLegacyDocData(ident.legacyKeys, ident.docId);
  state.embeddedStudyDeck = opened.studyDeck || null;
  state.embeddedLinks = opened.links || null;

  let pw = password || "";
  // Pages appear while loadPdf is still running; marks made then would be replaced by the
  // file's annotations below, so the page ignores input until they're in place.
  docOpening = true;
  docOpeningGen = gen;
  try {
    try {
      state.pdfPassword = pw;
      await loadPdf(state.pdfBytes, pw, { view });
    } catch (error) {
      if (stale()) return;
      const needsPassword = /password/i.test(`${error?.name || ""} ${error?.message || ""}`);
      if (!needsPassword) throw error;
      pw = prompt("This PDF is password protected. Enter password:") || "";
      if (!pw) throw new Error("Password required to open this PDF.");
      state.pdfPassword = pw;
      state.saveBlocked = "This PDF is password protected, so edits can't be saved into it. Use Save As to keep an editable copy.";
      await loadPdf(state.pdfBytes, pw, { view });
    }
  } finally {
    // A newer open that already started loading owns the flag.
    if (docOpeningGen === gen) docOpening = false;
  }
  openTimer.lap("loadPdf");
  if (stale()) return;
  recorderPanel?.refreshLinked();

  // Annotations: the file is the source of truth; the local journal only wins when it holds
  // edits that never reached the file (crash / app closed mid-save) or the file has none yet.
  let journal = readJournal(state.docId);
  // Annotations the file still shows but whose data couldn't be read stay in the base bytes;
  // replaying them from the journal would write a second copy on every save.
  const unreadable = new Set(opened.unreadableIds || []);
  if (unreadable.size && Array.isArray(journal?.annotations)) {
    journal = { ...journal, annotations: journal.annotations.filter((a) => !unreadable.has(a.id)) };
  }
  const journalAnns = Array.isArray(journal?.annotations) ? journal.annotations : null;
  const journalNewer =
    journal?.pendingDisk && (!state.fileMtime || Date.parse(journal.journaledAt || 0) > state.fileMtime);
  let needsSave = false;
  if (opened.opeCount > 0) {
    if (journalAnns && journalNewer) {
      applyProjectAnnotationsQuiet(journal);
      needsSave = true;
      status(`Recovered unsaved edits for ${fileName}.`);
    } else {
      applyProjectAnnotationsQuiet(buildV5ProjectData({ annotations: opened.annotations }));
    }
  } else if (journalAnns?.length) {
    applyProjectAnnotationsQuiet(journal);
    needsSave = true;
  } else {
    applyProjectAnnotationsQuiet(null);
  }
  if (journalNewer && Array.isArray(journal?.outline)) {
    state.outline = { items: normalizeOutline(journal.outline), dirty: true, gen: openGeneration };
    needsSave = true;
    outlineEditor.render();
  }
  state.dirty = needsSave;
  if (needsSave) {
    scheduleAnnotationJournal();
    docSave.schedule();
  } else {
    renderSaveStatus({ status: "idle" });
  }
  // Awaited so the tab is keyed by the stored handle, which is what survives a restart.
  if (fileHandle) await rememberFileHandle(fileHandle).catch(() => {});
  if (stale()) return;
  studyPanel.documentChanged();
  syncRedactionBanner();
  // A file this version saved has a doc id even when it holds no annotations.
  maybeNoteFlattenedLegacyFile(opened.opeCount || (opened.docId ? 1 : 0)).catch(() => {});
  openTimer.lap("annotations");
  // Session bytes can finish after the document is interactive — don't hold the open on disk I/O.
  const persisting = persistSession({ bytes: true }).catch((error) => {
    console.warn("persistSession after open failed", error);
  });
  if (!reload) docTabs.noteOpened(currentTabInfo());
  trackHomeOpen().catch(() => {});
  if (sourcePath || fileHandle) pullNewerDriveNotes().catch(() => {});
  warmSaveEngine();
  void persisting.then(() => openTimer.lap("persistSession"));
  openTimer.end();
  if (stale()) return;
  if (sourcePath) void ensureAnnotCollab(sourcePath);
  return true;
}

/** The open document as the tab bar sees it; null with nothing open or in board mode. */
function currentTabInfo() {
  if (!state.pdfDoc || isBoardMode()) return null;
  return {
    name: state.pdfName,
    sourcePath: state.pdfSourcePath || "",
    fileHandleKey: state.fileHandleKey || "",
    docId: state.docId || "",
    handle: state.pdfFileHandle || null,
    hasFile: Boolean(state.pdfSourcePath || state.pdfFileHandle || state.fileHandleKey),
    dirty: Boolean(state.dirty || docSave.dirty),
    page: getVisiblePage(),
    zoom: state.zoom,
    fitMode: state.viewerFitMode,
  };
}

/** Reopen a tab's document: from its file when it has one, else from the bytes kept in memory. */
async function openDocTab(tab) {
  // The open lays out at the tab's page and zoom and shows its snapshot (loadPdf).
  nextOpenView = tab.view ? { ...tab.view, snapshot: tab.snapshot || null } : null;
  try {
    if (tab.sourcePath || (tab.fileHandleKey && !tab.handle)) {
      const res = await openFromDiskLocation({ sourcePath: tab.sourcePath, fileHandleKey: tab.fileHandleKey, interactive: true });
      if (res.missing) return res;
    } else if (tab.handle) {
      await openPdfFromFile(await tab.handle.getFile(), "", {
        fileHandle: tab.handle,
        fileHandleKey: tab.fileHandleKey || "",
      });
    } else if (tab.bytes) {
      await openPdfFromArrayBuffer(tab.name, toArrayBuffer(tab.bytes).slice(0), "", { docIdHint: tab.docId });
    }
  } finally {
    nextOpenView = null;
  }
  tab.snapshot = null;
  if (docTabs.activeId !== tab.id) return { opened: false };
  hideDriveLibraryView();
  // Fallbacks for when the first layout couldn't land there (e.g. a password prompt).
  const view = tab.view;
  if (view?.fitMode === "manual" && view.zoom && Math.abs(view.zoom - state.zoom) > 0.01) {
    await setZoom(view.zoom, { fitMode: "manual", scroll: "none" });
  }
  if (view?.page > 1 && state.pdfDoc && view.page <= state.pdfDoc.numPages && getVisiblePage() !== view.page) {
    scrollToPage(view.page);
  }
  return { opened: true };
}

/** The last tab was closed: drop the document and show Home. */
async function closeActiveDocument() {
  await splitView?.close?.();
  await closeSingleDocumentForBoard();
  await resetForNewPdf();
  state.pdfName = "";
  state.pdfFingerprint = "";
  updateFileNameLabel();
  showDriveLibraryView({ refresh: false, keepNote: true });
}

function pdfLibLoadOptions() {
  // Encrypted PDFs must be rebuilt via rebuildPdfAsPlainBytes — never ignoreEncryption.
  return {};
}


/** A dropped file (from the desktop or Home) as a payload the replace / split drop zones understand. */
function dropPayloadFromOutside(dt) {
  if (!dt) return null;
  try {
    const home = JSON.parse(dt.getData("application/x-pdf-editor-home-file") || "null");
    if (home?.rel) {
      const root = listRoots().find((r) => r.id === home.rootId && r.path);
      if (root) return { kind: "chapter-file", sourcePath: joinPath(root.path, home.rel), name: String(home.rel).split("/").pop() };
    }
  } catch {
    /* not a Home drag */
  }
  const file = dt.files?.[0];
  const path = file ? window.electronAPI?.getPathForFile?.(file) || "" : "";
  if (path) return { kind: "chapter-file", sourcePath: path, name: file.name };
  // No path to place it by (browser): open it the old way.
  if (file) void openDroppedFiles(dt);
  return null;
}

async function openDroppedFiles(dt) {
  try {
    const picked = await fileFromDataTransfer(
      dt,
      (f) => isPdfFile(f) || isHtmlFile(f) || isNoteFile(f) || isDocxFile(f) || isViewerFileName(f.name),
    );
    if (!picked?.file) return status("Drop a PDF, Office, image, media, Markdown, text or HTML file to open.");
    const droppedPath = window.electronAPI?.getPathForFile?.(picked.file) || "";
    if (droppedPath && window.electronAPI?.readPdfFile) {
      const read = await window.electronAPI.readPdfFile(droppedPath);
      if (read?.buffer) {
        await openDocumentFromElectronRead(read, droppedPath);
        return;
      }
    }
    await openDocumentFromFile(picked.file, "", { fileHandle: picked.handle || null, sourcePath: "" });
  } catch (error) {
    handleError(error, "Failed to open dropped file.");
  }
}

function setupDropZone() {
  const root = $("app");
  // Drops the replace / split overlay takes: the Documents sheet's own, plus files from the desktop or Home.
  const isDocChromeDrag = (event) => {
    const types = event?.dataTransfer?.types ? [...event.dataTransfer.types] : [];
    if (types.includes(DOC_CHROME_DRAG_MIME)) return true;
    return Boolean(docChromeNav) && !isBoardMode() && (types.includes("Files") || types.includes("application/x-pdf-editor-home-file"));
  };
  ["dragenter", "dragover"].forEach((evt) => {
    root.addEventListener(evt, (event) => {
      if (isDocChromeDrag(event)) return;
      event.preventDefault();
      event.stopPropagation();
      document.body.classList.add("dropActive");
    });
  });
  ["dragleave", "drop"].forEach((evt) => {
    root.addEventListener(evt, (event) => {
      if (isDocChromeDrag(event)) return;
      event.preventDefault();
      event.stopPropagation();
      document.body.classList.remove("dropActive");
    });
  });
  root.addEventListener("drop", (event) => {
    if (isDocChromeDrag(event)) return;
    if (isBoardMode()) return; // board handles its own drop/paste
    void openDroppedFiles(event.dataTransfer);
  });
}

function isViewerTextFieldFocus() {
  const el = document.activeElement;
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

let lastViewerPointer = { clientX: null, clientY: null };

function trackViewerPointer(event) {
  if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return;
  lastViewerPointer = { clientX: event.clientX, clientY: event.clientY };
}

function placementPointForPaste() {
  const page = getVisiblePage();
  const overlay = pagesEl?.querySelector(`.overlay[data-page="${page}"]`);
  if (!overlay || !state.pdfDoc) return null;
  const rect = overlay.getBoundingClientRect();
  const cx = lastViewerPointer.clientX;
  const cy = lastViewerPointer.clientY;
  const overPage =
    Number.isFinite(cx) &&
    Number.isFinite(cy) &&
    cx >= rect.left &&
    cx <= rect.right &&
    cy >= rect.top &&
    cy <= rect.bottom;
  let layout;
  if (overPage) {
    layout = { x: Math.max(0, cx - rect.left - 40), y: Math.max(0, cy - rect.top - 40) };
  } else {
    const w = overlay.clientWidth || rect.width || 180;
    const h = overlay.clientHeight || rect.height || 140;
    layout = { x: Math.max(0, w / 2 - 90), y: Math.max(0, h / 2 - 70) };
  }
  const pt = layoutPointToPage(layout, state.zoom);
  // Repeated pastes without moving the mouse would stack exactly and look like one image.
  for (let i = 0; i < 50; i++) {
    const taken = state.annotations.some(
      (a) => a.type === "image" && a.page === page && Math.abs(a.x - pt.x) < 2 && Math.abs(a.y - pt.y) < 2,
    );
    if (!taken) break;
    pt.x += 16;
    pt.y += 16;
  }
  return { page, x: pt.x, y: pt.y };
}

function wireViewerImagePaste() {
  if (viewer?.dataset.pointerPasteWired === "1") return;
  if (viewer) {
    viewer.dataset.pointerPasteWired = "1";
    viewer.addEventListener("pointermove", trackViewerPointer, { passive: true });
    viewer.addEventListener("pointerdown", trackViewerPointer, { passive: true });
  }
  window.addEventListener("paste", async (event) => {
    if (isBoardMode()) return;
    if (isViewerTextFieldFocus()) return;
    if (!state.pdfDoc) return;
    const payload = await readClipboardPayload(event.clipboardData);
    if (!payload || payload.kind !== "image") return;
    event.preventDefault();
    const point = placementPointForPaste();
    if (!point) {
      status("Open a PDF page before pasting an image.");
      return;
    }
    try {
      state.savedImage = await toEmbeddableImageDataUrl(payload.dataUrl);
    } catch {
      status("That image format can't be pasted. Try copying it as PNG or JPEG.");
      return;
    }
    try {
      localStorage.setItem("chromeLikePdf.imageStamp", state.savedImage);
    } catch {
      /* ignore quota */
    }
    // Move/resize only responds under Select or Image; a leftover pen/highlight tool would lock the image.
    if (state.tool !== "select" && state.tool !== "image") setCurrentTool("select");
    addImageAt(point.page, point.x, point.y, { w: payload.w, h: payload.h });
    status("Image pasted. Drag to move, or drag the corner dot to resize.");
  });
}

/** Middle-mouse or Space+drag pans the viewer when content overflows (Chrome-like). */
function wireViewerPan() {
  if (!viewer || viewer.dataset.panWired === "1") return;
  viewer.dataset.panWired = "1";
  let spaceDown = false;
  let pan = null;

  const canPan = () =>
    Boolean(state.pdfDoc) &&
    !isBoardMode() &&
    (viewer.scrollWidth > viewer.clientWidth + 1 || viewer.scrollHeight > viewer.clientHeight + 1);

  document.addEventListener("keydown", (event) => {
    if (event.code !== "Space" || event.repeat) return;
    if (isViewerTextFieldFocus()) return;
    spaceDown = true;
    if (canPan()) {
      event.preventDefault();
      viewer.classList.add("viewer-pan-ready");
    }
  });
  document.addEventListener("keyup", (event) => {
    if (event.code !== "Space") return;
    spaceDown = false;
    viewer.classList.remove("viewer-pan-ready");
    if (pan) endPan();
  });

  function endPan() {
    if (!pan) return;
    try {
      viewer.releasePointerCapture?.(pan.pointerId);
    } catch {
      /* ignore */
    }
    viewer.classList.remove("viewer-panning");
    pan = null;
  }

  viewer.addEventListener("pointerdown", (event) => {
    const middle = event.button === 1;
    const spaceDrag = event.button === 0 && spaceDown;
    if (!middle && !spaceDrag) return;
    if (!canPan()) return;
    event.preventDefault();
    pan = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      left: viewer.scrollLeft,
      top: viewer.scrollTop,
    };
    viewer.classList.add("viewer-panning");
    try {
      viewer.setPointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
  });

  viewer.addEventListener("pointermove", (event) => {
    if (!pan || event.pointerId !== pan.pointerId) return;
    viewer.scrollLeft = pan.left - (event.clientX - pan.x);
    viewer.scrollTop = pan.top - (event.clientY - pan.y);
  });

  viewer.addEventListener("pointerup", (event) => {
    if (pan && event.pointerId === pan.pointerId) endPan();
  });
  viewer.addEventListener("pointercancel", endPan);
  viewer.addEventListener("auxclick", (event) => {
    if (event.button === 1) event.preventDefault();
  });
}

async function checkOcrAsset(url) {
  try {
    const head = await fetch(url, { method: "HEAD", cache: "no-store" });
    if (head.ok) return true;
  } catch {
    /* some hosts reject HEAD — fall through */
  }
  try {
    const res = await fetch(url, {
      method: "GET",
      cache: "no-store",
      headers: { Range: "bytes=0-0" },
    });
    return res.ok || res.status === 206;
  } catch {
    return false;
  }
}

async function ensureOfflineOcrReady() {
  const required = [
    "libs/tesseract.min.js",
    "libs/worker.min.js",
    "libs/tesseract-core.wasm.js",
    "libs/tessdata/eng.traineddata.gz",
  ];
  const checks = await Promise.all(required.map((p) => checkOcrAsset(p)));
  const missing = required.filter((_p, i) => !checks[i]);
  const hasTextDetector = "TextDetector" in window;
  const hasTesseract = typeof window.Tesseract !== "undefined";
  const ready = hasTextDetector || (hasTesseract && missing.length === 0);
  return { ready, hasTextDetector, hasTesseract, missing };
}

function openModal(id) {
  $(id).style.display = "flex";
}

function closeModal(id) {
  const el = $(id);
  if (el) el.style.display = "none";
}

function isPanelModalOpen(id) {
  const el = $(id);
  if (!el) return false;
  if (el.style.display === "flex") return true;
  try {
    return getComputedStyle(el).display !== "none";
  } catch {
    return false;
  }
}

const PANEL_MODAL_IDS = [
  "docOpsModal",
  "convertModal",
  "securityModal",
  "accountModal",
  "compareModal",
  "watermarkModal",
  "comfortModal",
  "shareDriveModal",
  "stickerExportModal",
  "phoneDrawModal",
];

const comfortUi = createComfortUi({ openModal, closeModal, status });

// Background motion: one switch for the whole app. The layer itself loads only when it is on.
const ambientControl = createAmbientControl({
  $,
  status,
  closeMenu: () => setMoreMenuOpen(false),
  // Questions, missed topics and concept notes come from the vault; only in the desktop app.
  vaultApi:
    window.electronAPI?.scanDocFolder && window.electronAPI?.readTextFile
      ? {
          roots: () => listRoots().filter((r) => r.kind === "electron" && r.path),
          scan: (dir) => window.electronAPI.scanDocFolder(dir),
          read: (file, maxBytes) => window.electronAPI.readTextFile(file, maxBytes),
        }
      : null,
  layerDeps: {
    workspace: $("workspace"),
    hasPen: hasActivePenPointer,
    // Only the PDF that is actually showing. Notes, Home, the board and file viewers have no highlights to offer yet.
    getDoc: () => {
      const b = document.body.classList;
      if (b.contains("note-doc-open")) {
        const v = noteSurfaces.view("doc");
        if (!v?.path || !/\.md$/i.test(v.path)) return null;
        // `text` is read only when the note changes, not every second.
        return { kind: "note", key: v.path, sig: v.path, path: v.path, get text() { return String(v.liveText?.() || ""); } };
      }
      if (!state.pdfDoc || b.contains("note-doc-open") || b.contains("file-viewer-open") || b.contains("libraryHome") || b.contains("boardMode")) return null;
      const marks = state.annotations.filter((a) => a.type === "highlight").length;
      const key = state.pdfFingerprint || state.pdfName || "pdf";
      return { kind: "pdf", key, sig: `${key}:${marks}`, annotations: state.annotations };
    },
    getPageText: async (pageNumber) => {
      const doc = state.pdfDoc;
      if (!doc || pageNumber < 1 || pageNumber > doc.numPages) return null;
      const page = await doc.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1, rotation: effectiveRotation(page, state.rotation) });
      const content = await page.getTextContent();
      return { items: content.items, toView: (x, y) => viewport.convertToViewportPoint(x, y) };
    },
    openSource: (item) => {
      if (item.page != null && item.kind === "highlight") {
        if (!state.pdfDoc) return;
        scrollToPage(item.page);
        if (item.id && state.annotations.some((a) => a.id === item.id)) requestAnimationFrame(() => selectAnnotation(item.id));
        return;
      }
      if (item.path && window.electronAPI?.readTextFile) {
        noteSurfaces.openDoc(item.path, item.line ? `L${item.line}` : "", { navigated: true }).catch(() => status("Couldn't open that note."));
      }
    },
  },
});
/**
 * Palette jumps for the open document: "#…" lists its headings (note headings or the PDF's
 * outline), a number goes to that page of the PDF; plain text also offers close heading hits.
 */
function paletteJumpItems(raw) {
  const noteView = noteSurfaces.isDocOpen() ? noteSurfaces.view("doc") : null;
  const pdfOpen = !noteView && Boolean(state.pdfDoc) && !state.libraryVisible && !isBoardMode();
  const items = [];
  const page = pdfOpen ? pageFromQuery(raw) : 0;
  const pages = state.pdfDoc?.numPages || 0;
  if (page && page <= pages) {
    items.push({ id: `jump-page-${page}`, label: `Go to page ${page}`, hint: `of ${pages}`, run: () => scrollToPage(page) });
  }
  const q = headingQuery(raw);
  let headings = [];
  if (noteView && noteView.kind === "md") {
    headings = listNoteHeadings(noteView.liveText() || "").map((h) => ({ ...h, go: () => noteView.reveal(h.text) }));
  } else if (pdfOpen) {
    headings = flattenOutline(currentOutlineItems() || []).map((h) => ({
      ...h,
      go: async () => {
        const p = await bookmarkPage(h.node);
        if (p) scrollToPage(p);
      },
    }));
  }
  if (q.heading || q.text.length >= 2) {
    const hits = rankHeadings(headings, q.text, { limit: q.heading ? 40 : 4, strict: !q.heading });
    for (const h of hits) {
      items.push({
        id: `jump-heading-${h.line ?? h.text}`,
        label: q.heading ? headingLabel(h) : `Go to heading: ${headingLabel(h).trim()}`,
        hint: pdfOpen ? "outline" : `H${h.level}`,
        run: () => void Promise.resolve(h.go()).catch(() => {}),
      });
    }
    if (q.heading && !hits.length) {
      items.push({ id: "jump-heading-none", label: headings.length ? "No heading matches" : "This document has no headings", run: () => {} });
    }
  }
  return { items, only: q.heading };
}

// To-do pull-down: Ctrl+J and the palette entry share these options (wiring block for js/todo).
const todoOptions = {
  status: (message) => status(message),
  openNote: (absPath) => window.electronAPI?.readPdfFile?.(absPath).then((read) => openDocumentFromElectronRead(read, absPath)).catch((error) => handleError(error, "Couldn't open that note.")),
};
todoOptions.openPage = () => openTool("todo"); // Ctrl+J opens the To-do page when Home is showing
installTodoShortcut(todoOptions);
setRecorderHandoff(() => (recorderPanel?.supported ? recorderPanel.request({}) : undefined)); // Capture: long notes and the Recorder button
registerTool("todo", { open: (o) => openTodo({ ...todoOptions, page: o?.page }), close: closeTodo });
registerTool("keep", { open: (o) => openKeep({ status, page: o?.page, onOpenTodo: () => openTool("todo") }), close: closeKeep });
registerTool("clipboard", { open: (o) => openClipboardScreen({ status, page: o?.page !== false }), close: closeClipboardScreen });

const cmdPalette = createCommandPalette({
  dynamic: paletteJumpItems,
  commands: [
    ...ambientControl.palette(),
    {
      id: "open-clipboard",
      label: "Open Clipboard (shared phone ↔ laptop history)",
      keywords: "clipboard paste copy shared clips phone bubble history",
      run: () => (activeTool() === "clipboard" ? closeActiveTool() : openTool("clipboard")),
    },
    {
      id: "quick-capture",
      label: "Capture (link, text or file → Inbox, To-do or Keep)",
      keywords: "add capture inbox dump thought keep jot quick link file ctrl shift c",
      when: () => Boolean(window.electronAPI?.writeNewFileInFolder),
      run: () => openQuickCapture({ status }),
    },
    {
      id: "capture-voice",
      label: "Capture by voice (speak a note)",
      keywords: "capture voice speak dictate note talk microphone",
      when: () => Boolean(window.electronAPI?.whisperStatus),
      run: () => openQuickCapture({ status, speak: true }),
    },
    {
      id: "start-recording",
      label: "Start the Recorder (lecture or long recording)",
      keywords: "record recorder lecture meeting long recording transcript",
      when: () => Boolean(recorderPanel?.supported),
      run: () => recorderPanel.request({}),
    },
    {
      id: "open-todo",
      label: "To-do (open or close)",
      keywords: "to-do todo tasks checklist things to do due today overdue ctrl j",
      when: () => Boolean(window.electronAPI?.todoScan),
      run: () => (activeTool() === "todo" ? closeActiveTool() : openTool("todo")),
    },
    {
      id: "open-keep",
      label: "Open Keep (cards, lists, labels)",
      keywords: "keep wall cards notes labels google keep sticky archive",
      when: () => Boolean(window.electronAPI?.keep),
      run: () => openTool("keep"),
    },
    {
      id: "review-inbox",
      label: "Review Inbox (open, file away, Throw away)",
      keywords: "inbox triage review file away throw away captures process",
      when: () => Boolean(homeBrowser?.openInboxTriage),
      run: () => openTool("inbox"),
    },
    {
      id: "open-inbox",
      label: "Open Inbox",
      keywords: "capture inbox folder home dumps",
      when: () => Boolean(homeBrowser?.goInbox),
      run: () => homeBrowser.goInbox(),
    },
    {
      id: "new-blank-note",
      label: "New blank note",
      keywords: "new create markdown md home current folder",
      run: () => homeBrowser?.newNote(),
    },
    {
      id: "new-plan",
      label: "New plan",
      keywords: "new create plan build order project draft markdown",
      run: () => homeBrowser?.newPlan(),
    },
    {
      id: "new-questions",
      label: "New questions…",
      keywords: "new create make questions quiz study practice from notes pdfs",
      when: () => Boolean(homeBrowser?.openQuestionMaker),
      run: () => homeBrowser.openQuestionMaker([]),
    },
    {
      id: "new-from-template",
      label: "New from template…",
      keywords: "new create template capture class-note project goal rule log transcript plan",
      run: () => homeBrowser?.newFromTemplate(),
    },
    {
      id: "settings",
      label: "Settings",
      keywords: "settings preferences options configure broken links dark mode spelling hotkeys ai access sync account ctrl+,",
      run: () => settingsPage.open(),
    },
    {
      id: "nav-back",
      label: "Go back",
      keywords: "back history previous document alt left",
      when: () => Boolean(navHistory?.canBack || (!currentNavPlace() && navHistory?.current)),
      run: () => void navStep(-1),
    },
    {
      id: "nav-forward",
      label: "Go forward",
      keywords: "forward history next document alt right",
      when: () => Boolean(navHistory?.canForward),
      run: () => void navStep(1),
    },
    {
      id: "journal-history",
      label: "History & changes (undo AI edits)…",
      keywords: "history changes journal undo ai batch revert who changed versions approvals settings",
      when: () => Boolean(window.electronAPI?.journal),
      run: () => settingsPage.open({ group: "History" }),
    },
    {
      id: "backlinks",
      label: "Show notes linking here (backlinks)",
      keywords: "backlinks linked from links to this note pdf references mentions",
      when: () => Boolean(window.electronAPI?.vaultBacklinks && backlinksTargetPath()),
      run: () => void showBacklinksMenu({ x: Math.round(window.innerWidth / 2) - 160, y: 120 }),
    },
    {
      id: "broken-links",
      label: "Find broken links…",
      keywords: "broken links wikilinks missing unresolved fix vault check",
      when: () => Boolean(window.electronAPI?.vaultBrokenLinks),
      run: () => brokenLinksPanel.open(),
    },
    {
      id: "copy-note-link",
      label: "Copy link to this note",
      keywords: "copy link wikilink [[ ]] clipboard note",
      when: () => Boolean(noteLinkTarget()),
      run: () => copyNoteLink(false),
    },
    {
      id: "copy-heading-link",
      label: "Copy link to this heading",
      keywords: "copy link wikilink heading section # clipboard",
      when: () => Boolean(noteLinkTarget()?.heading),
      run: () => copyNoteLink(true),
    },
    {
      id: "export-note-docx",
      label: "Export note as Word (.docx)…",
      keywords: "export word docx microsoft office save note document",
      when: () => Boolean(window.electronAPI?.saveExportFile && noteSurfaces.isDocOpen() && noteSurfaces.view("doc")?.kind === "md"),
      run: () => void exportOpenNoteAsDocx(),
    },
    {
      id: "print-layout",
      label: "Print layout / Export note as PDF…",
      keywords: "print pdf export page paper resume cv bibliography references document letter a4 margins",
      when: () => noteSurfaces.isDocOpen(),
      run: () => notePrintPanel.open(),
    },
    {
      id: "hotkeys",
      label: "Keyboard shortcuts (hotkeys)…",
      keywords: "hotkey hotkeys shortcut shortcuts keyboard keys bind settings",
      run: () => hotkeys.openSettings(),
    },
    {
      id: "comfort",
      label: "Comfort",
      keywords: "font writing size spacing page color dim eye notes",
      run: () => comfortUi.open(),
    },
    {
      id: "focus-mode",
      label: "Focus mode",
      keywords: "focus distraction free hide chrome toolbar sidebar docks F8",
      run: () => toggleFocusEnabled(),
    },
    {
      id: "convert-html-to-pdf",
      label: "Convert HTML to PDF",
      keywords: "html htm convert pdf export print",
      run: () => convertOpenHtmlToPdf().catch((error) => handleError(error, "Couldn't convert HTML to PDF.")),
    },
    ...FOLDER_NAV_PALETTE_COMMANDS.map((cmd) => ({
      id: cmd.id,
      label: cmd.title,
      keywords: [...cmd.keywords, cmd.category, cmd.action].join(" "),
      run: () => {
        navigateFolderSibling(cmd.action).catch((error) => handleError(error, "Couldn't open the next file."));
      },
    })),
    ...HEADING_NAV_PALETTE_COMMANDS.map((cmd) => ({
      id: cmd.id,
      label: cmd.title,
      keywords: [...cmd.keywords, cmd.category, cmd.action].join(" "),
      run: () => navigateActiveHeading(cmd.action),
    })),
    ...DOC_CHROME_NAV_PALETTE_COMMANDS.map((cmd) => ({
      id: cmd.id,
      label: cmd.title,
      keywords: "tabs recents chapters documents panel open split Ctrl+Shift+O",
      run: () => docChromeNav?.toggle(),
    })),
    ...BINDER_NAV_PALETTE_COMMANDS.map((cmd) => ({
      id: cmd.id,
      label: cmd.title,
      keywords: [...cmd.keywords, cmd.category, cmd.action].join(" "),
      when: () => {
        if (!noteBinderNav?.chapters?.length || !noteSurfaces.isDocOpen()) return false;
        const abs = currentOpenAbsPath();
        if (!abs) return false;
        return stepBinderChapter(noteBinderNav.chapters, abs, cmd.action, {
          indexPath: noteBinderNav.indexPath,
        }).ok;
      },
      run: () => {
        navigateBinderChapter(cmd.action).catch((error) => handleError(error, "Couldn't open the binder chapter."));
      },
    })),
  ],
});
/* ---------- Back / forward across notes and PDFs; Continue picks up the last place ---------- */
const NAV_HISTORY_KEY = "chromeLikePdf.navHistory.v1";
var navHistory = createNavHistory({
  load: () => {
    try {
      return JSON.parse(localStorage.getItem(NAV_HISTORY_KEY) || "null");
    } catch {
      return null;
    }
  },
  save: (data) => {
    try {
      localStorage.setItem(NAV_HISTORY_KEY, JSON.stringify(data));
    } catch {
      /* storage blocked: history lasts this session */
    }
  },
});
var navHistoryBusy = false;

/** The note line or PDF page you're on now, or null on Home / boards. */
function currentNavPlace() {
  const v = noteSurfaces.isDocOpen() ? noteSurfaces.view("doc") : null;
  if (v?.path) {
    const ev = v.mdEditor?.view;
    const line = ev ? ev.state.doc.lineAt(ev.state.selection.main.head).number : 0;
    return { kind: "note", path: v.path, line, title: v.title || "" };
  }
  if (state.pdfDoc && !state.libraryVisible && !isBoardMode() && state.pdfSourcePath) {
    return { kind: "pdf", path: state.pdfSourcePath, page: getVisiblePage() || 0, title: state.pdfName || "" };
  }
  return null;
}

// A light sampler instead of hooks in every open path: whichever document you're in becomes the
// current entry (its position kept up to date); moving to another document adds an entry.
setInterval(() => {
  if (navHistoryBusy || document.hidden) return;
  try {
    navHistory.observe(currentNavPlace());
  } catch {
    /* history never breaks the app */
  }
}, 1500);

async function openNavPlace(place) {
  if (!place) return false;
  navHistoryBusy = true;
  try {
    if (place.kind === "note") await noteSurfaces.openDoc(place.path, place.line ? `L${place.line}` : "", { navigated: true });
    else await openPdfPathAt(place.path, place.page || 0);
    return true;
  } catch (error) {
    handleError(error, "Couldn't go there.");
    return false;
  } finally {
    // Let the sampler see the place you landed on as the current entry, not a new one.
    setTimeout(() => {
      navHistoryBusy = false;
    }, 400);
  }
}

async function navStep(direction) {
  const here = currentNavPlace();
  // On Home, "back" reopens where you were rather than the place before it.
  const target = !here && direction < 0 ? navHistory.current : direction < 0 ? navHistory.back(here) : navHistory.forward(here);
  if (!target) {
    status(direction < 0 ? "Nothing to go back to." : "Nothing to go forward to.");
    return;
  }
  await openNavPlace(target);
}

/** -1 back, 1 forward, 0 not a history key. Plain Alt+arrows leave text fields and Home alone. */
function navKeyDirection(event) {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return 0;
  const dir = event.key === "ArrowLeft" ? -1 : 1;
  if (event.shiftKey || event.metaKey) return 0;
  if (event.ctrlKey && event.altKey) return dir;
  if (!event.altKey || event.ctrlKey) return 0;
  // Text fields keep Alt+arrows for word moves; trees, grids, lists and menus use them themselves
  // (the PDF outline: Alt+→ nests a bookmark, Alt+← takes it back out).
  if (event.target?.closest?.("input, textarea, select, [contenteditable='true'], .cm-editor, [role='tree'], [role='grid'], [role='listbox'], [role='menu'], [role='slider']")) return 0;
  if (state.libraryVisible && !noteSurfaces.isDocOpen()) return 0; // Home: Alt+← goes up a folder
  return dir;
}
window.addEventListener(
  "keydown",
  (event) => {
    const dir = navKeyDirection(event);
    if (!dir || event.repeat) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    void navStep(dir);
  },
  true,
);
// Mouse back / forward buttons.
window.addEventListener("mouseup", (event) => {
  if (event.button !== 3 && event.button !== 4) return;
  event.preventDefault();
  void navStep(event.button === 3 ? -1 : 1);
});

async function exportOpenNoteAsDocx() {
  const v = noteSurfaces.isDocOpen() ? noteSurfaces.view("doc") : null;
  if (!v || v.kind !== "md") return;
  try {
    const { noteToDocx } = await import("./core/docxExport.js");
    const bytes = noteToDocx(v.liveText() || "", { title: v.title || "" });
    const res = await window.electronAPI.saveExportFile({ defaultPath: `${(v.path || v.title || "document").replace(/\.md$/i, "")}.docx`, bytes, ext: "docx" });
    if (res?.ok === false) throw new Error(res.error);
    status(res?.path ? `Saved ${res.path}` : "Word file not saved.");
  } catch (error) {
    handleError(error, "Couldn't export the Word file.");
  }
}

// Broken links report (desktop): every [[link]] in the pinned folders that points nowhere.
var brokenLinksPanel = createBrokenLinksPanel({
  rootPaths: () => listRoots().filter((r) => r.kind === "electron" && r.path).map((r) => r.path),
  openNoteAt: (path, line) => noteSurfaces.openDoc(path, line ? `L${line}` : "", { navigated: true }),
  status,
});

// Look and colours (Paper & Ink or Classic; light, dark, match device). Classic stays the default.
var appearance = createAppearance({ onChange: () => comfortUi?.reapply?.() });
appearance.init();

const COMFORT_PRESET_LABELS = { standard: "Standard", comfort: "Comfort", dim: "Dim", custom: "Custom" };

// Settings: one page for what otherwise lives in menus and panels (broken-link count first).
var settingsPage = createSettingsPage({
  status,
  rootPaths: () => listRoots().filter((r) => r.kind === "electron" && r.path).map((r) => r.path),
  openBrokenLinks: () => brokenLinksPanel.open(),
  hotkeys: { openSettings: () => hotkeys.openSettings(), count: () => Object.keys(hotkeys.bindings || {}).length },
  autoFix: { get: autoFixEnabled, set: setAutoFixEnabled },
  openComfort: () => comfortUi.open(),
  comfortSummary: () => {
    const preset = getComfort("note")?.preset || "standard";
    const label = COMFORT_PRESET_LABELS[preset] || "Custom";
    return `${label} · font, size, spacing and page colour for notes.`;
  },
  keepImport: window.electronAPI?.keep ? () => openKeepImport({ status }) : null,
  openAmbientOptions: () => ambientControl.openOptions(),
  ambient: {
    get: () => ambientControl.getSettings(),
    set: (patch) => ambientControl.set(patch),
    addQuestion: () => ambientControl.openAddQuestion(),
    summary: () => ambientControl.summary(),
    clearHistory: () => ambientControl.clearHistory(),
    get reducedMotion() { return ambientControl.reducedMotion(); },
  },
  openAiSettings: () => openAiTools("settings"),
  openAiSetup: () => {
    openAiTools();
    if (typeof aiPanel !== "undefined") aiPanel?.showSetup?.({ fromChange: true });
  },
  aiEngine: () => (typeof aiPanel !== "undefined" ? aiPanel : null),
  aiAccess: () => aiAccessController,
  aiEngineText: () => (typeof aiPanel !== "undefined" && aiPanel?.engineText?.()) || "",
  openAccount: () => {
    openModal("accountModal");
    updateAccountStatus();
    if (isDriveConnected()) refreshDriveLibraryViews({ quiet: true }).catch(() => {});
  },
  driveSummary: () => {
    const d = homeDriveState();
    return { connected: Boolean(d.connected), email: d.email || "", available: Boolean(d.available) };
  },
  importBundle: (source) => homeBrowser?.importBundle?.(source),
  canImportBundles: () => Boolean(homeBrowser?.canImportBundles?.()),
  appearance,
  connections: () => homeConnections(),
  setDefaultPdfApp: window.electronAPI?.registerAsDefaultPdf ? () => registerAsDefaultPdfApp() : null,
  journal: window.electronAPI?.journal
    ? {
        get api() { return journalHistoryApi(); },
        getOpenPath: () => backlinksTargetPath(),
        onOpenPath: (p) => openJournalHistoryPath(p),
      }
    : null,
});
// Ctrl+, opens Settings (as in most desktop apps).
window.addEventListener(
  "keydown",
  (event) => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key === ",") {
      event.preventDefault();
      settingsPage.isOpen() ? settingsPage.close() : settingsPage.open();
    }
  },
  true,
);

/** The open note's [[link]] name and the heading the caret is under (if any). */
function noteLinkTarget() {
  const v = noteSurfaces.isDocOpen() ? noteSurfaces.view("doc") : null;
  if (!v?.path || v.kind !== "md") return null;
  const name = v.path.replace(/\\/g, "/").split("/").pop().replace(/\.md$/i, "");
  const text = v.liveText() || "";
  const head = v.mdEditor?.view?.state.selection.main.head;
  let heading = "";
  if (Number.isInteger(head)) {
    for (const h of listNoteHeadings(text)) if (h.offset <= head) heading = h.text;
  }
  // Obsidian heading links can't contain # | ^ [ ]; those characters become spaces.
  return { name, heading: heading.replace(/[#|^[\]]/g, " ").replace(/\s+/g, " ").trim() };
}

function copyNoteLink(withHeading) {
  const t = noteLinkTarget();
  if (!t) return;
  const link = withHeading && t.heading ? `[[${t.name}#${t.heading}]]` : `[[${t.name}]]`;
  navigator.clipboard?.writeText(link).then(
    () => status(`Copied ${link}`),
    () => status("Couldn't copy the link."),
  );
}

// Print layout: the open note as paper pages beside the editor, with PDF export and Print.
var notePrintPanel = createPrintPanel({
  viewer: $("viewer"),
  getNote: () => {
    const v = noteSurfaces.isDocOpen() ? noteSurfaces.view("doc") : null;
    if (!v || v.kind !== "md") return null;
    return { text: v.liveText() || "", title: v.title || "", path: v.path || "", editor: v.mdEditor || null };
  },
  renderHtml: async (md) => (await renderObsidianHtml(md)).html,
  status,
  handleError: (error, msg) => handleError(error, msg),
});
/* ---------- Backlinks: notes that link to the open note or PDF ---------- */
var backlinksSeq = 0;
var backlinksTimer = 0;

/** S2/J3: History panel API (this note + Changes feed + undo). Vault-relative paths open via the vault they came from. */
var journalVaultOf = new Map();
function journalHistoryApi() {
  const raw = window.electronAPI?.journal;
  if (!raw) return null;
  return {
    ...raw,
    async changes(opts) {
      const r = await raw.changes(opts);
      for (const e of r?.entries || []) if (e.vaultRoot && e.path) journalVaultOf.set(e.path, e.vaultRoot);
      return r;
    },
    async history(opts) {
      const r = await raw.history(opts);
      for (const e of r?.entries || []) if (r.vaultRoot && e.path) journalVaultOf.set(e.path, r.vaultRoot);
      return r;
    },
  };
}
function openJournalHistoryPath(p) {
  const root = journalVaultOf.get(p);
  const abs = /^([a-z]:[\\/]|[\\/])/i.test(p) ? p : root ? `${root.replace(/[\\/]+$/, "")}\\${p.replace(/\//g, "\\")}` : "";
  if (abs && /\.(md|markdown)$/i.test(abs)) void noteSurfaces.openDoc(abs, "", { navigated: true });
}
/** Opens Settings → History (replaces the old side drawer). */
function openJournalHistory() {
  if (!window.electronAPI?.journal) return;
  settingsPage.open({ group: "History" });
}

function backlinksTargetPath() {
  const v = noteSurfaces.isDocOpen() ? noteSurfaces.view("doc") : null;
  if (v?.path) return v.kind === "md" ? v.path : "";
  return state.pdfDoc && !state.libraryVisible ? state.pdfSourcePath || "" : "";
}

async function fetchBacklinks(targetPath) {
  if (!targetPath || !window.electronAPI?.vaultBacklinks) return null;
  const rootPaths = listRoots().filter((r) => r.kind === "electron" && r.path).map((r) => r.path);
  const res = await window.electronAPI.vaultBacklinks({ rootPaths, targetPath });
  return res?.ok === false ? null : res;
}

/** Notes that link to the open note, kept for the Structure view's "Linked from" list (fetched in the background). */
var noteBacklinks = [];

function scheduleBacklinksCount() {
  clearTimeout(backlinksTimer);
  noteBacklinks = [];
  backlinksTimer = setTimeout(async () => {
    const seq = ++backlinksSeq;
    const target = backlinksTargetPath();
    const res = await fetchBacklinks(target).catch(() => null);
    if (seq !== backlinksSeq || !res) return;
    noteBacklinks = (res.notes || []).slice(0, 40).map((n) => ({
      path: n.note,
      name: String(n.note).replace(/\\/g, "/").split("/").pop().replace(/\.md$/i, ""),
      count: (n.links || []).length,
      line: n.links?.[0]?.line || 0,
    }));
    docChromeNav?.refresh();
  }, 600);
}

async function showBacklinksMenu(point) {
  const target = backlinksTargetPath();
  if (!target) {
    status("Open a note or PDF first.");
    return;
  }
  status("Finding notes that link here…");
  const res = await fetchBacklinks(target).catch((error) => {
    handleError(error, "Couldn't find backlinks.");
    return null;
  });
  if (!res) return;
  status("");
  const name = target.replace(/\\/g, "/").split("/").pop();
  if (!res.notes.length) {
    showHomeMenu(point, [{ heading: true, label: `Nothing links to ${name} yet` }]);
    return;
  }
  const items = [{ heading: true, label: `${res.total} link${res.total === 1 ? "" : "s"} from ${res.notes.length} note${res.notes.length === 1 ? "" : "s"}` }];
  for (const n of res.notes.slice(0, 30)) {
    const noteName = n.note.replace(/\\/g, "/").split("/").pop().replace(/\.md$/i, "");
    for (const l of n.links.slice(0, 3)) {
      items.push({
        label: noteName,
        icon: "doc",
        hint: l.page ? `p. ${l.page} · line ${l.line}` : `line ${l.line}`,
        title: l.context,
        onClick: () => void noteSurfaces.openDoc(n.note, `L${l.line}`, { navigated: true }),
      });
    }
  }
  if (res.notes.length > 30) items.push({ heading: true, label: `…and ${res.notes.length - 30} more notes` });
  showHomeMenu(point, items);
}
// Your own hotkeys: right-click any button → Set hotkey…, or More → Keyboard shortcuts.
seedQuickCaptureHotkey();
const hotkeys = createHotkeys({
  commands: () => cmdPalette.list().filter((c) => c.id !== "hotkeys"),
  status,
  showMenu: showHomeMenu,
});
hotkeys.install();
// Right-click a word (or a short selection) on a PDF page or in a note → Look up:
// offline dictionary + the notes/PDFs in your vault that mention it.
createWordLookup({
  showMenu: showHomeMenu,
  search: async (term) => {
    const { vaultRetrieve } = await import("./study/librarian/indexBridge.js");
    return (await vaultRetrieve(term, { mode: "exact", limit: 40 })).hits || [];
  },
  currentPath: () => currentOpenAbsPath(),
  openHit: async ({ path, page, heading, kind, term }) => {
    if (kind === "pdf") {
      await openPdfPathAt(path, page);
      if (state.pdfDoc && samePath(path, state.pdfSourcePath)) revealSearchHit(page, term);
      return;
    }
    if (!window.electronAPI?.readTextFile) {
      status("Notes open in the desktop app.");
      return;
    }
    await noteSurfaces.openDoc(path, heading || "");
  },
}).install();
{
  const after = $("comfortMenuBtn");
  if (after && !$("hotkeysMenuBtn")) {
    const row = document.createElement("button");
    row.type = "button";
    row.id = "hotkeysMenuBtn";
    row.className = "menu-row";
    row.setAttribute("role", "menuitem");
    row.title = "See and change your hotkeys. Tip: right-click any button to give it one.";
    row.innerHTML =
      '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7.5 14h9"/></svg> Keyboard shortcuts';
    row.addEventListener("click", () => {
      setMoreMenuOpen(false);
      hotkeys.openSettings();
    });
    after.after(row);
  }
  // More menu → Settings… at the top of that group.
  if (after && !$("settingsMenuBtn")) {
    const row = document.createElement("button");
    row.type = "button";
    row.id = "settingsMenuBtn";
    row.className = "menu-row";
    row.setAttribute("role", "menuitem");
    row.title = "Settings: broken links, spelling, hotkeys, appearance, AI, connections (Ctrl+,)";
    row.innerHTML =
      '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1"/></svg> <span>Settings…</span><kbd>Ctrl+,</kbd>';
    row.addEventListener("click", () => {
      setMoreMenuOpen(false);
      settingsPage.open();
    });
    after.before(row);
  }
}
comfortUi.initFromStorage();
ambientControl.init();
window.kulaAmbient = ambientControl; // dev handle for checks: kulaAmbient.stats()
wireDocFolderNav();
$("comfortMenuBtn")?.addEventListener("click", () => {
  setMoreMenuOpen(false);
  comfortUi.open();
});

/** Close the first visible panel modal. Returns true if one was closed. */
function closeTopPanelModal() {
  for (const id of PANEL_MODAL_IDS) {
    if (!isPanelModalOpen(id)) continue;
    closeModal(id);
    return true;
  }
  return false;
}

/**
 * Apply Doc Ops PDF bytes, then remap annotations only after load succeeds.
 * Restores annotations (+ prior PDF) if reload fails.
 */
async function applyDocOpsBytes(bytes, remapFn) {
  const annSnap = cloneAnnotations(state.annotations);
  const bytesSnap = state.pdfBytes;
  try {
    await replacePdfFromDocOps(bytes, { persist: false });
    if (typeof remapFn === "function") {
      remapFn();
      scheduleRenderAnnotations();
    }
    await persistSession({ bytes: true });
  } catch (error) {
    state.annotations = annSnap;
    if (bytesSnap) {
      state.pdfBytes = bytesSnap;
      try {
        await loadPdf(bytesSnap, state.pdfPassword);
      } catch {
        /* ignore secondary restore errors */
      }
    }
    scheduleRenderAnnotations();
    throw error;
  }
}

function ensureDocOpsStripWired() {
  if (docOpsStripWired) return;
  const strip = $("docOpsStrip");
  if (!strip) return;
  docOpsStripWired = true;
  strip.addEventListener("click", (e) => {
    if (Date.now() - docOpsLastDragEndMs < 280) return;
    const tile = e.target.closest(".docOpsTile");
    if (!tile) return;
    const slot = Number(tile.dataset.slot);
    if (Number.isNaN(slot)) return;
    const orig = docOpsOrder[slot];
    if (e.shiftKey && docOpsAnchorSlot != null) {
      const a = Math.min(docOpsAnchorSlot, slot);
      const b = Math.max(docOpsAnchorSlot, slot);
      for (let s = a; s <= b; s += 1) docOpsSelected.add(docOpsOrder[s]);
    } else if (e.ctrlKey || e.metaKey) {
      if (docOpsSelected.has(orig)) docOpsSelected.delete(orig);
      else docOpsSelected.add(orig);
      docOpsAnchorSlot = slot;
    } else {
      docOpsSelected.clear();
      docOpsSelected.add(orig);
      docOpsAnchorSlot = slot;
    }
    e.preventDefault();
    e.stopPropagation();
    refreshDocOpsTileClasses();
  });
  strip.addEventListener("dragover", (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  });
  strip.addEventListener("drop", (e) => {
    e.preventDefault();
    const from = Number(e.dataTransfer.getData("application/x-docops-slot"));
    if (Number.isNaN(from)) return;
    const toTile = e.target.closest?.(".docOpsTile");
    if (!toTile) return;
    const to = Number(toTile.dataset.slot);
    if (Number.isNaN(to) || from === to) return;
    const next = docOpsOrder.slice();
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    docOpsOrder = next;
    runDocOpsStrip(() => renderDocOpsStrip());
  });
}

function refreshDocOpsTileClasses() {
  document.querySelectorAll("#docOpsStrip .docOpsTile").forEach((tile) => {
    const orig = Number(tile.dataset.orig);
    tile.classList.toggle("selected", docOpsSelected.has(orig));
  });
}

function setDocOpsToolbarDisabled(disabled) {
  const ids = [
    "docOpsSelectAllBtn",
    "docOpsClearSelBtn",
    "docOpsDownloadOrderBtn",
    "docOpsApplyOrderBtn",
    "docOpsDeleteDownloadBtn",
    "docOpsDeleteApplyBtn",
    "docOpsDupDownloadBtn",
    "docOpsDupApplyBtn",
    "docOpsRotateCwBtn",
    "docOpsRotateCcwBtn",
    "docOpsBlankAfterBtn",
    "pageNumbersBtn",
    "pageNumbersApplyBtn",
    "splitEachBtn",
    "splitRunBtn",
    "appendPdfDownloadBtn",
    "appendPdfApplyBtn",
  ];
  for (const id of ids) {
    const el = $(id);
    if (el) el.disabled = disabled;
  }
}

function initDocOpsPanel() {
  const n = state.pdfDoc?.numPages || 0;
  const emptyEl = $("docOpsEmpty");
  const wrap = $("docOpsStripWrap");
  if (!n || !state.pdfBytes) {
    docOpsOrder = [];
    docOpsSelected.clear();
    docOpsAnchorSlot = null;
    if (emptyEl) emptyEl.classList.remove("hidden");
    if (wrap) wrap.classList.add("hidden");
    const strip = $("docOpsStrip");
    if (strip) strip.innerHTML = "";
    setDocOpsToolbarDisabled(true);
    return;
  }
  if (emptyEl) emptyEl.classList.add("hidden");
  if (wrap) wrap.classList.remove("hidden");
  if (docOpsOrder.length !== n) {
    docOpsOrder = [...Array(n).keys()];
    docOpsSelected.clear();
    docOpsAnchorSlot = null;
  }
  setDocOpsToolbarDisabled(false);
  ensureDocOpsStripWired();
  runDocOpsStrip(() => renderDocOpsStrip());
}

async function renderDocOpsStrip() {
  const strip = $("docOpsStrip");
  if (!strip || !state.pdfDoc) return;
  const token = docOpsStripGate.bump();
  strip.innerHTML = "";
  if (!docOpsOrder.length) return;
  ensureDocOpsStripWired();

  for (let slot = 0; slot < docOpsOrder.length; slot += 1) {
    if (!docOpsStripGate.isCurrent(token)) return;
    const orig = docOpsOrder[slot];
    const pageNum = orig + 1;
    const page = await state.pdfDoc.getPage(pageNum);
    if (!docOpsStripGate.isCurrent(token)) return;
    const viewport = page.getViewport({ scale: 0.19, rotation: effectiveRotation(page, state.rotation) });
    const tile = document.createElement("div");
    tile.className = "docOpsTile";
    tile.draggable = true;
    tile.setAttribute("role", "listitem");
    tile.dataset.slot = String(slot);
    tile.dataset.orig = String(orig);
    tile.classList.toggle("selected", docOpsSelected.has(orig));

    tile.addEventListener("dragstart", (e) => {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("application/x-docops-slot", String(slot));
      tile.classList.add("dragging");
    });
    tile.addEventListener("dragend", () => {
      tile.classList.remove("dragging");
      docOpsLastDragEndMs = Date.now();
    });

    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    tile.append(canvas);
    const lab = document.createElement("div");
    lab.className = "docOpsTileLabel";
    lab.textContent = `Page ${pageNum}`;
    tile.append(lab);
    if (!appendIfCurrent(docOpsStripGate, token, strip, tile)) return;
    await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
    if (!docOpsStripGate.isCurrent(token)) return;
  }
}

/** New base bytes from a page operation. The doc id stays; the file is rewritten by autosave. */
async function replacePdfFromDocOps(bytes, { persist = true } = {}) {
  await pageEditsIdle();
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  // loadPdf copies what it hands to pdf.js / Pdfium, so the bytes are kept as they are.
  state.pdfBytes = u8.byteOffset === 0 && u8.byteLength === u8.buffer.byteLength ? u8.buffer : u8.slice().buffer;
  await loadPdf(state.pdfBytes, state.pdfPassword);
  state.dirty = true;
  noteDocumentEdited();
  if (persist) await persistSession({ bytes: true });
}

function renderTaskList() {
  const taskList = $("taskList");
  if (!taskList) return;
  taskList.innerHTML = "";
  for (const task of getTasks()) {
    const div = document.createElement("div");
    div.className = "taskItem";
    div.textContent = `${task.kind} · ${task.status} · ${task.message} (${task.progress || 0}%)`;
    taskList.append(div);
  }
}

function parseRanges(rangeText, maxPages) {
  const parts = rangeText.split(",").map((s) => s.trim()).filter(Boolean);
  const ranges = [];
  for (const part of parts) {
    const [a, b] = part.split("-").map((x) => Number(x));
    if (!Number.isFinite(a)) continue;
    const start = Math.max(1, a);
    const end = Number.isFinite(b) ? Math.min(maxPages, b) : start;
    if (start <= end) ranges.push({ start: start - 1, end: end - 1 });
  }
  return ranges;
}

function currentProjectForCloud() {
  return {
    id: state.pdfFingerprint || `draft-${Date.now()}`,
    pdfName: state.pdfName || "Untitled",
    savedAt: new Date().toISOString(),
    data: buildProjectData(),
  };
}

function updateAccountStatus() {
  const driveAccount = getDriveAccount();
  const otherAccount = getCurrentAccount();
  const listEl = $("driveFileList");
  const hintEl = $("driveHint");
  const connectBtn = $("googleDriveConnectBtn");
  if (isDriveConnected() && driveAccount && hasLiveDriveToken()) {
    $("accountStatus").textContent = `Connected as ${driveAccount.email} (Google Drive)`;
    if (connectBtn) connectBtn.textContent = "Reconnect Google Drive";
  } else if (driveAccount?.provider === "google-drive") {
    $("accountStatus").textContent = `Linked as ${driveAccount.email} — click Connect to refresh Drive access`;
    if (connectBtn) connectBtn.textContent = "Connect Google Drive";
  } else if (otherAccount) {
    $("accountStatus").textContent = `Signed in as ${otherAccount.email} (${otherAccount.provider || "account"})`;
    if (connectBtn) connectBtn.textContent = "Connect Google Drive";
  } else {
    $("accountStatus").textContent = "Not connected.";
    if (connectBtn) connectBtn.textContent = "Connect Google Drive";
  }
  if (hintEl) {
    if (!canUseGoogleDrive() && !window.electronAPI) {
      hintEl.textContent = "Drive sync needs Start-Web.bat (http://localhost) or the desktop app.";
    } else if (window.electronAPI?.startGoogleOAuth && !getRuntimeConfig().googleClientSecret) {
      hintEl.textContent = "Add your OAuth Client secret below so the desktop app stays signed in to Drive (without it Google access lasts about an hour).";
    } else if (driveAccount?.provider === "google-drive" && !hasLiveDriveToken()) {
      hintEl.textContent = "Your Google account is still linked. Click Connect once to refresh access — the app will not auto-open Google on launch.";
    } else {
      hintEl.textContent = "Cloud sync keeps documents in your Google Drive folder “Kula”. Open them from Home or the Cloud tab.";
    }
  }
  if (listEl && !isDriveConnected()) {
    listEl.innerHTML = `<p class="mini">${canUseGoogleDrive() || window.electronAPI ? "Connect Drive to see synced PDFs." : "Open via Start-Web.bat or the desktop app to use Drive sync."}</p>`;
  }
  updateDriveLibraryChrome();
}

function applyOnlineModuleState(runtimeCfg) {
  const hasApiConfig = Boolean(runtimeCfg.cloudApiBaseUrl || runtimeCfg.conversionApiUrl || runtimeCfg.authApiUrl);
  const hasDriveConfig = Boolean(runtimeCfg.googleClientId);
  const apiEnabled = Boolean(runtimeCfg.enableOnlineModules && navigator.onLine && hasApiConfig);
  const driveEnabled = Boolean(navigator.onLine && hasDriveConfig && canUseGoogleDrive());
  setFeatureFlag("onlineModulesEnabled", apiEnabled || driveEnabled);
  setFeatureFlag("cloudSyncEnabled", apiEnabled || driveEnabled);
  setFeatureFlag("docxExcelConversionEnabled", apiEnabled && Boolean(runtimeCfg.conversionApiUrl));

  const driveControls = ["googleDriveConnectBtn", "cloudSaveBtn", "driveRefreshBtn", "driveAutoSave"];
  driveControls.forEach((id) => {
    const el = $(id);
    if (!el) return;
    const ready = hasDriveConfig && navigator.onLine && canUseGoogleDrive();
    if (id === "googleDriveConnectBtn") el.disabled = !hasDriveConfig || !navigator.onLine;
    else el.disabled = !ready;
    if (el.disabled) {
      el.title = !canUseGoogleDrive() && !window.electronAPI
        ? "Use Start-Web.bat (localhost) or the desktop app for Drive."
        : "Paste and save a Google Client ID first.";
    } else {
      el.title = "";
    }
  });

  const onlineOnlyControls = ["cloudConvertBtn", "googleSignInBtn", "cloudFlushBtn", "serviceHealthBtn"];
  onlineOnlyControls.forEach((id) => {
    const el = $(id);
    if (!el) return;
    el.disabled = !apiEnabled;
    if (!apiEnabled) el.title = "Optional custom APIs. Enable online modules + endpoints in Advanced.";
    else el.title = "";
  });

  const convertHint = $("cloudConvertHint");
  if (convertHint) {
    if (apiEnabled && runtimeCfg.conversionApiUrl) {
      convertHint.textContent = "Cloud endpoint ready. Pick a file and target format.";
    } else if (!navigator.onLine) {
      convertHint.textContent = "Offline — image/Markdown conversion still works locally.";
    } else {
      convertHint.textContent = "Requires conversionApiUrl + online modules in Account → Advanced.";
    }
  }

  const autoSave = $("driveAutoSave");
  if (autoSave) autoSave.checked = Boolean(runtimeCfg.driveAutoSave);
  const onlineToggle = $("cfgEnableOnlineModules");
  if (onlineToggle) onlineToggle.checked = Boolean(runtimeCfg.enableOnlineModules);
}

function formatDriveBytes(n) {
  const size = Number(n) || 0;
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

let driveAutoSaveTimer = null;
function scheduleDriveAutoSave() {
  const cfg = getRuntimeConfig();
  if (!cfg.driveAutoSave || !isDriveConnected()) return;
  if (isBoardMode()) {
    clearTimeout(driveAutoSaveTimer);
    driveAutoSaveTimer = setTimeout(() => {
      saveBoardToDrive({ quiet: true }).catch(() => {});
    }, 4000);
    return;
  }
  if (!state.pdfBytes) return;
  clearTimeout(driveAutoSaveTimer);
  driveAutoSaveTimer = setTimeout(() => {
    saveCurrentPdfToDrive({ quiet: true }).catch(() => {});
  }, 4000);
}

async function saveBoardToDrive({ quiet = false } = {}) {
  const board = getBoard();
  if (!board) {
    if (!quiet) alert("Open a board first.");
    return null;
  }
  const cfg = getRuntimeConfig();
  if (!cfg.googleClientId) throw new Error("Paste and save a Google OAuth Client ID first.");
  await ensureAccessToken(cfg.googleClientId, { interactive: !quiet });
  await flushBoardPersist();
  const result = await saveBoardBundleToDrive(board);
  board.dirty = false;
  if (!quiet) {
    status(`Saved board “${result.name}” to Google Drive.`);
    await refreshDriveFileList();
  } else {
    status(`Drive auto-saved board “${result.name}”.`);
  }
  return result;
}

/** Where the open PDF lives inside a Home folder, for tagging its Drive copy. */
function currentDriveSourceTag() {
  const match = currentHomeLocation();
  if (!match) return null;
  return { rootId: rootTagId(match.root), rootName: match.root.name, rel: match.rel };
}

async function saveCurrentPdfToDrive({ quiet = false } = {}) {
  if (isBoardMode()) return saveBoardToDrive({ quiet });
  if (!state.pdfBytes) {
    if (!quiet) alert("Open a PDF first.");
    return null;
  }
  const cfg = getRuntimeConfig();
  if (!cfg.googleClientId) throw new Error("Paste and save a Google OAuth Client ID first.");
  await ensureAccessToken(cfg.googleClientId, { interactive: !quiet });
  const result = await savePdfBundleToDrive({
    pdfName: state.pdfName || "document.pdf",
    pdfBytes: state.pdfBytes,
    projectData: buildProjectData(),
    fingerprint: state.pdfFingerprint,
    existingPdfFileId: state._drivePdfFileId || getLinkForFingerprint(state.pdfFingerprint)?.pdfFileId,
    existingProjectFileId: state._driveProjectFileId || getLinkForFingerprint(state.pdfFingerprint)?.projectFileId,
    sourceTag: currentDriveSourceTag(),
  });
  state._drivePdfFileId = result.pdfFileId;
  state._driveProjectFileId = result.projectFileId;
  recordRecentPdf({ edited: true, cacheBytes: true }).catch(() => {});
  updateHomeStats({ driveId: result.pdfFileId });
  if (!quiet) {
    status(`Saved “${result.pdfName}” to your Google Drive.`);
    await refreshDriveFileList();
  } else {
    status(`Drive auto-saved “${result.pdfName}”.`);
  }
  return result;
}

async function probeEndpoint(url, options = {}) {
  if (!url) return { ok: false, detail: "not-configured" };
  try {
    const res = await fetch(url, {
      method: options.method || "GET",
      headers: {
        ...(options.headers || {}),
      },
      body: options.body,
    });
    return { ok: res.ok, detail: `HTTP ${res.status}` };
  } catch (error) {
    return { ok: false, detail: error?.message || "network-error" };
  }
}

async function ensureGoogleIdentityScript() {
  if (window.google?.accounts?.id) return;
  await new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-gis="1"]');
    if (existing) {
      existing.addEventListener("load", resolve, { once: true });
      existing.addEventListener("error", reject, { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.dataset.gis = "1";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Failed to load Google Identity script"));
    document.head.append(script);
  });
}

async function runGooglePopupSignIn() {
  const cfg = getRuntimeConfig();
  if (!cfg.googleClientId) throw new Error("googleClientId is not configured.");
  if (!cfg.authApiUrl) throw new Error("authApiUrl is required for token exchange.");
  await ensureGoogleIdentityScript();
  const idToken = await new Promise((resolve, reject) => {
    window.google.accounts.id.initialize({
      client_id: cfg.googleClientId,
      callback: (response) => {
        if (response?.credential) resolve(response.credential);
        else reject(new Error("Google sign-in returned no credential"));
      },
      ux_mode: "popup",
      auto_select: false,
      cancel_on_tap_outside: true,
    });
    window.google.accounts.id.prompt((notification) => {
      if (notification.isNotDisplayed() || notification.isSkippedMoment()) {
        reject(new Error("Google sign-in was cancelled or not displayed"));
      }
    });
  });
  const adapter = makeCloudSyncAdapter(cfg);
  const result = await adapter.signInGoogle(idToken);
  const email = result?.email || result?.user?.email || "google-user";
  signInMock(email);
  if (result?.token || result?.authToken) {
    setRuntimeConfig({ authToken: result.token || result.authToken });
    $("cfgAuthToken").value = result.token || result.authToken;
  }
}

document.querySelectorAll(".tool").forEach((button) => {
  button.onclick = button.dataset.tool === "shape"
    ? onShapeToolButtonClick
    : () => setCurrentTool(button.dataset.tool);
});
$("undoBtn").onclick = () => undoState();
$("redoBtn").onclick = () => redoState();
$("deleteBtn").onclick = () => {
  if (isBoardMode()) {
    if (boardDeleteSelected()) status("Deleted.");
    return;
  }
  if (state.selectedId) deleteAnnotationById(state.selectedId);
};
$("undoToastBtn")?.addEventListener("click", () => {
  const action = undoToastAction;
  undoToastAction = null;
  hideUndoToast();
  if (action) action();
  else undoState();
});
for (const [btnId, key] of [["textBoldBtn", "bold"], ["textItalicBtn", "italic"], ["textAlignBtn", "align"]]) {
  const btn = $(btnId);
  if (!btn) continue;
  btn.addEventListener("mousedown", (e) => e.preventDefault());
  btn.addEventListener("click", () => toggleTextStyle(key));
}

$("pdfFile").onchange = async () => {
  const file = $("pdfFile").files?.[0];
  setDebugStage(`pdfFile:onchange:${file ? "has-file" : "no-file"}`);
  if (!file) return;
  try {
    // <input type=file> does not grant a writable handle — Save will use picker/download.
    await openDocumentFromFile(file, "", { fileHandle: null, sourcePath: "" });
    setDebugStage("pdfFile:onchange:success");
  } catch (error) {
    setDebugStage(`pdfFile:onchange:error:${error?.name || "unknown"}`);
    handleError(error, "Failed to open file.");
  }
};

document.querySelectorAll('label[for="pdfFile"]').forEach((label) => label.addEventListener("click", async (event) => {
  const canUseDesktopPicker = Boolean(window.electronAPI?.pickPdfFile && window.electronAPI?.readPdfFile);
  setDebugStage(`label:click:${canUseDesktopPicker ? "electron" : canUseFileSystemAccess() ? "fs-access" : "browser"}`);
  if (canUseDesktopPicker) {
    event.preventDefault();
    try {
      const filePath = await window.electronAPI.pickPdfFile();
      setDebugStage(`label:picker:${filePath ? "path" : "cancel"}`);
      if (!filePath) return;
      const read = await window.electronAPI.readPdfFile(filePath);
      await openDocumentFromElectronRead(read, filePath);
    } catch (error) {
      handleError(error, "Desktop picker failed. Use browser file picker instead.");
    }
    return;
  }
  if (canUseFileSystemAccess()) {
    event.preventDefault();
    try {
      const picked = await pickOpenDocumentHandle();
      if (!picked) return;
      await openDocumentFromFile(picked.file, "", { fileHandle: picked.handle, sourcePath: "" });
      setDebugStage("label:fs-access:success");
    } catch (error) {
      handleError(error, "Could not open file. Try the file picker again.");
    }
  }
}));

$("projectFile").onchange = async () => {
  const file = $("projectFile").files?.[0];
  if (!file) return;
  try {
    const data = validateImportedProject(JSON.parse(await file.text()));
    executeCommand({ type: "replaceAll", annotations: data.annotations });
    pruneEmptyTextAnnotations();
    await persistSession();
    status("Imported editable project.");
  } catch (error) {
    handleError(error, "Import failed. JSON is invalid or unsupported.");
  }
};

$("downloadProjectBtn").onclick = () => {
  if (!state.pdfFingerprint) return alert("Open a PDF first.");
  try {
    const name = state.pdfName.replace(/\.pdf$/i, "") + "-editable-annotations.json";
    downloadBlob(new Blob([JSON.stringify(buildProjectData(), null, 2)], { type: "application/json" }), name);
  } catch (error) {
    handleError(error, "Could not download project JSON.");
  }
};

$("exportPdfBtn").onclick = exportPdf;
$("saveAsPdfBtn").onclick = () => saveAnnotatedPdfAs();
$("saveStatusPill")?.addEventListener("click", () => {
  onSavePillClick().catch((error) => handleError(error, "Save failed."));
});
$("saveAsMenuBtn")?.addEventListener("click", () => {
  setMoreMenuOpen(false);
  saveAnnotatedPdfAs({ forcePicker: true });
});
$("exportFlatBtn")?.addEventListener("click", () => {
  setMoreMenuOpen(false);
  exportFlattenedCopy().catch((error) => handleError(error, "Export failed."));
});
$("printBtn")?.addEventListener("click", () => void printDocument());
$("addBookmarkBtn")?.addEventListener("click", () => addBookmarkFromMenu());
$("exportSignPkgBtn").onclick = () => exportForSigning();
$("compareBtn").onclick = () => openModal("compareModal");
$("shareDriveBtn").onclick = () => {
  if ($("shareDriveLinkMsg")) {
    $("shareDriveLinkMsg").textContent = isDriveConnected()
      ? "Ready — save & share will upload if needed, then create a link."
      : "Connect Google Drive in Account first.";
  }
  openModal("shareDriveModal");
};
$("searchBtn").onclick = searchPdf;
searchInput.onkeydown = (event) => {
  if (event.key === "Enter") searchPdf();
};

$("thumbTab").onclick = () => showSidebarTab("thumbs");
$("outlineTab").onclick = () => showSidebarTab("outline");
$("resultsTab").onclick = () => showSidebarTab("results");
$("recentTab")?.addEventListener("click", () => showSidebarTab("recent"));
$("driveTab")?.addEventListener("click", () => {
  setSidebarOpen(true, { persist: false });
  showSidebarTab("drive");
});
async function goHomeAsNewTab() {
  const plan = planOpenLibrary({
    isBoardMode: isBoardMode(),
    hasOpenPdf: Boolean(state.pdfDoc),
  });
  if (plan.leaveBoard) {
    await exitBoardMode({ clearSession: false });
  }
  showDriveLibraryView({ refresh: true });
  status(plan.message);
}

function openNewEditorWindow() {
  if (window.electronAPI?.newEditorWindow) {
    window.electronAPI.newEditorWindow().catch(() => {});
    return;
  }
  window.open(location.href, "_blank", "noopener");
}

$("libraryBtn")?.addEventListener("click", () => {
  void goHomeAsNewTab();
});

/* The floating Home button follows the document's own top-right corner, so a split view, side note or AI/Study panel on the right never ends up underneath it. */
{
  const viewer = $("viewer");
  const home = $("libraryBtn");
  if (viewer && home && typeof ResizeObserver !== "undefined") {
    let raf = 0;
    const place = () => {
      raf = 0;
      const r = viewer.getBoundingClientRect();
      if (r.width < 80) return;
      home.style.right = `${Math.max(12, Math.round(window.innerWidth - r.right + 34))}px`;
    };
    const queue = () => { if (!raf) raf = requestAnimationFrame(place); };
    new ResizeObserver(queue).observe(viewer);
    window.addEventListener("resize", queue);
    new MutationObserver(queue).observe(document.body, { attributes: true, attributeFilter: ["class"] });
    queue();
  }
}

/* Full-window HTML apps: one floating Back button (styled in the page CSS under #htmlTakeoverBar). */
{
  const bar = document.createElement("div");
  bar.id = "htmlTakeoverBar";
  const back = document.createElement("button");
  back.type = "button";
  back.title = "Back";
  back.setAttribute("aria-label", "Back");
  back.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>Back';
  async function exitHtmlApp() {
    let browseBack = null;
    try {
      const raw = sessionStorage.getItem("chromeLikePdf.htmlBrowseBack");
      browseBack = raw ? JSON.parse(raw) : null;
      sessionStorage.removeItem("chromeLikePdf.htmlBrowseBack");
    } catch {
      browseBack = null;
    }
    const view = noteSurfaces.view?.("doc");
    if (view?.canGoBack) {
      await view.back();
      noteSurfaces.syncHtmlAppOpen?.();
      return;
    }
    await noteSurfaces.closeDoc({ dismiss: true });
    if (browseBack?.rootId != null && homeBrowser?.openFolderBrowse) {
      await goHomeAsNewTab();
      homeBrowser.openFolderBrowse(browseBack.rootId, browseBack.folderRel || "");
    }
  }
  back.addEventListener("click", () => {
    void exitHtmlApp();
  });
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.repeat) return;
      if (!document.body.classList.contains("html-app-open")) return;
      event.preventDefault();
      event.stopPropagation();
      void exitHtmlApp();
    },
    true,
  );
  bar.append(back);
  document.body.append(bar);

  // Blend the strip and the window buttons into the page: sample its top-edge color while it is open.
  const api = window.electronAPI;
  let active = false;
  async function sampleColors() {
    const c = await api.sampleHtmlFrameColor().catch(() => null);
    if (!c || !active) return;
    bar.style.setProperty("--html-bar-bg", c.color);
    bar.style.setProperty("--html-bar-fg", c.symbolColor);
  }
  if (api?.sampleHtmlFrameColor) {
    // The page's iframe may finish loading after the view opens: sample once more when it does (load doesn't bubble, so capture).
    document.addEventListener(
      "load",
      (e) => {
        if (e.target instanceof HTMLIFrameElement && e.target.classList.contains("noteHtmlPreview")) void sampleColors();
      },
      true,
    );
    new MutationObserver(() => {
      const on = document.body.classList.contains("html-app-open");
      if (on === active) return;
      active = on;
      if (on) {
        void sampleColors();
      } else {
        bar.style.removeProperty("--html-bar-bg");
        bar.style.removeProperty("--html-bar-fg");
        window.dispatchEvent(new Event("chrome:resync-titlebar"));
      }
    }).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  }
}
$("newTabBtn")?.addEventListener("click", () => {
  void goHomeAsNewTab();
});
$("newWindowBtn")?.addEventListener("click", () => openNewEditorWindow());
window.electronAPI?.onNewTab?.(() => {
  void goHomeAsNewTab();
});
document.addEventListener(
  "keydown",
  (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.repeat) return;
    // Electron intercepts these in before-input-event so a focused note cannot swallow them.
    if (window.electronAPI?.newEditorWindow) return;
    const key = event.key.toLowerCase();
    if (key !== "t" && key !== "n") return;
    event.preventDefault();
    if (key === "t") void goHomeAsNewTab();
    else openNewEditorWindow();
  },
  true,
);

$("zoomSelect").onchange = async (event) => {
  if (isBoardMode()) {
    await setActiveBoardColumnZoom(Number(event.target.value));
    return;
  }
  await animateViewerZoom(() => Number(event.target.value));
};
$("zoomInBtn").onclick = async () => {
  if (isBoardMode()) {
    await zoomActiveBoardColumn(1);
    return;
  }
  await animateViewerZoom((z) => z + 0.25);
};
$("zoomOutBtn").onclick = async () => {
  if (isBoardMode()) {
    await zoomActiveBoardColumn(-1);
    return;
  }
  await animateViewerZoom((z) => z - 0.25);
};

/** Smoothly zoom around the viewport center (buttons / zoom menu). */
async function animateViewerZoom(nextFromCurrent) {
  const ctl = interactiveZoomController;
  const current = ctl?.getEffectiveZoom?.() ?? state.zoom;
  const target = nextFromCurrent(current);
  if (ctl?.animateZoomTo && viewer) {
    const r = viewer.getBoundingClientRect();
    await ctl.animateZoomTo(target, r.left + r.width / 2, r.top + r.height / 2);
    return;
  }
  const focal = recordViewportCenterAnchor(viewer, pagesEl, 1);
  await settleZoomTo(target, { focal });
}
$("rotateBtn").onclick = async () => {
  if (state.pdfDoc) rotateAnnotationsClockwise90();
  state.rotation = (state.rotation + 90) % 360;
  state.basePageSizes = [];
  if (state.pdfDoc) {
    if (state.viewerFitMode === "width" || state.viewerFitMode === "page") {
      await syncViewerLayout();
    } else {
      await renderPages();
      centerViewerHorizontally({ reason: "reset" });
    }
  }
  await persistSession();
};
$("twoPageBtn").onclick = async () => {
  const anchor = getVisiblePage();
  state.twoPage = !state.twoPage;
  $("twoPageBtn").classList.toggle("active", state.twoPage);
  if (state.pdfDoc) {
    await fitWidthToViewer();
    scrollToPage(anchor, false);
  }
  await persistSession();
};
$("fitWidthBtn").onclick = async () => {
  await fitWidthToViewer();
};
$("fitPageBtn").onclick = async () => {
  await fitPageToViewer();
};
$("presentBtn").onclick = () => {
  if (document.body.classList.contains("presentation")) {
    exitPresentation();
  } else {
    enterPresentation().catch(() => {});
  }
};
$("presentExitBtn")?.addEventListener("click", () => {
  exitPresentation();
});
document.addEventListener("fullscreenchange", () => {
  if (!document.fullscreenElement && document.body.classList.contains(studyFull.FULL_CLASS)) setStudyFull(false);
  if (!document.fullscreenElement && document.body.classList.contains("presentation")) {
    document.body.classList.remove("presentation");
    syncSidebarEdgeChrome();
  }
  scheduleViewerLayoutSync();
});
$("sidebarToggle")?.addEventListener("click", (e) => {
  e.stopPropagation();
  toggleSidebar();
});
$("sidebarBackdrop")?.addEventListener("click", () => setSidebarOpen(false));
document.addEventListener("keydown", (event) => {
  if (event.key === "F8" && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
    event.preventDefault();
    if (!event.repeat) toggleFocusEnabled();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "p") {
    event.preventDefault();
    if (!event.repeat) cmdPalette.show();
    return;
  }
  if (event.key !== "Escape") return;
  if (cmdPalette.isOpen()) {
    event.preventDefault();
    cmdPalette.hide();
    return;
  }
  if (document.body.classList.contains("presentation")) {
    event.preventDefault();
    exitPresentation();
    return;
  }
  if (fileViewer.isOpen()) {
    if (fileViewer.editor() && event.target?.closest?.("#fileViewerBody")) return; // Esc belongs to the document
    event.preventDefault();
    fileViewer.close().catch(() => {});
    return;
  }
  if (closeTopPanelModal()) {
    event.preventDefault();
    setMoreMenuOpen(false);
    return;
  }
  if (document.body.classList.contains("ai-open") && typeof aiPanel?.close === "function") {
    event.preventDefault();
    setMoreMenuOpen(false);
    aiPanel.close();
    return;
  }
  if (isFocusModeOn()) {
    event.preventDefault();
    setFocusEnabled(false);
    return;
  }
  setMoreMenuOpen(false);
  if (document.body.classList.contains("sidebar-open")) setSidebarOpen(false);
});
wireSidebarEdgeGestures();
syncSidebarEdgeChrome();
$("darkBtn").onclick = () => appearance.toggleDark();
async function registerAsDefaultPdfApp() {
  if (!window.electronAPI?.registerAsDefaultPdf) {
    status("Open the desktop app (Open Kula.bat / Kula.exe) to set the default PDF viewer.");
    return;
  }
  try {
    const result = await window.electronAPI.registerAsDefaultPdf();
    if (result && result.ok === false) {
      status(result.message || "Could not register as default PDF app.");
      if (result.needsBuild || result.usingElectron || result.wouldUseBareElectron) {
        window.alert(
          result.message ||
            [
              "Default PDF registration needs the packaged Kula.exe — not bare electron.exe.",
              "",
              "1. Run: npm run dist:dir",
              "2. Launch with Open Kula.bat (not npm start)",
              "3. Settings → Vault → Default PDF app again",
            ].join("\n")
        );
      }
      return;
    }
    if (result?.warnBareElectron) {
      window.alert(
        [
          "Registered Kula for .pdf, but this window was launched via electron.exe (npm start).",
          "",
          "Windows defaults and the taskbar name stick reliably only when you use the packaged app:",
          "Open Kula.bat → Settings → Vault → Default PDF app.",
          "",
          "Windows Settings should still open — pick Kula for .pdf.",
        ].join("\n")
      );
    }
    status(result?.message || "Opened Windows default-app settings — pick Kula for .pdf.");
  } catch (error) {
    handleError(error, "Could not register as default PDF app.");
  }
}
$("setDefaultPdfBtn")?.addEventListener("click", () => void registerAsDefaultPdfApp());
$("docOpsBtn").onclick = () => {
  openModal("docOpsModal");
  setDocOpsSection("reorder");
  updateDocOpsMeta();
  initDocOpsPanel();
};
$("convertBtn").onclick = () => openModal("convertModal");
$("securityBtn").onclick = () => openModal("securityModal");
function openAiTools(tab) {
  if (rightDock) {
    if (!tab && rightDock.isOpen() && rightDock.tab() === "ai") return rightDock.close();
    return rightDock.open("ai", { ai: tab ? { tab } : {} });
  }
  const selection = normalizeAiCorpus(window.getSelection()?.toString() || "");
  if (tab) aiPanel.open(selection, { tab });
  else aiPanel.toggle(selection);
}
$("aiBtn").onclick = () => openAiTools();
$("aiToolsMenubarBtn").onclick = () => {
  // From anywhere (Home, note, PDF): open the side chat.
  openAiTools("agent");
};
$("accountBtn").onclick = () => {
  settingsPage.open();
};
$("docOpsCloseBtn").onclick = () => closeModal("docOpsModal");
$("convertCloseBtn").onclick = () => closeModal("convertModal");
$("securityCloseBtn").onclick = () => closeModal("securityModal");
$("accountCloseBtn").onclick = () => closeModal("accountModal");

$("docOpsSelectAllBtn").onclick = () => {
  docOpsOrder.forEach((o) => docOpsSelected.add(o));
  refreshDocOpsTileClasses();
};
$("docOpsClearSelBtn").onclick = () => {
  docOpsSelected.clear();
  refreshDocOpsTileClasses();
};

$("docOpsDownloadOrderBtn").onclick = async () => {
  if (!state.pdfBytes || !state.pdfDoc) return status("Open a PDF first.");
  await pageEditsIdle();
  if (docOpsOrder.length !== state.pdfDoc.numPages) initDocOpsPanel();
  const bytes = await runTask("reorder", async (update) => {
    update({ progress: 40, message: "Building PDF..." });
    return reorderPdf(state.pdfBytes, docOpsOrder);
  });
  downloadBlob(new Blob([bytes], { type: "application/pdf" }), `${state.pdfName.replace(/\.pdf$/i, "")}-reordered.pdf`);
  status("Exported PDF with the thumbnail order.");
};

$("docOpsApplyOrderBtn").onclick = async () => {
  if (!state.pdfBytes || !state.pdfDoc) return status("Open a PDF first.");
  if (docOpsOrder.length !== state.pdfDoc.numPages) initDocOpsPanel();
  const orderSnapshot = [...docOpsOrder];
  const changed = await applyPageEdit((n) => (orderSnapshot.length === n ? planFromOrder(orderSnapshot) : null), {
    done: "Document page order updated.",
  });
  if (!changed) initDocOpsPanel();
};

function selectedPagesOneBased() {
  return [...docOpsSelected].map((i) => i + 1).filter((p) => p >= 1).sort((a, b) => a - b);
}

function assertNotDeletingAllPages(pages) {
  const total = state.pdfDoc?.numPages || 0;
  if (pages.length >= total && total > 0) {
    status("Cannot delete every page. Deselect at least one page.");
    return false;
  }
  return true;
}

$("docOpsDeleteDownloadBtn").onclick = async () => {
  if (!state.pdfBytes) return status("Open a PDF first.");
  const pages = selectedPagesOneBased();
  if (!pages.length) return status("Select at least one thumbnail.");
  if (!assertNotDeletingAllPages(pages)) return;
  await pageEditsIdle();
  try {
    const bytes = await runTask("deletePages", async () => deletePages(state.pdfBytes, pages));
    downloadBlob(new Blob([bytes], { type: "application/pdf" }), `${state.pdfName.replace(/\.pdf$/i, "")}-deleted-pages.pdf`);
    status("Exported PDF with selected pages removed.");
  } catch (error) {
    handleError(error, "Could not delete pages.");
  }
};

$("docOpsDeleteApplyBtn").onclick = async () => {
  if (!state.pdfBytes) return status("Open a PDF first.");
  const pages = selectedPagesOneBased();
  if (!pages.length) return status("Select at least one thumbnail.");
  if (!assertNotDeletingAllPages(pages)) return;
  await applyPageEdit((n) => planDelete(n, pages), {
    undoLabel: pages.length === 1 ? `Page ${pages[0]} deleted` : `${pages.length} pages deleted`,
  });
};

$("docOpsDupDownloadBtn").onclick = async () => {
  if (!state.pdfBytes) return status("Open a PDF first.");
  const pages = selectedPagesOneBased();
  if (!pages.length) return status("Select at least one thumbnail.");
  await pageEditsIdle();
  const bytes = await runTask("duplicatePages", async () => duplicatePages(state.pdfBytes, pages));
  downloadBlob(new Blob([bytes], { type: "application/pdf" }), `${state.pdfName.replace(/\.pdf$/i, "")}-duplicated-pages.pdf`);
  status("Exported PDF with duplicates appended after the document.");
};

$("docOpsDupApplyBtn").onclick = async () => {
  if (!state.pdfBytes) return status("Open a PDF first.");
  const pages = selectedPagesOneBased();
  if (!pages.length) return status("Select at least one thumbnail.");
  await applyPageEdit((n) => planDuplicate(n, pages, { atEnd: true }), { done: "Duplicates appended to the open document." });
};

$("mergeRunBtn").onclick = async () => {
  const files = [...($("mergeFilesInput").files || [])];
  if (files.length < 2) return status("Select at least 2 PDFs to merge.");
  const bytes = await runTask("merge", async (update) => {
    update({ progress: 20, message: "Merging PDFs..." });
    const merged = await mergePdfs(files);
    update({ progress: 90, message: "Preparing download..." });
    return merged;
  });
  downloadBlob(new Blob([bytes], { type: "application/pdf" }), "merged.pdf");
  status("Merged PDF downloaded.");
};

$("appendPdfDownloadBtn").onclick = async () => {
  if (!state.pdfBytes) return status("Open a PDF first.");
  const files = [...($("appendPdfInput").files || [])];
  if (!files.length) return status("Choose one or more PDFs to append.");
  await pageEditsIdle();
  const bytes = await runTask("appendPdf", async (update) => {
    update({ progress: 25, message: "Appending PDFs..." });
    return appendPdfsToBase(state.pdfBytes, files);
  });
  downloadBlob(new Blob([bytes], { type: "application/pdf" }), `${state.pdfName.replace(/\.pdf$/i, "")}-appended.pdf`);
  status("Appended PDF exported.");
};

$("appendPdfApplyBtn").onclick = async () => {
  if (!state.pdfBytes) return status("Open a PDF first.");
  const files = [...($("appendPdfInput").files || [])];
  if (!files.length) return status("Choose one or more PDFs to append.");
  await pageEditsIdle();
  const bytes = await runTask("appendPdf", async (update) => {
    update({ progress: 25, message: "Appending PDFs..." });
    return appendPdfsToBase(state.pdfBytes, files);
  });
  await replacePdfFromDocOps(bytes);
  initDocOpsPanel();
  status("PDFs appended to the open document.");
};

$("splitRunBtn").onclick = async () => {
  if (!state.pdfBytes || !state.pdfDoc) return status("Open a PDF first.");
  const ranges = parseRanges($("splitRangesInput").value, state.pdfDoc.numPages);
  if (!ranges.length) return status("Enter valid ranges, e.g. 1-2,3-4");
  const files = await runTask("split", async (update) => {
    update({ progress: 20, message: "Splitting ranges..." });
    return splitPdfByRanges(state.pdfBytes, ranges);
  });
  files.forEach((bytes, idx) => downloadBlob(new Blob([bytes], { type: "application/pdf" }), `split-${idx + 1}.pdf`));
  status(`Downloaded ${files.length} PDF(s).`);
};

$("splitEachBtn").onclick = async () => {
  if (!state.pdfBytes || !state.pdfDoc) return status("Open a PDF first.");
  const files = await runTask("splitEach", async (update) => {
    update({ progress: 15, message: "Splitting document..." });
    return splitPdfIntoSinglePagePdfs(state.pdfBytes);
  });
  files.forEach((bytes, idx) => downloadBlob(new Blob([bytes], { type: "application/pdf" }), `${state.pdfName.replace(/\.pdf$/i, "")}-page-${idx + 1}.pdf`));
  status(`Downloaded ${files.length} single-page PDFs.`);
};

$("pageNumbersBtn").onclick = async () => {
  if (!state.pdfBytes) return status("Open a PDF first.");
  const options = getPageNumberOptions();
  const bytes = await runTask("pageNumbers", async () => addPageNumbers(state.pdfBytes, options));
  downloadBlob(new Blob([bytes], { type: "application/pdf" }), `${state.pdfName.replace(/\.pdf$/i, "")}-numbered.pdf`);
  status("Numbered PDF downloaded.");
};

$("pageNumbersApplyBtn").onclick = async () => {
  if (!state.pdfBytes) return status("Open a PDF first.");
  const options = getPageNumberOptions();
  const bytes = await runTask("pageNumbers", async () => addPageNumbers(state.pdfBytes, options));
  await replacePdfFromDocOps(bytes);
  initDocOpsPanel();
  status("Page numbers applied to the open document.");
};

async function runRotateSelected(delta) {
  if (!state.pdfBytes) return status("Open a PDF first.");
  const pages = selectedPagesOneBased();
  if (!pages.length) return status("Select at least one thumbnail to rotate.");
  await applyPageEdit((n) => planRotate(n, pages, delta), { done: `Rotated ${pages.length} page(s) by ${delta}°.` });
}

$("docOpsRotateCwBtn").onclick = () => runRotateSelected(90);
$("docOpsRotateCcwBtn").onclick = () => runRotateSelected(-90);

$("docOpsBlankAfterBtn").onclick = async () => {
  if (!state.pdfBytes) return status("Open a PDF first.");
  const pages = selectedPagesOneBased();
  await applyPageEdit(
    (n) => {
      const targets = pages.length ? pages.filter((p) => p <= n) : [n];
      return planInsertBlankAfter(n, targets, (p) => pagePointSize(p));
    },
    { done: pages.length ? "Blank page inserted after each selection." : "Blank page appended at the end." },
  );
};

/** Page size in PDF points (unrotated view), for a blank page that matches its neighbour. */
function pagePointSize(page) {
  const s = state.basePageSizes[page - 1];
  if (!s) return [612, 792];
  const rot = ((Number(state.rotation) % 360) + 360) % 360;
  return rot === 90 || rot === 270 ? [s.height, s.width] : [s.width, s.height];
}

$("snipCopyBtn").onclick = snipAction((page, rect) => copyPageImage(page, rect), "Couldn't copy the snip.");
$("snipSaveBtn").onclick = snipAction((page, rect) => saveSnip(page, rect), "Couldn't save the snip.");
$("snipNoteBtn").hidden = !window.electronAPI?.writeNoteAttachment;
$("snipNoteBtn").onclick = snipAction((page, rect) => insertSnipIntoNote(page, rect), "Couldn't add the snip to the note.");
$("snipCancelBtn").onclick = () => closeSnipMenu();
$("snipMenu").addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    event.preventDefault();
    closeSnipMenu();
  }
});
document.addEventListener("pointerdown", (event) => {
  if (snipPending && !$("snipMenu").hidden && !event.target.closest?.("#snipMenu")) closeSnipMenu();
});
$("copyPageImageBtn").onclick = async () => {
  setMoreMenuOpen(false);
  if (!state.pdfDoc || isBoardMode()) return status("Open a PDF first.");
  try {
    await copyPageImage(Number(getVisiblePage()) || 1);
  } catch (error) {
    handleError(error, "Couldn't copy the page.");
  }
};
$("saveSearchablePdfBtn").onclick = async () => {
  setMoreMenuOpen(false);
  try {
    await saveSearchablePdf();
  } catch (error) {
    handleError(error, "Couldn't save a searchable PDF.");
  }
};
$("exportTextMdBtn").onclick = async () => {
  setMoreMenuOpen(false);
  try {
    await exportTextAsMarkdown();
  } catch (error) {
    handleError(error, "Couldn't export the text.");
  }
};

$("pdfToImagesBtn").onclick = async () => {
  if (!state.pdfBytes) return status("Open a PDF first.");
  const format = $("pdfToImageFormat")?.value || "png";
  const scale = Number($("pdfToImageScale")?.value) || 2;
  const rangeText = ($("pdfToImageRange")?.value || "").trim();
  let pages = null;
  if (rangeText && !/^all$/i.test(rangeText)) {
    const parsed = parseRanges(rangeText, state.pdfDoc?.numPages || 1);
    if (!parsed.length) return status("Enter a valid page range, e.g. 1-3,5");
    pages = [];
    for (const r of parsed) {
      for (let p = r.start + 1; p <= r.end + 1; p += 1) pages.push(p);
    }
  }
  const images = await runTask("pdfToImages", async (update) => {
    update({ progress: 5, message: "Rendering pages..." });
    return pdfToImages(state.pdfBytes, {
      format,
      scale,
      quality: 0.92,
      baseName: state.pdfName || "page",
      pages,
      ...(state.pdfPassword ? { password: state.pdfPassword } : {}),
      onProgress: ({ page, progress }) => {
        update({ progress, message: `Rendering page ${page} (${progress}%)…` });
      },
    });
  });
  images.forEach((item) => downloadBlob(item.blob, item.name));
  status(`Downloaded ${images.length} image(s).`);
};

function updateImagesToPdfHint() {
  const files = [...($("imagesToPdfInput")?.files || [])];
  const hint = $("imagesToPdfHint");
  if (!hint) return;
  if (!files.length) {
    hint.textContent = "No images selected.";
    return;
  }
  const names = files.map((f) => f.name).slice(0, 6);
  const more = files.length > 6 ? ` (+${files.length - 6} more)` : "";
  hint.textContent = `${files.length} file(s): ${names.join(", ")}${more}`;
}

$("imagesToPdfInput") && ($("imagesToPdfInput").onchange = updateImagesToPdfHint);

async function buildImagesPdf() {
  const files = [...($("imagesToPdfInput")?.files || [])];
  if (!files.length) {
    status("Select images first.");
    return null;
  }
  const pageSize = $("imagesToPdfPageSize")?.value || "original";
  const sortByName = Boolean($("imagesToPdfSort")?.checked);
  return runTask("imagesToPdf", async (update) => {
    update({ progress: 20, message: "Building PDF from images..." });
    return imagesToPdf(files, { pageSize, sortByName });
  });
}

$("imagesToPdfBtn").onclick = async () => {
  try {
    const bytes = await buildImagesPdf();
    if (!bytes) return;
    downloadBlob(new Blob([bytes], { type: "application/pdf" }), "images-converted.pdf");
    status("Images PDF downloaded.");
  } catch (error) {
    handleError(error, "Could not build PDF from images.");
  }
};

$("imagesToPdfOpenBtn").onclick = async () => {
  try {
    const bytes = await buildImagesPdf();
    if (!bytes) return;
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
    await openPdfFromArrayBuffer("images-converted.pdf", buf);
    closeModal("convertModal");
    status("Opened images PDF in the editor.");
  } catch (error) {
    handleError(error, "Could not open images PDF.");
  }
};

async function buildMarkdownPdf() {
  let md = ($("markdownInput")?.value || "").trim();
  const file = $("markdownFileInput")?.files?.[0];
  if (!md && file) md = await file.text();
  if (!md) {
    status("Paste Markdown or choose a .md file first.");
    return null;
  }
  const title = file?.name?.replace(/\.md$/i, "") || "Markdown";
  return runTask("markdownToPdf", async (update) => {
    update({ progress: 30, message: "Rendering Markdown…" });
    return markdownToPdf(md, { title });
  });
}

$("markdownFileInput") &&
  ($("markdownFileInput").onchange = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      $("markdownInput").value = await file.text();
      status(`Loaded ${file.name}`);
    } catch (error) {
      handleError(error, "Could not read Markdown file.");
    }
  });

$("markdownToPdfBtn").onclick = async () => {
  try {
    const bytes = await buildMarkdownPdf();
    if (!bytes) return;
    downloadBlob(new Blob([bytes], { type: "application/pdf" }), "markdown.pdf");
    status("Markdown PDF downloaded.");
  } catch (error) {
    handleError(error, "Markdown conversion failed.");
  }
};

$("markdownToPdfOpenBtn").onclick = async () => {
  try {
    const bytes = await buildMarkdownPdf();
    if (!bytes) return;
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
    await openPdfFromArrayBuffer("markdown.pdf", buf);
    closeModal("convertModal");
    status("Opened Markdown PDF in the editor.");
  } catch (error) {
    handleError(error, "Markdown conversion failed.");
  }
};

async function buildHtmlPdf() {
  const file = $("htmlToPdfInput")?.files?.[0];
  if (!file) {
    status("Choose an HTML file first.");
    return null;
  }
  const html = await file.text();
  const title = file.name.replace(/\.html?$/i, "") || "HTML document";
  const pageSize = $("htmlToPdfPageSize")?.value === "a4" ? "a4" : "letter";
  return runTask("htmlToPdf", async (update) =>
    htmlToPdf(html, {
      title,
      pageSize,
      onProgress: ({ progress, message }) => update({ progress, message }),
    }),
  );
}

$("htmlToPdfBtn")?.addEventListener("click", async () => {
  try {
    const bytes = await buildHtmlPdf();
    if (!bytes) return;
    const file = $("htmlToPdfInput")?.files?.[0];
    downloadBlob(new Blob([bytes], { type: "application/pdf" }), htmlNameToPdfName(file?.name || "document.html"));
    status("HTML PDF downloaded.");
  } catch (error) {
    handleError(error, "HTML conversion failed.");
  }
});

$("htmlToPdfOpenBtn")?.addEventListener("click", async () => {
  try {
    const bytes = await buildHtmlPdf();
    if (!bytes) return;
    const file = $("htmlToPdfInput")?.files?.[0];
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
    await openPdfFromArrayBuffer(htmlNameToPdfName(file?.name || "document.html"), buf);
    closeModal("convertModal");
    status("Opened HTML PDF in the editor.");
  } catch (error) {
    handleError(error, "Could not open HTML PDF.");
  }
});

$("cloudConvertBtn").onclick = async () => {
  const cfg = getRuntimeConfig();
  const adapter = makeCloudConversionAdapter(cfg);
  const file = $("cloudConvertInput")?.files?.[0];
  const target = $("cloudConvertTarget")?.value || "pdf";
  const hint = $("cloudConvertHint");
  if (!cfg.conversionApiUrl || !isFeatureEnabled("docxExcelConversionEnabled")) {
    const msg = "Cloud conversion unavailable. Set conversionApiUrl and enable online modules in Account → Advanced.";
    if (hint) hint.textContent = msg;
    return status(msg);
  }
  if (!file) return status("Select a file to convert first.");
  try {
    const result = await runTask("cloudConvert", async (update) => {
      update({ progress: 25, message: `Converting to ${target}…` });
      return adapter.convert(file, { target });
    });
    if (result?.blob) {
      downloadBlob(result.blob, result.filename || `converted.${target}`);
      if (target === "pdf") {
        try {
          const buf = await result.blob.arrayBuffer();
          await openPdfFromArrayBuffer(result.filename || "converted.pdf", buf);
          closeModal("convertModal");
          status("Converted PDF opened in the editor.");
          return;
        } catch {
          /* download already done */
        }
      }
      status(`Downloaded ${result.filename || "converted file"}.`);
    }
  } catch (error) {
    if (hint) hint.textContent = error?.message || "Cloud conversion failed.";
    handleError(error, "Cloud conversion unavailable.");
  }
};

$("openEncryptedBtn").onclick = async () => {
  const file = $("openEncryptedInput")?.files?.[0];
  if (!file) return status("Select an encrypted PDF first.");
  const bytes = await file.arrayBuffer();
  const typedPassword = ($("unlockPasswordInput")?.value || "").trim();
  try {
    const unlocked = await runTask("unlock", async () =>
      tryOpenEncryptedPdf(bytes, async (_reason, attempts) => {
        if (typedPassword && attempts === 1) return typedPassword;
        return prompt(attempts > 1 ? "Incorrect password. Try again:" : "Enter PDF password:") || "";
      })
    );
    await openPdfFromArrayBuffer(file.name, bytes, unlocked.password || "");
    closeModal("securityModal");
    status("Opened encrypted PDF.");
  } catch (error) {
    handleError(error, "Could not open encrypted PDF.");
  }
};

$("exportUnlockedBtn").onclick = async () => {
  if (!state.pdfBytes) return status("Open a PDF first.");
  try {
    const { bytes: sourceBytes, source } = await resolveBytesForSecurityOp("Unlock export");
    const bytes = await runTask("exportUnlocked", async (update) => {
      update({ progress: 40, message: "Building unlocked PDF…" });
      return exportUnlockedPdf(
        sourceBytes,
        source === "plaintext"
          ? {}
          : { password: state.pdfPassword || "", pdfJsDoc: state.pdfDoc },
      );
    });
    downloadBlob(new Blob([bytes], { type: "application/pdf" }), `${state.pdfName.replace(/\.pdf$/i, "")}-unlocked.pdf`);
    status("Downloaded unlocked PDF copy.");
  } catch (error) {
    if (/cancelled/i.test(String(error?.message || ""))) {
      status("Unlock export cancelled.");
      return;
    }
    handleError(error, "Could not export unlocked PDF. Encrypted content may need the correct password when opening.");
  }
};

$("compressRunBtn").onclick = async () => {
  if (!state.pdfBytes) return status("Open a PDF first.");
  const level = $("compressLevel")?.value || "medium";
  if (
    (level === "medium" || level === "high") &&
    !confirmHeavyIfNeeded("compressMediumHigh", {
      pageCount: state.pdfDoc?.numPages || 0,
      compressLevel: level,
    })
  ) {
    return;
  }
  const resultMsg = $("compressResultMsg");
  if (resultMsg) resultMsg.textContent = "Compressing…";
  try {
    const { bytes: sourceBytes, source } = await resolveBytesForSecurityOp("Compress");
    const result = await runTask("compress", async (update) =>
      compressPdf(sourceBytes, level, {
        ...(source === "plaintext"
          ? {}
          : { password: state.pdfPassword || "", pdfJsDoc: state.pdfDoc }),
        onProgress: ({ progress, message }) => update({ progress, message }),
      })
    );
    downloadBlob(new Blob([result.bytes], { type: "application/pdf" }), `${state.pdfName.replace(/\.pdf$/i, "")}-compressed-${level}.pdf`);
    const msg = `Compressed ${result.label} (${result.savingsPct}% ${result.savingsPct >= 0 ? "smaller" : "larger"}).`;
    if (resultMsg) resultMsg.textContent = msg;
    status(msg);
  } catch (error) {
    if (/cancelled/i.test(String(error?.message || ""))) {
      if (resultMsg) resultMsg.textContent = "Cancelled.";
      status("Compress cancelled.");
      return;
    }
    if (resultMsg) resultMsg.textContent = "Compression failed.";
    handleError(error, "Compression failed.");
  }
};

$("protectPdfBtn").onclick = async () => {
  if (!state.pdfBytes) return status("Open a PDF first.");
  const userPassword = ($("protectUserPassword")?.value || "").trim();
  const ownerPassword = ($("protectOwnerPassword")?.value || "").trim();
  try {
    const { bytes: sourceBytes } = await resolveBytesForSecurityOp("Protect");
    const bytes = await runTask("protect", async (update) => {
      update({ progress: 30, message: "Encrypting PDF (AES-256)…" });
      return protectPdfWithPassword(sourceBytes, userPassword, {
        ownerPassword: ownerPassword || userPassword,
        allowCopying: Boolean($("protectAllowCopy")?.checked),
        allowModifying: Boolean($("protectAllowModify")?.checked),
      });
    });
    downloadBlob(new Blob([bytes], { type: "application/pdf" }), `${state.pdfName.replace(/\.pdf$/i, "")}-protected.pdf`);
    status("Protected PDF downloaded. Open it with the user password.");
  } catch (error) {
    if (/cancelled/i.test(String(error?.message || ""))) {
      status("Protect cancelled.");
      return;
    }
    handleError(error, "Password protection failed.");
  }
};

function getBatesOptions() {
  return {
    prefix: $("batesPrefix")?.value || "",
    suffix: $("batesSuffix")?.value || "",
    start: Number($("batesStart")?.value) || 1,
    pad: Number($("batesPad")?.value) || 0,
    position: $("batesPosition")?.value || "bottom-right",
    size: 10,
    margin: 20,
  };
}

$("batesExportBtn").onclick = async () => {
  if (!state.pdfBytes) return status("Open a PDF first.");
  const options = getBatesOptions();
  const bytes = await runTask("bates", async () => addBatesNumbers(state.pdfBytes, options));
  downloadBlob(new Blob([bytes], { type: "application/pdf" }), `${state.pdfName.replace(/\.pdf$/i, "")}-bates.pdf`);
  status("Bates-numbered PDF downloaded.");
};

$("batesApplyBtn").onclick = async () => {
  if (!state.pdfBytes) return status("Open a PDF first.");
  const options = getBatesOptions();
  const bytes = await runTask("bates", async () => addBatesNumbers(state.pdfBytes, options));
  await replacePdfFromDocOps(bytes);
  status("Bates numbers applied to the open document.");
};

/** Spaces collapsed, line breaks kept (they separate slide bullets for question building). */
function normalizeAiCorpus(text) {
  return String(text || "")
    .replace(/\r\n?/g, "\n")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n\s*/g, "\n")
    .trim();
}

function aiPageEntry(p) {
  const ocr = needsOcr(p.text) && Array.isArray(p.ocrBlocks) && p.ocrBlocks.length
    ? formatOcrBlocks(p.ocrBlocks)
    : (p.ocrText || "");
  return { page: p.page, text: normalizeAiCorpus(`${p.text || ""}\n${ocr}`) };
}

/** Text for the chosen AI scope, with page numbers kept so answers can cite them. */
function getAiScopeContent(scope, selectionStash) {
  if (scope === "selection") {
    const live = normalizeAiCorpus(window.getSelection()?.toString() || "");
    return { text: live || selectionStash || "", pages: null };
  }
  const entries =
    scope === "page"
      ? state.pageTextCache.filter((p) => p.page === getVisiblePage())
      : [...state.pageTextCache].sort((a, b) => a.page - b.page);
  const pages = entries.map(aiPageEntry).filter((p) => p.text);
  return { text: pages.map((p) => p.text).join("\n\n"), pages };
}

const aiBuiltin = builtinSupported() ? builtinProvider : null;
setBuiltinProvider(aiBuiltin);
/** Filled after createStudyPanel; AI and Study close each other. */
let studyPanel = null;
/** Filled after Study exists; P2 dock with AI + Study tabs. */
let rightDock = null;
const aiPanel = createAiPanel({
  $,
  builtin: aiBuiltin,
  runTask,
  status,
  closeStudy: () => studyPanel?.close?.(),
  onToggle: (open) => {
    $("aiToolsMenubarBtn")?.classList.toggle("active", open);
    $("aiToolsMenubarBtn")?.setAttribute("aria-pressed", open ? "true" : "false");
  },
  getScopeContent: getAiScopeContent,
  getLiveSelection: () => normalizeAiCorpus(window.getSelection()?.toString() || ""),
  getDocumentKey: () => state.pdfFingerprint || state.pdfName || "",
  getAgentContext: () => {
    const note = activeNote();
    const noteView = note ? noteSurfaces.view(note) : null;
    const openPath = noteView?.path || state.pdfSourcePath || "";
    const page = state.pdfDoc ? Number(getVisiblePage()) || 1 : null;
    const selection = normalizeAiCorpus(window.getSelection()?.toString() || "");
    return { openPath, page, selection };
  },
  openExternal: (url) => Promise.resolve(openExternalUrl(url)).catch(() => status("Couldn't open that link.")),
  questionContext: (text) => studyPanel?.questionContext?.(text),
  // Questions written in AI land in this lecture's Study deck straight away.
  onQuestions: async (result, context) => {
    const ids = await studyPanel?.addGenerated?.(result, context).catch(() => []);
    if (!ids?.length) return;
    showUndoToast(`Added ${ids.length} to Study`, () => {
      studyPanel.undoAdded(ids);
      status("Removed them from Study.");
    });
  },
});

function aiActionHandler(action, failMessage) {
  return async () => {
    try {
      await ensurePageText();
      await aiPanel.run(action);
    } catch (error) {
      handleError(error, failMessage);
    }
  };
}

$("aiSummarizeBtn").onclick = aiActionHandler("summarize", "AI summarize blocked.");
$("aiExplainBtn").onclick = aiActionHandler("explain", "AI explain blocked.");
$("aiTranslateBtn").onclick = aiActionHandler("translate", "AI translate blocked.");
$("aiAskBtn").onclick = aiActionHandler("ask", "AI ask blocked.");
$("aiGenerateQuestionsBtn").onclick = aiActionHandler("questions", "AI generate questions blocked.");
$("aiQuestionInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !aiPanel.isBusy()) $("aiAskBtn").click();
});

/** Where this lecture's "- Study.md" lives: next to the PDF when we know its folder, else browser storage. */
function studyTarget() {
  if (state.pdfSourcePath && window.electronAPI?.studyNoteRead) return { kind: "electron", pdfPath: state.pdfSourcePath };
  const root = state.homeSource ? getRoot(state.homeSource.rootId) : null;
  if (root?.kind === "electron" && window.electronAPI?.studyNoteRead) {
    const pdfPath = absPathFor(root, state.homeSource.rel);
    if (pdfPath) return { kind: "electron", pdfPath };
  }
  if (root?.kind === "handle") return { kind: "handle", root, rel: state.homeSource.rel };
  return { kind: "local", pdfName: state.pdfName };
}

function joinPath(base, rel) {
  const sep = base.includes("\\") ? "\\" : "/";
  return `${base.replace(/[\\/]+$/, "")}${sep}${rel.split("/").join(sep)}`;
}

const studyStore = createStudyStore({
  onStatus: ({ message }) => {
    const el = $("studySaveMsg");
    if (el) el.textContent = message || "";
  },
  // The deck rides inside the PDF too, so deck edits schedule a file save.
  onChange: () => {
    if (state.pdfDoc && !isBoardMode()) docSave.schedule();
  },
});

// ---------- Study: questions from notes ----------

/** A note's place for Study: a pinned-folder file, or an absolute path outside any pinned folder. */
function quizEntryOfPath(path) {
  const hit = path ? matchSourcePath(path) : null;
  return hit ? { rootId: hit.root.id, rel: hit.rel } : path ? { path } : null;
}

function quizAbsPath(entry) {
  if (!entry) return "";
  if (entry.path) return entry.path;
  const root = entry.rootId ? getRoot(entry.rootId) : null;
  return root ? absPathFor(root, entry.rel) : "";
}

/** The notes on screen (focused one first), each with its live text, plus the open PDF when no note covers it. */
function quizScreenItems() {
  const order = ["doc", "side", "split"];
  const focused = activeNote();
  if (focused) order.splice(order.indexOf(focused), 1), order.unshift(focused);
  const label = { doc: "Note", side: "Side pane", split: "Split view" };
  const items = [];
  for (const which of order) {
    const open =
      which === "doc" ? noteSurfaces.isDocOpen() : which === "side" ? noteSurfaces.isSideOpen() : noteSurfaces.isSplitNoteOpen();
    const view = open ? noteSurfaces.view(which) : null;
    if (!view) continue;
    const path = view.path || "";
    const name = path ? path.replace(/^.*[\\/]/, "") : view.title || "Untitled note";
    items.push({ kind: "note", which, path, name, text: view.liveText?.() ?? "", entry: quizEntryOfPath(path), label: `${label[which]}: ${name.replace(/\.md$/i, "")}` });
  }
  if (state.pdfDoc && !isBoardMode() && !noteSurfaces.isDocOpen()) {
    items.push({ kind: "pdf", which: "pdf", path: state.pdfSourcePath || "", name: state.pdfName || "PDF", entry: null, label: `PDF: ${state.pdfName || "document"}` });
  }
  return items;
}

const quizEnv = {
  /** The same note reached the other way (pinned-folder entry <-> absolute path), so progress is shared. */
  altEntry(entry) {
    if (!entry) return null;
    if (entry.path) {
      const e = quizEntryOfPath(entry.path);
      return e?.rootId ? e : null;
    }
    const abs = quizAbsPath(entry);
    return abs ? { path: abs } : null;
  },
  async readNote(entry) {
    if (entry?.rootId) {
      const root = getRoot(entry.rootId);
      if (!root) throw new Error("That folder is no longer pinned on Home.");
      const read = await readRootText(root, entry.rel);
      return { text: read.text, name: entry.rel.replace(/^.*\//, ""), entry };
    }
    if (entry?.path && window.electronAPI?.readTextFile) {
      const read = await window.electronAPI.readTextFile(entry.path, 2 * 1024 * 1024);
      return { text: read.text, name: entry.path.replace(/^.*[\\/]/, ""), entry };
    }
    throw new Error("This note can't be read here.");
  },
  async listNotes() {
    return (await homeBrowser?.quizFiles?.listNotes()) || [];
  },
  async folderNotes(entry) {
    return (await homeBrowser?.quizFiles?.folderNotes(entry)) || [];
  },
  pickFolder: () => homeBrowser?.quizFiles?.pickFolder() || Promise.resolve(null),
  /** A note by its name, like an Obsidian [[link]]. */
  async findNote(title, from = null) {
    const hit = await homeBrowser?.quizFiles?.findByTitle(title, from?.rootId ? from : null).catch(() => null);
    if (hit) return hit;
    const fromAbs = quizAbsPath(from);
    if (window.electronAPI?.resolveNoteLink && fromAbs) {
      const found = await window.electronAPI.resolveNoteLink(fromAbs, title).catch(() => null);
      if (found?.kind === "md") return quizEntryOfPath(found.path);
    }
    return null;
  },
  /** Cheap and synchronous: what kind of thing is on screen. */
  /** Stable id of the note on screen (its path), so picks made while it is open are remembered for it. */
  screenKey() {
    const first = quizScreenItems()[0];
    return first && first.kind === "note" ? String(first.path || first.name || "").toLowerCase() : "";
  },
  screenKind() {
    const first = quizScreenItems()[0];
    return first ? first.kind : "none";
  },
  async screen() {
    const first = quizScreenItems()[0];
    if (!first) return { kind: "none" };
    if (first.kind === "pdf") {
      await ensurePageText().catch(() => {});
      const text = [...state.pageTextCache].sort((x, y) => x.page - y.page).map((p) => aiPageEntry(p).text).join("\n");
      return { kind: "pdf", name: first.name, text };
    }
    return { kind: "note", name: first.name, text: first.text, entry: first.entry };
  },
  screenOptions: () => quizScreenItems().map((i) => ({ label: i.label, name: i.name, entry: i.entry, kind: i.kind })),
  async linkedNotes() {
    const all = (await homeBrowser?.quizFiles?.listNotes()) || [];
    const hit = state.homeSource ? { rootId: state.homeSource.rootId, rel: state.homeSource.rel } : null;
    if (!hit) return [];
    const dir = hit.rel.includes("/") ? hit.rel.slice(0, hit.rel.lastIndexOf("/") + 1) : "";
    const base = (state.pdfName || "").replace(/\.pdf$/i, "").toLowerCase();
    return all.filter((n) => n.rootId === hit.rootId && (n.rel.startsWith(dir) || (base && n.name.toLowerCase().includes(base))));
  },
  async loadImage(entry, src) {
    const root = entry?.rootId ? getRoot(entry.rootId) : null;
    if (root) return readNoteImage(root, entry.rel, src);
    const abs = quizAbsPath(entry);
    if (!abs || !window.electronAPI?.readNoteImage) return null;
    const read = await window.electronAPI.readNoteImage(abs, src);
    return read?.buffer ? new Blob([read.buffer], { type: read.mime || "image/png" }) : null;
  },
  async openPdf(target, page, from) {
    const fromAbs = quizAbsPath(from);
    if (window.electronAPI?.resolveNoteLink && fromAbs) {
      const hit = await window.electronAPI.resolveNoteLink(fromAbs, target).catch(() => null);
      if (hit?.kind === "pdf") return openPdfPathAt(hit.path, page);
    }
    if (state.pdfName && target.replace(/^.*[\\/]/, "").toLowerCase() === state.pdfName.toLowerCase() && page) return scrollToPage(page, true);
    return status(`Couldn't find “${target}” in your pinned folders. Open it from Home.`);
  },
  openExternal: (url) => openExternalUrl(url),
  openInObsidian: window.electronAPI?.openInObsidian
    ? (entry) => {
        const abs = quizAbsPath(entry);
        return abs ? window.electronAPI.openInObsidian(abs) : null;
      }
    : null,
  openSide: window.electronAPI?.readTextFile
    ? (entry) => {
        const abs = quizAbsPath(entry);
        return abs ? noteSurfaces.openSide(abs) : null;
      }
    : null,
  status: (message) => status(message),
};

/** The note or PDF on screen changed: Study sources that follow the screen read it again. */
function notifyQuizScreen() {
  try {
    studyPanel.screenChanged();
  } catch {
    /* Study isn't set up yet */
  }
}

studyPanel = createStudyPanel({
  $,
  quizEnv,
  sharedProgress: {
    forNote: (q) => {
      const p = quizAbsPath(q?.noteEntry);
      return p && window.electronAPI?.practiceProgressForNote ? window.electronAPI.practiceProgressForNote(p) : Promise.resolve(null);
    },
    seed: (q, items) => {
      const p = quizAbsPath(q?.noteEntry);
      return p && window.electronAPI?.practiceProgressSeed ? window.electronAPI.practiceProgressSeed(p, items) : Promise.resolve(null);
    },
  },
  onNoteGraded: (q, correct, at) => {
    const p = quizAbsPath(q?.noteEntry);
    if (p && window.electronAPI?.practiceAttempt) window.electronAPI.practiceAttempt({ path: p, n: q.noteN, ok: correct, t: at || Date.now() }).catch(() => {});
  },
  store: studyStore,
  getDocId: () => state.docId || "",
  getEmbeddedDeck: () => state.embeddedStudyDeck,
  getPages: () => [...state.pageTextCache].sort((a, b) => a.page - b.page).map(aiPageEntry),
  ensurePages: () => ensurePageText(),
  getPageCount: () => state.pdfDoc?.numPages || 0,
  getPdfName: () => (state.pdfDoc && !isBoardMode() ? state.pdfName || "" : ""),
  getCurrentPage: () => Number(getVisiblePage()) || 1,
  getTarget: studyTarget,
  scrollToPage: (page) => scrollToPage(page, true),
  revealQuote: (page, quote) => revealSearchHit(page, quote.split(/\s+/).slice(0, 8).join(" ")),
  runTask,
  status,
  closeAi: () => aiPanel.close(),
  ai: {
    config: () => aiPanel.config(),
    saveConsent: () => aiPanel.saveConsent(),
    engineText: () => aiPanel.engineText(),
    confirmOnline: (c) => aiPanel.confirmOnlineSend(c),
    openSettings: () => aiPanel.open("", { tab: "settings" }),
  },
  vaultFiles: {
    read: async (vaultRoot, rel) => {
      const target = studyTarget();
      if (target.kind === "handle") return (await readRootText(target.root, rel)).text;
      if (!window.electronAPI?.readTextFile) return null;
      return (await window.electronAPI.readTextFile(joinPath(vaultRoot, rel), 512 * 1024)).text;
    },
    open: window.electronAPI?.openInObsidian ? (vaultRoot, rel) => openVaultNoteInObsidian(vaultRoot, rel) : null,
    loadImage: window.electronAPI?.readNoteImage
      ? async (vaultRoot, rel, src) => {
          if (studyTarget().kind !== "electron") return null;
          const read = await window.electronAPI.readNoteImage(joinPath(vaultRoot, rel), src);
          return read?.buffer ? new Blob([read.buffer], { type: read.mime || "image/png" }) : null;
        }
      : null,
    popOut: window.electronAPI?.openNoteWindow
      ? (vaultRoot, rel, subpath) => window.electronAPI.openNoteWindow(joinPath(vaultRoot, rel), subpath)
      : null,
    sidePane: window.electronAPI?.readTextFile
      ? (vaultRoot, rel, subpath) => noteSurfaces.openSide(joinPath(vaultRoot, rel), subpath)
      : null,
    openPdf: window.electronAPI?.resolveNoteLink
      ? async (vaultRoot, fromRel, target, page) => {
          const hit = await window.electronAPI.resolveNoteLink(joinPath(vaultRoot, fromRel), target).catch(() => null);
          if (hit?.kind === "pdf") await openPdfPathAt(hit.path, page);
          else status(`Couldn't find “${target}” in your vault.`);
        }
      : null,
  },
  openStudyFile: window.electronAPI?.openInObsidian
    ? () => {
        const target = studyTarget();
        if (target.kind !== "electron") return null;
        const dir = target.pdfPath.replace(/[\\/][^\\/]*$/, "");
        return window.electronAPI.openInObsidian(joinPath(dir, studyFileName(target.pdfPath.replace(/^.*[\\/]/, ""))));
      }
    : null,
  onToggle: (open) => {
    if (!open) setStudyFull(false);
    $("studyMenubarBtn")?.classList.toggle("active", open);
    $("studyMenubarBtn")?.setAttribute("aria-pressed", open ? "true" : "false");
  },
});

/** P2: one right dock with AI + Study tabs over the existing side panes. */
rightDock = createRightDock({
  openAi: (opts = {}) => {
    const selection = normalizeAiCorpus(window.getSelection()?.toString() || "");
    aiPanel.open(selection, opts);
  },
  closeAi: () => aiPanel.close(),
  isAiOpen: () => aiPanel.isOpen(),
  openStudy: () => studyPanel.open(),
  closeStudy: () => studyPanel.close(),
  isStudyOpen: () => studyPanel.isOpen(),
}).install();

function studyAction(run, failMessage) {
  return async () => {
    try {
      await run();
    } catch (error) {
      handleError(error, failMessage);
    }
  };
}

$("studyBtn").onclick = studyAction(() => {
  setMoreMenuOpen(false);
  return rightDock.open("study");
}, "Couldn't open Study.");
/** The open note the top-bar Study button should quiz: the full-page note, else the side/split note you last used. */
function studyNoteTarget() {
  const open = (which) =>
    which === "doc" ? noteSurfaces.isDocOpen() : which === "split" ? noteSurfaces.isSplitNoteOpen() : which === "side" ? noteSurfaces.isSideOpen() : false;
  const order = noteSurfaces.isDocOpen() ? ["doc"] : [noteSurfaces.focusedNote(), recorderLastNote].filter(Boolean);
  const which = order.find(open);
  return which && noteSurfaces.view(which)?.kind === "md" ? which : null;
}

/** Study on a note: quizzes whatever the note holds, with or without a PDF. */
async function openNoteQuiz(which) {
  const view = noteSurfaces.view(which);
  const entry = view?.path ? quizEntryOfPath(view.path) : null;
  const name = view?.path ? view.path.replace(/^.*[\\/]/, "").replace(/\.md$/i, "") : view?.title || "This note";
  // A note in a pinned folder is pinned by name; anything else follows the screen.
  await studyPanel.openQuiz(entry?.rootId ? { kind: "note", entry, label: name } : { kind: "current" });
}

// The top-bar Study button is the one place to start studying: on a note it quizzes that note, on a PDF it opens the lecture's Study panel.
$("studyMenubarBtn").onclick = studyAction(async () => {
  if (studyPanel.isOpen()) return rightDock.close();
  const which = studyNoteTarget();
  if (which) return openNoteQuiz(which);
  return rightDock.open("study");
}, "Couldn't open Study.");

/** The single PDF the recorder links its transcript to (none on Home or a board). */
function recorderDoc() {
  if (!state.pdfDoc || isBoardMode() || state.libraryVisible) return null;
  return { path: state.pdfSourcePath || "", name: state.pdfName || "", docId: state.docId || "" };
}

/** "doc" / "side": the note the user last worked in, so clicking the toolbar mic still anchors to it. */
let recorderLastNote = null;
$("noteDoc")?.addEventListener("focusin", () => (recorderLastNote = "doc"));
$("sidePane")?.addEventListener("focusin", () => (recorderLastNote = "side"));
$("splitPane")?.addEventListener("focusin", () => {
  if (noteSurfaces.isSplitNoteOpen()) recorderLastNote = "split";
});

function recorderNoteView(which) {
  const open =
    which === "doc" ? noteSurfaces.isDocOpen() : which === "split" ? noteSurfaces.isSplitNoteOpen() : noteSurfaces.isSideOpen();
  const view = open ? noteSurfaces.view(which) : null;
  if (!view?.path || !/\.(md|markdown)$/i.test(view.path) || !view.canWrite || isTranscriptNote(view.liveText())) return null;
  return view;
}

/** What a recording started now is anchored to: the note being written, the PDF, or the Home folder. */
function recorderAnchor() {
  const order = [noteSurfaces.focusedNote(), recorderLastNote, "doc", "side", "split"].filter(Boolean);
  const view = order.map(recorderNoteView).find(Boolean) || null;
  const note = view ? { path: view.path, title: view.title } : null;
  let folder = null;
  if (state.libraryVisible) {
    const at = homeBrowser?.currentFolder?.();
    const abs = at ? absPathFor(at.root, at.rel) : "";
    if (abs) folder = { path: abs, label: at.rel ? `${at.root.name || "Home"}/${at.rel}` : at.root.name || abs };
  }
  return { note, pdf: recorderDoc(), folder };
}

/** The open note view showing `notePath` in this window, if any. */
function recorderViewFor(notePath) {
  for (const which of ["doc", "side"]) {
    const view = recorderNoteView(which);
    if (view && samePath(view.path, notePath)) return view;
  }
  return null;
}

recorderPanel = createRecorderPanel({
  $,
  status,
  api: window.electronAPI || {},
  getDoc: recorderDoc,
  getAnchor: recorderAnchor,
  // Through the view showing the note when there is one (its unsaved edits stay intact), else
  // the note window that has it, else straight into the file.
  insertNoteLink: async (note, line) => {
    const api = window.electronAPI || {};
    const view = recorderViewFor(note.path);
    if (view) return view.insertLineAfterHeading(line);
    const remote = await api.recorderNoteCommand?.({ notePath: note.path, kind: "insert-link", text: line }).catch(() => null);
    if (remote) return remote;
    const file = await api.readTextFile(note.path);
    if (file.truncated) return { ok: false, error: "the note is too large" };
    const next = insertLineAfterHeading(file.text, line);
    if (next === file.text.replace(/\r\n?/g, "\n")) return { ok: true };
    const res = await api.writeTextFile(note.path, next, file.mtimeMs);
    return res?.conflict ? { ok: false, error: "the note changed on disk" } : { ok: true };
  },
  noteSnapshot: async (note) => {
    const view = recorderViewFor(note.path);
    if (view) return view.liveText();
    const remote = await window.electronAPI?.recorderNoteCommand?.({ notePath: note.path, kind: "snapshot" }).catch(() => null);
    return typeof remote?.text === "string" ? remote.text : null;
  },
  getCurrentPage: () => Number(getVisiblePage()) || 1,
  getPages: () => [...state.pageTextCache].sort((a, b) => a.page - b.page).map(aiPageEntry),
  getPageCount: () => (recorderDoc() ? state.pdfDoc?.numPages || 0 : 0),
  ensurePages: () => ensurePageText(),
  // Bookmarks two levels deep with their pages resolved: [{ title, page, depth }].
  getOutline: async () => {
    const out = [];
    const walk = async (items, depth) => {
      for (const node of items || []) {
        if (out.length >= 400) return;
        const page = await bookmarkPage(node).catch(() => null);
        if (page) out.push({ title: node.title, page, depth });
        if (depth < 1) await walk(node.items, depth + 1);
      }
    };
    await walk(currentOutlineItems() || [], 0);
    return out;
  },
  // Other PDFs and notes in pinned Home folders, for the notes' cross-references.
  searchHome: (term) => searchText(term, { limit: 8 }),
  homePathFor: (r) => {
    const root = getRoot(r.rootId);
    return root ? absPathFor(root, r.rel) : "";
  },
  ai: {
    config: () => aiPanel.config(),
    saveConsent: () => aiPanel.saveConsent(),
    confirmOnline: (c) => aiPanel.confirmOnlineSend(c),
    openSettings: () => aiPanel.open("", { tab: "settings" }),
  },
  // Never over the note the recording was anchored to: beside the PDF, else a note window.
  openNote: (notePath, { beside, avoid = "" }) => {
    const docShowsAnchor = avoid && noteSurfaces.isDocOpen() && samePath(noteSurfaces.view("doc")?.path, avoid);
    const sideShowsAnchor = avoid && noteSurfaces.isSideOpen() && samePath(noteSurfaces.view("side")?.path, avoid);
    if (beside && recorderDoc() && !docShowsAnchor && !sideShowsAnchor) return noteSurfaces.openSide(notePath);
    if ((docShowsAnchor || sideShowsAnchor) && window.electronAPI?.openNoteWindow) return window.electronAPI.openNoteWindow(notePath);
    return noteSurfaces.openDoc(notePath);
  },
  getLinkNames: (pdfPath) => (pdfPath && pdfPath === state.pdfSourcePath ? (state.embeddedLinks?.transcripts || []).map((t) => t.file) : []),
  // The link rides inside the PDF like the Study deck, saved by the normal autosave. A recording
  // whose PDF was closed meanwhile is still found by its "<pdf> - Transcript" file name.
  addLink: (pdfPath, item) => {
    if (!recorderDoc() || state.pdfSourcePath !== pdfPath) return false;
    state.embeddedLinks = addTranscriptLink(state.embeddedLinks, item);
    docSave.schedule();
    return true;
  },
  closeMenus: () => setMoreMenuOpen(false),
});
window.electronAPI?.onRecorderRequest?.((msg) => recorderPanel.request(msg));
// Ctrl+Shift+R arrives from main (it never reaches the page as a key), so it works on Home and in notes too.
window.electronAPI?.onRecorderHotkey?.(() => recorderPanel.supported && recorderPanel.toggle());
// S5: vault ingest stays off the UI thread; also pause it (and Home text extract)
// while the user is clicking / typing so a new-vault scan never freezes basic use.
import("./study/librarian/indexBridge.js")
  .then(async (bridge) => {
    bridge.wireRecorderPause(() => recorderPanel?.phase || "idle");
    const { pauseTextIndex } = await import("./home/textIndex.js");
    bridge.wireUiActivityPause({ pauseTextIndex });
  })
  .catch(() => {});
$("studyCloseBtn").onclick = () => studyPanel.close();
function isStudyFull() {
  return document.body.classList.contains(studyFull.FULL_CLASS);
}
function setStudyFull(on) {
  if (on === isStudyFull()) return;
  document.body.classList.toggle(studyFull.FULL_CLASS, on);
  if (on) requestAnimationFrame(syncRefsGeometry);
  else setRefsState("docked");
  $("studyFullBtn")?.setAttribute("aria-pressed", on ? "true" : "false");
  if (on) {
    if (!document.body.classList.contains("narrow-ui") && !document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
    if (!$("studyPanel").style.getPropertyValue("--side-w")) $("studyPanel").style.setProperty("--side-w", `${studyFull.defaultLeft(window.innerWidth)}px`);
  } else if (document.fullscreenElement && !document.body.classList.contains("presentation")) {
    document.exitFullscreen?.().catch(() => {});
  }
  scheduleViewerLayoutSync();
}
let studyRefsState = "docked";
function setRefsState(next) {
  studyRefsState = next;
  for (const [cls, on] of Object.entries(studyFull.refsClasses(next))) document.body.classList.toggle(cls, on);
  $("quizRefsWideBtn")?.setAttribute("aria-pressed", next === "wide" ? "true" : "false");
  if ($("quizRefsWideBtn")) $("quizRefsWideBtn").textContent = next === "wide" ? "⤡" : "⤢";
  if ($("quizRefsWideBtn")) $("quizRefsWideBtn").title = next === "wide" ? "Back to the side-by-side view (R)" : "Make References fill the whole right side";
  scheduleViewerLayoutSync();
}
/** Keep the References overlay lined up with the workspace and the questions pane. */
function syncRefsGeometry() {
  const ws = $("workspace")?.getBoundingClientRect();
  const panel = $("studyPanel")?.getBoundingClientRect();
  if (!ws || !panel || !isStudyFull()) return;
  const root = document.body.style;
  root.setProperty("--sf-top", `${Math.round(ws.top + 10)}px`);
  root.setProperty("--sf-bottom", `${Math.round(window.innerHeight - ws.bottom + 10)}px`);
  root.setProperty("--sf-left", `${Math.round(panel.right + 10)}px`);
}
const refsEl = $("studyRefs");
const refsHandle = $("quizRefsResizer");
if (refsEl && refsHandle) {
  const setRefsWidth = (px, persist = false) => {
    const panelRight = $("studyPanel")?.getBoundingClientRect().right || 0;
    const w = studyFull.clampRefsWidth(px, window.innerWidth, panelRight + 10);
    document.body.style.setProperty("--refs-w", `${w}px`);
    if (persist) {
      try { localStorage.setItem(studyFull.REFS_WIDTH_KEY, String(w)); } catch { /* private mode */ }
    }
  };
  try {
    const saved = Number(localStorage.getItem(studyFull.REFS_WIDTH_KEY));
    if (saved) setRefsWidth(saved);
  } catch { /* private mode */ }
  let dragging = false;
  refsHandle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    refsHandle.setPointerCapture(event.pointerId);
    dragging = true;
    refsHandle.classList.add("resizing");
  });
  refsHandle.addEventListener("pointermove", (event) => {
    if (dragging) setRefsWidth(window.innerWidth - 10 - event.clientX);
  });
  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    refsHandle.classList.remove("resizing");
    setRefsWidth(refsEl.getBoundingClientRect().width, true);
    scheduleViewerLayoutSync();
  };
  refsHandle.addEventListener("pointerup", endDrag);
  refsHandle.addEventListener("pointercancel", endDrag);
  refsHandle.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const w = refsEl.getBoundingClientRect().width;
    setRefsWidth(w + (event.key === "ArrowLeft" ? 1 : -1) * (event.shiftKey ? 80 : 24), true);
    scheduleViewerLayoutSync();
  });
  refsHandle.addEventListener("dblclick", () => {
    document.body.style.removeProperty("--refs-w");
    try { localStorage.removeItem(studyFull.REFS_WIDTH_KEY); } catch { /* private mode */ }
    scheduleViewerLayoutSync();
  });
}
if (refsEl) {
  const sync = () => {
    document.body.classList.toggle("refs-shown", !refsEl.hidden);
    syncRefsGeometry();
  };
  new MutationObserver(sync).observe(refsEl, { attributes: true, attributeFilter: ["hidden"] });
  if (typeof ResizeObserver === "function") new ResizeObserver(syncRefsGeometry).observe($("studyPanel"));
  window.addEventListener("resize", syncRefsGeometry);
  $("quizRefsMinBtn")?.addEventListener("click", () => setRefsState(studyFull.nextRefsState(studyRefsState, "min")));
  $("quizRefsWideBtn")?.addEventListener("click", () => setRefsState(studyFull.nextRefsState(studyRefsState, "wide")));
  $("studyRefsPill")?.addEventListener("click", () => setRefsState("docked"));
  sync();
}
function toggleStudyFull() {
  if (!isStudyFull() && !studyPanel.isOpen()) {
    studyPanel.open();
    if (!studyPanel.isOpen()) return;
  }
  setStudyFull(!isStudyFull());
}
$("studyFullBtn").onclick = () => toggleStudyFull();
if ($("studyFullResizer")) {
  wireSidePaneResizer($("studyPanel"), $("studyFullResizer"), studyFull.WIDTH_KEY, { isFlipped: () => true });
  $("studyFullResizer").addEventListener("dblclick", () => {
    $("studyPanel").style.setProperty("--side-w", `${studyFull.defaultLeft(window.innerWidth)}px`);
    try { localStorage.removeItem(studyFull.WIDTH_KEY); } catch { /* private mode */ }
    scheduleViewerLayoutSync();
  });
}
// Capture phase: Esc leaves full screen before Study's own Esc closes the panel.
document.addEventListener("keydown", (event) => {
  const el = document.activeElement;
  const typing = Boolean(el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)));
  const action = studyFull.fullKeyAction(event, { full: isStudyFull(), typing });
  if (!action) return;
  if ((action === "source" || action === "refs") && !$("studyPanel").contains(el) && !$("studyRefs")?.contains(el)) return;
  if (action === "toggle" && !studyPanel.isOpen() && !document.body.classList.contains("has-doc") && !document.body.classList.contains("note-doc-open") && !document.body.classList.contains("libraryHome")) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.repeat) return;
  if (action === "toggle") toggleStudyFull();
  else if (action === "exit") setStudyFull(false);
  else if (action === "source") studyPanel.jumpToSource();
  else if (action === "refs" && !refsEl?.hidden) setRefsState(studyFull.nextRefsState(studyRefsState, "toggle"));
}, true);
$("studyGenerateBtn").onclick = studyAction(() => studyPanel.generate(), "Couldn't generate questions.");
$("studyStopBtn").onclick = () => studyPanel.stop();
$("studyEngineChangeBtn").onclick = () => aiPanel.open("", { tab: "settings" });
const openQuestionMakerForCurrent = studyAction(async () => {
  if (!homeBrowser) {
    status("Pin a folder on Home first, then pick files from it.");
    return;
  }
  let src = null;
  const noteView = noteSurfaces.view("doc") || noteSurfaces.view("side");
  if (noteView?.path) {
    const entry = quizEntryOfPath(noteView.path);
    if (entry?.rootId && entry.rel) src = { rootId: entry.rootId, rel: entry.rel };
  }
  if (!src && state.pdfDoc && !isBoardMode() && !state.libraryVisible) {
    src = state.homeSource || (() => {
      const hit = matchSourcePath(state.pdfSourcePath);
      return hit?.root && hit.rel ? { rootId: hit.root.id, rel: hit.rel } : null;
    })();
  }
  await homeBrowser.openQuestionMaker(src ? [src] : []);
}, "Couldn't open Make questions.");
$("studyMultiBtn").onclick = openQuestionMakerForCurrent;
$("studyShowAnswerBtn").onclick = () => studyPanel.showAnswer();
$("studyMissedBtn").onclick = () => studyPanel.missed();
$("studyGotItBtn").onclick = () => studyPanel.gotIt();
$("studyNextBtn").onclick = () => studyPanel.next();
$("studyAgainBtn").onclick = () => studyPanel.againRound();
$("studyRemoveBtn").onclick = () => studyPanel.removeCurrent();
$("studySourceBtn").onclick = () => studyPanel.jumpToSource();
$("studyDownloadBtn").onclick = () => studyPanel.download();
$("studyOpenFileBtn").onclick = studyAction(() => studyPanel.openStudyFile(), "Couldn't open the Study file in Obsidian.");
$("studyNoteOpenBtn").onclick = studyAction(() => studyPanel.openPreviewInObsidian(), "Couldn't open that note in Obsidian.");
$("studyNoteCloseBtn").onclick = () => studyPanel.closePreview();
$("studyNotePopBtn").onclick = studyAction(() => studyPanel.popOutPreview(), "Couldn't open that note in a window.");
$("studyNoteSideBtn").onclick = studyAction(() => studyPanel.previewInSidePane(), "Couldn't show that note in the side pane.");
$("aiStudyTheseBtn").onclick = studyAction(async () => {
  const result = aiPanel.lastQuestions;
  if (!result) return;
  aiPanel.close();
  const added = await studyPanel.importQuestions(result);
  status(added ? `Added ${added} question${added === 1 ? "" : "s"} to Study.` : "Those questions are already in Study.");
}, "Couldn't add those questions to Study.");

$("accountSignInBtn").onclick = () => {
  const email = $("accountEmailInput").value.trim();
  if (!email) return status("Enter an email to sign in.");
  signInMock(email);
  updateAccountStatus();
};

$("googleDriveConnectBtn").onclick = () => {
  const cfg = getRuntimeConfig();
  const clientId = $("cfgGoogleClientId").value.trim() || cfg.googleClientId;
  const clientSecret = $("cfgGoogleClientSecret")?.value.trim() ?? cfg.googleClientSecret;
  runTask("driveConnect", async () => {
    if (clientId && clientId !== cfg.googleClientId) {
      setRuntimeConfig({ googleClientId: clientId });
      $("cfgGoogleClientId").value = clientId;
    }
    if (clientSecret !== cfg.googleClientSecret) {
      setRuntimeConfig({ googleClientSecret: clientSecret });
      // Drop the short-lived token so Connect runs the sign-in that issues a refresh token.
      if (clientSecret) clearDriveToken();
    }
    const account = await connectGoogleDrive(clientId || getRuntimeConfig().googleClientId);
    applyOnlineModuleState(getRuntimeConfig());
    updateAccountStatus();
    await refreshDriveFileList();
    return account;
  })
    .then(() => {
      status("Connected to Google Drive. Files stay in your Drive.");
      refreshDriveLibraryViews().catch(() => {});
      showDriveLibraryView({ refresh: false });
    })
    .catch((error) => handleError(error, "Google Drive connect failed."));
};

$("googleSignInBtn").onclick = () => {
  runTask("googleSignIn", async () => runGooglePopupSignIn())
    .then(() => {
      updateAccountStatus();
      status("Signed in with Google.");
    })
    .catch((error) => handleError(error, "Google sign-in failed."));
};

$("accountSignOutBtn").onclick = () => {
  clearDriveSession();
  signOut();
  state.driveDocs = [];
  updateAccountStatus();
  renderDriveLibraryGrid();
  renderDriveSidebarList();
  renderAccountDriveFileList();
  status("Disconnected from Google Drive.");
};

$("driveRefreshBtn").onclick = () => {
  runTask("driveRefresh", async () => {
    const cfg = getRuntimeConfig();
    await ensureAccessToken(cfg.googleClientId, { interactive: true });
    await refreshDriveFileList();
  }).catch((error) => handleError(error, "Could not refresh Drive list."));
};

$("driveAutoSave").onchange = () => {
  setRuntimeConfig({ driveAutoSave: Boolean($("driveAutoSave").checked) });
  status($("driveAutoSave").checked ? "Drive auto-save on." : "Drive auto-save off.");
};

$("cloudSaveBtn").onclick = () => {
  const cfg = getRuntimeConfig();
  if (cfg.googleClientId && canUseGoogleDrive()) {
    runTask("driveSave", async () => saveCurrentPdfToDrive())
      .catch((error) => handleError(error, "Drive save failed."));
    return;
  }
  const project = currentProjectForCloud();
  if (getCurrentAccount()) {
    if (cfg.cloudApiBaseUrl) {
      const adapter = makeCloudSyncAdapter(cfg);
      runTask("cloudSync", async () => adapter.saveProject(project))
        .then(() => status("Project synced to cloud endpoint."))
        .catch((err) => {
          queueDraftForSync(project);
          handleError(err, "Cloud sync failed; queued offline draft.");
        });
    } else {
      saveCloudProjectMock(project);
      status("Project synced to cloud (mock).");
    }
  } else {
    queueDraftForSync(project);
    status("Offline draft queued for cloud sync.");
  }
};

$("cloudFlushBtn").onclick = () => {
  const count = flushDraftQueue();
  status(`Flushed ${count} queued draft(s).`);
};

$("saveRuntimeConfigBtn").onclick = () => {
  const clientId = $("cfgGoogleClientId").value.trim();
  const clientSecret = $("cfgGoogleClientSecret")?.value.trim() || "";
  if (clientSecret && clientSecret !== getRuntimeConfig().googleClientSecret) clearDriveToken();
  const cfg = setRuntimeConfig({
    enableOnlineModules: Boolean($("cfgEnableOnlineModules")?.checked),
    driveAutoSave: Boolean($("driveAutoSave")?.checked),
    cloudApiBaseUrl: $("cfgCloudApiUrl").value.trim(),
    conversionApiUrl: $("cfgConversionApiUrl").value.trim(),
    aiApiUrl: $("cfgAiApiUrl")?.value.trim() || "",
    authApiUrl: $("cfgAuthApiUrl").value.trim(),
    authToken: $("cfgAuthToken").value.trim(),
    googleClientId: clientId,
    googleClientSecret: clientSecret,
  });
  applyOnlineModuleState(cfg);
  updateAccountStatus();
  status(clientId ? "Client ID saved. Click Connect Google Drive." : "Runtime config saved.");
};

$("serviceHealthBtn").onclick = async () => {
  const cfg = getRuntimeConfig();
  const lines = [];
  lines.push("Running service health checks...");
  $("serviceHealthOutput").textContent = lines.join("\n");

  const authBase = cfg.authApiUrl.replace(/\/$/, "");
  const cloudBase = cfg.cloudApiBaseUrl.replace(/\/$/, "");

  const checks = await runTask("serviceHealth", async (update) => {
    const results = [];
    update({ progress: 20, message: "Checking auth endpoint..." });
    results.push({
      name: "auth/email-login",
      ...(await probeEndpoint(authBase ? `${authBase}/email-login` : "", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "healthcheck@example.com" }),
      })),
    });
    update({ progress: 45, message: "Checking auth/google-login..." });
    results.push({
      name: "auth/google-login",
      ...(await probeEndpoint(authBase ? `${authBase}/google-login` : "", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken: "healthcheck-token" }),
      })),
    });
    update({ progress: 70, message: "Checking conversion endpoint..." });
    results.push({
      name: "conversion",
      ...(await probeEndpoint(cfg.conversionApiUrl || "", { method: "OPTIONS" })),
    });
    update({ progress: 90, message: "Checking cloud projects endpoint..." });
    results.push({
      name: "cloud/projects",
      ...(await probeEndpoint(cloudBase ? `${cloudBase}/projects` : "", { method: "OPTIONS" })),
    });
    return results;
  });

  const summary = checks.map((c) => `${c.ok ? "PASS" : "FAIL"} ${c.name}: ${c.detail}`);
  $("serviceHealthOutput").textContent = summary.join("\n");
  const failed = checks.filter((c) => !c.ok).length;
  status(failed ? `Health check completed with ${failed} failure(s).` : "All configured services responded successfully.");
};

$("makeSigBtn").onclick = openSignatureModal;
$("phoneDrawBtn").onclick = async () => {
  try {
    await openPhoneDrawSession();
  } catch (error) {
    handleError(error, "Could not start Phone Draw.");
  }
};
$("phoneDrawCopyBtn").onclick = () => {
  copyPhoneDrawUrl()
    .then(() => status("Phone Draw link copied."))
    .catch(() => status("Could not copy link — select it manually."));
};
$("phoneDrawCancelBtn").onclick = () => {
  closePhoneDrawSession();
  status("Phone Draw cancelled.");
};
$("phoneDrawUseSigBtn").onclick = () => {
  const dataUrl = getImageDataUrl();
  if (!dataUrl) {
    status("No drawing received yet — wait for the phone sync.");
    return;
  }
  state.savedSignature = dataUrl;
  localStorage.setItem("chromeLikePdf.signature", state.savedSignature);
  closePhoneDrawSession();
  setCurrentTool("signature");
  status("Signature saved from phone. Click the PDF to place it.");
};
$("phoneDrawPlaceBtn").onclick = () => {
  const dataUrl = getImageDataUrl();
  if (!dataUrl) {
    status("No drawing received yet — wait for the phone sync.");
    return;
  }
  if (!state.pdfDoc || !state.pageInfo.length) {
    status("Open a PDF first.");
    return;
  }
  const page = getVisiblePage() || state.pageInfo[0]?.page || 1;
  const info = state.pageInfo.find((p) => p.page === page) || state.pageInfo[0];
  const w = Math.min(280, info.width * 0.45);
  const h = Math.min(140, info.height * 0.22);
  const x = Math.max(12, (info.width - w) / 2);
  const y = Math.max(12, (info.height - h) / 2);
  executeCommand({
    type: "add",
    annotation: { id: uid(), type: "signature", page, x, y, w, h, imageDataUrl: dataUrl },
  });
  closePhoneDrawSession();
  setCurrentTool("select");
  status(`Drawing placed on page ${page}.`);
};
$("watermarkBtn").onclick = () => openModal("watermarkModal");
$("compareCloseBtn").onclick = () => closeModal("compareModal");
$("shareDriveCloseBtn").onclick = () => closeModal("shareDriveModal");

$("compareRunBtn").onclick = () => {
  runTask("comparePdfs", async () => {
    const useOpen = Boolean($("compareUseOpenAsA")?.checked);
    let bytesA = null;
    let nameA = "A";
    if (useOpen) {
      if (!state.pdfBytes) throw new Error("Open a PDF first, or uncheck “Use open PDF as A” and pick file A.");
      bytesA = state.pdfBytes.slice(0);
      nameA = state.pdfName || "open.pdf";
    } else {
      const fileA = $("compareFileA")?.files?.[0];
      if (!fileA) throw new Error("Choose PDF A.");
      bytesA = await fileA.arrayBuffer();
      nameA = fileA.name;
    }
    const fileB = $("compareFileB")?.files?.[0];
    if (!fileB) throw new Error("Choose PDF B.");
    const bytesB = await fileB.arrayBuffer();
    const pageHint = state.pdfDoc?.numPages || 0;
    if (!confirmHeavyIfNeeded("compare", { pageCount: pageHint })) {
      throw new Error("Compare cancelled.");
    }
    $("compareSummary").textContent = `Comparing ${nameA} vs ${fileB.name}…`;
    $("compareResults").innerHTML = "";
    const result = await comparePdfs(bytesA, bytesB, {
      scale: 1.1,
      ...(useOpen && state.pdfPassword ? { passwordA: state.pdfPassword } : {}),
      onProgress: ({ message }) => {
        $("compareSummary").textContent = message || "";
      },
    });
    $("compareSummary").textContent = result.summary;
    const host = $("compareResults");
    host.innerHTML = "";
    for (const page of result.pages) {
      const row = document.createElement("div");
      row.className = "comparePageRow";
      const title = document.createElement("h4");
      title.textContent = page.missing
        ? `Page ${page.page} — missing in PDF ${page.missing}`
        : `Page ${page.page} — ${page.changedPct}% changed${page.sizeMismatch ? " (size-normalized)" : ""}`;
      row.append(title);
      if (!page.missing && page.canvasA && page.canvasB && page.diffCanvas) {
        const grid = document.createElement("div");
        grid.className = "compareCanvases";
        const figures = [
          ["A", page.canvasA],
          ["B", page.canvasB],
          ["Diff", page.diffCanvas],
        ];
        for (const [label, canvas] of figures) {
          const fig = document.createElement("figure");
          const cap = document.createElement("figcaption");
          cap.textContent = label;
          fig.append(cap, canvas);
          grid.append(fig);
        }
        row.append(grid);
      }
      host.append(row);
    }
    return result;
  })
    .then(() => status("Compare finished."))
    .catch((error) => handleError(error, "Compare failed."));
};

$("shareDriveRunBtn").onclick = () => {
  runTask("driveShare", async () => {
    if (!isDriveConnected()) throw new Error("Connect Google Drive in Account first.");
    if (!state.pdfBytes) throw new Error("Open a PDF first.");
    const saved = await saveCurrentPdfToDrive({ quiet: true });
    const fileId = saved?.pdfFileId || state._drivePdfFileId || getLinkForFingerprint(state.pdfFingerprint)?.pdfFileId;
    if (!fileId) throw new Error("Save to Drive failed — no file id.");
    const role = $("shareDriveRole")?.value || "reader";
    const meta = await shareDriveFile(fileId, { role });
    if ($("shareDriveLinkInput")) $("shareDriveLinkInput").value = meta.webViewLink || "";
    if ($("shareDriveLinkMsg")) {
      $("shareDriveLinkMsg").textContent = `Shared “${meta.name || "PDF"}” — anyone with the link can ${role === "writer" ? "edit" : "view"}.`;
    }
    return meta;
  })
    .then((meta) => status(`Share link ready: ${meta.webViewLink}`))
    .catch((error) => handleError(error, "Drive share failed."));
};

$("shareDriveCopyBtn").onclick = async () => {
  const link = $("shareDriveLinkInput")?.value?.trim();
  if (!link) return status("No share link yet — click Save & Share first.");
  try {
    await navigator.clipboard.writeText(link);
    status("Share link copied.");
  } catch {
    $("shareDriveLinkInput").select();
    status("Select the link and copy manually (Ctrl+C).");
  }
};
$("watermarkCancelBtn").onclick = () => closeModal("watermarkModal");
$("watermarkApplyBtn").onclick = () => {
  if (!state.pdfDoc || !state.pageInfo.length) return status("Open a PDF first.");
  const text = ($("watermarkTextInput")?.value || "CONFIDENTIAL").trim() || "CONFIDENTIAL";
  const opacity = Math.max(0.05, Math.min(0.8, Number($("watermarkOpacity")?.value) || 0.18));
  const angle = Number($("watermarkAngle")?.value);
  const fontSizeLayout = Math.max(18, Math.min(120, Number($("watermarkSize")?.value) || 48));
  const z = Math.max(state.zoom, 0.01);
  const fontSize = layoutToPage(fontSizeLayout, z);
  pushHistory();
  for (const info of state.pageInfo) {
    const pw = info.width / z;
    const ph = info.height / z;
    const w = Math.max(180 / z, pw * 0.72);
    const h = Math.max(80 / z, fontSize * 2.2);
    state.annotations.push(
      cleanAnnotation({
        id: uid(),
        type: "watermark",
        page: info.page,
        x: (pw - w) / 2,
        y: (ph - h) / 2,
        w,
        h,
        text,
        color: colorInput.value || "#111827",
        opacity,
        angle: Number.isFinite(angle) ? angle : -32,
        fontSize,
      }),
    );
  }
  sanitizeAllAnnotations();
  scheduleRenderAnnotations();
  closeModal("watermarkModal");
  noteAnnotationsChanged();
  status(`Watermark added to ${state.pageInfo.length} page(s).`);
};
$("cancelSigBtn").onclick = () => ($("sigModal").style.display = "none");
$("clearSigBtn").onclick = () => {
  if (state.signatureMode === "draw") {
    sigCtx.clearRect(0, 0, sigPad.width, sigPad.height);
    state.sigHasInk = false;
  } else if (state.signatureMode === "upload") {
    state.uploadedSignatureDataUrl = "";
    const preview = $("sigUploadPreview");
    if (preview) {
      preview.src = "";
      preview.classList.add("hidden");
    }
    if ($("sigUploadInput")) $("sigUploadInput").value = "";
  } else {
    sigTypeInput.value = "";
    drawTypedSignaturePreview();
  }
};
$("saveSigBtn").onclick = () => {
  if (state.signatureMode === "draw") {
    if (!state.sigHasInk) {
      status("Draw a signature first, or switch to Type / Upload.");
      return;
    }
    state.savedSignature = sigPad.toDataURL("image/png");
  } else if (state.signatureMode === "upload") {
    if (!state.uploadedSignatureDataUrl) {
      status("Upload a signature image first.");
      return;
    }
    state.savedSignature = state.uploadedSignatureDataUrl;
  } else {
    if (!sigTypeInput.value.trim()) {
      status("Type a name for the signature first.");
      return;
    }
    state.savedSignature = saveTypedSignature();
  }
  localStorage.setItem("chromeLikePdf.signature", state.savedSignature);
  $("sigModal").style.display = "none";
  setCurrentTool("signature");
  status("Signature saved. Click the PDF to place it.");
};
$("sigModeDrawBtn").onclick = () => setSignatureMode("draw");
$("sigModeTypeBtn").onclick = () => setSignatureMode("type");
$("sigModeUploadBtn").onclick = () => setSignatureMode("upload");
$("sigUploadInput").onchange = async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    state.uploadedSignatureDataUrl = await readImageFileForPdf(file);
    const preview = $("sigUploadPreview");
    if (preview) {
      preview.src = state.uploadedSignatureDataUrl;
      preview.classList.remove("hidden");
    }
    status("Signature image loaded. Click Save Signature.");
  } catch (error) {
    handleError(error, "Could not read signature image.");
  }
};
$("imageFileInput").onchange = async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    state.savedImage = await readImageFileForPdf(file);
    localStorage.setItem("chromeLikePdf.imageStamp", state.savedImage);
    setCurrentTool("image");
    status("Image ready. Click the PDF to place it.");
  } catch (error) {
    handleError(error, "Could not read image file.");
  }
};
sigTypeInput.oninput = drawTypedSignaturePreview;
sigFontSelect.onchange = drawTypedSignaturePreview;

let sigDrawing = false;
let sigLast = null;
resizeSignaturePad();
window.addEventListener("resize", () => {
  resizeSignaturePad();
  drawTypedSignaturePreview();
  scheduleViewerLayoutSync();
});
// Many tool paths mark the pen down but return before their own pointerup cleanup; a pen left
// "down" blocks all touch ink and pinch-zoom. Capture phase, so stopPropagation can't hide the lift.
for (const type of ["pointerup", "pointercancel"]) {
  window.addEventListener(
    type,
    (event) => {
      if (event.pointerType === "pen") notePenPointerUp(event.pointerId);
    },
    true,
  );
}

function bindSigPadDrawing() {
  let activePid = null;
  let baseWidth = 2.2;
  sigPad.addEventListener("pointerdown", (event) => {
    if (!shouldAcceptInkPointer(event)) return;
    if (event.pointerType === "pen") notePenPointerDown(event.pointerId);
    event.preventDefault();
    sigDrawing = true;
    activePid = event.pointerId;
    baseWidth = 2.2;
    try {
      sigPad.setPointerCapture(activePid);
    } catch {
      /* ignore */
    }
    sigLast = inkPointFromEvent(event, sigPad);
    const w = strokeWidthForPressure(baseWidth, sigLast.p);
    sigCtx.beginPath();
    sigCtx.fillStyle = "#111827";
    sigCtx.arc(sigLast.x, sigLast.y, w / 2, 0, Math.PI * 2);
    sigCtx.fill();
    state.sigHasInk = true;
  });
  sigPad.addEventListener("pointermove", (event) => {
    if (!sigDrawing || sigLast == null) return;
    if (!shouldAcceptInkPointer(event, { activePointerId: activePid })) return;
    if (event.pointerType === "pen") notePenActivity();
    const point = inkPointFromEvent(event, sigPad);
    sigCtx.beginPath();
    sigCtx.strokeStyle = "#111827";
    sigCtx.lineCap = "round";
    sigCtx.lineJoin = "round";
    sigCtx.lineWidth = strokeWidthForPressure(baseWidth, point.p);
    sigCtx.moveTo(sigLast.x, sigLast.y);
    sigCtx.lineTo(point.x, point.y);
    sigCtx.stroke();
    sigLast = point;
    state.sigHasInk = true;
  });
  function endSigStroke(event) {
    if (event.pointerId !== activePid) return;
    if (event.pointerType === "pen") notePenPointerUp(event.pointerId);
    sigDrawing = false;
    sigLast = null;
    activePid = null;
    try {
      sigPad.releasePointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
  }
  sigPad.addEventListener("pointerup", endSigStroke);
  sigPad.addEventListener("pointercancel", endSigStroke);
}
bindSigPadDrawing();

function maybeApplyHighlightFromSelection() {
  if (state.tool === "highlight") addHighlightsFromSelection();
  else if (state.tool === "changetext") addChangeTextFromSelection();
}

viewer.addEventListener("mouseup", maybeApplyHighlightFromSelection);
viewer.addEventListener("pointerup", maybeApplyHighlightFromSelection);

interactiveZoomController = attachInteractiveZoom({
  viewer,
  pagesEl,
  getZoom: () => state.zoom,
  settleZoom: async (z, focal) => {
    await settleZoomTo(z, { focal });
  },
  getTool: () => state.tool,
  isPdfLoaded: () => Boolean(state.pdfDoc) && !isBoardMode(),
});
if (window.pdfEditorZoom) {
  window.pdfEditorZoom.beginInteractiveZoom = () => interactiveZoomController?.beginInteractiveZoom?.();
  window.pdfEditorZoom.commitInteractiveZoom = () => interactiveZoomController?.commitInteractiveZoom?.();
  window.pdfEditorZoom.settleZoom = (z, focal) => settleZoomTo(z, { focal });
}

/** Selected text worth searching for (one short line), else null to keep the last query. */
function findSeed(text) {
  const t = String(text || "").trim();
  return t && t.length <= 200 && !/\n/.test(t) ? t : null;
}

/** The note Ctrl+F/S/E act on ("doc" | "side" | "split"): the one with focus or being searched, else the note document. */
function activeNote() {
  const focused = noteSurfaces.focusedNote();
  if (focused) return focused;
  if (findBar.isOpen() && $("findBar").contains(document.activeElement)) {
    if (findBar.owner === "side") return "side";
    if (findBar.owner === "split") return "split";
    if (findBar.owner === "note") return "doc";
  }
  return noteSurfaces.isDocOpen() ? "doc" : noteSurfaces.isSplitNoteOpen() ? "split" : null;
}

function navigateActiveHeading(direction) {
  const note = activeNote();
  const noteView = note ? noteSurfaces.view(note) : null;
  if (!noteView || noteView.kind !== "md") {
    status("Open a Markdown note first.");
    return null;
  }
  try {
    return noteSurfaces.navigateHeading(note, direction);
  } catch (error) {
    handleError(error, `Couldn't move to the ${direction === "prev" ? "previous" : "next"} heading.`);
    return null;
  }
}

/** Ctrl+F: find in the note on screen, else in the open PDF. False when there's nothing to search. */
function openFindBar() {
  const note = activeNote();
  if (note) {
    const provider = noteSurfaces.findProvider(note);
    if (!provider) return false;
    const owner = note === "side" ? "side" : note === "split" ? "split" : "note";
    const anchor = $(note === "side" ? "sidePaneBody" : note === "split" ? "splitNoteHost" : "noteDocBody");
    findBar.open(provider, { owner, anchor, query: findSeed(noteSurfaces.selectedText(note)) });
    return true;
  }
  if (state.libraryVisible || isBoardMode() || !state.pdfDoc) return false;
  findBar.open(pdfFind, { owner: "pdf", anchor: viewer, query: findSeed(window.getSelection?.()) });
  return true;
}

document.addEventListener("keydown", (event) => {
  const mod = (event.ctrlKey || event.metaKey) && !event.altKey;
  const key = event.key.toLowerCase();
  if (
    event.ctrlKey &&
    event.altKey &&
    !event.metaKey &&
    !event.shiftKey &&
    (event.key === "ArrowDown" || event.key === "ArrowUp")
  ) {
    const note = activeNote();
    if (!note || (isTypingTarget(document.activeElement) && !noteSurfaces.focusedNote())) return;
    event.preventDefault();
    if (!event.repeat) navigateActiveHeading(event.key === "ArrowDown" ? "next" : "prev");
    return;
  }
  if (mod && key === "f" && !event.shiftKey) {
    // On Home with no note open, Home's own search box takes Ctrl+F.
    if (openFindBar() || !state.libraryVisible) event.preventDefault();
    return;
  }
  if (findBar.isOpen() && (event.key === "F3" || (mod && key === "g"))) {
    event.preventDefault();
    findBar.step(event.shiftKey ? -1 : 1);
    return;
  }
  if (mod && key === "s") {
    event.preventDefault();
    if (event.repeat) return;
    const note = activeNote();
    if (note) {
      void noteSurfaces.save(note).then((res) => {
        if (!res.ok) status(`Couldn't save: ${res.message || "unknown error"}.`);
      });
      return;
    }
    if (state.libraryVisible) return;
    if (!state.pdfDoc && !isBoardMode()) return;
    void saveAnnotatedPdfAs({ forcePicker: event.shiftKey });
    return;
  }
  // On Home, Ctrl+P is Quick Open (homeController).
  if (mod && key === "p" && !event.shiftKey && !state.libraryVisible && !noteSurfaces.isDocOpen()) {
    if (!state.pdfDoc && !isBoardMode()) return;
    event.preventDefault();
    if (!event.repeat) void printDocument();
    return;
  }
  if (mod && key === "e" && !event.shiftKey && activeNote()) {
    event.preventDefault();
    noteSurfaces.toggleEdit(activeNote());
    return;
  }
  // Note hierarchy: Backspace climbs kid → parent → menu (Reading only; never while typing).
  if (
    event.key === "Backspace" &&
    !mod &&
    !event.altKey &&
    !event.shiftKey &&
    noteSurfaces.isDocOpen() &&
    !isTypingTarget(document.activeElement)
  ) {
    event.preventDefault();
    if (!event.repeat) {
      navigateNoteHierarchyBack().catch((error) => handleError(error, "Couldn't go back."));
    }
    return;
  }
  // Home or a note covers the document; undo and delete must not act on it unseen.
  if (state.libraryVisible || noteSurfaces.isDocOpen()) return;
  // Typing in a text box or any field (e.g. the size box) must never undo or delete objects.
  const editing = isTypingTarget(document.activeElement);
  if (mod && key === "b" && !event.shiftKey && !editing && outlineEditable()) {
    event.preventDefault();
    if (!event.repeat) addBookmarkFromMenu();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z" && !event.shiftKey) {
    if (editing) return; // let the browser undo typing inside notes/text
    event.preventDefault();
    cancelActiveInkGesture();
    undoState();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && (event.key.toLowerCase() === "y" || (event.shiftKey && event.key.toLowerCase() === "z"))) {
    if (editing) return;
    event.preventDefault();
    cancelActiveInkGesture();
    redoState();
    return;
  }
  if (!editing && (event.key === "Delete" || event.key === "Backspace")) {
    if (isBoardMode()) {
      if (boardDeleteSelected()) event.preventDefault();
      return;
    }
    if (state.selectedId && deleteAnnotationById(state.selectedId)) event.preventDefault();
  }
  if (!editing && event.altKey && !event.ctrlKey && !event.metaKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
    if (isBoardMode() || !state.pdfDoc) return;
    event.preventDefault();
    const page = Number(getVisiblePage()) || 1;
    const target = page + (event.key === "ArrowUp" ? -1 : 1);
    if (target >= 1 && target <= displayPageCount()) void movePageTo(page, target);
  }
});

async function initOcrButtons() {
  const readiness = await ensureOfflineOcrReady();
  if (!readiness.ready) {
    const msg = readiness.hasTextDetector
      ? "OCR unavailable."
      : `OCR offline assets missing: ${readiness.missing.join(", ")}`;
    $("ocrPageBtn").disabled = true;
    $("ocrAllBtn").disabled = true;
    $("ocrPageBtn").title = msg;
    $("ocrAllBtn").title = msg;
    status(msg);
    return;
  }
  wireOcrButtons({
    ocrPageBtn: $("ocrPageBtn"),
    ocrAllBtn: $("ocrAllBtn"),
    ocrCancelBtn: $("ocrCancelBtn"),
    getOcrLang: () => $("ocrLangSelect")?.value || "eng",
    status,
    getPdfLoaded: () => Boolean(state.pdfDoc),
    getPdfDoc: () => state.pdfDoc,
    getVisiblePage: () => getVisiblePage(),
    confirmBeforeAll: async (pageCount) =>
      confirmHeavyIfNeeded("ocrAll", { pageCount }),
    onOcrResult: (page, text, words, engine, blocks) => {
      upsertOcrText(page, text, words, engine, blocks);
    },
    onBeforeRun: () => {
      editorOcrRunning = true;
      $("ocrPageBtn").classList.add("active");
      $("ocrAllBtn").classList.add("active");
    },
    onAfterRun: () => {
      editorOcrRunning = false;
      $("ocrPageBtn").classList.remove("active");
      $("ocrAllBtn").classList.remove("active");
    },
  });
}

setupDropZone();
wireViewerImagePaste();
wireViewerPan();
initDeviceProfile();
bindViewerLayoutSync();
bindPageZoomLock();
applyCapabilityUi();
let lastDrawerSidebarMode = isDrawerSidebarMode();
onDeviceProfileChange(() => {
  applyCapabilityUi();
  const drawerNow = isDrawerSidebarMode();
  if (drawerNow && !lastDrawerSidebarMode) {
    // Entering drawer (narrow/tablet): don't leave an overlay covering the canvas.
    setSidebarOpen(false, { persist: false });
  } else if (!drawerNow && lastDrawerSidebarMode) {
    // Leaving drawer: open docked sidebar instead of staying collapsed.
    setSidebarOpen(true, { persist: false });
  } else if (!drawerNow) {
    setSidebarOpen(readSidebarPref(), { persist: false });
  } else {
    syncSidebarEdgeChrome();
  }
  lastDrawerSidebarMode = drawerNow;
  scheduleViewerLayoutSync();
});
const showDevMock =
  /(?:\?|&)dev=1(?:&|$)/.test(location.search) || localStorage.getItem("chromeLikePdf.devTools") === "1";
if (showDevMock && $("devMockSignInRow")) {
  $("devMockSignInRow").style.display = "";
}
initOcrButtons().catch(() => {});
setSignatureMode("draw");
syncZoomSelect();
renderTaskList();
subscribeTasks(renderTaskList);
updateAccountStatus();
resumeDriveSession()
  .then(() => {
    updateAccountStatus();
    if (isDriveConnected()) {
      // quiet: never auto-launch Google OAuth from boot
      refreshDriveLibraryViews({ quiet: true }).catch(() => {});
    }
  })
  .catch(() => {});
$("protectSupportMsg").textContent = getSecuritySupportMessage();
const runtimeCfg = getRuntimeConfig();
$("cfgCloudApiUrl").value = runtimeCfg.cloudApiBaseUrl || "";
$("cfgConversionApiUrl").value = runtimeCfg.conversionApiUrl || "";
if ($("cfgAiApiUrl")) $("cfgAiApiUrl").value = runtimeCfg.aiApiUrl || "";
$("cfgAuthApiUrl").value = runtimeCfg.authApiUrl || "";
$("cfgAuthToken").value = runtimeCfg.authToken || "";
$("cfgGoogleClientId").value = runtimeCfg.googleClientId || "";
if ($("cfgGoogleClientSecret")) $("cfgGoogleClientSecret").value = runtimeCfg.googleClientSecret || "";
if ($("cfgGoogleClientSecretRow") && !window.electronAPI?.startGoogleOAuth) $("cfgGoogleClientSecretRow").hidden = true;
if ($("cfgEnableOnlineModules")) $("cfgEnableOnlineModules").checked = Boolean(runtimeCfg.enableOnlineModules);
if ($("driveAutoSave")) $("driveAutoSave").checked = Boolean(runtimeCfg.driveAutoSave);
applyOnlineModuleState(runtimeCfg);
window.addEventListener("online", () => applyOnlineModuleState(getRuntimeConfig()));
window.addEventListener("offline", () => applyOnlineModuleState(getRuntimeConfig()));
if (!isFeatureEnabled("aiEnabled")) {
  $("aiBtn").disabled = true;
  if ($("aiToolsMenubarBtn")) $("aiToolsMenubarBtn").disabled = true;
}
// Account / Drive is always available so users can paste a Client ID.

window.addEventListener("beforeunload", (event) => {
  // Electron closes go through the confirm-close handshake, which can await the save.
  if (window.electronAPI?.onConfirmCloseIfDirty) return;
  flushStatsPage();
  void flushStats();
  if (studyStore.dirty) {
    studyStore.flushSync();
    void studyStore.flush();
  }
  const docPending = state.pdfDoc && (docSave.dirty || docSave.saving || Boolean(journalTimer));
  if (docPending) {
    if (journalTimer) writeAnnotationJournal({ pendingDisk: true });
    void flushDocumentSave();
  }
  if (noteSurfaces.anyDirty) void noteSurfaces.saveAll();
  const unsaved = (docPending && hasFileSaveTarget()) || isBoardDirty() || noteSurfaces.anyDirty;
  if (!unsaved) return;
  event.preventDefault();
  event.returnValue = "";
});

async function startNewBoard() {
  try {
    if (state.pdfDoc || state.pdfBytes) {
      const ok = !state.dirty || window.confirm("Leave the current PDF and open a blank board?");
      if (!ok) return;
    }
    if (isBoardMode() && isBoardDirty()) {
      const ok = window.confirm("Replace the current board with a new blank board?");
      if (!ok) return;
    }
    if (isBoardMode()) await exitBoardMode({ clearSession: false });
    await closeSingleDocumentForBoard();
    hideDriveLibraryView();
    setMoreMenuOpen(false);
    await enterBoardMode({ name: "Untitled board" });
  } catch (error) {
    handleError(error, "Could not open board.");
  }
}

async function closeSingleDocumentForBoard() {
  flushStatsPage();
  await flushDocumentSave();
  openGeneration += 1;
  try {
    state.pdfDoc?.destroy?.();
  } catch {
    /* ignore */
  }
  state.pdfBytes = null;
  state.pdfDoc = null;
  state.annotations = [];
  state.docId = "";
  docSave.reset("idle");
  pagesEl.innerHTML = "";
  thumbsEl.innerHTML = "";
  destroyPageVirtualizer();
  await destroyViewerBackend();
}

/** Home → board: adds a local PDF to the open board, else the last board on this device, else a new one. */
async function addHomeFileToBoard(root, file) {
  const bytes = file.cloud?.id ? await downloadDriveFile(file.cloud.id) : await readRootFile(root, file.rel, { interactive: true });
  if (!isBoardMode()) {
    if (state.pdfDoc || state.pdfBytes) {
      if (state.dirty && !window.confirm(`Leave “${state.pdfName || "the current PDF"}” and add “${file.name}” to your board?`)) return;
      await closeSingleDocumentForBoard();
    }
    const meta = peekBoardSessionMeta();
    const saved = meta?.columns?.length ? await loadBoardSession() : null;
    hideDriveLibraryView();
    await enterBoardMode(saved?.columns?.length ? { restore: saved } : { name: "Untitled board" });
  } else {
    hideDriveLibraryView();
  }
  await addPdfBytes(file.name, bytes);
}

$("newBoardBtn")?.addEventListener("click", () => startNewBoard());
$("boardToolbarBtn")?.addEventListener("click", () => startNewBoard());

initBoardController({
  getTool: () => state.tool,
  getColor: () => colorInput?.value || "#111827",
  getSize: () => {
    if (state.tool === "draw") return resolveDrawStrokeSize();
    return Number(sizeInput?.value) || inkSizeByRole.text || 16;
  },
  getSignature: () => state.savedSignature || "",
  getSavedImage: () => state.savedImage || "",
  status,
  handleError,
  sha256,
  scheduleDriveSave: () => scheduleDriveAutoSave(),
  hideSingleDoc: () => {
    emptyEl.classList.add("hidden");
    pagesEl.classList.add("hidden");
    state.libraryVisible = false;
  },
  showSingleDoc: () => {
    pagesEl.classList.remove("hidden");
  },
  setFileNameLabel: (name) => {
    const el = $("fileNameLabel");
    if (el) {
      el.textContent = name || "Untitled board";
      el.title = name || "Untitled board";
    }
  },
  onEntered: () => {
    $("docOpsBtn") && ($("docOpsBtn").disabled = true);
    $("compareBtn") && ($("compareBtn").disabled = true);
    $("presentBtn") && ($("presentBtn").disabled = true);
    $("twoPageBtn") && ($("twoPageBtn").disabled = true);
    syncSelectionChrome();
    syncLibrarySidebarVisibility();
    renderSaveStatus();
    applySidebarForDocumentSurface();
    status("Board — scroll to move · Ctrl+scroll or +/− to zoom · Space/Hand drag · Save = PDF");
  },
  onExited: () => {
    $("docOpsBtn") && ($("docOpsBtn").disabled = false);
    $("compareBtn") && ($("compareBtn").disabled = false);
    $("presentBtn") && ($("presentBtn").disabled = false);
    $("twoPageBtn") && ($("twoPageBtn").disabled = false);
    syncSelectionChrome();
    syncLibrarySidebarVisibility();
    if ($("saveStatusPill")?.dataset.state === "board") renderSaveStatus();
  },
});

if (window.electronAPI?.mcpHandle) {
  installEditorTools({
    state,
    docTabs,
    noteSurfaces,
    openPdfPathAt,
    samePath,
    executeCommand,
    noteAnnotationsChanged,
    showUndoToast,
    uid,
    getVisiblePage,
    scrollToPage,
    flushDocumentSave,
    overlayForPage,
    openPdfFile,
    pdfjsWorker: sharedPdfjsWorker,
    toolColor,
    isBoardMode,
    addAnnotations: (list) => {
      const clean = list.map(cleanAnnotation).filter(Boolean);
      if (!clean.length) return [];
      pushHistory();
      state.annotations.push(...clean);
      sanitizeAllAnnotations();
      scheduleRenderAnnotations();
      noteAnnotationsChanged();
      return clean.map((a) => a.id);
    },
    pdfSelection: () => {
      const sel = collectSelectionPageBoxes();
      return sel ? { text: sel.selectedText, pages: [...sel.byPage.keys()].sort((a, b) => a - b) } : null;
    },
  });
  handleMcp("note.open", async ({ path, beside = false }) => {
    if (beside) await noteSurfaces.openSide(path);
    else await noteSurfaces.openDoc(path);
    return { path, opened: true };
  });
  var aiAccessController = initAiAccess({ $, status, showUndoToast, noteSurfaces, openAiSidebar: () => openAiTools("agent") });
}

window.electronAPI?.onOpenStudyNotes?.((paths, replace) => {
  studyPanel?.openQuiz((paths || []).map((p) => ({ kind: "note", entry: quizEntryOfPath(p) || { path: p } })), { replace }).catch((error) => handleError(error, "Couldn't open Study."));
});

if (window.electronAPI?.onOpenPdfPath && window.electronAPI?.readPdfFile) {
  window.electronAPI.onOpenPdfPath(async (filePath, opts = {}) => {
    try {
      if (isNoteFile(filePath)) {
        await noteSurfaces.openDoc(filePath, opts.subpath || "");
        return;
      }
      if (isDocxFile(filePath) || isViewerFileName(filePath)) {
        const read = await window.electronAPI.readPdfFile(filePath);
        await openDocumentFromElectronRead(read, filePath);
        return;
      }
      if (opts.page) {
        await openPdfPathAt(filePath, Number(opts.page) || 0);
        return;
      }
      const read = await window.electronAPI.readPdfFile(filePath);
      await openDocumentFromElectronRead(read, filePath);
    } catch (error) {
      handleError(error, "Failed to open file from association / Open with.");
    }
  });
  window.electronAPI.notifyReady?.().catch(() => {});
}
if (window.electronAPI?.onConfirmCloseIfDirty) {
  window.electronAPI.onConfirmCloseIfDirty(async () => {
    const api = window.electronAPI;
    flushStatsPage();
    await flushStats().catch(() => {});
    if (recorderPanel?.isBusy()) {
      api.answerConfirmClose("asking");
      if (!window.confirm("A recording is still running.\n\nOK = stop it, save the transcript and close · Cancel = keep recording")) {
        api.answerConfirmClose(false);
        return;
      }
      api.answerConfirmClose("saving");
      const heartbeat = setInterval(() => api.answerConfirmClose("saving"), 5000);
      try {
        await recorderPanel.stopForClose();
      } finally {
        clearInterval(heartbeat);
      }
    }
    if (fileViewer.editor()?.dirty) {
      api.answerConfirmClose("saving");
      const heartbeat = setInterval(() => api.answerConfirmClose("saving"), 5000);
      const ok = await fileViewer.editor().finish().catch(() => false).finally(() => clearInterval(heartbeat));
      if (!ok) {
        api.answerConfirmClose("asking");
        if (!window.confirm(`Your changes to “${fileViewer.current()?.name}” aren't saved.\n\nOK = close and lose them · Cancel = keep the app open`)) {
          api.answerConfirmClose(false);
          return;
        }
        fileViewer.editor()?.discard();
      }
    }
    if (noteSurfaces.anyDirty) {
      api.answerConfirmClose("saving");
      const res = await noteSurfaces.saveAll();
      if (!res.ok) {
        api.answerConfirmClose("asking");
        if (!window.confirm(`Your changes to “${res.title}” couldn't be saved (${res.message || "unknown error"}).\n\nOK = close and lose them · Cancel = keep the app open`)) {
          api.answerConfirmClose(false);
          return;
        }
      }
    }
    const docPending = docSave.dirty || docSave.saving || Boolean(journalTimer);
    if (docPending || studyStore.dirty) {
      api.answerConfirmClose("saving");
      // Main closes 15 s after the last "saving"; a big PDF on a slow disk can take longer.
      const heartbeat = setInterval(() => api.answerConfirmClose("saving"), 5000);
      let res;
      try {
        res = await flushDocumentSave();
        await studyStore.flush().catch(() => {});
      } finally {
        clearInterval(heartbeat);
      }
      if (docSave.dirty && res?.ok === false && hasFileSaveTarget()) {
        api.answerConfirmClose("asking");
        const why = res.message || docSave.message || "the file couldn't be written";
        if (window.confirm(`Your latest edits couldn't be saved into the PDF (${why}).\n\nOK = Save a copy first · Cancel = keep the app open`)) {
          try {
            await saveDocumentAsNewFile();
          } catch (error) {
            handleError(error, "Save As failed.");
          }
          api.answerConfirmClose(!docSave.dirty);
        } else {
          api.answerConfirmClose(false);
        }
        return;
      }
    }
    if (isBoardDirty()) {
      api.answerConfirmClose("asking");
      api.answerConfirmClose(window.confirm("Your board has unsaved changes. Close anyway?"));
      return;
    }
    api.answerConfirmClose(true);
  });
}

/** {page, fy} at the top edge of the main viewer: the page there and how far down it we are. */
function mainScrollAnchor() {
  if (!state.pdfDoc || noteSurfaces.isDocOpen()) return null;
  const shells = [...pagesEl.querySelectorAll('.pageShell:not([data-stale="1"])')];
  if (!shells.length) return null;
  const top = viewer.getBoundingClientRect().top;
  let lo = 0;
  let hi = shells.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (shells[mid].getBoundingClientRect().bottom <= top) lo = mid + 1;
    else hi = mid;
  }
  const r = shells[lo].getBoundingClientRect();
  const fy = r.height ? (top - r.top) / r.height : 0;
  return { page: Number(shells[lo].dataset.page) || lo + 1, fy: Math.max(0, Math.min(1, fy)) };
}

function scrollMainToAnchor({ page, fy }) {
  const count = state.pdfDoc?.numPages || 0;
  if (!count || noteSurfaces.isDocOpen()) return;
  const shell = viewerHost.getShell(Math.max(1, Math.min(count, page)));
  if (!shell) return;
  const r = shell.getBoundingClientRect();
  const f = page > count ? 1 : Math.max(0, Math.min(1, fy));
  viewer.scrollTop += r.top - viewer.getBoundingClientRect().top + f * r.height;
}

function splitNoteSource(name, { path = "", text = "", handle = null } = {}) {
  return { kind: "note", name, path, text, handle };
}

async function loadSplitSource(id) {
  const tab = docTabs.get(id);
  if (!tab) throw new Error("that document isn't open anymore");
  if (tab.kind === "note") {
    if (tab.sourcePath) return splitNoteSource(tab.name, { path: tab.sourcePath });
    if (tab.handle) {
      const file = await tab.handle.getFile();
      return splitNoteSource(tab.name, { text: await file.text(), handle: tab.handle });
    }
    throw new Error("only notes saved as files can be shown beside");
  }
  if (id === docTabs.activeId) {
    return {
      kind: "pdf",
      name: tab.name,
      path: tab.sourcePath || "",
      fileHandleKey: tab.fileHandleKey || "",
      tabId: tab.id,
      bytes: await buildCurrentFileBytes(),
    };
  }
  if (tab.bytes) {
    return {
      kind: "pdf",
      name: tab.name,
      path: tab.sourcePath || "",
      fileHandleKey: tab.fileHandleKey || "",
      tabId: tab.id,
      bytes: tab.bytes,
    };
  }
  if (tab.sourcePath && window.electronAPI?.readPdfFile) {
    const read = await window.electronAPI.readPdfFile(tab.sourcePath);
    return { kind: "pdf", name: tab.name, path: tab.sourcePath, tabId: tab.id, bytes: read.buffer };
  }
  const handle = tab.handle || (await recallFileHandle(tab.fileHandleKey));
  if (!handle) throw new Error("its file can't be reached");
  if (handle.queryPermission && (await handle.queryPermission({ mode: "read" })) !== "granted") {
    await handle.requestPermission?.({ mode: "read" });
  }
  return {
    kind: "pdf",
    name: tab.name,
    fileHandleKey: tab.fileHandleKey || "",
    handle,
    tabId: tab.id,
    bytes: await (await handle.getFile()).arrayBuffer(),
  };
}

async function pickSplitFile() {
  const api = window.electronAPI;
  if (api?.pickPdfFile && api.readPdfFile) {
    const filePath = await api.pickPdfFile();
    if (!filePath) return null;
    if (isNoteFile(filePath) && api.readTextFile) {
      return splitNoteSource(filePath.split(/[\\/]/).pop() || "Note.md", { path: filePath });
    }
    if (isDocxFile(filePath)) {
      status("Word files open as a note first — use Open document…, then split if you need both side by side.");
      return null;
    }
    if (!isPdfFile(filePath)) {
      status("Choose a PDF, Markdown, text, JSON or HTML file to show beside this one.");
      return null;
    }
    const read = await api.readPdfFile(filePath);
    return { name: read.fileName, bytes: read.buffer };
  }
  const file = await new Promise((resolve) => {
    const input = Object.assign(document.createElement("input"), {
      type: "file",
      accept: "application/pdf,.pdf,text/markdown,.md,.markdown,text/plain,.txt,application/json,.json,text/yaml,.yaml,.yml,application/toml,.toml,text/csv,.csv,text/html,.html,.htm",
    });
    input.addEventListener("change", () => resolve(input.files?.[0] || null), { once: true });
    input.addEventListener("cancel", () => resolve(null), { once: true });
    input.click();
  });
  if (!file) return null;
  if (isNoteFile(file)) return splitNoteSource(file.name, { text: await file.text() });
  return { name: file.name, bytes: await file.arrayBuffer() };
}

/** This document's page as saved (annotations included), for the split view's page diff. */
async function renderSavedPageCanvas(pageNum, widthPx) {
  const bytes = await buildCurrentFileBytes();
  const doc = await pdfjsLib.getDocument({ data: new Uint8Array(bytes) }).promise;
  try {
    const page = await doc.getPage(pageNum);
    const vp1 = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: widthPx / vp1.width });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    return canvas;
  } finally {
    doc.destroy?.().catch?.(() => {});
  }
}

splitView = createSplitView({
  $,
  pdfjs: pdfjsLib,
  listSources: () =>
    listSplitCandidateTabs(docTabs.list()).map((t) => ({ id: t.id, name: t.name, active: t.active, note: t.kind === "note" })),
  loadSource: loadSplitSource,
  pickFile: pickSplitFile,
  getMainAnchor: mainScrollAnchor,
  getMainPageCount: displayPageCount,
  scrollMainTo: scrollMainToAnchor,
  renderMainPage: renderSavedPageCanvas,
  openNote: async (src) => {
    if (src.path) return noteSurfaces.openSplit(src.path);
    return noteSurfaces.openSplitText(src.text || "", src.name || "Note.md", { handle: src.handle || null });
  },
  closeNote: async () => {
    findBar.closeIf("split");
    return noteSurfaces.closeSplit();
  },
  noteEditorFocused: () => Boolean(noteSurfaces.view("split")?.editorFocused),
  onOpen: () => noteSurfaces.closeSide(),
  onSwap: () => swapSplitSides(),
  onBeforeSelectSource: async (chosen) => {
    if (!noteSurfaces.isDocOpen()) return false;
    const tab = docTabs.get(chosen);
    if (!tab || tab.kind === "note") return false;
    const curMain = currentMainDocDescriptor();
    const incoming = {
      kind: "pdf",
      name: tab.name,
      path: tab.sourcePath || "",
      fileHandleKey: tab.fileHandleKey || "",
      handle: tab.handle || null,
      tabId: tab.id,
    };
    const plan = planSplitDrop({ leftDoc: curMain, rightDoc: null, isSplit: false, incomingDoc: incoming, zone: "right" });
    await applySplitPlan(plan);
    return true;
  },
  status: (message) => status(message),
});
viewer.addEventListener("scroll", () => splitView.onMainScroll(), { passive: true });

let docChromeBrowseRoot = null;
let docChromeTagsWarmKey = "";

function docChromeAbsJoin(rootPath, rel) {
  const base = String(rootPath || "").replace(/[\\/]+$/, "");
  const sep = base.includes("\\") || !base.includes("/") ? "\\" : "/";
  return `${base}${sep}${String(rel || "").split("/").join(sep)}`;
}

function docChromeListingFor(root, folderRel) {
  const listing = homeBrowser?.folderListing?.(root.id, folderRel || "");
  if (!listing) return null;
  return {
    trail: pathSegments(root.name, folderRel || ""),
    dirs: listing.dirs,
    files: listing.files.map((f) => ({ ...f, path: docChromeAbsJoin(root.path, f.rel) })),
  };
}

/** Folder listing for the Documents drawer's breadcrumb / folder browsing. */
function docChromeFolderListing(folderRel, rootId) {
  const root = rootId ? homeBrowser?.rootInfo?.(rootId) : docChromeBrowseRoot;
  return root ? docChromeListingFor(root, folderRel) : null;
}

/** Just the open file's folder trail (cheap; drives the location bar at the bottom-left). */
function docChromeTrail() {
  const abs = currentOpenAbsPath();
  if (!abs) return { rootId: "", trail: [] };
  const hit = matchSourcePath(abs);
  if (hit?.root) return { rootId: hit.root.id, trail: pathSegments(hit.root.name, homeParentRel(hit.rel)) };
  const parts = String(abs).split(/[\\/]/).filter(Boolean);
  return { rootId: "", trail: parts.slice(-4, -1).map((p) => ({ name: p, rel: "" })) };
}

function docChromeSearchRow(r) {
  const info = r.rootId ? homeBrowser?.rootInfo?.(r.rootId) : null;
  return { ...r, path: info && r.rel && r.type !== "folder" ? docChromeAbsJoin(info.path, r.rel) : "" };
}

async function docChromeSearchAll(query) {
  await homeBrowser?.warmAllRoots?.();
  return (homeBrowser?.searchEverywhere?.(query) || []).map(docChromeSearchRow);
}

async function docChromeSearchInside(query) {
  return ((await homeBrowser?.searchInside?.(query)) || []).map(docChromeSearchRow);
}

/** Where the open file lives, its neighbours, and (for notes) its tags and headings. */
function docChromeBrowseSnapshot(noteOpen) {
  const abs = currentOpenAbsPath();
  const out = { trail: [], files: [], dirs: [], current: null, tagsByPath: {} };
  if (!abs) return out;
  const name = String(abs).split(/[\\/]/).pop() || "";
  const hit = matchSourcePath(abs);
  if (hit?.root) {
    docChromeBrowseRoot = hit.root;
    const folderRel = homeParentRel(hit.rel);
    const listing = docChromeListingFor(hit.root, folderRel);
    if (listing) {
      out.trail = listing.trail;
      out.files = listing.files;
      out.dirs = listing.dirs;
      for (const f of listing.files) if (f.tags?.length) out.tagsByPath[docNavPathId(f.path)] = f.tags;
      const warmKey = `${hit.root.id}|${folderRel}`;
      if (warmKey !== docChromeTagsWarmKey) {
        docChromeTagsWarmKey = warmKey;
        homeBrowser?.warmFolderTags?.(hit.root.id, folderRel, () => docChromeNav?.refresh());
      }
    } else {
      out.trail = pathSegments(hit.root.name, folderRel);
    }
  } else {
    const parts = String(abs).split(/[\\/]/).filter(Boolean);
    out.trail = parts.slice(-4, -1).map((p) => ({ name: p, rel: "" }));
  }
  out.current = { name, path: abs, tags: [], headings: [] };
  if (noteOpen) {
    try {
      const text = String(noteSurfaces.view("doc")?.liveText?.() || "").replace(/\r\n/g, "\n");
      if (text) {
        out.current.tags = parseMarkdownMeta(text, name).tags || [];
        out.current.headings = listNoteHeadings(text).slice(0, 200).map((h) => ({ level: h.level, text: h.text }));
        if (out.current.tags.length) out.tagsByPath[docNavPathId(abs)] = out.current.tags;
      }
    } catch {
      /* the drawer works without headings or tags */
    }
  }
  return out;
}

function docChromeNavSnapshot() {
  const tabs = docTabs.list().map((t) => ({
    id: t.id,
    name: t.name,
    kind: t.kind === "note" ? "note" : "pdf",
    key: t.key,
    sourcePath: t.sourcePath || "",
    active: t.active,
    dirty: Boolean(t.dirty),
    pinned: Boolean(t.pinned),
  }));
  const noteOpen = noteSurfaces.isDocOpen();
  const surface = noteOpen ? "note" : state.pdfDoc && !state.libraryVisible ? "pdf" : "none";
  const noteParent =
    noteLinkNav?.sourcePath
      ? {
          path: noteLinkNav.sourcePath,
          name: noteLinkNav.sourcePath.split(/[\\/]/).pop() || noteLinkNav.sourcePath,
        }
      : null;
  return {
    openTabs: tabs,
    shownId: docTabs.shownId,
    recents: listRecentPdfs(),
    surface,
    outlineItems: surface === "pdf" ? currentOutlineItems() : [],
    pageCount: surface === "pdf" ? displayPageCount() : 0,
    currentPage: surface === "pdf" ? getVisiblePage() : 1,
    noteParent,
    browse: docChromeBrowseSnapshot(noteOpen),
    noteKids: noteLinkNav?.items || [],
    backlinks: noteOpen ? noteBacklinks : [],
    noteCurrentPath: noteOpen ? currentOpenAbsPath() || "" : "",
    binder: noteBinderNav
      ? {
          indexPath: noteBinderNav.indexPath,
          indexName: noteBinderNav.indexName,
          chapters: noteBinderNav.chapters,
        }
      : null,
    continueTarget: homeContinueTarget(),
  };
}

function paintDocChromeTabPreview(el, tab) {
  paintDocChromeItemPreview(el, {
    kind: "tab",
    type: tab.kind === "note" ? "note" : "pdf",
    path: tab.sourcePath || "",
    tab,
  });
}

/** True when a canvas is empty or all white (nothing drawn yet). */
function isBlankCanvas(ctx, canvas) {
  try {
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < data.length; i += 16) {
      if (data[i + 3] > 8 && (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245)) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** The start of a note as a small text card (properties block and blank lines dropped). */
function paintNoteSnippet(el, item, path) {
  const show = (text) => {
    if (!el.isConnected) return;
    const body = String(text || "").replace(/^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/, "");
    const lines = body.split(/\r?\n/).map((l) => l.replace(/^#{1,6}\s+/, "").replace(/[*_`>]/g, "").trim()).filter(Boolean).slice(0, 7);
    const box = document.createElement("div");
    box.className = "dcnSnippet";
    box.textContent = lines.join("\n") || "Empty note";
    for (const kid of [...el.childNodes]) {
      if (kid.nodeType === 1 && kid.classList?.contains("dcnFlags")) continue;
      kid.remove();
    }
    el.prepend(box);
  };
  const openNow = item.tab && noteSurfaces.isDocOpen() ? noteSurfaces.view("doc") : null;
  if (openNow?.path && openNow.path === path && openNow.liveText) return show(openNow.liveText());
  if (path && window.electronAPI?.readTextFile) {
    el.textContent = "MD";
    window.electronAPI.readTextFile(path).then((r) => show(r?.text)).catch(() => {});
  } else el.textContent = "MD";
}

/** Card tile for Open / Recent / Folder / Pinned — Home thumbs when the path is in a pinned folder. */
function paintDocChromeItemPreview(el, item) {
  el.replaceChildren();
  if (!item || item.kind === "dir") return;
  const path = item.path || item.recent?.sourcePath || item.tab?.sourcePath || "";
  const type = item.type || (item.tab?.kind === "note" ? "note" : "pdf");

  // A PDF tab previews the page you were last looking at, not page 1.
  if (item.kind === "tab" && item.tab?.kind !== "note") {
    const isActive = item.tab.id === docTabs.activeId && state.pdfDoc;
    const live = isActive ? captureViewSnapshot() : null;
    const src = (live || item.tab.snapshot)?.pages;
    const first = src ? [...src.entries()].sort((x, y) => x[0] - y[0])[0]?.[1] : null;
    const candidates = [first, isActive ? null : item.tab.preview];
    if (isActive) {
      // Not drawn yet? The sidebar thumbnail of the page in view is next best.
      const bmp = takeCachedThumb(thumbCacheKey(Number(getVisiblePage()) || 1)) || takeCachedThumb(thumbCacheKey(1));
      candidates.push(bmp);
    }
    for (const srcCanvas of candidates) {
      if (!srcCanvas?.width) continue;
      const canvas = document.createElement("canvas");
      const k = Math.min(1, 260 / srcCanvas.width);
      canvas.width = Math.max(1, Math.round(srcCanvas.width * k));
      canvas.height = Math.max(1, Math.round(srcCanvas.height * k));
      const ctx = canvas.getContext("2d");
      ctx.drawImage(srcCanvas, 0, 0, canvas.width, canvas.height);
      if (isBlankCanvas(ctx, canvas)) continue; // a page that hasn't painted yet is not a preview
      el.append(canvas);
      return;
    }
  }

  // A note previews its first lines, read fresh so it matches what you last wrote.
  if (type === "note") {
    paintNoteSnippet(el, item, path);
    return;
  }

  const putImg = (url) => {
    if (!url || !el.isConnected) return false;
    const img = document.createElement("img");
    img.src = url;
    img.alt = "";
    img.draggable = false;
    // Keep .dcnFlags (appended after paint); drop placeholder text / icon / old preview.
    for (const kid of [...el.childNodes]) {
      if (kid.nodeType === 1 && kid.classList?.contains("dcnFlags")) continue;
      kid.remove();
    }
    el.prepend(img);
    return true;
  };

  const cached = path ? homeBrowser?.peekThumbForPath?.(path) : null;
  if (cached?.url && putImg(cached.url)) return;

  if (type === "note") {
    el.textContent = "MD";
    return;
  }

  if (path && homeBrowser?.ensureThumbForPath) {
    el.textContent = type === "pdf" ? "PDF" : "FILE";
    homeBrowser.ensureThumbForPath(path).then((thumb) => {
      if (thumb?.url) putImg(thumb.url);
    }).catch(() => {});
    return;
  }

  el.textContent = type === "pdf" ? "PDF" : "FILE";
}

async function ensureTabForChromePath(sourcePath, name = "") {
  if (!sourcePath) return null;
  const key = tabKey({ sourcePath });
  const existing = docTabs.findByKey(key);
  if (existing) return existing;
  try {
    const res = await openFromDiskLocation({ sourcePath });
    if (!res?.opened) return null;
    return docTabs.findByKey(key) || docTabs.list().find((t) => t.sourcePath && tabKey({ sourcePath: t.sourcePath }) === key) || null;
  } catch (error) {
    handleError(error, `Could not open ${name || sourcePath}`);
    return null;
  }
}

function normDocPath(p) {
  return String(p || "").replace(/\//g, "\\").toLowerCase();
}

function sameDocDescriptor(a, b) {
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.tabId && b.tabId && a.tabId === b.tabId) return true;
  if (a.path && b.path && normDocPath(a.path) === normDocPath(b.path)) return true;
  if (a.fileHandleKey && b.fileHandleKey && a.fileHandleKey === b.fileHandleKey) return true;
  return false;
}

function currentMainDocDescriptor() {
  if (noteSurfaces.isDocOpen()) {
    const view = noteSurfaces.view("doc");
    return {
      kind: "note",
      name: noteSurfaces.docTitle || "Note.md",
      path: noteSurfaces.docPath || "",
      text: !noteSurfaces.docPath && view?.liveText ? view.liveText() : undefined,
      tabId: docTabs.shownId || "",
    };
  }
  if (state.pdfDoc && !state.libraryVisible) {
    return {
      kind: "pdf",
      name: state.pdfName || "Document.pdf",
      path: state.sourcePath || "",
      fileHandleKey: state.fileHandleKey || "",
      tabId: docTabs.activeId || "",
    };
  }
  return null;
}

function currentSplitDocDescriptor() {
  if (!splitView?.isOpen?.()) return null;
  const src = splitView.currentSource?.();
  if (!src) return null;
  return {
    kind: src.kind === "note" ? "note" : "pdf",
    name: src.name || (src.kind === "note" ? "Note.md" : "Document.pdf"),
    path: src.path || "",
    fileHandleKey: src.fileHandleKey || "",
    handle: src.handle || null,
    text: src.text,
    tabId: src.tabId || "",
  };
}

function docChromeDropContext() {
  const curMain = currentMainDocDescriptor();
  const isSplit = Boolean(splitView?.isOpen?.());
  if (!curMain) return { mode: "home" };
  if (!isSplit) return { mode: "single", leftName: curMain.name };
  const curSplit = currentSplitDocDescriptor();
  const flipped = document.body.classList.contains("split-flipped");
  const left = flipped ? curSplit : curMain;
  const right = flipped ? curMain : curSplit;
  return {
    mode: "split",
    flipped,
    leftName: left?.name || "",
    rightName: right?.name || "",
  };
}

function resolvePayloadToDocDescriptor(payload) {
  if (!payload) return null;
  if (payload.kind === "tab" && payload.tabId) {
    const tab = docTabs.get(payload.tabId);
    if (tab) {
      return {
        kind: tab.kind === "note" ? "note" : "pdf",
        name: tab.name,
        path: tab.sourcePath || "",
        fileHandleKey: tab.fileHandleKey || "",
        handle: tab.handle || null,
        tabId: tab.id,
      };
    }
  }
  if (payload.kind === "chapter-page") {
    const tabId = payload.tabId || docTabs.activeId || "";
    const tab = tabId ? docTabs.get(tabId) : null;
    return {
      kind: "pdf",
      name: tab?.name || state.pdfName || payload.name || "Document.pdf",
      path: tab?.sourcePath || state.sourcePath || "",
      fileHandleKey: tab?.fileHandleKey || state.fileHandleKey || "",
      tabId,
      page: Number(payload.page) || 0,
    };
  }
  const sourcePath = payload.sourcePath || "";
  const fileHandleKey = payload.fileHandleKey || "";
  const key = tabKey({ sourcePath, fileHandleKey, docId: payload.docId || payload.fingerprint || "" });
  const existing = key ? docTabs.findByKey(key) : null;
  if (existing) {
    return {
      kind: existing.kind === "note" ? "note" : "pdf",
      name: existing.name,
      path: existing.sourcePath || sourcePath,
      fileHandleKey: existing.fileHandleKey || fileHandleKey,
      handle: existing.handle || null,
      tabId: existing.id,
      page: Number(payload.page) || 0,
    };
  }
  const name = payload.name || (sourcePath ? sourcePath.split(/[\\/]/).pop() : "Document");
  const kind = isNoteFile(sourcePath || name) ? "note" : "pdf";
  return {
    kind,
    name,
    path: sourcePath,
    fileHandleKey,
    docId: payload.docId || "",
    fingerprint: payload.fingerprint || "",
    page: Number(payload.page) || 0,
  };
}

async function openDocDescriptorInMain(desc) {
  if (!desc) return false;
  if (desc.kind === "note") {
    if (desc.tabId && docTabs.get(desc.tabId)) {
      await docTabs.activate(desc.tabId);
    } else if (desc.path) {
      await noteSurfaces.openDoc(desc.path);
    } else if (desc.text != null) {
      await noteSurfaces.openDocText(desc.text, desc.name || "Note.md", { handle: desc.handle || null });
    } else {
      return false;
    }
    hideDriveLibraryView();
    return true;
  }
  if (noteSurfaces.isDocOpen()) {
    if (!(await noteSurfaces.closeDoc({ dismiss: false }))) return false;
  }
  if (desc.tabId && docTabs.get(desc.tabId)) {
    await docTabs.activate(desc.tabId);
  } else if (desc.path || desc.fileHandleKey) {
    const res = await openFromDiskLocation({ sourcePath: desc.path, fileHandleKey: desc.fileHandleKey });
    if (!res?.opened) return false;
  } else if (desc.fingerprint) {
    await openRecentPdf({
      fingerprint: desc.fingerprint,
      sourcePath: desc.path || "",
      fileHandleKey: desc.fileHandleKey || "",
      docId: desc.docId || "",
      pdfName: desc.name || "",
    });
  } else {
    return false;
  }
  hideDriveLibraryView();
  if (desc.page && state.pdfDoc) scrollToPage(desc.page);
  return true;
}

async function loadDocDescriptorInSplit(desc) {
  if (!desc) return false;
  if (desc.tabId && docTabs.get(desc.tabId)) {
    return splitView.open(desc.tabId);
  }
  if (desc.kind === "note") {
    if (desc.path) {
      return splitView.openDirect(splitNoteSource(desc.name || "Note.md", { path: desc.path }));
    }
    if (desc.handle) {
      const file = await desc.handle.getFile();
      return splitView.openDirect(splitNoteSource(desc.name || file.name, { text: await file.text(), handle: desc.handle }));
    }
    if (desc.text != null) {
      return splitView.openDirect(splitNoteSource(desc.name || "Note.md", { text: desc.text }));
    }
    return false;
  }
  if (desc.path && window.electronAPI?.readPdfFile) {
    const read = await window.electronAPI.readPdfFile(desc.path);
    return splitView.openDirect({ kind: "pdf", name: read.fileName || desc.name, path: desc.path, bytes: read.buffer });
  }
  if (desc.fileHandleKey) {
    const handle = desc.handle || (await recallFileHandle(desc.fileHandleKey));
    if (!handle) {
      status(`Couldn't reach ${desc.name || "that PDF"}.`);
      return false;
    }
    if (handle.queryPermission && (await handle.queryPermission({ mode: "read" })) !== "granted") {
      await handle.requestPermission?.({ mode: "read" });
    }
    const bytes = await (await handle.getFile()).arrayBuffer();
    return splitView.openDirect({ kind: "pdf", name: desc.name || handle.name, fileHandleKey: desc.fileHandleKey, handle, bytes });
  }
  status(`Couldn't open ${desc.name || "that document"} in split view.`);
  return false;
}

async function applySplitPlan(plan) {
  if (!plan?.mainDoc) return;
  if (plan.mode === "single") {
    await splitView.close();
    document.body.classList.remove("split-flipped");
    await openDocDescriptorInMain(plan.mainDoc);
    return;
  }
  const curMain = currentMainDocDescriptor();
  const curSplit = currentSplitDocDescriptor();
  const mainChanged = !sameDocDescriptor(plan.mainDoc, curMain);
  const splitChanged = !splitView.isOpen() || !sameDocDescriptor(plan.splitDoc, curSplit);
  if (mainChanged) {
    if (!(await openDocDescriptorInMain(plan.mainDoc))) return;
  } else if (plan.mainDoc.page && state.pdfDoc) {
    scrollToPage(plan.mainDoc.page);
  }
  if (splitChanged) {
    await loadDocDescriptorInSplit(plan.splitDoc);
  }
  document.body.classList.toggle("split-flipped", Boolean(plan.flipped));
}

async function swapSplitSides() {
  if (!splitView?.isOpen?.()) return;
  const curMain = currentMainDocDescriptor();
  const curSplit = currentSplitDocDescriptor();
  if (!curMain || !curSplit) return;
  if (curMain.kind !== curSplit.kind) {
    document.body.classList.toggle("split-flipped");
    return;
  }
  await applySplitPlan({ mode: "split", mainDoc: curSplit, splitDoc: curMain, flipped: false });
}

async function dropDocChromeIntoSplit(payload, { zone = "right" } = {}) {
  if (!payload) return;
  if (isBoardMode()) {
    status("Exit board mode to open documents side by side.");
    return;
  }
  const incomingDoc = resolvePayloadToDocDescriptor(payload);
  if (!incomingDoc) return;
  const curMain = currentMainDocDescriptor();
  const isSplit = Boolean(splitView?.isOpen?.());
  const curSplit = isSplit ? currentSplitDocDescriptor() : null;
  const flipped = isSplit && document.body.classList.contains("split-flipped");
  const leftDoc = isSplit ? (flipped ? curSplit : curMain) : curMain;
  const rightDoc = isSplit ? (flipped ? curMain : curSplit) : null;
  const plan = planSplitDrop({ leftDoc, rightDoc, isSplit, incomingDoc, zone });
  await applySplitPlan(plan);
}

async function handleDocChromeNavAction(action) {
  if (!action?.type) return;
  if (action.type === "dragStart") return;
  if (action.type === "continue") {
    await continueFromLibrary();
    docChromeNav?.refresh();
    return;
  }
  if (action.type === "activateTab" && action.tabId) {
    await docTabs.activate(action.tabId);
    return;
  }
  if (action.type === "closeTab" && action.tabId) {
    await docTabs.close(action.tabId);
    docChromeNav?.refresh();
    return;
  }
  if (action.type === "togglePin" && action.tabId) {
    docTabs.togglePinned(action.tabId);
    docChromeNav?.refresh();
    return;
  }
  if ((action.type === "openRecent" && action.item) || (action.type === "openPath" && action.path)) {
    status(`Opening ${action.item?.pdfName || action.name || String(action.path || "").split(/[\\/]/).pop()}…`);
  }
  if (action.type === "openRecent" && action.item) {
    await openRecentPdf(action.item);
    docChromeNav?.refresh();
    return;
  }
  if (action.type === "goPage") {
    if (action.bookmarkId) {
      const hit = findBookmark(currentOutlineItems(), action.bookmarkId);
      if (hit?.node) {
        const page = await bookmarkPage(hit.node);
        if (page) scrollToPage(page);
        return;
      }
    }
    if (action.page) scrollToPage(action.page);
    return;
  }
  if (action.type === "openPath" && action.path) {
    // A search hit carries where it matched: a line for notes, a page for PDFs.
    const at = Number(action.page) || 0;
    if (isNoteFile(action.path)) {
      await noteSurfaces.openDoc(action.path, at ? `L${at}` : "", { navigated: true });
      syncDocFolderNav();
    } else {
      const tab = await ensureTabForChromePath(action.path, action.name);
      if (tab) await docTabs.activate(tab.id);
      if (at && state.pdfDoc) {
        scrollToPage(at);
        if (action.term) revealSearchHit(at, action.term);
      }
    }
    docChromeNav?.refresh();
    return;
  }
  if (action.type === "goHeading" && action.path && action.text) {
    await noteSurfaces.openDoc(action.path, action.text, { navigated: true });
    docChromeNav?.refresh();
    return;
  }
  if (action.type === "goNote" && action.path) {
    await noteSurfaces.openDoc(action.path, "", { navigated: true });
    syncDocFolderNav();
    docChromeNav?.refresh();
    return;
  }
  if (action.type === "filesChanged") {
    docChromeNav?.refresh();
    return;
  }
  if (action.type === "dropSplit") {
    await dropDocChromeIntoSplit(action.payload, { zone: action.zone || "right" });
    docChromeNav?.refresh();
  }
}

{
  const mount = $("docChromeNavHost");
  const trigger = $("docChromeNavTrigger");
  if (mount && trigger) {
    docChromeNav = createDocChromeNavPanel({
      mount,
      trigger,
      getSnapshot: docChromeNavSnapshot,
      getFolder: docChromeFolderListing,
      getTrail: docChromeTrail,
      searchAll: docChromeSearchAll,
      searchInside: docChromeSearchInside,
      getDropContext: docChromeDropContext,
      onAction: (action) => handleDocChromeNavAction(action).catch((error) => handleError(error, "Documents panel")),
      paintTabPreview: paintDocChromeTabPreview,
      paintItemPreview: paintDocChromeItemPreview,
      dropRoot: $("app") || document.body,
      canDropOther: () => !isBoardMode(),
      resolveDrop: dropPayloadFromOutside,
      getFileActions: (path, opts) => homeBrowser?.fileActionsForPath?.(path, opts) || null,
      prefetch: (sourcePath) => prefetchTabFile({ sourcePath }),
      getLinks: async () => {
        const target = backlinksTargetPath();
        if (!target) return { from: [], to: [] };
        const rootPaths = listRoots().filter((r) => r.kind === "electron" && r.path).map((r) => r.path);
        const [back, out] = await Promise.all([
          fetchBacklinks(target).catch(() => null),
          /\.md$/i.test(target) && window.electronAPI?.vaultOutlinks ? window.electronAPI.vaultOutlinks({ rootPaths, sourcePath: target }).catch(() => null) : null,
        ]);
        const from = (back?.notes || []).map((n) => ({
          path: n.note,
          name: n.note.replace(/\\/g, "/").split("/").pop().replace(/\.md$/i, ""),
          line: n.links[0]?.line || 0,
          page: n.links[0]?.page || 0,
          context: n.links[0]?.context || "",
        }));
        return { from, to: out?.ok === false ? [] : out?.links || [] };
      },
    });
  }
}

async function toggleSplitView() {
  if (splitView.isOpen()) return splitView.close();
  if (isBoardMode() || (!noteSurfaces.isDocOpen() && (!state.pdfDoc || state.libraryVisible))) {
    return status("Open a document first, then show a second one beside it.");
  }
  if (noteSurfaces.isDocOpen()) {
    const candidates = listSplitCandidateTabs(docTabs.list());
    const nextTab = candidates.find((t) => !t.active) || candidates[0];
    if (nextTab && nextTab.kind !== "note") {
      const curMain = currentMainDocDescriptor();
      const incoming = {
        kind: "pdf",
        name: nextTab.name,
        path: nextTab.sourcePath || "",
        fileHandleKey: nextTab.fileHandleKey || "",
        handle: nextTab.handle || null,
        tabId: nextTab.id,
      };
      const plan = planSplitDrop({ leftDoc: curMain, rightDoc: null, isSplit: false, incomingDoc: incoming, zone: "right" });
      await applySplitPlan(plan);
      return true;
    }
  }
  return splitView.open();
}
const splitViewBtn = $("splitViewBtn");
if (splitViewBtn) {
  splitViewBtn.hidden = false;
  splitViewBtn.addEventListener("click", toggleSplitView);
}
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.code === "Backslash" || e.key === "\\")) {
    e.preventDefault();
    toggleSplitView();
  }
});

/**
 * Tab shortcuts: Ctrl+Tab / Ctrl+PageDown (Shift+Tab / PageUp back) and Ctrl+W. With nothing
 * open on Home, Ctrl+W is left to the window; preventDefault here also keeps Electron's
 * Window › Close accelerator from closing the whole app when a tab closes instead.
 */
document.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.defaultPrevented) return;
  const key = e.key;
  const step = key === "Tab" ? (e.shiftKey ? -1 : 1) : e.shiftKey ? 0 : key === "PageDown" ? 1 : key === "PageUp" ? -1 : 0;
  const closing = !e.shiftKey && (e.code === "KeyW" || key.toLowerCase() === "w");
  if (!step && !closing) return;
  if (isBoardMode() || PANEL_MODAL_IDS.some((id) => isPanelModalOpen(id))) return;
  const inNote = noteSurfaces.isDocOpen() || noteSurfaces.focusedNote();
  if (!inNote && (state.libraryVisible || !state.pdfDoc)) return;
  const typing = isTypingTarget(document.activeElement);
  if (step) {
    // A note's editor always has focus, so typing there doesn't block switching tabs.
    if ((typing && !inNote) || docTabs.count < 2) return;
    e.preventDefault();
    docTabs.cycle(step);
    return;
  }
  e.preventDefault();
  if (typing && !inNote) document.activeElement.blur();
  if (noteSurfaces.isDocOpen() && !docTabs.shownId) noteSurfaces.closeDoc({ dismiss: true });
  else docTabs.close();
});

docTabs.restore();
initHomeBrowser();

restoreLastSession().then(async (restored) => {
  updateFileNameLabel();
  // A file opened during startup (double-click, drop) must not be covered by Home or a board.
  if (restored === null || (!restored && state.pdfDoc)) return;
  if (restored) {
    hideDriveLibraryView();
    status("Restored last session.");
    return;
  }
  try {
    const boardRestored = await tryRestoreBoardSession();
    if (boardRestored) {
      status("Restored board session.");
      return;
    }
  } catch (error) {
    console.warn("Board restore failed", error);
  }
  if (state.pdfDoc) return;
  showDriveLibraryView({ refresh: true });
}).catch(() => {
  if (!state.pdfDoc) showDriveLibraryView({ refresh: true });
});

// Additive UI chrome (More menu, ink label, Doc Ops rail, sidebar DnD)
syncEraserCursor();
if (toolPrefs.tool !== state.tool) setCurrentTool(toolPrefs.tool, { quiet: true });
updateInkToolChrome(state.tool);
syncSelectionChrome();
for (const [input, source, kind] of [
  [colorInput, "main", "color"],
  [sizeInput, "main", "size"],
  [colorMoreInput, "more", "color"],
  [sizeMoreInput, "more", "size"],
]) {
  for (const type of ["input", "change"]) {
    input?.addEventListener(type, () => {
      syncLinkedInkControls(source);
      applyToolbarStyleToSelection(kind, { refocus: type === "change" && kind === "color" });
    });
  }
}
$("moreBtn")?.addEventListener("click", (e) => {
  e.stopPropagation();
  const menu = $("moreMenu");
  setMoreMenuOpen(!menu?.classList.contains("open"));
});
document.addEventListener("click", (e) => {
  const wrap = e.target.closest?.(".more-wrap");
  if (!wrap) setMoreMenuOpen(false);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    setMoreMenuOpen(false);
    setShapeMenuOpen(false);
    setToolsMenuOpen(false);
    setZoomMenuOpen(false);
  }
});
initToolbarItems();
applyToolbarPins();
initEditBar({ $ });
/** View menu: Note ink Off / Show / Draw, shown only while a note is being read. */
function inkMenuView() {
  const which = activeNote();
  const v = which ? noteSurfaces.view(which) : null;
  return v?.inkAvailable?.() ? v : null;
}
function syncInkMenuRows() {
  const v = inkMenuView();
  for (const row of document.querySelectorAll(".inkMenuRow")) {
    row.hidden = !v;
    row.setAttribute("aria-checked", String(Boolean(v) && v.getInkMode() === row.dataset.inkMode));
  }
}
for (const row of document.querySelectorAll(".inkMenuRow")) {
  row.addEventListener("click", () => inkMenuView()?.setInkMode(row.dataset.inkMode));
}
initTopBar({
  $,
  actions: {
    beforeOpen: () => {
      setToolsMenuOpen(false);
      setShapeMenuOpen(false);
      syncInkMenuRows();
    },
    find: () => {
      if (!openFindBar()) status("Open a PDF or note to search it.");
    },
    history: () => void openJournalHistory(),
  },
});
$("toolsMoreBtn")?.addEventListener("click", () => setToolsMenuOpen(Boolean($("toolsMenu")?.hidden)));
$("zoomMenuBtn")?.addEventListener("click", () => setZoomMenuOpen(Boolean($("zoomMenu")?.hidden)));
$("toolsMenu")?.addEventListener("click", (e) => {
  if (e.target.closest?.("#toolsMenuList > button")) setToolsMenuOpen(false);
});
$("zoomMenu")?.addEventListener("click", (e) => {
  const row = e.target.closest?.("[data-zoom-proxy]");
  if (!row) return;
  setZoomMenuOpen(false);
  $(row.dataset.zoomProxy)?.click();
});
$("toolsCustomizeBtn")?.addEventListener("click", () => setToolsCustomizing(true));
$("toolsCustomizeDoneBtn")?.addEventListener("click", () => setToolsMenuOpen(false));
$("toolsCustomizeResetBtn")?.addEventListener("click", () => {
  pinnedTools = new Set(DEFAULT_PINNED_TOOLS);
  savePinnedTools();
  renderToolsCustomizeList();
  applyToolbarPins();
});
document.addEventListener("pointerdown", (e) => {
  if (!$("toolsMenu")?.hidden && !e.target.closest?.("#toolsMenu, #toolsMoreBtn")) setToolsMenuOpen(false);
  if (!$("zoomMenu")?.hidden && !e.target.closest?.("#zoomMenu, #zoomMenuBtn")) setZoomMenuOpen(false);
});
try {
  const savedShape = localStorage.getItem(SHAPE_KIND_STORAGE_KEY);
  if (savedShape) setShapeKind(savedShape);
} catch {
  /* ignore */
}
$("shapeMenu")?.addEventListener("click", (e) => {
  const item = e.target.closest?.("[data-shape]");
  if (!item) return;
  setShapeKind(item.dataset.shape);
  if (state.tool !== "shape") setCurrentTool("shape");
  setShapeMenuOpen(false);
});
document.addEventListener("pointerdown", (e) => {
  if ($("shapeMenu")?.hidden) return;
  if (e.target.closest?.("#shapeMenu, #shapeToolBtn")) return;
  setShapeMenuOpen(false);
});
window.addEventListener("resize", () => {
  setShapeMenuOpen(false);
  setMoreMenuOpen(false);
  setToolsMenuOpen(false);
  setZoomMenuOpen(false);
});
$("toolbar")?.querySelector(".toolbar-left")?.addEventListener(
  "scroll",
  () => {
    setShapeMenuOpen(false);
    setToolsMenuOpen(false);
  },
  { passive: true },
);
$("moreMenu")?.addEventListener("click", (e) => {
  const row = e.target.closest?.(".menu-row, button.menu-row, label.menu-row");
  if (row) setTimeout(() => setMoreMenuOpen(false), 0);
});
document.querySelectorAll(".docOpsRailBtn").forEach((btn) => {
  btn.addEventListener("click", () => setDocOpsSection(btn.dataset.docopsSection || "reorder"));
});
$("docOpsInsertBlankCard")?.addEventListener("click", () => {
  $("docOpsBlankAfterBtn")?.click();
});
wireSidebarThumbReorder();
updateFileNameLabel();

// Read-only view for the browser test suites (copies, never live state).
window.__pdfEditorDebug = Object.freeze({
  annotations: () => cloneAnnotations(state.annotations),
  selectedId: () => state.selectedId,
  zoom: () => state.zoom,
  opening: () => docOpening,
  saveStatus: () => docSave.status,
  pageCount: () => state.pdfDoc?.numPages || 0,
  pageEditsIdle: () => pageEditsIdle(),
  pageStructurePending: () => pageStructurePending,
  pdfBytes: () => (state.pdfBytes ? new Uint8Array(state.pdfBytes).slice() : null),
  /** The bytes a save would write right now (annotations, deck, edited bookmarks). */
  fileBytes: () => buildCurrentFileBytes(),
  outline: () => (state.outline ? { items: cloneOutline(state.outline.items), dirty: state.outline.dirty } : null),
  pageTexts: () => state.pageTextCache.map((t) => t.text || ""),
  rotation: () => state.rotation,
  thumbBuild: () => ({ gen: thumbBuild.gen, error: thumbBuild.lastError || "", cached: thumbBitmapCache.size, cacheHits: thumbBuild.cacheHits, cacheLimit: THUMB_CACHE_LIMIT }),
  homeCounters: () => homeBrowser?.counters?.() || null,
  homeFileInfo: () => {
    const loc = currentHomeLocation();
    return loc ? homeBrowser?.fileInfo(loc.root.id, loc.rel) || null : null;
  },
  homeRescan: async () => {
    const loc = currentHomeLocation();
    if (loc) await homeBrowser?.rescanRoot(loc.root.id);
    return Boolean(loc);
  },
  studyAdd: async (questions) => {
    const ids = await studyPanel.addGenerated({ questions, order: 1 }, null);
    await studyStore.flush();
    return ids;
  },
  studyQuestions: () => (studyStore.deck?.questions || []).map((q) => ({ id: q.id, type: q.type, prompt: q.prompt })),
  officeEditor: () => fileViewer.editor(),
  openSideNote: (notePath) => noteSurfaces.openSide(notePath),
  openNoteText: (text, name) => noteSurfaces.openDocText(text, name),
  studyQuizState: () => studyPanel.quizState(),
  noteView: (which) => noteSurfaces.view(which),
  showHome: () => showDriveLibraryView({ refresh: false }),
  /** Desktop only: open a PDF by path the way a double-click does (used by the perf bench). */
  openPath: (pdfPath) => openPdfPathAt(pdfPath),
  visiblePage: () => Number(getVisiblePage()) || 0,
  docFile: () => ({ sourcePath: state.pdfSourcePath || "", name: state.pdfName || "", homeSource: state.homeSource ? { ...state.homeSource } : null, dirty: Boolean(state.dirty), sidePath: noteSurfaces.sidePath }),
});
window.__pdfEditorBooted = true;
setDebugStage("boot:complete");

