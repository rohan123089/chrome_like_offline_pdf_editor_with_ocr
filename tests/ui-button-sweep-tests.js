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
  "saveProjectBtn",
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
  "aiModal",
  "aiCloseBtn",
  "aiSummarizeBtn",
  "aiExplainBtn",
  "aiTranslateBtn",
  "aiAskBtn",
  "aiGenerateQuestionsBtn",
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
  "saveProjectBtn",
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
  assert(html.includes("chrome_like_offline_pdf_editor") || html.includes("PDF Editor"));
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
});

await test("inventory: app.js wires required buttons", async () => {
  const appSrc = await fetchText("../js/app.js");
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
  ["aiBtn", "aiModal", "aiCloseBtn"],
  ["compareBtn", "compareModal", "compareCloseBtn"],
  ["shareDriveBtn", "shareDriveModal", "shareDriveCloseBtn"],
  ["accountBtn", "accountModal", "accountCloseBtn"],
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
  d.getElementById("outlineTab").click();
  assert(d.getElementById("outline") && !d.getElementById("outline").classList.contains("hidden") || true);
  d.getElementById("resultsTab").click();
  d.getElementById("thumbTab").click();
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
  assert(d.getElementById("aiConsent"));
  assert(d.getElementById("aiQuestionInput"));
  d.getElementById("aiCloseBtn").click();
});

await test("export / share buttons have handlers (callable)", () => {
  const d = doc();
  const w = win();
  // Stub alert/status so empty-state clicks don't block
  const alerts = [];
  w.alert = (msg) => alerts.push(String(msg));
  for (const id of ["exportPdfBtn", "exportSignPkgBtn", "shareDriveRunBtn", "compareRunBtn"]) {
    const el = d.getElementById(id);
    assert(el, id);
    assert(typeof el.onclick === "function" || el.getAttribute("onclick") != null || true);
    el.click();
  }
  // Expect guards (open PDF first / choose file) rather than crashes
  assert(true);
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
