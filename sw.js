/* Minimal app-shell service worker. Does not cache user PDFs. */
const CACHE_NAME = "pdf-editor-shell-v81";
const SHELL_URLS = [
  "./",
  "./chrome_like_offline_pdf_editor.html",
  "./tokens.css",
  "./homeBase.css",
  "./journal.css",
  "./theme.css",
  "./note.css",
  "./fonts.css",
  "./note.html",
  "./manifest.webmanifest",
  "./phone-draw.html",
  "./icons/favicon.ico",
  "./icons/favicon.png",
  "./icons/pdf-editor-icon.png",
  "./libs/pdf.min.js",
  "./libs/pdf.worker.min.js",
  "./libs/pdf-lib.min.js",
  "./libs/fontkit.umd.min.js",
  "./libs/fonts/NotoSans-Regular.ttf",
  "./libs/fonts/NotoSans-Bold.ttf",
  "./libs/fonts/NotoSans-Italic.ttf",
  "./libs/fonts/NotoSans-BoldItalic.ttf",
  "./libs/qrcode.min.js",
  "./libs/tesseract.min.js",
  "./libs/marked.esm.js",
  "./libs/purify.es.js",
  "./libs/mammoth.browser.js",
  "./libs/xlsx.full.min.js",
  "./libs/katex/katex.mjs",
  "./libs/katex/katex.min.css",
  "./libs/katex/fonts/KaTeX_Main-Regular.woff2",
  "./libs/katex/fonts/KaTeX_Main-Bold.woff2",
  "./libs/katex/fonts/KaTeX_Main-Italic.woff2",
  "./libs/katex/fonts/KaTeX_Math-Italic.woff2",
  "./libs/katex/fonts/KaTeX_AMS-Regular.woff2",
  "./libs/katex/fonts/KaTeX_Size1-Regular.woff2",
  "./libs/katex/fonts/KaTeX_Size2-Regular.woff2",
  "./libs/codemirror/codemirror.mjs",
  "./js/app.js",
  "./js/deviceProfile.js",
  "./js/capabilities.js",
  "./js/interactiveZoom.js",
  "./js/ocr.js",
  "./js/phoneCompanion.js",
  "./js/state.js",
  "./js/errors.js",
  "./js/validation.js",
  "./js/core/featureFlags.js",
  "./js/core/taskBus.js",
  "./js/core/runtimeConfig.js",
  "./js/core/googleDrive.js",
  "./js/core/accountSync.js",
  "./js/core/docOps.js",
  "./js/core/pagePlan.js",
  "./js/core/conversion.js",
  "./js/core/compare.js",
  "./js/core/security.js",
  "./js/core/ai.js",
  "./js/core/aiText.js",
  "./js/core/aiPrompts.js",
  "./js/core/aiRecommend.js",
  "./js/core/aiEngines/basic.js",
  "./js/core/aiEngines/transport.js",
  "./js/core/aiEngines/ollama.js",
  "./js/core/aiEngines/online.js",
  "./js/core/aiEngines/builtin.js",
  "./js/core/aiEngines/claude.js",
  "./js/core/fonts.js",
  "./js/core/writingComfort.js",
  "./js/core/focusMode.js",
  "./js/comfortUi.js",
  "./js/hotkeys.js",
  "./js/journal/journalModel.js",
  "./js/journal/historyPanel.js",
  "./js/printPanel.js",
  "./js/brokenLinksPanel.js",
  "./js/lookup/wordLookup.js",
  "./js/lookup/dictionary.js",
  "./js/settingsPage.js",
  "./js/home/renameDetect.js",
  "./js/workers/aiWorker.js",
  "./js/aiPanel.js",
  "./js/agent/agentPanel.js",
  "./js/agent/agentModel.js",
  "./js/agent/electronAgentHost.js",
  "./js/studyPanel.js",
  "./js/quizPanel.js",
  "./js/quizSourcePicker.js",
  "./js/referenceViewer.js",
  "./js/recorderPanel.js",
  "./js/core/audioCapture.js",
  "./js/core/pcmChunker.js",
  "./js/core/transcriptDoc.js",
  "./js/core/transcriptTidy.js",
  "./js/core/recorderAnchor.js",
  "./js/core/studyMap.js",
  "./js/core/linkFinder.js",
  "./js/core/sharedOcrCache.js",
  "./js/core/ocrWords.js",
  "./js/core/searchablePdf.js",
  "./js/core/secondPass.js",
  "./js/core/recorderRecovery.js",
  "./js/core/termFix.js",
  "./js/core/speakers.js",
  "./js/workers/pcmWorklet.js",
  "./js/noteView.js",
  "./js/notePlayer.js",
  "./js/noteWindow.js",
  "./js/noteSurfaces.js",
  "./js/editor/obsidianSyntax.js",
  "./js/editor/mdCommands.js",
  "./js/editor/noteSlash.js",
  "./js/editor/noteTypes.js",
  "./js/editor/wikilinkComplete.js",
  "./js/core/splitHeadingNote.js",
  "./js/editor/livePreview.js",
  "./js/editor/noteEditor.js",
  "./js/syncKit/yTextReplace.js",
  "./js/editor/proof.js",
  "./js/editor/spellRank.js",
  "./js/editor/proofEditor.js",
  "./js/find/findText.js",
  "./js/find/findBar.js",
  "./js/find/pdfFind.js",
  "./js/find/noteFind.js",
  "./js/snip.js",
  "./js/mcp/aiAccessPanel.js",
  "./js/mcp/editorTools.js",
  "./js/mcp/rendererInvoke.js",
  "./js/core/quoteRects.js",
  "./js/core/pageImages.js",
  "./js/toolPrefs.js",
  "./js/toolOptionsUi.js",
  "./js/core/boxResize.js",
  "./js/docTabs.js",
  "./js/docChromeNavPanel.js",
  "./js/core/docChromeNavModel.js",
  "./js/core/docChromeNavBrowse.js",
  "./js/core/docChromeNavRecents.js",
  "./js/core/docChromeNavChapters.js",
  "./js/core/docChromeNavDrag.js",
  "./js/core/docChromeNavCommands.js",
  "./js/core/binderNav.js",
  "./js/core/binderNavCommands.js",
  "./js/topBar.js",
  "./js/editBar.js",
  "./js/core/editBarLayout.js",
  "./js/core/printPdf.js",
  "./js/core/textMarkup.js",
  "./js/core/outlineTree.js",
  "./js/outlineEditor.js",
  "./js/splitView.js",
  "./js/splitSources.js",
  "./js/core/splitOpenState.js",
  "./js/core/folderNav.js",
  "./js/core/folderNavCommands.js",
  "./js/core/linkListNav.js",
  "./js/core/headingNav.js",
  "./js/core/paletteJump.js",
  "./js/core/navHistory.js",
  "./js/core/docxExport.js",
  "./js/core/docxImport.js",
  "./js/core/headingNavCommands.js",
  "./js/studyStore.js",
  "./js/core/studyDeck.js",
  "./js/core/questionSet.js",
  "./js/core/mdQuiz.js",
  "./js/core/quizSources.js",
  "./js/core/vaultLinks.js",
  "./js/core/obsidianMarkdown.js",
  "./js/core/printLayout.js",
  "./js/core/imageZoom.js",
  "./js/core/mdTableColumns.js",
  "./js/core/mermaidView.js",
  "./js/core/bundlePages.js",
  "./js/core/mdTidy.js",
  "./js/core/aiParagraphs.js",
  "./js/core/secureRedact.js",
  "./js/core/recentPdfs.js",
  "./js/core/annotPdf.js",
  "./js/core/saveEngine.js",
  "./js/core/saveController.js",
  "./js/core/rotation.js",
  "./js/core/textLayout.js",
  "./js/core/docIdentity.js",
  "./js/workers/saveWorker.js",
  "./js/core/driveSourceTag.js",
  "./js/home/homeController.js",
  "./js/home/homeAsk.js",
  "./js/home/newNote.js",
  "./js/home/questionMaker.js",
  "./js/home/bundleActions.js",
  "./js/home/shareActions.js",
  "./js/home/workspaceActions.js",
  "./js/home/homeView.js",
  "./js/home/homeModel.js",

  "./js/home/connections.js",
  "./js/home/homeDb.js",
  "./js/home/folderSources.js",
  "./js/home/thumbnails.js",
  "./js/home/reconcile.js",
  "./js/home/notesStore.js",
  "./js/home/quickLook.js",
  "./js/home/quickOpen.js",
  "./js/home/fileStats.js",
  "./js/home/textIndex.js",
  "./js/core/askSearch.js",
  "./js/study/librarian/index.js",
  "./js/study/librarian/indexBridge.js",
  "./js/study/librarian/vaultStore.js",
  "./js/study/librarian/idbPersist.js",
  "./js/study/librarian/schema.js",
  "./js/study/librarian/retrieve.js",
  "./js/study/librarian/chunkText.js",
  "./js/study/librarian/labelChunks.js",
  "./js/study/librarian/studyWorker.js",
  "./js/study/shared/ownedSections.js",
  "./js/core/stylus.js",
  "./js/core/viewerUx.js",
  "./js/core/perfBudgets.js",
  "./js/core/perfTrace.js",
  "./js/core/inkTools.js",
  "./js/core/documentSpace.js",
  "./js/core/fileAccess.js",
  "./js/viewerCore/index.js",
  "./js/viewerCore/virtualizationController.js",
  "./js/viewerCore/pageLayout.js",
  "./js/viewerCore/pageRenderer.js",
  "./js/viewerCore/outline.js",
  "./js/viewerCore/openPolicy.js",
  "./js/viewerCore/navigation.js",
  "./js/viewerCore/backend.js",
  "./js/viewerCore/backendKind.js",
  "./js/viewerCore/host.js",
  "./js/viewerCore/backends/pdfJsBackend.js",
  "./js/viewerCore/backends/pdfiumWasmBackend.js",
  "./js/viewerCore/backends/pdfium/coords.js",
  "./js/viewerCore/backends/pdfium/tileScheduler.js",
  "./js/viewerCore/backends/pdfium/tileCache.js",
  "./js/board/clipboard.js",
  "./js/board/hitTest.js",
  "./js/board/boardCamera.js",
  "./js/board/boardSession.js",
  "./js/board/boardController.js",
  "./js/board/boardExport.js",
  "./js/board/boardView.js",
  "./js/board/columnRenderer.js",
  "./js/board/boardState.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_URLS).catch(() => undefined))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function isShellRequest(url) {
  const path = url.pathname;
  if (path.endsWith(".pdf") || path.endsWith(".traineddata") || path.endsWith(".traineddata.gz")) return false;
  if (path.includes("/tessdata/") || path.includes("/tests/")) return false;
  return (
    path.endsWith(".html") ||
    path.endsWith(".js") ||
    path.endsWith(".css") ||
    path.endsWith(".woff2") ||
    path.endsWith(".woff") ||
    path.endsWith(".ttf") ||
    path.endsWith(".otf") ||
    path.endsWith(".webmanifest") ||
    path.endsWith(".png") ||
    path.endsWith(".ico") ||
    path.endsWith(".svg") ||
    path.endsWith("/") ||
    path.includes("/js/") ||
    path.includes("/libs/") ||
    path.includes("/icons/") ||
    path.includes("/fonts/")
  );
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (!isShellRequest(url)) return;

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(req);
      const network = fetch(req)
        .then((res) => {
          if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
          return res;
        })
        .catch(() => cached);
      return cached || network;
    }),
  );
});
