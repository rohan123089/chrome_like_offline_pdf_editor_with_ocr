const { contextBridge, ipcRenderer, webUtils, webFrame } = require("electron");

contextBridge.exposeInMainWorld("electronAPI", {
  platform: process.platform,
  writePdfAtomic(payload) {
    return ipcRenderer.invoke("write-pdf-atomic", payload);
  },
  savePdfAs(payload) {
    return ipcRenderer.invoke("save-pdf-as", payload);
  },
  statFile(filePath) {
    return ipcRenderer.invoke("stat-file", filePath);
  },
  getPathForFile(file) {
    try {
      return webUtils?.getPathForFile ? webUtils.getPathForFile(file) || "" : "";
    } catch {
      return "";
    }
  },
  onOpenPdfPath(callback) {
    const handler = (_event, filePath, opts) => callback(filePath, opts || {});
    ipcRenderer.on("open-pdf-path", handler);
    return () => ipcRenderer.removeListener("open-pdf-path", handler);
  },
  onConfirmCloseIfDirty(callback) {
    const handler = (_event, askId) => callback(askId);
    ipcRenderer.on("confirm-close-if-dirty", handler);
    return () => ipcRenderer.removeListener("confirm-close-if-dirty", handler);
  },
  /** true = close, false = stay, "saving" = still writing (main extends its timeout), "asking" = dialog open. */
  answerConfirmClose(allow) {
    const value = allow === "saving" || allow === "asking" ? allow : Boolean(allow);
    return ipcRenderer.invoke("confirm-close-answer", value);
  },
  notifyReady() {
    return ipcRenderer.invoke("renderer-ready");
  },
  studyInNewWindow(paths, replace) {
    return ipcRenderer.invoke("study-in-new-window", { paths, replace: Boolean(replace) });
  },
  onOpenStudyNotes(callback) {
    const handler = (_event, paths, replace) => callback(paths, Boolean(replace));
    ipcRenderer.on("open-study-notes", handler);
    return () => ipcRenderer.removeListener("open-study-notes", handler);
  },
  openFileInNewWindow(filePath) {
    return ipcRenderer.invoke("open-file-in-new-window", filePath);
  },
  newEditorWindow() {
    return ipcRenderer.invoke("new-editor-window");
  },
  onNewTab(callback) {
    const handler = () => callback();
    ipcRenderer.on("chrome-new-tab", handler);
    return () => ipcRenderer.removeListener("chrome-new-tab", handler);
  },
  readPdfFile(filePath) {
    return ipcRenderer.invoke("read-pdf-file", filePath);
  },
  pickPdfFile() {
    return ipcRenderer.invoke("pick-pdf-file");
  },
  savePdfFile(payload) {
    return ipcRenderer.invoke("save-pdf-file", payload);
  },
  writePdfFile(payload) {
    return ipcRenderer.invoke("write-pdf-file", payload);
  },
  /** P5 F3: Office/spreadsheet bytes — save-as-copy by default (`replace: true` overwrites). */
  saveOfficeBinary(payload) {
    return ipcRenderer.invoke("save-office-binary", payload);
  },
  /** Settings > Updates (electron/appUpdate.cjs). */
  kulaUpdateCheck: () => ipcRenderer.invoke("kula-update-check"),
  kulaUpdateApply: () => ipcRenderer.invoke("kula-update-apply"),
  /** { mtimeMs, readOnly } of an Office file, read when an editor opens it. */
  officeRead(filePath) {
    return ipcRenderer.invoke("office-read", { filePath });
  },
  officeInfo(filePath) {
    return ipcRenderer.invoke("office-info", { filePath });
  },
  officeCopyPath(filePath) {
    return ipcRenderer.invoke("office-copy-path", { filePath });
  },
  pickFolder() {
    return ipcRenderer.invoke("pick-folder");
  },
  scanDocFolder(rootPath) {
    return ipcRenderer.invoke("scan-doc-folder", rootPath);
  },
  listSiblingDocs(filePath) {
    return ipcRenderer.invoke("list-sibling-docs", filePath);
  },
  watchFolder(rootPath) {
    return ipcRenderer.invoke("watch-folder", rootPath);
  },
  unwatchFolder(rootPath) {
    return ipcRenderer.invoke("unwatch-folder", rootPath);
  },
  onFolderChanged(callback) {
    const handler = (_event, rootPath, detail) => callback(rootPath, detail || null);
    ipcRenderer.on("folder-changed", handler);
    return () => ipcRenderer.removeListener("folder-changed", handler);
  },
  showInFolder(filePath) {
    return ipcRenderer.invoke("show-in-folder", filePath);
  },
  openTerminalHere(folderPath) {
    return ipcRenderer.invoke("open-terminal-here", folderPath);
  },
  readTextFile(filePath, maxBytes) {
    return ipcRenderer.invoke("read-text-file", { filePath, maxBytes });
  },
  writeTextFile(filePath, text, expectMtime, opts = {}) {
    return ipcRenderer.invoke("write-text-file", {
      filePath,
      text,
      expectMtime,
      reason: opts?.reason,
      client: opts?.client,
      tool: opts?.tool,
    });
  },
  /** Register a folder for kulafolder:// HTML apps; returns { token, baseUrl, root }. */
  registerFolderApp(folderPath) {
    return ipcRenderer.invoke("folder-app-register", { folderPath });
  },
  releaseFolderApp(token) {
    return ipcRenderer.invoke("folder-app-release", { token });
  },
  folderAppBridge(token, op, args) {
    return ipcRenderer.invoke("folder-app-bridge", { token, op, args });
  },
  practiceProgressForNote(notePath) {
    return ipcRenderer.invoke("practice-progress-for-note", notePath);
  },
  practiceProgressSeed(notePath, items) {
    return ipcRenderer.invoke("practice-progress-seed", notePath, items);
  },
  practiceAttempt(payload) {
    return ipcRenderer.invoke("practice-attempt", payload);
  },
  openInObsidian(filePath) {
    return ipcRenderer.invoke("open-in-obsidian", filePath);
  },
  openPathDefault(filePath) {
    return ipcRenderer.invoke("open-path-default", filePath);
  },
  openExternalUrl(url) {
    return ipcRenderer.invoke("open-external-url", url);
  },
  studyNoteRead(pdfPath) {
    return ipcRenderer.invoke("study-note-read", { pdfPath });
  },
  studyNoteWrite(pdfPath, text, expectMtime) {
    return ipcRenderer.invoke("study-note-write", { pdfPath, text, expectMtime });
  },
  vaultInfo(pdfPath) {
    return ipcRenderer.invoke("vault-info", { pdfPath });
  },
  vaultNotes(pdfPath) {
    return ipcRenderer.invoke("vault-notes", { pdfPath });
  },
  atlasVaultNotes(pdfPath) {
    return ipcRenderer.invoke("atlas-vault-notes", { pdfPath });
  },
  readNoteImage(notePath, src) {
    return ipcRenderer.invoke("read-note-image", { notePath, src });
  },
  readNoteMedia(notePath, src) {
    return ipcRenderer.invoke("read-note-media", { notePath, src });
  },
  openNoteWindow(path, subpath = "") {
    return ipcRenderer.invoke("open-note-window", { path, subpath });
  },
  /** Pop-out note window: the user is closing it; answer with answerNoteWindowClose. */
  onNoteWindowCloseRequest(callback) {
    const handler = () => callback();
    ipcRenderer.on("note-window-close-request", handler);
    ipcRenderer.invoke("note-window-ready").catch(() => {});
    return () => ipcRenderer.removeListener("note-window-close-request", handler);
  },
  /** true = close, false = stay, "saving" = still writing, "asking" = dialog open. */
  answerNoteWindowClose(allow) {
    const value = allow === "saving" || allow === "asking" ? allow : Boolean(allow);
    return ipcRenderer.invoke("note-window-close-answer", value);
  },
  resolveNoteLink(fromPath, target) {
    return ipcRenderer.invoke("resolve-note-link", { fromPath, target });
  },
  noteStat(filePath) {
    return ipcRenderer.invoke("note-stat", filePath);
  },
  openPdfInMain(path, page = 0) {
    return ipcRenderer.invoke("open-pdf-in-main", { path, page });
  },
  writeBesidePdf(payload) {
    return ipcRenderer.invoke("write-beside-pdf", payload);
  },
  clipboardWriteImage(buffer) {
    return ipcRenderer.invoke("clipboard-write-image", buffer);
  },
  clipboardWatchStart(payload) {
    return ipcRenderer.invoke("clipboard-watch-start", payload || {});
  },
  clipboardWatchStop() {
    return ipcRenderer.invoke("clipboard-watch-stop");
  },
  clipboardSetVault(payload) {
    return ipcRenderer.invoke("clipboard-set-vault", payload || {});
  },
  clipboardSuppress(ms) {
    return ipcRenderer.invoke("clipboard-suppress", ms);
  },
  clipboardReadText() {
    return ipcRenderer.invoke("clipboard-read-text");
  },
  clipboardWriteText(text) {
    return ipcRenderer.invoke("clipboard-write-text", text);
  },
  clipboardWriteImageB64(b64) {
    return ipcRenderer.invoke("clipboard-write-image-b64", b64);
  },
  ensureClipboardBacking(payload) {
    return ipcRenderer.invoke("ensure-clipboard-backing", payload || {});
  },
  clipboardWriteBlob(payload) {
    return ipcRenderer.invoke("clipboard-write-blob", payload || {});
  },
  clipboardReadBlob(payload) {
    return ipcRenderer.invoke("clipboard-read-blob", payload || {});
  },
  clipsyncState() {
    return ipcRenderer.invoke("clipsync-state");
  },
  clipsyncSet(patch) {
    return ipcRenderer.invoke("clipsync-set", patch || {});
  },
  clipsyncReconnect() {
    return ipcRenderer.invoke("clipsync-reconnect");
  },
  clipsyncRemove(id) {
    return ipcRenderer.invoke("clipsync-remove", { id });
  },
  clipsyncKeep(id, kept) {
    return ipcRenderer.invoke("clipsync-keep", { id, kept });
  },
  clipsyncCopy(id) {
    return ipcRenderer.invoke("clipsync-copy", { id });
  },
  onClipsyncChanged(handler) {
    const fn = (_e, payload) => handler?.(payload);
    ipcRenderer.on("clipsync-changed", fn);
    return () => ipcRenderer.removeListener("clipsync-changed", fn);
  },
  onClipboardChanged(handler) {
    const fn = (_e, payload) => handler?.(payload);
    ipcRenderer.on("clipboard-changed", fn);
    return () => ipcRenderer.removeListener("clipboard-changed", fn);
  },
  /** Stage a PNG snip for AI (temp file + index). payload: { buffer, name?, page?, pdfName?, pdfPath? }. */
  snipStage(payload) {
    return ipcRenderer.invoke("snip-stage", payload || {});
  },
  snipList(limit = 20) {
    return ipcRenderer.invoke("snip-list", { limit });
  },
  snipLatest() {
    return ipcRenderer.invoke("snip-latest");
  },
  writeNewFileInFolder(rootPath, rel, buffer) {
    return ipcRenderer.invoke("write-new-file-in-folder", { rootPath, rel, buffer });
  },
  /** Home: move items of a pinned folder; onConflict "ask" reports taken names, "rename" numbers them. */
  homeMoveEntries(payload) {
    return ipcRenderer.invoke("home-move-entries", payload);
  },
  /** Inbox triage: journaled move / quarantine (makes the destination folder). Resolves { results, batchId }. */
  inboxMoveEntries(payload) {
    return ipcRenderer.invoke("inbox-move-entries", payload);
  },
  /** Inbox: save one link-preview picture under Inbox/_attachments/<id>/. */
  inboxSaveAttachment(payload) {
    return ipcRenderer.invoke("inbox-save-attachment", payload);
  },
  /** Inbox: fetch one public web page or picture (main process; see electron/linkFetch.cjs). */
  linkFetch(req) {
    return ipcRenderer.invoke("link-fetch", req);
  },
  /** Home: send items of a pinned folder to the Recycle Bin. */
  homeTrashEntries(payload) {
    return ipcRenderer.invoke("home-trash-entries", payload);
  },
  homeRenameEntry(payload) {
    return ipcRenderer.invoke("home-rename-entry", payload);
  },
  homeDuplicateEntry(payload) {
    return ipcRenderer.invoke("home-duplicate-entry", payload);
  },
  /** After a rename: count (apply false) or rewrite (apply true) links to the old name. */
  /** Broken [[links]] in the pinned folders, with suggestions; fix one, or every link to a target. */
  vaultBrokenLinks(payload) {
    return ipcRenderer.invoke("vault-broken-links", payload);
  },
  vaultFixBrokenLink(payload) {
    return ipcRenderer.invoke("vault-fix-broken-link", payload);
  },
  /** Notes in the pinned folders that link to a note or PDF: { notes: [{ note, links: [{ line, context, page }] }], total }. */
  vaultBacklinks(payload) {
    return ipcRenderer.invoke("vault-backlinks", payload);
  },
  /** What a note links to: { links: [{ path, name, line, page }] }. */
  vaultOutlinks(payload) {
    return ipcRenderer.invoke("vault-outlinks", payload);
  },
  vaultFixAllBrokenLinks(payload) {
    return ipcRenderer.invoke("vault-fix-all-broken-links", payload);
  },
  /** A note's printable HTML → PDF bytes ({ ok, bytes } | { ok: false, error }). */
  notePrintPdf(payload) {
    return ipcRenderer.invoke("note-print-pdf", payload);
  },
  /** Save exported bytes (docx / md / txt / html) through a Save dialog: { ok, path|null } . */
  saveExportFile(payload) {
    return ipcRenderer.invoke("save-export-file", payload);
  },
  /** A note's printable HTML → the system print dialog. */
  notePrint(payload) {
    return ipcRenderer.invoke("note-print", payload);
  },
  /** Moves / renames (folders too, or seen outside Kula): count or rewrite links to the old places. */
  homeRelinkMoves(payload) {
    return ipcRenderer.invoke("home-relink-moves", payload);
  },
  homeRelinkAfterRename(payload) {
    return ipcRenderer.invoke("home-relink-after-rename", payload);
  },
  homeMakeFolder(payload) {
    return ipcRenderer.invoke("home-make-folder", payload);
  },
  homeEntryInfo(payload) {
    return ipcRenderer.invoke("home-entry-info", payload);
  },
  /** Note bundle export: collect and hash → { planId, counts, totalBytes, notes, skipped, … }. */
  bundlePreview(notePath, depth, includeFiles = true) {
    return ipcRenderer.invoke("bundle-preview", { notePath, depth, includeFiles });
  },
  /** Asks where to save, then zips the previewed plan with the rendered pages; null when cancelled. */
  bundleWrite(planId, pages, indexHtml) {
    return ipcRenderer.invoke("bundle-write", { planId, pages, indexHtml });
  },
  bundleCancel(planId) {
    return ipcRenderer.invoke("bundle-cancel", planId);
  },
  /** source "zip" | "folder": asks for the bundle (and, the first time, where imports go). */
  bundleImport(source) {
    return ipcRenderer.invoke("bundle-import", { source });
  },
  /** Nook USB: copy a .md / .epub as a simplified Library item under My Files/Kula. */
  nookSendNote(notePath, forcePick = false) {
    return ipcRenderer.invoke("nook-send-note", { notePath, forcePick });
  },
  nookSendFile(filePath, { forcePick = false, queueIfOffline = true } = {}) {
    return ipcRenderer.invoke("nook-send-file", { filePath, forcePick, queueIfOffline });
  },
  /** Send the notes from a linked-files preview plan as one Nook Library item. */
  nookSendFromPlan(planId, { forcePick = false } = {}) {
    return ipcRenderer.invoke("nook-send-from-plan", { planId, forcePick });
  },
  nookSendFromPaths({ rootPath, notePaths, forcePick = false } = {}) {
    return ipcRenderer.invoke("nook-send-from-paths", { rootPath, notePaths, forcePick });
  },
  /** Remove a Library item from the Nook shelf (mirror / USB / ADB). Never deletes vault notes. */
  nookRemoveItem(itemId, { kulaRoot } = {}) {
    return ipcRenderer.invoke("nook-remove-item", { itemId, kulaRoot });
  },
  /** Open a file dialog and send .md / .epub to the Nook (no vault browsing). */
  nookPickAndSend({ queueIfOffline = true } = {}) {
    return ipcRenderer.invoke("nook-pick-and-send", { queueIfOffline });
  },
  nookInspectEpub(filePath) {
    return ipcRenderer.invoke("nook-inspect-epub", { filePath });
  },
  nookGetSettings() {
    return ipcRenderer.invoke("nook-get-settings");
  },
  nookSetSettings(patch) {
    return ipcRenderer.invoke("nook-set-settings", patch || {});
  },
  nookPickLibrary() {
    return ipcRenderer.invoke("nook-pick-library");
  },
  nookListLibrary(kulaRoot) {
    return ipcRenderer.invoke("nook-list-library", { kulaRoot });
  },
  nookSetSleepPicture(imagePath, kulaRoot) {
    return ipcRenderer.invoke("nook-set-sleep-picture", { imagePath, kulaRoot });
  },
  nookSetSleepInfo(fields, kulaRoot) {
    return ipcRenderer.invoke("nook-set-sleep-info", { fields, kulaRoot });
  },
  nookOpenLibraryFolder() {
    return ipcRenderer.invoke("nook-open-library-folder");
  },
  nookConnected() {
    return ipcRenderer.invoke("nook-connected");
  },
  nookLanStatus() {
    return ipcRenderer.invoke("nook-lan-status");
  },
  nookDeliveryStatus() {
    return ipcRenderer.invoke("nook-delivery-status");
  },
  nookDeliveryFix() {
    return ipcRenderer.invoke("nook-delivery-fix");
  },
  nookLanStart() {
    return ipcRenderer.invoke("nook-lan-start");
  },
  nookLanStop() {
    return ipcRenderer.invoke("nook-lan-stop");
  },
  nookLanNewCode() {
    return ipcRenderer.invoke("nook-lan-new-code");
  },
  nookOpenMirrorFolder() {
    return ipcRenderer.invoke("nook-open-mirror-folder");
  },
  tabletSendFile(filePath, { forcePick = false, queueIfOffline = true } = {}) {
    return ipcRenderer.invoke("tablet-send-file", { filePath, forcePick, queueIfOffline });
  },
  tabletPickFolder() {
    return ipcRenderer.invoke("tablet-pick-folder");
  },
  tabletConnected() {
    return ipcRenderer.invoke("tablet-connected");
  },
  deviceSendQueueList() {
    return ipcRenderer.invoke("device-send-queue-list");
  },
  deviceSendQueueCancel(id) {
    return ipcRenderer.invoke("device-send-queue-cancel", { id });
  },
  deviceSendQueueFlush() {
    return ipcRenderer.invoke("device-send-queue-flush");
  },
  nookSyncLog() {
    return ipcRenderer.invoke("nook-sync-log");
  },
  /** Fires {type:"connected"|"result", text, kind?, at} when a Nook is plugged in / a USB pass finishes. */
  onNookConnectEvent(callback) {
    const handler = (_event, payload) => callback?.(payload);
    ipcRenderer.on("nook-connect-event", handler);
    return () => ipcRenderer.removeListener("nook-connect-event", handler);
  },
  onDeviceSendQueue(callback) {
    const handler = (_event, payload) => callback?.(payload);
    ipcRenderer.on("device-send-queue", handler);
    return () => ipcRenderer.removeListener("device-send-queue", handler);
  },
  /** Local share workspaces (W1): list / create / add copies / keep fileIds on move. */
  workspaceList() {
    return ipcRenderer.invoke("workspace-list");
  },
  workspaceCreate(payload) {
    return ipcRenderer.invoke("workspace-create", payload || {});
  },
  workspaceAddFile(payload) {
    return ipcRenderer.invoke("workspace-add-file", payload || {});
  },
  workspaceAddWithLinks(payload) {
    return ipcRenderer.invoke("workspace-add-with-links", payload || {});
  },
  workspaceApplyMoves(payload) {
    return ipcRenderer.invoke("workspace-apply-moves", payload || {});
  },
  workspaceRemovePaths(payload) {
    return ipcRenderer.invoke("workspace-remove-paths", payload || {});
  },
  workspaceAdoptFiles(payload) {
    return ipcRenderer.invoke("workspace-adopt-files", payload || {});
  },
  workspaceMeta(payload) {
    return ipcRenderer.invoke("workspace-meta", payload || {});
  },
  workspaceDefaultParent() {
    return ipcRenderer.invoke("workspace-default-parent");
  },
  /** Sync Kit W2: share workspace → invite; join invite → local workspace download. */
  syncKitShare(payload) {
    return ipcRenderer.invoke("sync-kit-share", payload || {});
  },
  syncKitJoin(payload) {
    return ipcRenderer.invoke("sync-kit-join", payload || {});
  },
  syncKitDecode(payload) {
    return ipcRenderer.invoke("sync-kit-decode", payload || {});
  },
  syncKitSettingsGet() {
    return ipcRenderer.invoke("sync-kit-settings-get");
  },
  syncKitSettingsSet(patch) {
    return ipcRenderer.invoke("sync-kit-settings-set", patch || {});
  },
  syncKitRelayEnsure() {
    return ipcRenderer.invoke("sync-kit-relay-ensure");
  },
  syncKitCollabSession(payload) {
    return ipcRenderer.invoke("sync-kit-collab-session", payload || {});
  },
  syncKitYdocSave(payload) {
    return ipcRenderer.invoke("sync-kit-ydoc-save", payload || {});
  },
  syncKitLiveLock(payload) {
    return ipcRenderer.invoke("sync-kit-live-lock", payload || {});
  },
  syncKitLiveLocked(relPath) {
    return ipcRenderer.invoke("sync-kit-live-locked", { relPath });
  },
  syncKitLiveLocks() {
    return ipcRenderer.invoke("sync-kit-live-locks");
  },
  syncKitQuarantineLiveConflicts(absPath) {
    return ipcRenderer.invoke("sync-kit-quarantine-live-conflicts", { absPath });
  },
  syncKitLivePairingPayload() {
    return ipcRenderer.invoke("sync-kit-live-pairing-payload");
  },
  syncKitLivePairingAccept(payload) {
    return ipcRenderer.invoke("sync-kit-live-pairing-accept", { payload });
  },
  syncKitExportPack(payload) {
    return ipcRenderer.invoke("sync-kit-export-pack", payload || {});
  },
  syncKitImportPack(payload) {
    return ipcRenderer.invoke("sync-kit-import-pack", payload || {});
  },
  syncKitRelayProbe() {
    return ipcRenderer.invoke("sync-kit-relay-probe");
  },
  syncKitCanDeployCloudflare() {
    return ipcRenderer.invoke("sync-kit-can-deploy-cloudflare");
  },
  syncKitDeployCloudflare(payload) {
    return ipcRenderer.invoke("sync-kit-deploy-cloudflare", payload || {});
  },
  todoScan() {
    return ipcRenderer.invoke("todo-scan");
  },
  todoEdit(payload) {
    return ipcRenderer.invoke("todo-edit", payload || {});
  },
  todoListsLoad() {
    return ipcRenderer.invoke("todo-lists-load");
  },
  todoListsSave(payload) {
    return ipcRenderer.invoke("todo-lists-save", payload || {});
  },
  todoStarsLoad() {
    return ipcRenderer.invoke("todo-stars-load");
  },
  todoStarsSave(payload) {
    return ipcRenderer.invoke("todo-stars-save", payload || {});
  },
  todoAdd(payload) {
    return ipcRenderer.invoke("todo-add", payload || {});
  },
  cloudVault: {
    status: () => ipcRenderer.invoke("cloud-vault-status"),
    folders: () => ipcRenderer.invoke("cloud-vault-folders"),
    setFolder: (p) => ipcRenderer.invoke("cloud-vault-set-folder", p || {}),
    setEnabled: (on) => ipcRenderer.invoke("cloud-vault-set-enabled", { on }),
    setup: (p) => ipcRenderer.invoke("cloud-vault-setup", p || {}),
    checkToken: (p) => ipcRenderer.invoke("cloud-vault-check-token", p || {}),
    accountStart: (p) => ipcRenderer.invoke("cloud-vault-account-start", p || {}),
    accountFinish: (p) => ipcRenderer.invoke("cloud-vault-account-finish", p || {}),
    accountPassword: () => ipcRenderer.invoke("cloud-vault-account-password"),
    accountCancel: () => ipcRenderer.invoke("cloud-vault-account-cancel"),
    sync: () => ipcRenderer.invoke("cloud-vault-sync"),
    cardsNow: () => ipcRenderer.invoke("cloud-vault-cards-now"),
    recovery: () => ipcRenderer.invoke("cloud-vault-recovery"),
    pairingPayload: () => ipcRenderer.invoke("cloud-vault-pairing-payload"),
    useRecovery: (p) => ipcRenderer.invoke("cloud-vault-use-recovery", p || {}),
    suggestions: () => ipcRenderer.invoke("cloud-vault-suggestions"),
    decide: (id, apply) => ipcRenderer.invoke("cloud-vault-decide", { id, apply }),
    fileState: (path) => ipcRenderer.invoke("cloud-vault-file-state", { path }),
    registerAntigravity: () => ipcRenderer.invoke("cloud-vault-register-antigravity"),
    onProgress(cb) { const h = (_e, v) => cb?.(v); ipcRenderer.on("cloud-vault-progress", h); return () => ipcRenderer.removeListener("cloud-vault-progress", h); },
    onSetupProgress(cb) { const h = (_e, v) => cb?.(v); ipcRenderer.on("cloud-vault-setup-progress", h); return () => ipcRenderer.removeListener("cloud-vault-setup-progress", h); },
  },
  onSyncKitDeployProgress(callback) {
    const handler = (_e, line) => callback?.(line);
    ipcRenderer.on("sync-kit-deploy-progress", handler);
    return () => ipcRenderer.removeListener("sync-kit-deploy-progress", handler);
  },
  onSyncKitOpenInvite(callback) {
    const handler = (_e, invite) => callback?.(invite);
    ipcRenderer.on("sync-kit-open-invite", handler);
    return () => ipcRenderer.removeListener("sync-kit-open-invite", handler);
  },
  onSyncKitOpenPack(callback) {
    const handler = (_e, packPath) => callback?.(packPath);
    ipcRenderer.on("sync-kit-open-pack", handler);
    return () => ipcRenderer.removeListener("sync-kit-open-pack", handler);
  },

  registerAsDefaultPdf() {
    return ipcRenderer.invoke("register-as-default-pdf");
  },
  openDefaultAppsSettings() {
    return ipcRenderer.invoke("open-default-apps-settings");
  },
  startGoogleOAuth(payload) {
    return ipcRenderer.invoke("start-google-oauth", payload);
  },
  /** Online accounts (Google Drive, Claude): one door, see electron/onlineHost.cjs. */
  online(action, args) {
    return ipcRenderer.invoke("online", { ...args, action });
  },
  onOnline(callback) {
    const names = { "online-accounts": "accounts", "online-file": "file", "online-claude": "claude", "online-claude-google": "claudeGoogle" };
    const offs = Object.entries(names).map(([channel, name]) => {
      const handler = (_e, payload) => callback(name, payload);
      ipcRenderer.on(channel, handler);
      return () => ipcRenderer.removeListener(channel, handler);
    });
    return () => offs.forEach((off) => off());
  },
  clearGoogleOAuth(payload) {
    return ipcRenderer.invoke("clear-google-oauth", payload);
  },
  preferPdfiumViewer() {
    // Opt-in hint for renderer; app also auto-enables when electronAPI exists.
    return true;
  },
  aiHttp(payload) {
    return ipcRenderer.invoke("ai-http", payload);
  },
  async aiStream(payload, onChunk) {
    const requestId = String(payload?.requestId || "");
    const handler = (_event, msg) => {
      if (msg?.requestId === requestId && msg.type === "chunk") onChunk(msg.text);
    };
    ipcRenderer.on("ai-stream-event", handler);
    try {
      return await ipcRenderer.invoke("ai-stream-start", payload);
    } finally {
      ipcRenderer.removeListener("ai-stream-event", handler);
    }
  },
  aiStreamAbort(requestId) {
    return ipcRenderer.invoke("ai-stream-abort", requestId);
  },
  aiClaudeDetect() {
    return ipcRenderer.invoke("ai-claude-detect");
  },
  async aiClaudeRun(payload, onDelta) {
    const requestId = String(payload?.requestId || "");
    const handler = (_event, msg) => {
      if (msg?.requestId === requestId && msg.type === "delta") onDelta?.(msg.text);
    };
    ipcRenderer.on("ai-claude-event", handler);
    try {
      return await ipcRenderer.invoke("ai-claude-run", payload);
    } finally {
      ipcRenderer.removeListener("ai-claude-event", handler);
    }
  },
  aiClaudeCancel(requestId) {
    return ipcRenderer.invoke("ai-claude-cancel", requestId);
  },
  ollamaEnsureRunning() {
    return ipcRenderer.invoke("ollama-ensure-running");
  },
  ollamaInstalled() {
    return ipcRenderer.invoke("ollama-installed");
  },
  aiKeySet(provider, key) {
    return ipcRenderer.invoke("ai-key-set", { provider, key });
  },
  aiKeyStatus() {
    return ipcRenderer.invoke("ai-key-status");
  },
  aiKeyClear(provider) {
    return ipcRenderer.invoke("ai-key-clear", provider);
  },
  aiSystemInfo() {
    return ipcRenderer.invoke("ai-system-info");
  },
  aiModelStatus(payload) {
    return ipcRenderer.invoke("ai-model-status", payload);
  },
  async aiModelDownload(payload, onProgress) {
    const requestId = String(payload?.requestId || "");
    const handler = (_event, msg) => {
      if (msg?.requestId === requestId) onProgress?.({ loaded: msg.loaded, total: msg.total, file: msg.file });
    };
    ipcRenderer.on("ai-model-event", handler);
    try {
      return await ipcRenderer.invoke("ai-model-download", payload);
    } finally {
      ipcRenderer.removeListener("ai-model-event", handler);
    }
  },
  aiModelCancel(requestId) {
    return ipcRenderer.invoke("ai-model-cancel", requestId);
  },
  aiModelDelete(payload) {
    return ipcRenderer.invoke("ai-model-delete", payload);
  },
  aiBuiltinPost(msg) {
    return ipcRenderer.invoke("ai-builtin-post", msg);
  },
  aiBuiltinDispose() {
    return ipcRenderer.invoke("ai-builtin-dispose");
  },
  onAiBuiltinMessage(cb) {
    const handler = (_event, msg) => cb(msg);
    ipcRenderer.on("ai-builtin-msg", handler);
    return () => ipcRenderer.removeListener("ai-builtin-msg", handler);
  },
  syncEngineEnsure() {
    return ipcRenderer.invoke("sync-engine-ensure");
  },
  syncEngineStatus() {
    return ipcRenderer.invoke("sync-engine-status");
  },
  syncEngineStop() {
    return ipcRenderer.invoke("sync-engine-stop");
  },
  syncApi(payload) {
    return ipcRenderer.invoke("sync-api", payload);
  },
  syncLoginGet() {
    return ipcRenderer.invoke("sync-login-get");
  },
  syncLoginSet(enabled) {
    return ipcRenderer.invoke("sync-login-set", enabled);
  },
  syncDefaultPaths() {
    return ipcRenderer.invoke("sync-default-paths");
  },
  devicesList() {
    return ipcRenderer.invoke("devices-list");
  },
  conflictsList() {
    return ipcRenderer.invoke("conflicts-list");
  },
  syncPrepareFolder(dir) {
    return ipcRenderer.invoke("sync-prepare-folder", dir);
  },
  syncTopFolders(root) {
    return ipcRenderer.invoke("sync-top-folders", root);
  },
  whisperStatus() {
    return ipcRenderer.invoke("whisper-status");
  },
  whisperStart(payload) {
    return ipcRenderer.invoke("whisper-start", payload);
  },
  whisperStop() {
    return ipcRenderer.invoke("whisper-stop");
  },
  /** pcm: 16 kHz mono Int16 samples (as a Uint8Array view); resolves { ok, segments } or { ok: false, error }. */
  whisperTranscribeChunk(payload) {
    return ipcRenderer.invoke("whisper-transcribe-chunk", payload);
  },
  whisperDraft(payload) {
    return ipcRenderer.invoke("whisper-draft", payload);
  },
  whisperModels() {
    return ipcRenderer.invoke("whisper-models");
  },
  async whisperModelDownload(payload, onProgress) {
    const requestId = String(payload?.requestId || "");
    const handler = (_event, msg) => {
      if (msg?.requestId === requestId) onProgress?.({ loaded: msg.loaded, total: msg.total });
    };
    ipcRenderer.on("whisper-model-event", handler);
    try {
      return await ipcRenderer.invoke("whisper-model-download", payload);
    } finally {
      ipcRenderer.removeListener("whisper-model-event", handler);
    }
  },
  whisperModelCancel(requestId) {
    return ipcRenderer.invoke("whisper-model-cancel", requestId);
  },
  whisperModelDelete(id) {
    return ipcRenderer.invoke("whisper-model-delete", { id });
  },
  /** { nvidia, card, installed, enabled, active, device, reason, downloadSize } */
  whisperGpuStatus() {
    return ipcRenderer.invoke("whisper-gpu-status");
  },
  /** onProgress({ phase: "download" | "extract" | "warm", loaded, total }) */
  async whisperGpuInstall(payload, onProgress) {
    const requestId = String(payload?.requestId || "");
    const handler = (_event, msg) => {
      if (msg?.requestId === requestId) onProgress?.({ phase: msg.phase, loaded: msg.loaded, total: msg.total });
    };
    ipcRenderer.on("whisper-gpu-event", handler);
    try {
      return await ipcRenderer.invoke("whisper-gpu-install", payload);
    } finally {
      ipcRenderer.removeListener("whisper-gpu-event", handler);
    }
  },
  whisperGpuCancel(requestId) {
    return ipcRenderer.invoke("whisper-gpu-cancel", requestId);
  },
  whisperGpuRemove() {
    return ipcRenderer.invoke("whisper-gpu-remove");
  },
  whisperGpuSet(enabled) {
    return ipcRenderer.invoke("whisper-gpu-set", { enabled });
  },
  /**
   * Whether the system spellchecker accepts each word (synchronous), or null when it has no
   * dictionary loaded (then it would accept everything).
   */
  knownWords(words) {
    try {
      if (!webFrame?.isWordMisspelled || !webFrame.isWordMisspelled("qzvxkjbwrt")) return null;
      return (Array.isArray(words) ? words : []).map((w) => !webFrame.isWordMisspelled(String(w)));
    } catch {
      return null;
    }
  },
  /** Up to five system-spellchecker suggestions for one word. */
  wordSuggestions(word) {
    try {
      if (!webFrame?.getWordSuggestions) return [];
      return webFrame.getWordSuggestions(String(word || "")).slice(0, 5);
    } catch {
      return [];
    }
  },
  recorderFolderGet() {
    return ipcRenderer.invoke("recorder-folder-get");
  },
  recorderFolderPick() {
    return ipcRenderer.invoke("recorder-folder-pick");
  },
  transcriptCreate(payload) {
    return ipcRenderer.invoke("transcript-create", payload);
  },
  transcriptAppend(id, text) {
    return ipcRenderer.invoke("transcript-append", { id, text });
  },
  transcriptWrite(id, text) {
    return ipcRenderer.invoke("transcript-write", { id, text });
  },
  transcriptDiscard(id) {
    return ipcRenderer.invoke("transcript-discard", { id });
  },
  transcriptsList(pdfPath, names = []) {
    return ipcRenderer.invoke("transcripts-list", { pdfPath, names });
  },
  recordingBegin(payload) {
    return ipcRenderer.invoke("recording-begin", payload);
  },
  recordingAppend(id, bytes) {
    return ipcRenderer.invoke("recording-append", { id, bytes });
  },
  recordingFinish(payload) {
    return ipcRenderer.invoke("recording-finish", payload);
  },
  /** 16 kHz PCM kept for the second pass and crash recovery: { transcriptId, meta, terms } -> { ok, id }. */
  recordingPcmBegin(payload) {
    return ipcRenderer.invoke("recording-pcm-begin", payload);
  },
  recordingPcmAppend(id, bytes) {
    return ipcRenderer.invoke("recording-pcm-append", { id, bytes });
  },
  /** { id, state?, meta?, timeline?, levels?, terms?, audioSec? } */
  recordingState(payload) {
    return ipcRenderer.invoke("recording-state", payload);
  },
  recordingPcmDiscard(id) {
    return ipcRenderer.invoke("recording-pcm-discard", { id });
  },
  recordingsPending() {
    return ipcRenderer.invoke("recordings-pending");
  },
  recordingRecover(id) {
    return ipcRenderer.invoke("recording-recover", { id });
  },
  /** Second pass over a recording's PCM; onProgress({ done, total }) in seconds of audio. */
  async transcribeJob(payload, onProgress) {
    const requestId = String(payload?.requestId || "");
    const handler = (_event, msg) => {
      if (msg?.requestId === requestId) onProgress?.({ done: msg.done, total: msg.total });
    };
    ipcRenderer.on("transcribe-job-event", handler);
    try {
      return await ipcRenderer.invoke("transcribe-job", payload);
    } finally {
      ipcRenderer.removeListener("transcribe-job-event", handler);
    }
  },
  transcribeJobCancel(requestId) {
    return ipcRenderer.invoke("transcribe-job-cancel", requestId);
  },
  /** Shared OCR cache (Organizer's hub) for a PDF the user opened → { sha, hit, pages, words } or null. */
  ocrCacheRead(filePath) {
    return ipcRenderer.invoke("ocr-cache-read", { filePath });
  },
  /** Same lookup by the SHA-256 of bytes the caller already read. */
  ocrCacheReadSha(sha) {
    return ipcRenderer.invoke("ocr-cache-read-sha", { sha });
  },
  /** Merge OCR pages into the cache for this file. Refuses password-protected PDFs. */
  ocrCacheWrite(payload) {
    return ipcRenderer.invoke("ocr-cache-write", payload);
  },
  /** Copy OCR onto a saved file, skipping burned or rotated pages. */
  ocrCacheCarry(payload) {
    return ipcRenderer.invoke("ocr-cache-carry", payload);
  },
  /** Ask Organizer to OCR these PDFs. Null when the hub isn't running. */
  ocrHubEnqueue(payload) {
    return ipcRenderer.invoke("ocr-hub-enqueue", payload);
  },
  /** Replace the editor's watched folders on the hub. */
  ocrHubRoots(payload) {
    return ipcRenderer.invoke("ocr-hub-roots", payload);
  },
  ocrHubStatus() {
    return ipcRenderer.invoke("ocr-hub-status");
  },
  /** Vault dictionary: folders picked in a dialog, scanned for note titles, aliases and terms. */
  vocabStatus() {
    return ipcRenderer.invoke("vocab-status");
  },
  /** { add: true } opens a folder picker; { remove: folder } drops one. Resolves with the new status. */
  vocabSetFolders(payload) {
    return ipcRenderer.invoke("vocab-set-folders", payload);
  },
  vocabSetWords(words) {
    return ipcRenderer.invoke("vocab-set-words", { words });
  },
  vocabRebuild() {
    return ipcRenderer.invoke("vocab-rebuild");
  },
  /** { titles: [{ title, aliases, path }], terms: [{ term, kind, count, path }], myWords } */
  vocabTerms() {
    return ipcRenderer.invoke("vocab-terms");
  },
  /** Note window → main window: { notePath } starts a recording anchored to that note, { stop: true } stops. */
  recorderRequest(payload) {
    return ipcRenderer.invoke("recorder-request", payload);
  },
  onRecorderRequest(callback) {
    const handler = (_event, msg) => callback(msg || {});
    ipcRenderer.on("recorder-request", handler);
    return () => ipcRenderer.removeListener("recorder-request", handler);
  },
  /** Main window: publish the recorder phase to note windows. */
  recorderPublishState(state) {
    return ipcRenderer.invoke("recorder-state", state);
  },
  recorderStateGet() {
    return ipcRenderer.invoke("recorder-state-get");
  },
  /** Ctrl+Shift+R (main swallows it so it can't force-reload the window). */
  onRecorderHotkey(callback) {
    const handler = () => callback();
    ipcRenderer.on("recorder-hotkey", handler);
    return () => ipcRenderer.removeListener("recorder-hotkey", handler);
  },
  onRecorderState(callback) {
    const handler = (_event, msg) => callback(msg || {});
    ipcRenderer.on("recorder-state", handler);
    return () => ipcRenderer.removeListener("recorder-state", handler);
  },
  /** Main window: ask the note window showing `notePath` to run `kind` ("insert-link" | "snapshot"); null when none has it. */
  recorderNoteCommand(payload) {
    return ipcRenderer.invoke("recorder-note-command", payload);
  },
  /** Note window: answer recorder note commands; `handler(msg)` returns undefined when the note isn't this window's. */
  onRecorderNoteCommand(handler) {
    const listener = async (_event, msg) => {
      let result;
      try {
        result = await handler(msg || {});
      } catch (error) {
        result = { ok: false, error: error?.message || String(error) };
      }
      ipcRenderer.invoke("recorder-note-reply", { reqId: msg?.reqId, handled: result !== undefined, result }).catch(() => {});
    };
    ipcRenderer.on("recorder-note-command", listener);
    return () => ipcRenderer.removeListener("recorder-note-command", listener);
  },
  /** Recolor the window's min/max/close buttons; resolves false when the window has native chrome. */
  /** Script-driven window drag: { type: "start" | "move" | "end" | "toggleMaximize", dx?, dy? }. */
  windowDrag(msg) {
    ipcRenderer.send("window-drag", msg);
  },
  /** Sample the open HTML app's top-edge color and recolor the window buttons to it: { color, symbolColor } | null. */
  sampleHtmlFrameColor() {
    return ipcRenderer.invoke("html-frame-color");
  },
  setTitleBarColors(colors) {
    return ipcRenderer.invoke("window-chrome-colors", colors);
  },
  /** S2 journal: changes, history, undoBatch, blob, health, lastAiBatch (electron/journalHost.cjs). */
  journal: require("./journalHost.cjs").preloadApi(ipcRenderer),
  keep: require("../js/keep/keepHost.cjs").preloadApi(ipcRenderer), // P3c Keep wall
  /** AI Access: `handler(method, params)` answers requests from the AI connector in main. */
  mcpHandle(handler) {
    mcpHandler = typeof handler === "function" ? handler : null;
  },
  mcpSettings() {
    return ipcRenderer.invoke("mcp-settings-get");
  },
  mcpSetSettings(patch) {
    return ipcRenderer.invoke("mcp-settings-set", patch);
  },
  mcpSetHomeRoots(roots) {
    return ipcRenderer.invoke("mcp-home-roots", roots);
  },
  mcpConnection(action, payload) {
    return ipcRenderer.invoke("mcp-connection", { action, ...(payload || {}) });
  },
  mcpActivity(id = "") {
    return ipcRenderer.invoke("mcp-activity", { id });
  },
  mcpTest(id) {
    return ipcRenderer.invoke("mcp-test", { id });
  },
  mcpSetup(id, target) {
    return ipcRenderer.invoke("mcp-setup", { id, target });
  },
  mcpCopy(text) {
    return ipcRenderer.invoke("mcp-copy", text);
  },
  mcpReach() {
    return ipcRenderer.invoke("mcp-reach");
  },
  mcpUndoNote(backupId) {
    return ipcRenderer.invoke("mcp-undo-note", backupId);
  },
  /** Human paste into a note: saves PNG bytes in the vault's attachment folder → { name, embed, path }. */
  writeNoteAttachment(notePath, stem, buffer) {
    return ipcRenderer.invoke("write-note-attachment", { notePath, stem, buffer });
  },
  onMcpEvent(callback) {
    const handler = (_event, msg) => callback(msg);
    ipcRenderer.on("mcp-event", handler);
    return () => ipcRenderer.removeListener("mcp-event", handler);
  },
  /** Agent engines (agentHost.cjs): detect what's installed/signed in. */
  agentDetect() {
    return ipcRenderer.invoke("agent-detect");
  },
  /** Start Ollama and load the model (Agent tab opened). onProgress gets { stage, text }. */
  async agentWarmOllama(model, onProgress, numCtx = 0) {
    const handler = (_event, msg) => onProgress?.(msg);
    ipcRenderer.on("agent-warm-progress", handler);
    try {
      return await ipcRenderer.invoke("agent-warm-ollama", { model: model || "", numCtx: Number(numCtx) || 0 });
    } finally {
      ipcRenderer.removeListener("agent-warm-progress", handler);
    }
  },
  /** Opens a terminal that runs `claude auth logout` + `claude auth login`. → { ok, message? | error? } */
  agentClaudeSignIn() {
    return ipcRenderer.invoke("agent-claude-signin");
  },
  agentReleaseOllama() {
    return ipcRenderer.invoke("agent-release-ollama");
  },
  /** { ok, folders, tools, hasBeginTask } or { ok: false, error }: can agents see the vault right now? */
  agentCheckVault() {
    return ipcRenderer.invoke("agent-check-vault");
  },
  agentEnsureOllama() {
    return ipcRenderer.invoke("agent-ensure-ollama");
  },
  /** target: "claude-cli" | "cursor-file" | "codex-cli" (also done automatically before an engine's first run). */
  agentRegister(target, force = false) {
    return ipcRenderer.invoke("agent-register", { target, force });
  },
  /**
   * Run one agent turn. payload: { engine: "ollama"|"claude"|"cursor"|"codex", prompt, model?, mode?: "read"|"edit",
   * history?, sessionId?, workspace?, requestId? }. `onEvent` gets { type: "delta"|"tool"|"tool-result"|"status"|"session", ... }.
   */
  async agentRun(payload, onEvent) {
    const requestId = String(payload?.requestId || `agent-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
    const handler = (_event, msg) => {
      if (msg?.requestId === requestId) onEvent?.(msg);
    };
    ipcRenderer.on("agent-event", handler);
    try {
      return await ipcRenderer.invoke("agent-run", { ...payload, requestId });
    } finally {
      ipcRenderer.removeListener("agent-event", handler);
    }
  },
  agentCancel(requestId) {
    return ipcRenderer.invoke("agent-cancel", requestId);
  },
  /** Apply a dryRun pending batch from the Agent tab Confirm button. */
  agentApplyBatch(payload) {
    return ipcRenderer.invoke("agent-apply-batch", payload || {});
  },
  /** Ensure / refresh the on-disk Agent session pack (task_id, open file, transcript file). */
  agentSessionEnsure(payload) {
    return ipcRenderer.invoke("agent-session-ensure", payload || {});
  },
  agentSessionAppend(payload) {
    return ipcRenderer.invoke("agent-session-append", payload || {});
  },
  agentSessionSearch(payload) {
    return ipcRenderer.invoke("agent-session-search", payload || {});
  },
  /** { absPath } → { ok, turns: [{ role, content }], cliSessionId } and the next message continues that conversation. */
  agentSessionResume(payload) {
    return ipcRenderer.invoke("agent-session-resume", payload || {});
  },
  agentSessionClear() {
    return ipcRenderer.invoke("agent-session-clear");
  },
  agentSessionStatus() {
    return ipcRenderer.invoke("agent-session-status");
  },
});

let mcpHandler = null;
ipcRenderer.on("mcp-invoke", async (_event, msg) => {
  const id = msg?.id;
  if (!mcpHandler) {
    ipcRenderer.send("mcp-reply", { id, ok: false, code: "no-handler", error: "This window doesn't answer AI requests." });
    return;
  }
  try {
    const result = await mcpHandler(String(msg.method || ""), msg.params || {});
    ipcRenderer.send("mcp-reply", { id, ok: true, result });
  } catch (error) {
    ipcRenderer.send("mcp-reply", { id, ok: false, code: error?.code || "", error: error?.message || String(error) });
  }
});
