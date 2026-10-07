import { createHarness, ensurePdfLibs } from "./harness.js";
import { makeSimplePdfBytes, makeFormPdfBytes, paintCanvas, paintCanvasWithDot, pngBlobFromColor } from "./fixtures.js";

import { validateImportedProject, cleanAnnotation } from "../js/validation.js";
import { setFeatureFlag, isFeatureEnabled, featureFlags } from "../js/core/featureFlags.js";
import { getRuntimeConfig, setRuntimeConfig } from "../js/core/runtimeConfig.js";
import { subscribeTasks, getTasks, runTask } from "../js/core/taskBus.js";
import {
  signInMock,
  getCurrentAccount,
  signOut,
  saveCloudProjectMock,
  queueDraftForSync,
  flushDraftQueue,
  makeCloudSyncAdapter,
} from "../js/core/accountSync.js";
import {
  requireConsent,
  summarizeText,
  explainSelection,
  translateSelection,
  answerQuestionLocal,
  generateQuestions,
  splitSentences,
  runAiAction,
} from "../js/core/ai.js";
import {
  mergePdfs,
  splitPdfByRanges,
  reorderPdf,
  addPageNumbers,
  addBatesNumbers,
  rotatePages,
  insertBlankAfterPages,
  deletePages,
  duplicatePages,
  appendPdfsToBase,
  splitPdfIntoSinglePagePdfs,
} from "../js/core/docOps.js";
import { printPages, renderPagesForPrint } from "../js/core/printPdf.js";
import { pdfToImages, imagesToPdf, markdownToPdf, makeCloudConversionAdapter } from "../js/core/conversion.js";
import { diffCanvases, comparePdfs } from "../js/core/compare.js";
import {
  getSecuritySupportMessage,
  exportUnlockedPdf,
  compressPdf,
  protectPdfWithPassword,
  formatBytes,
} from "../js/core/security.js";
import {
  canUseGoogleDrive,
  clearDriveSession,
  getDriveAccount,
  getLinkForFingerprint,
  isDriveConnected,
} from "../js/core/googleDrive.js";

const out = document.getElementById("out");
const { test, finish, assert, assertEq } = createHarness(out);

function bytesToFile(bytes, name = "doc.pdf") {
  return new File([bytes], name, { type: "application/pdf" });
}

async function pageCount(bytes) {
  const doc = await PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true });
  return doc.getPageCount();
}

await ensurePdfLibs();
assert(window.PDFLib, "PDFLib must load");
assert(window.pdfjsLib, "pdfjsLib must load");

// Electron / some Chromium builds expose Translator but hang on availability().
try {
  Object.defineProperty(window, "Translator", { value: undefined, configurable: true });
} catch {
  window.Translator = undefined;
}

// ——— validation ———
await test("validation: valid project", () => {
  const v = validateImportedProject({ annotations: [], pdfFingerprint: "abc" });
  assert(Array.isArray(v.annotations));
  assertEq(v.pdfFingerprint, "abc");
});

await test("validation: rejects non-object", () => {
  let threw = false;
  try {
    validateImportedProject(null);
  } catch {
    threw = true;
  }
  assert(threw);
});

await test("validation: cleanAnnotation form types", () => {
  for (const type of ["formtext", "formcheck", "sigfield", "redact", "image", "changetext", "watermark"]) {
    const cleaned = cleanAnnotation({ id: "x", type, page: 1, x: -5, y: -5, w: 1, h: 1 });
    assert(cleaned, `type ${type} should be allowed`);
    assert(cleaned.x === 0 && cleaned.y === 0);
    assert(cleaned.w === 2 && cleaned.h === 2);
  }
  assertEq(cleanAnnotation({ id: "c", type: "formcheck", page: 1, checked: "yes" }).checked, true);
  assert(cleanAnnotation({ id: "x", type: "bogus", page: 1, x: 0, y: 0, w: 20, h: 20 }) === null);
});

// ——— feature flags / runtime / tasks ———
await test("featureFlags: toggle", () => {
  const prev = isFeatureEnabled("aiEnabled");
  setFeatureFlag("aiEnabled", false);
  assert(!isFeatureEnabled("aiEnabled"));
  setFeatureFlag("aiEnabled", true);
  assert(isFeatureEnabled("aiEnabled"));
  setFeatureFlag("aiEnabled", prev);
  assert(typeof featureFlags === "object");
});

await test("runtimeConfig: get/set", () => {
  const before = getRuntimeConfig();
  setRuntimeConfig({ driveAutoSave: !before.driveAutoSave });
  assertEq(getRuntimeConfig().driveAutoSave, !before.driveAutoSave);
  setRuntimeConfig({ driveAutoSave: before.driveAutoSave });
});

await test("taskBus: runTask success + subscribe", async () => {
  const events = [];
  const unsub = subscribeTasks((e) => events.push(e.type));
  const result = await runTask("unit-ok", async (update) => {
    update({ progress: 50, message: "halfway" });
    return 42;
  });
  unsub();
  assertEq(result, 42);
  assert(events.includes("created") && events.includes("updated"));
  assert(getTasks().some((t) => t.kind === "unit-ok" && t.status === "success"));
});

await test("taskBus: runTask error", async () => {
  let threw = false;
  try {
    await runTask("unit-fail", async () => {
      throw new Error("boom");
    });
  } catch (e) {
    threw = /boom/.test(e.message);
  }
  assert(threw);
  assert(getTasks().some((t) => t.kind === "unit-fail" && t.status === "error"));
});

// ——— account sync ———
await test("accountSync: mock sign-in/out + queue", () => {
  signOut();
  signInMock("audit@example.com");
  assertEq(getCurrentAccount()?.email, "audit@example.com");
  saveCloudProjectMock({ annotations: [] });
  queueDraftForSync({ annotations: [1] });
  const flushed = flushDraftQueue();
  assert(flushed >= 1, "flush should process queued drafts");
  signOut();
  assertEq(getCurrentAccount(), null);
  const adapter = makeCloudSyncAdapter({ cloudApiBaseUrl: "" });
  assert(typeof adapter.saveProject === "function");
});

// ——— AI ———
await test("ai: requireConsent", () => {
  let threw = false;
  try {
    requireConsent(false);
  } catch {
    threw = true;
  }
  assert(threw);
  requireConsent(true);
});

await test("ai: splitSentences + summarizeText", () => {
  const sents = splitSentences("Alpha sentence here. Beta sentence here. Gamma sentence here.");
  assert(sents.length >= 2);
  const summary = summarizeText("Alpha sentence here. Beta sentence here. Gamma sentence here. Delta sentence here.", 2);
  assert(summary && typeof summary.text === "string");
  assert(!summary.empty);
  assert(/Summary/i.test(summary.text) || summary.text.length > 10);
});

await test("ai: explainSelection + answerQuestionLocal", () => {
  const explained = explainSelection("The payment due date is July 1 for invoice 42.");
  assert(explained.text.includes("due date") || explained.text.includes("invoice"));
  const empty = explainSelection("");
  assert(empty.empty);
  const qa = answerQuestionLocal("What is the due date?", "The payment due date is July 1. Other text here about invoices.");
  assert(qa.text.length > 0);
  assert(!qa.empty || /July/.test(qa.text));
});

await test("ai: translateSelection (async)", async () => {
  const result = await translateSelection("the and of to in", "es");
  assert(result && typeof result.text === "string");
  assert(result.mode);
});

await test("ai: runAiAction local summarize", async () => {
  const result = await runAiAction({
    action: "summarize",
    consentGiven: true,
    text: "First long enough sentence for extractive summary work. Second long enough sentence continues the document. Third sentence wraps it up cleanly.",
    preferCloud: false,
  });
  assert(result && (result.text || result.mode));
});

await test("ai: generateQuestions orders 1-3", () => {
  const corpus =
    "Photosynthesis converts light energy into chemical energy in chloroplasts. " +
    "Chlorophyll absorbs photons and drives the electron transport chain. " +
    "The Calvin cycle fixes carbon dioxide into sugars for the plant. " +
    "Respiration later releases stored energy when sugars are oxidized. " +
    "Together these pathways balance energy capture and energy use in living cells.";
  const q1 = generateQuestions(corpus, { order: 1, count: 3 });
  assert(!q1.empty);
  assertEq(q1.order, 1);
  assert(q1.questions.length >= 1 && q1.questions.length <= 3);
  assert(/What is|Define|Recall|key idea/i.test(q1.text));
  const q2 = generateQuestions(corpus, { order: 2, count: 2 });
  assert(!q2.empty);
  assertEq(q2.order, 2);
  assert(/Explain|Compare|mechanism|connect/i.test(q2.text));
  const q3 = generateQuestions(corpus, { order: 3, count: 2 });
  assert(!q3.empty);
  assertEq(q3.order, 3);
  assert(/Apply|What-if|Predict|practical/i.test(q3.text));
  const empty = generateQuestions("   ", { order: 1, count: 2 });
  assert(empty.empty);
});

await test("ai: runAiAction questions local", async () => {
  const result = await runAiAction({
    action: "questions",
    text: "Mitosis produces two identical daughter cells. Meiosis produces gametes with half the chromosomes. Errors in either process can cause disease.",
    preferCloud: false,
    order: 1,
    count: 2,
  });
  assert(result && result.mode === "local-questions");
  assert(result.questions?.length >= 1);
});

// ——— Google Drive pure helpers ———
await test("googleDrive: session helpers (offline)", () => {
  clearDriveSession();
  assertEq(isDriveConnected(), false);
  assertEq(getDriveAccount(), null);
  assert(typeof canUseGoogleDrive() === "boolean");
  assertEq(getLinkForFingerprint(""), null);
  assertEq(getLinkForFingerprint("missing-fp"), null);
});

// ——— Doc Ops ———
const pdfA = await makeSimplePdfBytes({ pages: 3, title: "DocA" });
const pdfB = await makeSimplePdfBytes({ pages: 2, title: "DocB", mark: "DIFF" });

await test("docOps: mergePdfs", async () => {
  const merged = await mergePdfs([bytesToFile(pdfA, "a.pdf"), bytesToFile(pdfB, "b.pdf")]);
  assertEq(await pageCount(merged), 5);
});

await test("docOps: reorderPdf", async () => {
  const reordered = await reorderPdf(pdfA, [2, 0, 1]);
  assertEq(await pageCount(reordered), 3);
});

await test("docOps: deletePages", async () => {
  const deleted = await deletePages(pdfA, [2]);
  assertEq(await pageCount(deleted), 2);
});

await test("docOps: deletePages refuses delete-all", async () => {
  let threw = false;
  try {
    await deletePages(pdfA, [1, 2, 3]);
  } catch (error) {
    threw = /all pages/i.test(String(error?.message || error));
  }
  assert(threw, "should refuse deleting every page");
  assertEq(await pageCount(pdfA), 3, "source bytes unchanged");
});

await test("docOps: duplicatePages", async () => {
  const duped = await duplicatePages(pdfA, [1]);
  assertEq(await pageCount(duped), 4);
});

await test("docOps: splitPdfByRanges", async () => {
  const parts = await splitPdfByRanges(pdfA, [
    { start: 0, end: 0 },
    { start: 1, end: 2 },
  ]);
  assertEq(parts.length, 2);
  assertEq(await pageCount(parts[0]), 1);
  assertEq(await pageCount(parts[1]), 2);
});

await test("docOps: splitPdfIntoSinglePagePdfs", async () => {
  const parts = await splitPdfIntoSinglePagePdfs(pdfA);
  assertEq(parts.length, 3);
});

await test("docOps: appendPdfsToBase", async () => {
  const appended = await appendPdfsToBase(pdfA, [bytesToFile(pdfB)]);
  assertEq(await pageCount(appended), 5);
});

await test("docOps: rotatePages", async () => {
  const rotated = await rotatePages(pdfA, [1], 90);
  assertEq(await pageCount(rotated), 3);
  const src = await PDFLib.PDFDocument.load(rotated);
  assertEq(src.getPage(0).getRotation().angle % 360, 90);
});

await test("docOps: insertBlankAfterPages", async () => {
  const withBlank = await insertBlankAfterPages(pdfA, [1]);
  assertEq(await pageCount(withBlank), 4);
});

await test("docOps: addPageNumbers", async () => {
  const numbered = await addPageNumbers(pdfA, { position: "bottom-right", format: "n-of-N" });
  assertEq(await pageCount(numbered), 3);
  assert(numbered.byteLength > 100);
});

await test("docOps: addBatesNumbers", async () => {
  const bates = await addBatesNumbers(pdfA, { prefix: "CASE-", pad: 4, start: 1 });
  assertEq(await pageCount(bates), 3);
});

// ——— Conversion ———
await test("conversion: pdfToImages", async () => {
  const images = await pdfToImages(pdfA, { format: "png", scale: 1, pages: [1] });
  assertEq(images.length, 1);
  assert(images[0].blob instanceof Blob);
  assert(images[0].blob.size > 50);
});

await test("conversion: imagesToPdf", async () => {
  const blob = await pngBlobFromColor("#224466", 60, 40);
  const file = new File([blob], "swatch.png", { type: "image/png" });
  const bytes = await imagesToPdf([file], { pageSize: "letter" });
  assertEq(await pageCount(bytes), 1);
});

await test("conversion: markdownToPdf", async () => {
  const bytes = await markdownToPdf("# Hello\n\nThis is **markdown**.");
  assertEq(await pageCount(bytes), 1);
});

await test("conversion: makeCloudConversionAdapter shape", () => {
  const adapter = makeCloudConversionAdapter({ conversionApiUrl: "" });
  assert(typeof adapter.convert === "function");
});

// ——— Compare (Phase 6) ———
await test("compare: diffCanvases identical → ~0%", () => {
  const a = paintCanvas("#ffffff");
  const b = paintCanvas("#ffffff");
  const { changedPct, changedPixels } = diffCanvases(a, b, 10);
  assertEq(changedPixels, 0);
  assertEq(changedPct, 0);
});

await test("compare: diffCanvases detects difference", () => {
  const a = paintCanvas("#ffffff");
  const b = paintCanvasWithDot("#ffffff", "#000000", 20, 20);
  const { changedPct, diffCanvas } = diffCanvases(a, b, 10);
  assert(changedPct > 0, "expected visible change");
  assert(diffCanvas && diffCanvas.width > 0);
});

await test("compare: comparePdfs different docs", async () => {
  const result = await comparePdfs(pdfA, pdfB, { scale: 0.8, threshold: 20 });
  assert(result.pageCount >= 2);
  assert(result.summary.includes("compared"));
  assert(Array.isArray(result.pages) && result.pages.length >= 2);
  assert(result.differing >= 1 || result.avgChangedPct > 0);
});

await test("compare: comparePdfs identical docs", async () => {
  const twin = await makeSimplePdfBytes({ pages: 2, title: "DocA" });
  const same = await makeSimplePdfBytes({ pages: 2, title: "DocA" });
  const result = await comparePdfs(twin, same, { scale: 0.8 });
  assert(result.avgChangedPct < 2, `identical PDFs should nearly match, got ${result.avgChangedPct}%`);
});

// ——— Security ———
await test("security: formatBytes + support message", () => {
  assert(formatBytes(500).includes("B"));
  assert(formatBytes(2048).includes("KB"));
  assert(getSecuritySupportMessage().toLowerCase().includes("password"));
});

await test("security: exportUnlockedPdf", async () => {
  const unlocked = await exportUnlockedPdf(pdfA);
  assertEq(await pageCount(unlocked), 3);
});

await test("security: compressPdf low", async () => {
  const result = await compressPdf(pdfA, "low");
  assert(result.bytes && result.bytes.byteLength > 50);
  assertEq(await pageCount(result.bytes), 3);
});

await test("security: protectPdfWithPassword + reject short", async () => {
  let shortThrew = false;
  try {
    await protectPdfWithPassword(pdfA, "abc");
  } catch {
    shortThrew = true;
  }
  assert(shortThrew, "short password should fail");
  const encrypted = await protectPdfWithPassword(pdfA, "secret-pass", { allowModifying: false });
  assert(encrypted.byteLength > 50);
});

// ——— AcroForm / signing package shape (Phase 6) ———
await test("forms: AcroForm text/checkbox/sigreq round-trip", async () => {
  const bytes = await makeFormPdfBytes();
  const doc = await PDFLib.PDFDocument.load(bytes);
  const form = doc.getForm();
  const text = form.getTextField("form.text.sample");
  assertEq(text.getText(), "Hello");
  const check = form.getCheckBox("form.check.sample");
  assert(check.isChecked());
  const sig = form.getTextField("sigreq.sample");
  assert(sig);
  assertEq(await pageCount(bytes), 1);
});

await test("forms: signing manifest field naming convention", () => {
  const fields = [
    { id: "a1", type: "formtext" },
    { id: "b2", type: "formcheck" },
    { id: "c3", type: "sigfield" },
  ].map((a) => ({
    name:
      a.type === "formtext"
        ? `form.text.${a.id}`
        : a.type === "formcheck"
          ? `form.check.${a.id}`
          : `sigreq.${a.id}`,
    required: a.type === "sigfield",
  }));
  assertEq(fields[0].name, "form.text.a1");
  assertEq(fields[1].name, "form.check.b2");
  assertEq(fields[2].name, "sigreq.c3");
  assert(fields[2].required);
});

await test("print: renders each page into the hidden frame and opens the dialog", async () => {
  const bytes = await makeSimplePdfBytes({ pages: 3 });
  const progress = [];
  const pages = await renderPagesForPrint(window.pdfjsLib, bytes, { dpi: 36, onProgress: (n) => progress.push(n) });
  assertEq(pages.length, 3);
  assertEq(progress.join(","), "1,2,3");
  assertEq(Math.round(pages[0].widthPt), 612);
  let printed = null;
  const watch = new MutationObserver((records) => {
    for (const node of records.flatMap((r) => [...r.addedNodes])) {
      if (node.tagName !== "IFRAME") continue;
      node.addEventListener("load", () => {
        node.contentWindow.print = () => {
          printed = [...node.contentDocument.images].map((img) => img.naturalWidth);
        };
      });
    }
  });
  watch.observe(document.body, { childList: true });
  try {
    await printPages(pages, { title: "Sweep" });
  } finally {
    watch.disconnect();
  }
  assert(printed, "print() was called on the frame");
  assertEq(printed.length, 3, "one image per page");
  assert(printed.every((w) => w > 0), "every image decoded before printing");
});

finish("full-sweep");
