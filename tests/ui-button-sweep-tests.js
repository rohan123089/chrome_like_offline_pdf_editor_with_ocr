import { createHarness } from "./harness.js";

const out = document.getElementById("out");
const { test, finish, assert, assertEq } = createHarness(out);

/** Interactive controls that must exist in the editor DOM. */
const REQUIRED_IDS = [
  "pdfFile",
  "projectFile",
  "makeSigBtn",
  "phoneDrawBtn",
  "watermarkBtn",
  "imageFileInput",
  "pickImageBtn",
  "color",
  "size",
  "undoBtn",
  "redoBtn",
  "deleteBtn",
  "fitPageBtn",
  "fitWidthBtn",
  "zoomOutBtn",
  "zoomSelect",
  "zoomInBtn",
  "rotateBtn",
  "twoPageBtn",
  "presentBtn",
  "ocrPageBtn",
  "ocrAllBtn",
  "saveSearchablePdfBtn",
  "saveAsPdfBtn",
  "printBtn",
  "addBookmarkBtn",
  "saveStatusPill",
  "zoomMenuBtn",
  "editBar",
  "editBarGrip",
  "downloadProjectBtn",
  "exportPdfBtn",
  "darkBtn",
  "setDefaultPdfBtn",
  "docOpsBtn",
  "convertBtn",
  "securityBtn",
  "aiBtn",
  "compareBtn",
  "exportSignPkgBtn",
  "shareDriveBtn",
  "accountBtn",
  "status",
  "searchInput",
  "searchBtn",
  "thumbTab",
  "outlineTab",
  "resultsTab",
  "recentTab",
  "driveTab",
  // modals / key actions
  "docOpsModal",
  "docOpsCloseBtn",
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
  "mergeRunBtn",
  "appendPdfDownloadBtn",
  "appendPdfApplyBtn",
  "convertModal",
  "convertCloseBtn",
  "pdfToImagesBtn",
  "imagesToPdfBtn",
  "imagesToPdfOpenBtn",
  "markdownToPdfBtn",
  "markdownToPdfOpenBtn",
  "cloudConvertBtn",
  "securityModal",
  "securityCloseBtn",
  "openEncryptedBtn",
  "exportUnlockedBtn",
  "compressRunBtn",
  "protectPdfBtn",
  "batesExportBtn",
  "batesApplyBtn",
  "aiPanel",
  "aiCloseBtn",
  "aiSettingsToggleBtn",
  "aiSummarizeBtn",
  "aiExplainBtn",
  "aiTranslateBtn",
  "aiAskBtn",
  "aiGenerateQuestionsBtn",
  "aiStudyTheseBtn",
  "studyBtn",
  "studyToolBtn",
  "studyPanel",
  "studyCloseBtn",
  "studyGenerateBtn",
  "studyStopBtn",
  "studyEngineChangeBtn",
  "studyShowAnswerBtn",
  "studyMissedBtn",
  "studyGotItBtn",
  "studyNextBtn",
  "studyAgainBtn",
  "studyRemoveBtn",
  "studySourceBtn",
  "studyDownloadBtn",
  "studyOpenFileBtn",
  "studyNoteOpenBtn",
  "studyNoteCloseBtn",
  "compareModal",
  "compareCloseBtn",
  "compareRunBtn",
  "shareDriveModal",
  "shareDriveCloseBtn",
  "shareDriveRunBtn",
  "shareDriveCopyBtn",
  "watermarkModal",
  "watermarkCancelBtn",
  "watermarkApplyBtn",
  "accountModal",
  "accountCloseBtn",
  "googleDriveConnectBtn",
  "cloudSaveBtn",
  "driveRefreshBtn",
  "accountSignOutBtn",
  "sigModal",
  "sigModeDrawBtn",
  "sigModeTypeBtn",
  "sigModeUploadBtn",
  "clearSigBtn",
  "cancelSigBtn",
  "saveSigBtn",
  "phoneDrawModal",
  "phoneDrawCancelBtn",
];

const REQUIRED_TOOLS = [
  "select",
  "text",
  "changetext",
  "note",
  "highlight",
  "redact",
  "draw",
  "shape",
  "erase",
  "image",
  "signature",
  "formtext",
  "formcheck",
  "sigfield",
  "sticker",
  "snip",
];

/** Buttons that should be wired with .onclick in app.js (by id). */
const WIRED_BUTTON_IDS = [
  "exportPdfBtn",
  "exportSignPkgBtn",
  "compareBtn",
  "shareDriveBtn",
  "docOpsBtn",
  "convertBtn",
  "securityBtn",
  "aiBtn",
  "accountBtn",
  "libraryBtn",
  "newTabBtn",
  "newWindowBtn",
  "boardToolbarBtn",
  "newBoardBtn",
  "sidebarToggle",
  "watermarkBtn",
  "makeSigBtn",
  "phoneDrawBtn",
  "undoBtn",
  "redoBtn",
  "deleteBtn",
  "darkBtn",
  "fitPageBtn",
  "fitWidthBtn",
  "zoomInBtn",
  "zoomOutBtn",
  "rotateBtn",
  "twoPageBtn",
  "presentBtn",
  "saveAsPdfBtn",
  "printBtn",
  "addBookmarkBtn",
  "zoomMenuBtn",
  "downloadProjectBtn",
  "searchBtn",
  "compareRunBtn",
  "compareCloseBtn",
  "shareDriveRunBtn",
  "shareDriveCloseBtn",
  "shareDriveCopyBtn",
  "watermarkApplyBtn",
  "watermarkCancelBtn",
  "docOpsCloseBtn",
  "convertCloseBtn",
  "securityCloseBtn",
  "aiCloseBtn",
  "accountCloseBtn",
  "aiSummarizeBtn",
  "aiExplainBtn",
  "aiTranslateBtn",
  "aiAskBtn",
  "aiGenerateQuestionsBtn",
  "aiStudyTheseBtn",
  "studyBtn",
  "studyToolBtn",
  "studyCloseBtn",
  "studyGenerateBtn",
  "studyStopBtn",
  "studyEngineChangeBtn",
  "studyShowAnswerBtn",
  "studyMissedBtn",
  "studyGotItBtn",
  "studyNextBtn",
  "studyAgainBtn",
  "studyRemoveBtn",
  "studySourceBtn",
  "studyDownloadBtn",
  "studyOpenFileBtn",
  "studyNoteOpenBtn",
  "studyNoteCloseBtn",
  "studyNotePopBtn",
  "studyNoteSideBtn",
  "copyPageImageBtn",
  "exportTextMdBtn",
  "snipCopyBtn",
  "snipSaveBtn",
  "snipCancelBtn",
  "pdfToImagesBtn",
  "imagesToPdfBtn",
  "markdownToPdfBtn",
  "compressRunBtn",
  "protectPdfBtn",
  "batesExportBtn",
  "batesApplyBtn",
  "cloudSaveBtn",
  "googleDriveConnectBtn",
  "driveRefreshBtn",
];

function waitFor(predicate, timeoutMs = 30000, label = "condition") {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      try {
        if (predicate()) return resolve();
      } catch {
        /* keep waiting */
      }
      if (Date.now() - start > timeoutMs) return reject(new Error(`Timeout waiting for ${label}`));
      setTimeout(tick, 50);
    };
    tick();
  });
}

function isModalOpen(doc, id) {
  const el = doc.getElementById(id);
  if (!el) return false;
  const style = doc.defaultView.getComputedStyle(el);
  return style.display !== "none" && style.visibility !== "hidden";
}

async function fetchText(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.text();
}

await test("inventory: editor HTML reachable", async () => {
  const html = await fetchText("../chrome_like_offline_pdf_editor.html");
  assert(html.includes("<title>Kula</title>") || html.includes("PDF Editor"), "editor page title");
  assert(html.includes('data-tool="formtext"'));
  assert(html.includes('data-tool="formcheck"'));
  assert(html.includes('data-tool="sigfield"'));
  assert(html.includes('data-tool="sticker"'));
  assert(html.includes('id="compareBtn"'));
  assert(html.includes('id="exportSignPkgBtn"'));
  assert(html.includes('id="shareDriveBtn"'));
  assert(html.includes('id="stickerExportModal"'));
  assert(html.includes('id="homeBrowser"'));
  assert(html.includes('id="homeContent"'));
  assert(html.includes('id="homePathBar"'));
  assert(html.includes('id="driveTab"'));
  assert(html.includes('id="recentTab"'));
  assert(html.includes('id="recentSidebarList"'));
  assert(html.includes('id="newTabBtn"'));
  assert(html.includes('id="newWindowBtn"'));
});

await test("inventory: app.js wires required buttons", async () => {
  // Some panels wire their own buttons (the AI panel's close button lives in aiPanel.js).
  const appSrc = (await fetchText("../js/app.js")) + (await fetchText("../js/aiPanel.js"));
  const missing = [];
  for (const id of WIRED_BUTTON_IDS) {
    const wired =
      appSrc.includes(`$("${id}")`) ||
      appSrc.includes(`$('${id}')`) ||
      appSrc.includes(`getElementById("${id}")`);
    if (!wired) missing.push(id);
  }
  assert(missing.length === 0, `Unwired button ids: ${missing.join(", ")}`);
});

await test("inventory: Phase 6 modules imported", async () => {
  const appSrc = await fetchText("../js/app.js");
  assert(appSrc.includes("./core/compare.js"));
  assert(appSrc.includes("shareDriveFile"));
  assert(appSrc.includes("exportForSigning") || appSrc.includes("exportSignPkgBtn"));
  assert(appSrc.includes("formtext") && appSrc.includes("formcheck") && appSrc.includes("sigfield"));
  assert(appSrc.includes("sticker") && appSrc.includes("burnRedactedPages"));
  const compareSrc = await fetchText("../js/core/compare.js");
  assert(compareSrc.includes("export function diffCanvases"));
  assert(compareSrc.includes("export async function comparePdfs"));
  const driveSrc = await fetchText("../js/core/googleDrive.js");
  assert(driveSrc.includes("export async function shareDriveFile"));
  assert(driveSrc.includes("getRuntimeConfig()"));
});

const iframe = document.getElementById("editorFrame");
assert(iframe, "editorFrame iframe missing from test page");

iframe.src = "../chrome_like_offline_pdf_editor.html";

await test("boot: editor module loads", async () => {
  await waitFor(() => {
    const win = iframe.contentWindow;
    const doc = iframe.contentDocument;
    if (!win || !doc) return false;
    return Boolean(win.__pdfEditorBooted || win.__appModuleLoadState === "loaded");
  }, 45000, "editor boot");
  const win = iframe.contentWindow;
  assert(
    win.__pdfEditorBooted || win.__appModuleLoadState === "loaded",
    `boot state=${win.__appModuleLoadState} err=${win.__appModuleErrorMessage || ""}`,
  );
});

const doc = () => iframe.contentDocument;
const win = () => iframe.contentWindow;

await test("dom: every required id exists", () => {
  const missing = REQUIRED_IDS.filter((id) => !doc().getElementById(id));
  assert(missing.length === 0, `Missing ids: ${missing.join(", ")}`);
});

await test("dom: every tool button exists", () => {
  const missing = [];
  for (const tool of REQUIRED_TOOLS) {
    const el = doc().querySelector(`[data-tool="${tool}"]`);
    if (!el) missing.push(tool);
  }
  assert(missing.length === 0, `Missing tools: ${missing.join(", ")}`);
});

await test("tools: activate each annotation tool", () => {
  const d = doc();
  for (const tool of REQUIRED_TOOLS) {
    const btn = d.querySelector(`[data-tool="${tool}"]`);
    btn.click();
    assert(btn.classList.contains("active"), `tool ${tool} should become active`);
  }
  d.querySelector('[data-tool="select"]').click();
});

const MODAL_OPENERS = [
  ["docOpsBtn", "docOpsModal", "docOpsCloseBtn"],
  ["convertBtn", "convertModal", "convertCloseBtn"],
  ["securityBtn", "securityModal", "securityCloseBtn"],
  ["compareBtn", "compareModal", "compareCloseBtn"],
  ["shareDriveBtn", "shareDriveModal", "shareDriveCloseBtn"],
  ["watermarkBtn", "watermarkModal", "watermarkCancelBtn"],
  ["makeSigBtn", "sigModal", "cancelSigBtn"],
];

for (const [openId, modalId, closeId] of MODAL_OPENERS) {
  await test(`modal: ${openId} opens ${modalId}`, async () => {
    const d = doc();
    const openBtn = d.getElementById(openId);
    const closeBtn = d.getElementById(closeId);
    assert(openBtn && closeBtn, `missing ${openId}/${closeId}`);
    // Close any leftover modals first
    for (const [, mid, cid] of MODAL_OPENERS) {
      const m = d.getElementById(mid);
      const c = d.getElementById(cid);
      if (m && isModalOpen(d, mid) && c) c.click();
    }
    openBtn.click();
    await waitFor(() => isModalOpen(d, modalId), 3000, `${modalId} open`);
    assert(isModalOpen(d, modalId), `${modalId} should be visible`);
    closeBtn.click();
    await waitFor(() => !isModalOpen(d, modalId), 3000, `${modalId} close`);
    assert(!isModalOpen(d, modalId), `${modalId} should close`);
  });
}

await test("accountBtn opens Settings (not Drive modal)", async () => {
  const d = doc();
  const openBtn = d.getElementById("accountBtn");
  assert(openBtn, "accountBtn");
  assert(openBtn.getAttribute("aria-label") === "Settings" || /settings/i.test(openBtn.title || ""), "accountBtn is Settings");
  d.querySelectorAll(".hkLayer").forEach((n) => n.remove());
  openBtn.click();
  await waitFor(() => Boolean(d.querySelector(".hkSettings, .stShell, .stPage")), 3000, "Settings open");
  const layer = d.querySelector(".hkLayer");
  assert(layer && layer.querySelector(".hkSettings, .stShell, .stPage"), "Settings dialog visible");
  assert(!isModalOpen(d, "accountModal"), "Drive modal stays closed");
  const nav = layer.querySelector(".stNav");
  assert(nav, "Settings left nav");
  assert([...nav.querySelectorAll(".stNavItem")].some((b) => /general/i.test(b.textContent || "")), "General nav");
  const done = layer.querySelector(".hkHead .hkBtn");
  assert(done, "Settings Done button");
  done.click();
  await waitFor(() => !d.querySelector(".hkSettings, .stShell, .stPage"), 3000, "Settings close");
});

await test("toolbar: zoom / theme / history buttons clickable", () => {
  const d = doc();
  const clicks = ["zoomInBtn", "zoomOutBtn", "darkBtn", "undoBtn", "redoBtn", "twoPageBtn", "rotateBtn"];
  for (const id of clicks) {
    const el = d.getElementById(id);
    assert(el, id);
    el.click();
  }
  // restore light if toggled
  d.getElementById("darkBtn").click();
});

await test("sidebar tabs: Pages / Outline / Results", () => {
  const d = doc();
  const shown = (id) => !d.getElementById(id).classList.contains("hidden");
  d.getElementById("outlineTab").click();
  assert(shown("outline") && !shown("thumbs") && !shown("searchResults"), "Outline tab shows only the outline");
  assert(d.getElementById("outlineTab").classList.contains("active"), "Outline tab marked active");
  d.getElementById("resultsTab").click();
  assert(shown("searchResults") && !shown("outline"), "Results tab shows the results list");
  d.getElementById("thumbTab").click();
  assert(shown("thumbs") && !shown("outline") && !shown("searchResults"), "Pages tab shows thumbnails again");
  assert(d.getElementById("resultsTab").classList.contains("hidden"), "Results tab hides again until the next Find");
});

await test("docOps / convert / security / ai nested controls present after open", () => {
  const d = doc();
  d.getElementById("docOpsBtn").click();
  assert(d.getElementById("pageNumberPosition"));
  assert(d.getElementById("splitRangesInput"));
  d.getElementById("docOpsCloseBtn").click();

  d.getElementById("convertBtn").click();
  assert(d.getElementById("pdfToImageFormat"));
  assert(d.getElementById("markdownInput"));
  d.getElementById("convertCloseBtn").click();

  d.getElementById("securityBtn").click();
  assert(d.getElementById("compressLevel"));
  assert(d.getElementById("protectUserPassword"));
  d.getElementById("securityCloseBtn").click();

  d.getElementById("aiBtn").click();
  const aiPanel = d.getElementById("aiPanel");
  assert(aiPanel && !aiPanel.hidden, "AI side panel opens");
  assert(d.body.classList.contains("ai-open"));
  assert(d.getElementById("aiConsent"));
  assert(d.getElementById("aiQuestionInput"));
  assert(d.getElementById("agentComposer"));
  d.getElementById("aiCloseBtn").click();
  assert(aiPanel.hidden && !d.body.classList.contains("ai-open"), "AI side panel closes");
});

await test("export / share buttons have handlers and don't throw", async () => {
  const d = doc();
  const w = win();
  // Stub alert so empty-state clicks don't block
  const alerts = [];
  const realAlert = w.alert;
  w.alert = (msg) => alerts.push(String(msg));
  try {
    for (const id of ["exportPdfBtn", "exportSignPkgBtn", "shareDriveRunBtn", "compareRunBtn"]) {
      const el = d.getElementById(id);
      assert(el, id);
      assert(typeof el.onclick === "function", `${id} has a click handler`);
      el.click();
    }
    // Async handlers that reject surface as unhandled rejections, which fail the suite.
    await new Promise((r) => setTimeout(r, 300));
  } finally {
    w.alert = realAlert;
  }
});

await test("study: panel opens on a lecture, answers a card, saves the deck", async () => {
  const d = doc();
  const w = win();
  const { createDeck, addQuestions, serializeDeck } = await import("../js/core/studyDeck.js");
  const pdfName = "study-sweep.pdf";
  const key = `pdfEditor.study.${pdfName}`;
  const deck = createDeck({ pdfName, pageCount: 1 });
  addQuestions(deck, [
    { order: 1, type: "mcq", prompt: "Which hormone does the adrenal cortex make?", answer: "Cortisol", choices: ["Cortisol", "Insulin", "Glucagon"], sourcePage: 1, sourceText: "adrenal cortex makes cortisol" },
  ]);
  w.localStorage.setItem(key, serializeDeck(deck));

  const { PDFDocument, StandardFonts } = w.PDFLib;
  const pdf = await PDFDocument.create();
  const page = pdf.addPage(w.Array.of(400, 300));
  page.drawText("The adrenal cortex makes cortisol.", { x: 30, y: 200, size: 14, font: await pdf.embedFont(StandardFonts.Helvetica) });
  const bytes = await pdf.save();
  const input = d.getElementById("pdfFile");
  const dt = new w.DataTransfer();
  dt.items.add(new w.File([bytes], pdfName, { type: "application/pdf" }));
  input.files = dt.files;
  input.dispatchEvent(new w.Event("change"));
  await waitFor(() => d.getElementById("fileNameLabel").textContent === pdfName && d.querySelector("#pages canvas"), 20000, "PDF open");

  d.getElementById("studyBtn").click();
  const panel = d.getElementById("studyPanel");
  await waitFor(() => !panel.hidden && !d.getElementById("studyCardBody").hidden, 5000, "study card");
  assert(d.body.classList.contains("study-open"), "body.study-open");
  assert(d.getElementById("studyTitle").textContent.includes("study-sweep"), "deck title");
  const right = [...d.querySelectorAll("#studyChoices .studyChoice")].find((b) => b.textContent.includes("Cortisol"));
  assert(right, "choice buttons rendered");
  right.click();
  assert(right.classList.contains("right"), "correct choice marked");
  assert(!d.getElementById("studyNextBtn").hidden, "Next shown after answering");
  // Decks are keyed by the document id once one exists; the name key is the legacy fallback.
  const savedDeck = () => {
    for (let i = 0; i < w.localStorage.length; i += 1) {
      const k = w.localStorage.key(i);
      if ((k === key || k.startsWith("pdfEditor.study.doc:")) && /right=1/.test(w.localStorage.getItem(k) || "")) {
        return w.localStorage.getItem(k);
      }
    }
    return "";
  };
  try {
    await waitFor(() => savedDeck(), 5000, "deck saved");
  } catch (error) {
    const keys = [];
    for (let i = 0; i < w.localStorage.length; i += 1) {
      const k = w.localStorage.key(i);
      if (k.startsWith("pdfEditor.study.")) keys.push(`${k}=${(w.localStorage.getItem(k) || "").slice(0, 400).replace(/\n/g, "\\n")}`);
    }
    throw new Error(`${error.message}; study keys: ${keys.join(" | ")}; msg=${d.getElementById("studySaveMsg")?.textContent}`);
  }
  const saved = savedDeck();
  assert(saved.includes("type/study-log") && saved.includes("box=2"), "saved deck has the graded card");

  d.getElementById("studySourceBtn").click();
  d.getElementById("studyCloseBtn").click();
  assert(panel.hidden && !d.body.classList.contains("study-open"), "panel closes");
  w.localStorage.removeItem(key);
});

await test("study: self-embedding note stops after one level", async () => {
  const { renderObsidianHtml, enhanceObsidian } = await import("../js/core/obsidianMarkdown.js");
  const note = "Top\n\n![[Self]]";
  const { html } = await renderObsidianHtml(note);
  const box = document.createElement("div");
  box.innerHTML = html;
  let loads = 0;
  await enhanceObsidian(box, {
    loadNote: async () => {
      loads += 1;
      return { text: note };
    },
  });
  assert(loads === 1, `loadNote called ${loads} times`);
});

await test("audit: count interactive controls", () => {
  const d = doc();
  const buttons = [...d.querySelectorAll("button")];
  const tools = [...d.querySelectorAll("[data-tool]")];
  const inputs = [...d.querySelectorAll("input, select, textarea")];
  out.textContent += `\nUI inventory: ${buttons.length} buttons, ${tools.length} tools, ${inputs.length} inputs\n`;
  assert(buttons.length >= 80, `expected many buttons, got ${buttons.length}`);
  assertEq(tools.length, REQUIRED_TOOLS.length);
});

finish("ui-button-sweep");
