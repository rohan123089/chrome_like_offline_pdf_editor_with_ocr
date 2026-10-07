import { createHarness } from "./harness.js";
import { buildPdfFile, openPdfFile } from "../js/core/saveEngine.js";

const out = document.getElementById("out");
const { test, finish, assert, assertEq } = createHarness(out);

function waitFor(predicate, timeoutMs = 10000, label = "condition") {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      try {
        if (predicate()) return resolve();
      } catch {
        /* keep waiting */
      }
      if (Date.now() - start > timeoutMs) return reject(new Error(`Timeout waiting for ${label}`));
      setTimeout(tick, 40);
    };
    tick();
  });
}

localStorage.removeItem("pdfEditor.toolPrefs");
const iframe = document.getElementById("editorFrame");
iframe.src = "../chrome_like_offline_pdf_editor.html";
const doc = () => iframe.contentDocument;
const win = () => iframe.contentWindow;
const dbg = () => win().__pdfEditorDebug;
const anns = () => dbg().annotations();
const frames = (n = 2) =>
  new Promise((resolve) => {
    const step = (k) => (k <= 0 ? resolve() : win().requestAnimationFrame(() => step(k - 1)));
    step(n);
  });

function pointer(target, type, x, y) {
  const w = win();
  target.dispatchEvent(new w.PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    composed: true,
    clientX: x,
    clientY: y,
    pointerId: 1,
    pointerType: "mouse",
    isPrimary: true,
    button: 0,
    buttons: type === "pointerup" ? 0 : 1,
  }));
}

function click(target, x, y) {
  const w = win();
  target.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }));
}

/** Press + release + click at a point on the page overlay, the way a mouse click arrives. */
async function tapOverlay(ox, oy) {
  const ov = overlay();
  const r = ov.getBoundingClientRect();
  pointer(ov, "pointerdown", r.left + ox, r.top + oy);
  pointer(ov, "pointerup", r.left + ox, r.top + oy);
  click(ov, r.left + ox, r.top + oy);
  await frames();
}

function overlay() {
  return doc().querySelector('.overlay[data-page="1"]');
}

function tool(name) {
  doc().querySelector(`[data-tool="${name}"]`).click();
}

function key(target, keyName) {
  const w = win();
  target.dispatchEvent(new w.KeyboardEvent("keydown", { key: keyName, bubbles: true, cancelable: true }));
}

let baseBytes = null;

await test("boot + open a PDF", async () => {
  try {
    await waitFor(() => win()?.__pdfEditorBooted && win().__pdfEditorDebug, 45000, "editor boot");
  } catch (error) {
    const w = win();
    throw new Error(`${error.message}; booted=${w?.__pdfEditorBooted} state=${w?.__appModuleLoadState} err=${w?.__appModuleErrorMessage || ""} bold=${Boolean(doc()?.getElementById("textBoldBtn"))}`);
  }
  const d = doc();
  const w = win();
  const { PDFDocument, StandardFonts } = w.PDFLib;
  const pdf = await PDFDocument.create();
  const page = pdf.addPage(w.Array.of(600, 800));
  page.drawText("Text editing test page", { x: 40, y: 760, size: 14, font: await pdf.embedFont(StandardFonts.Helvetica) });
  baseBytes = await pdf.save();
  const input = d.getElementById("pdfFile");
  const dt = new w.DataTransfer();
  dt.items.add(new w.File([baseBytes], "text-edit.pdf", { type: "application/pdf" }));
  input.files = dt.files;
  input.dispatchEvent(new w.Event("change"));
  try {
    await waitFor(
      () => d.getElementById("debugStage").textContent.includes("pdfFile:onchange:success") && d.getElementById("fileNameLabel").textContent.includes("text-edit") && overlay(),
      30000,
      "PDF open",
    );
    await frames(3);
  } catch (error) {
    throw new Error(`${error.message}; label=${d.getElementById("fileNameLabel").textContent} overlay=${Boolean(overlay())} status=${d.getElementById("status").textContent}`);
  }
});

let textId = "";

await test("typing a⏎b stores \"a\\nb\" as you type and keeps it after leaving the box", async () => {
  const d = doc();
  tool("text");
  await tapOverlay(60, 80);
  try {
    await waitFor(() => d.activeElement?.classList?.contains("annBody"), 4000, "new text box focused");
  } catch (error) {
    const body = d.querySelector(".ann.text .annBody");
    throw new Error(`${error.message}; sel=${dbg().selectedId()} anns=${anns().length} body=${Boolean(body)} ce=${body?.contentEditable} active=${d.activeElement?.tagName}.${d.activeElement?.className} tool=${d.querySelector(".tool.active")?.dataset.tool}`);
  }
  textId = dbg().selectedId();
  assert(textId, `new box is selected (anns=${JSON.stringify(anns().map((a) => [a.type, a.id.slice(0, 6), a.text]))} active=${d.activeElement?.className} parent=${d.activeElement?.parentElement?.className})`);
  d.execCommand("insertText", false, "a");
  d.execCommand("insertLineBreak");
  d.execCommand("insertText", false, "b");
  const live = anns().find((a) => a.id === textId);
  assertEq(live?.text, "a\nb", "stored while typing");
  key(d.activeElement, "Escape");
  await frames();
  assert(!d.activeElement?.classList?.contains("annBody"), "Escape leaves the box");
  const after = anns().find((a) => a.id === textId);
  assertEq(after?.text, "a\nb", "stored after leaving");
});

await test("the line break round-trips through a real save", async () => {
  const saved = await buildPdfFile({ baseBytes, annotations: anns(), docId: "text-edit-test", studyDeck: null, viewRotation: 0 });
  const opened = await openPdfFile(saved.bytes);
  const back = opened.annotations.find((a) => a.id === textId);
  assert(back, "text annotation read back");
  assertEq(back.text, "a\nb", "text after reopen");
  // Second save of the same base: the worker reuses its cached copy (only JSON is posted).
  const edited = anns().map((a) => (a.id === textId ? { ...a, text: "second save" } : a));
  const again = await buildPdfFile({ baseBytes, annotations: edited, docId: "text-edit-test", studyDeck: null, viewRotation: 0 });
  const reopened = await openPdfFile(again.bytes);
  assertEq(reopened.annotations.find((a) => a.id === textId)?.text, "second save", "repeat save uses current annotations");
  assert(baseBytes.byteLength > 0, "caller's base bytes untouched");
});

await test("changing the size with a box selected resizes that box", async () => {
  const d = doc();
  assertEq(dbg().selectedId(), textId, "box still selected after Escape");
  const size = d.getElementById("size");
  size.value = "30";
  size.dispatchEvent(new (win().Event)("input", { bubbles: true }));
  const z = dbg().zoom();
  const ann = anns().find((a) => a.id === textId);
  assert(Math.abs(ann.fontSize - 30 / z) < 0.01, `fontSize ${ann.fontSize} vs ${30 / z}`);
  const el = d.querySelector(`.ann[data-id="${textId}"]`);
  assertEq(el.style.fontSize, "30px", "box restyled in place");
});

await test("toolbar Bold applies to the selected box", async () => {
  const d = doc();
  d.getElementById("textBoldBtn").click();
  assertEq(anns().find((a) => a.id === textId)?.bold, true, "bold stored");
  assertEq(d.querySelector(`.ann[data-id="${textId}"]`).style.fontWeight, "700", "bold shown");
});

await test("Backspace in the size field does not delete the box", async () => {
  const d = doc();
  const size = d.getElementById("size");
  size.focus();
  key(size, "Backspace");
  key(size, "Delete");
  await frames();
  assert(anns().some((a) => a.id === textId), "box survives");
  size.blur();
});

await test("Trash on the mini-toolbar deletes, Undo restores", async () => {
  const d = doc();
  tool("select");
  await frames();
  if (dbg().selectedId() !== textId) {
    const el = d.querySelector(`.ann[data-id="${textId}"]`);
    const r = el.getBoundingClientRect();
    pointer(el, "pointerdown", r.left + 4, r.top + 4);
    pointer(el, "pointerup", r.left + 4, r.top + 4);
    await frames();
  }
  await waitFor(() => d.querySelector(`.annMini[data-for="${textId}"] .annMiniTrash`), 3000, "mini-toolbar");
  assert(!d.getElementById("deleteBtn").disabled, "Delete button enabled with a selection");
  d.querySelector(`.annMini[data-for="${textId}"] .annMiniTrash`).click();
  await frames();
  assert(!anns().some((a) => a.id === textId), "deleted");
  assert(!d.getElementById("undoToast").hidden, "Deleted · Undo toast shown");
  assert(d.getElementById("deleteBtn").disabled, "Delete button disabled with nothing selected");
  d.getElementById("undoToastBtn").click();
  await frames();
  const back = anns().find((a) => a.id === textId);
  assert(back, "restored by Undo");
  assertEq(back.text, "a\nb", "restored text");
});

await test("clicking inside a drawing's loop selects nothing; clicking its line selects it", async () => {
  const d = doc();
  tool("draw");
  const ov = overlay();
  const r = ov.getBoundingClientRect();
  const pts = [];
  for (let i = 0; i <= 20; i += 1) pts.push([300 + i * 5, 300]);
  for (let i = 0; i <= 20; i += 1) pts.push([400, 300 + i * 5]);
  for (let i = 0; i <= 20; i += 1) pts.push([400 - i * 5, 400]);
  for (let i = 0; i <= 20; i += 1) pts.push([300, 400 - i * 5]);
  const before = new Set(anns().map((a) => a.id));
  pointer(ov, "pointerdown", r.left + pts[0][0], r.top + pts[0][1]);
  for (const [x, y] of pts.slice(1)) pointer(ov, "pointermove", r.left + x, r.top + y);
  pointer(ov, "pointerup", r.left + 300, r.top + 300);
  await frames();
  const drawing = anns().find((a) => a.type === "drawing" && !before.has(a.id));
  assert(drawing, "drawing created");
  tool("select");
  await tapOverlay(560, 760);
  assertEq(dbg().selectedId(), null, "empty click deselects");
  await tapOverlay(350, 350);
  assertEq(dbg().selectedId(), null, "inside the loop selects nothing");
  await tapOverlay(300, 350);
  assertEq(dbg().selectedId(), drawing.id, "the line selects the drawing");
  await waitFor(() => d.querySelector(`.annMini[data-for="${drawing.id}"]`), 3000, "mini-toolbar for drawing");
});

const swatch = (color) => doc().querySelector(`#toolOptions .swatch[data-color="${color}"]`);
const savedPrefs = () => JSON.parse(win().localStorage.getItem("pdfEditor.toolPrefs") || "{}");

function drawLine(x0, y0, x1, y1, steps = 20) {
  const ov = overlay();
  const r = ov.getBoundingClientRect();
  pointer(ov, "pointerdown", r.left + x0, r.top + y0);
  for (let i = 1; i <= steps; i += 1) pointer(ov, "pointermove", r.left + x0 + ((x1 - x0) * i) / steps, r.top + y0 + ((y1 - y0) * i) / steps);
  pointer(ov, "pointerup", r.left + x1, r.top + y1);
}

await test("pen and highlighter keep their own colors; strokes use the pen's", async () => {
  const d = doc();
  tool("draw");
  await frames();
  assert(!d.getElementById("toolOptions").hidden, "settings line shown for the pen");
  swatch("#dc2626").click();
  assertEq(d.getElementById("color").value, "#dc2626");
  tool("highlight");
  await frames();
  swatch("#a3e635").click();
  assertEq(d.getElementById("color").value, "#a3e635");
  tool("draw");
  await frames();
  assertEq(d.getElementById("color").value, "#dc2626", "pen color came back");
  const before = new Set(anns().map((a) => a.id));
  drawLine(80, 600, 200, 600);
  await frames();
  assertEq(anns().find((a) => !before.has(a.id))?.color, "#dc2626");
  tool("highlight");
  await frames();
  assertEq(d.getElementById("color").value, "#a3e635", "highlighter color came back");
  const prefs = savedPrefs();
  assertEq(prefs.colors.draw, "#dc2626", "pen color saved");
  assertEq(prefs.colors.highlight, "#a3e635", "highlighter color saved");
});

await test("+ adds a color from the picker; long-press menu removes it", async () => {
  const d = doc();
  tool("draw");
  await frames();
  d.querySelector("#toolOptions .swatchAdd").click();
  const pop = d.getElementById("colorPickerPop");
  assert(!pop.hidden, "picker open");
  assertEq(pop.querySelectorAll(".colorPickerGrid .swatch").length, 40, "40-color grid");
  const hex = d.getElementById("colorPickerHex");
  hex.value = "123456";
  hex.dispatchEvent(new (win().Event)("input", { bubbles: true }));
  d.getElementById("colorPickerAddBtn").click();
  await frames();
  assert(pop.hidden, "picker closed");
  assert(swatch("#123456"), "new color in the pen palette");
  assertEq(d.getElementById("color").value, "#123456", "and in use");
  assert(savedPrefs().palettes.draw.includes("#123456"), "palette saved");
  swatch("#123456").dispatchEvent(new (win().MouseEvent)("contextmenu", { bubbles: true, cancelable: true }));
  assert(!d.getElementById("swatchMenu").hidden, "remove menu shown");
  d.getElementById("swatchMenuRemoveBtn").click();
  await frames();
  assert(!swatch("#123456"), "color removed");
  assert(!savedPrefs().palettes.draw.includes("#123456"), "removal saved");
});

await test("Save pen puts a button in the toolbar that switches straight back to that pen", async () => {
  const d = doc();
  tool("draw");
  await frames();
  swatch("#2563eb").click();
  d.querySelector('#toolOptions .widthDot[aria-label="Thickness 5"]').click();
  d.getElementById("savePenBtn").click();
  await frames();
  const fav = () => d.querySelector("#favPens .favPen");
  assert(fav() && !d.getElementById("favPens").hidden, "saved pen shown in the toolbar");
  assert(d.getElementById("savePenBtn").disabled, "Save pen shows it's saved");
  tool("highlight");
  await frames();
  fav().click();
  await frames();
  assertEq(d.querySelector(".tool.active")?.dataset.tool, "draw", "back on the pen");
  assertEq(d.getElementById("color").value, "#2563eb");
  assertEq(d.getElementById("size").value, "5");
  assertEq(savedPrefs().favorites.length, 1, "saved across launches");
  fav().dispatchEvent(new (win().MouseEvent)("contextmenu", { bubbles: true, cancelable: true }));
  d.getElementById("swatchMenuRemoveBtn").click();
  await frames();
  assert(d.getElementById("favPens").hidden, "removed");
  assertEq(savedPrefs().favorites.length, 0);
});

await test("Underline mode marks selected words with a line that saves as an Underline and reopens", async () => {
  const d = doc();
  const w = win();
  tool("highlight");
  await frames();
  d.querySelector('#toolOptions .markupChip[data-markup="underline"]').click();
  await frames();
  assertEq(savedPrefs().markup, "underline", "mode saved across launches");
  assertEq(d.querySelector("#toolOptions .markupChip.on")?.dataset.markup, "underline");
  assert(!d.getElementById("savePenBtn"), "no Save pen for line marks");
  await waitFor(() => [...d.querySelectorAll('.pageShell[data-page="1"] .textLayer span')].some((s) => s.textContent.includes("Text editing")), 10000, "text layer");
  const span = [...d.querySelectorAll('.pageShell[data-page="1"] .textLayer span')].find((s) => s.textContent.includes("Text editing"));
  const textNode = span.firstChild;
  const range = d.createRange();
  range.setStart(textNode, 0);
  range.setEnd(textNode, 12);
  const sel = w.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  const before = anns().length;
  span.dispatchEvent(new w.MouseEvent("mouseup", { bubbles: true, cancelable: true, button: 0 }));
  await waitFor(() => anns().length > before, 3000, "markup added");
  const mark = anns().find((a) => a.markup === "underline");
  assert(mark, `underline record (${JSON.stringify(anns().map((a) => [a.type, a.markup]))})`);
  assertEq(mark.type, "highlight");
  assertEq(mark.color, "#dc2626", "line color, not the yellow highlighter");
  assertEq(mark.opacity, 1);
  // "Text editing test page" is 14pt with its baseline 40pt from the top: the box must hug it.
  const bottom = mark.y + mark.h;
  assert(mark.y > 24 && mark.y < 34 && bottom > 40.5 && bottom < 47, `box ${mark.y.toFixed(1)}..${bottom.toFixed(1)} should span the words around baseline 40`);
  await frames(3);
  const el = d.querySelector(`.ann[data-id="${mark.id}"]`);
  assert(el?.classList.contains("markup") && el.querySelector("svg.markupLine polyline"), "drawn as a line on the page");
  const saved = await buildPdfFile({ baseBytes, annotations: anns(), docId: "text-edit-test", studyDeck: null, viewRotation: 0 });
  const opened = await openPdfFile(saved.bytes);
  assertEq(opened.annotations.find((a) => a.id === mark.id)?.markup, "underline", "kind after reopen");
  d.querySelector('#toolOptions .markupChip[data-markup="highlight"]').click();
  await frames();
  assertEq(savedPrefs().markup, "highlight", "back to plain highlight");
  d.body.dispatchEvent(new w.KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }));
  await frames();
  assert(!anns().some((a) => a.id === mark.id), "Undo removes the mark");
});

await test("partial eraser cuts a stroke in two; whole-object mode deletes it", async () => {
  const d = doc();
  tool("draw");
  await frames();
  const before = new Set(anns().map((a) => a.id));
  drawLine(80, 680, 400, 680, 64);
  await frames();
  const line = anns().find((a) => a.type === "drawing" && !before.has(a.id));
  assert(line, "line drawn");
  tool("erase");
  await frames();
  [...d.querySelectorAll("#toolOptions .optChip")].find((b) => b.textContent === "Partial").click();
  assertEq(savedPrefs().eraserMode, "partial");
  const range = d.getElementById("eraserSizeRange");
  range.value = "8";
  range.dispatchEvent(new (win().Event)("input", { bubbles: true }));
  assertEq(savedPrefs().eraserSize, 8);
  drawLine(240, 660, 240, 700, 10);
  await frames();
  const z = dbg().zoom();
  const pieces = anns().filter((a) => a.type === "drawing" && a.page === 1 && a.y > 640 / z && a.y < 700 / z);
  assertEq(pieces.length, 2, "two pieces left");
  assert(pieces.some((a) => a.id === line.id), "first piece keeps the id");
  [...d.querySelectorAll("#toolOptions .optChip")].find((b) => b.textContent === "Whole object").click();
  drawLine(120, 660, 120, 700, 10);
  await frames();
  assertEq(anns().filter((a) => pieces.some((p) => p.id === a.id)).length, 1, "whole mode deletes the touched piece");
});

await test("text box: drag moves it without selecting first; side and corner handles resize it", async () => {
  const d = doc();
  tool("select");
  await tapOverlay(560, 780);
  tool("text");
  await tapOverlay(100, 440);
  try {
    await waitFor(() => d.activeElement?.classList?.contains("annBody"), 4000, "text box focused");
  } catch (error) {
    throw new Error(`${error.message}; tool=${d.querySelector(".tool.active")?.dataset.tool} sel=${dbg().selectedId()} texts=${anns().filter((a) => a.type === "text").length} active=${d.activeElement?.tagName}.${d.activeElement?.className}`);
  }
  const id = dbg().selectedId();
  d.execCommand("insertText", false, "drag me around");
  key(d.activeElement, "Escape");
  tool("select");
  await tapOverlay(560, 780);
  assertEq(dbg().selectedId(), null, "deselected");
  const z = dbg().zoom();
  const start = { ...anns().find((a) => a.id === id) };
  let el = d.querySelector(`.ann[data-id="${id}"]`);
  let r = el.getBoundingClientRect();
  const body = el.querySelector(".annBody") || el;
  pointer(body, "pointerdown", r.left + 20, r.top + 10);
  pointer(body, "pointermove", r.left + 40, r.top + 25);
  pointer(body, "pointermove", r.left + 60, r.top + 40);
  pointer(body, "pointerup", r.left + 60, r.top + 40);
  await frames();
  let now = anns().find((a) => a.id === id);
  assert(Math.abs(now.x - (start.x + 40 / z)) < 0.5, `moved right: ${now.x} vs ${start.x + 40 / z}`);
  assert(Math.abs(now.y - (start.y + 30 / z)) < 0.5, `moved down: ${now.y} vs ${start.y + 30 / z}`);
  assertEq(dbg().selectedId(), id, "selected after the drag");

  const moved = { ...now };
  el = d.querySelector(`.ann[data-id="${id}"]`);
  const west = el.querySelector(".resize.w");
  assert(west, "left side handle");
  r = west.getBoundingClientRect();
  pointer(west, "pointerdown", r.left + 3, r.top + 3);
  pointer(west, "pointermove", r.left - 27, r.top + 3);
  pointer(west, "pointerup", r.left - 27, r.top + 3);
  await frames();
  now = anns().find((a) => a.id === id);
  assert(Math.abs(now.x - (moved.x - 30 / z)) < 0.5, `left edge moved: ${now.x}`);
  assert(Math.abs(now.x + now.w - (moved.x + moved.w)) < 0.5, "right edge stayed");

  d.querySelector(`.ann[data-id="${id}"] .resize.se`).scrollIntoView({ block: "center", inline: "center" });
  await frames(3);
  el = d.querySelector(`.ann[data-id="${id}"]`);
  const se = el.querySelector(".resize.se");
  const hit = d.elementFromPoint(se.getBoundingClientRect().left + 5, se.getBoundingClientRect().top + 5);
  assert(hit === se, `corner handle is on top of the move grips (got ${hit?.className})`);
  const wide = { ...now };
  r = se.getBoundingClientRect();
  pointer(se, "pointerdown", r.left + 3, r.top + 3);
  pointer(se, "pointermove", r.left + 53, r.top + 3);
  pointer(se, "pointerup", r.left + 53, r.top + 3);
  await frames();
  now = anns().find((a) => a.id === id);
  assert(Math.abs(now.w - (wide.w + 50 / z)) < 0.5, `wider: ${now.w}`);
  assertEq(now.text, "drag me around", "text untouched");
});

const dragText = () => anns().find((a) => a.type === "text" && a.text === "drag me around");

await test("a new edit hides the Deleted · Undo toast; Undo/Redo walk back through both", async () => {
  const d = doc();
  tool("draw");
  await frames();
  const before = new Set(anns().map((a) => a.id));
  drawLine(420, 540, 560, 540, 30);
  await frames();
  const line = anns().find((a) => a.type === "drawing" && !before.has(a.id));
  assert(line, "line drawn");
  tool("select");
  await frames();
  await tapOverlay(490, 540);
  assertEq(dbg().selectedId(), line.id, "line selected");
  await waitFor(() => d.querySelector(`.annMini[data-for="${line.id}"] .annMiniTrash`), 3000, "mini-toolbar");
  d.querySelector(`.annMini[data-for="${line.id}"] .annMiniTrash`).click();
  await frames();
  const toast = d.getElementById("undoToast");
  assert(!toast.hidden, "toast shown");
  tool("draw");
  await frames();
  const mid = new Set(anns().map((a) => a.id));
  drawLine(420, 570, 560, 570, 30);
  await frames();
  const second = anns().find((a) => a.type === "drawing" && !mid.has(a.id));
  assert(second, "second line drawn");
  assert(toast.hidden, "the toast's Undo would now undo the new stroke, so it's gone");
  d.getElementById("undoBtn").click();
  await frames();
  assert(!anns().some((a) => a.id === second.id), "first Undo removes the new stroke");
  assert(!anns().some((a) => a.id === line.id), "the deleted line is still deleted");
  d.getElementById("undoBtn").click();
  await frames();
  assert(anns().some((a) => a.id === line.id), "second Undo brings the deleted line back");
  d.getElementById("redoBtn").click();
  d.getElementById("redoBtn").click();
  await frames();
  assert(!anns().some((a) => a.id === line.id), "Redo deletes it again");
  assert(anns().some((a) => a.id === second.id), "and redraws the second stroke");
});

await test("picking the pen with a text box selected deselects it, so the width sets the pen", async () => {
  const d = doc();
  tool("select");
  await frames();
  const text = dragText();
  const el = d.querySelector(`.ann[data-id="${text.id}"]`);
  const r = el.getBoundingClientRect();
  pointer(el, "pointerdown", r.left + 4, r.top + 4);
  pointer(el, "pointerup", r.left + 4, r.top + 4);
  await frames();
  assertEq(dbg().selectedId(), text.id, "text box selected");
  tool("draw");
  await frames();
  assertEq(dbg().selectedId(), null, "text box deselected by the pen");
  const size = d.getElementById("size");
  size.value = "9";
  size.dispatchEvent(new (win().Event)("input", { bubbles: true }));
  assertEq(savedPrefs().sizes.draw, 9, "pen width saved");
  assertEq(dragText().fontSize, text.fontSize, "text size untouched");
  tool("highlight");
  await frames();
  assert(d.getElementById("size").value !== "9", "highlighter keeps its own width");
  tool("draw");
  await frames();
  assertEq(d.getElementById("size").value, "9", "pen width came back");
});

await test("partial eraser trims a straight two-point stroke; Undo/Redo restore and re-cut it", async () => {
  const d = doc();
  tool("draw");
  await frames();
  const before = new Set(anns().map((a) => a.id));
  drawLine(80, 740, 400, 740, 1);
  await frames();
  const line = anns().find((a) => a.type === "drawing" && !before.has(a.id));
  assert(line, "line drawn");
  assertEq(line.points.length, 2, "one straight segment");
  tool("erase");
  await frames();
  [...d.querySelectorAll("#toolOptions .optChip")].find((b) => b.textContent === "Partial").click();
  drawLine(240, 720, 240, 760, 8);
  await frames();
  const z = dbg().zoom();
  const onRow = () => anns().filter((a) => a.type === "drawing" && a.points.some((p) => Math.abs(p.y - 740 / z) < 2));
  assertEq(onRow().length, 2, "the segment was cut in two");
  const cut = onRow().find((a) => a.id === line.id);
  assert(cut, "first piece keeps the id");
  assert(Math.max(...cut.points.map((p) => p.x)) < 240 / z, "first piece ends before the eraser");
  d.getElementById("undoBtn").click();
  await frames();
  assertEq(onRow().length, 1, "Undo restores the whole line");
  assertEq(onRow()[0].points.length, 2);
  d.getElementById("redoBtn").click();
  await frames();
  assertEq(onRow().length, 2, "Redo cuts it again");
});

await test("dragging a mark past the page edge stops at the edge; a drawing's stroke moves with its box", async () => {
  const d = doc();
  tool("select");
  await tapOverlay(300, 200);
  const z = dbg().zoom();
  const pageW = overlay().getBoundingClientRect().width / z;
  const pageH = overlay().getBoundingClientRect().height / z;
  const dragBody = async (id, dx, dy) => {
    const el = d.querySelector(`.ann[data-id="${id}"]`);
    const r = el.getBoundingClientRect();
    const body = el.querySelector(".annBody") || el;
    pointer(body, "pointerdown", r.left + 20, r.top + 10);
    pointer(body, "pointermove", r.left + 20 + dx / 2, r.top + 10 + dy / 2);
    pointer(body, "pointermove", r.left + 20 + dx, r.top + 10 + dy);
    pointer(body, "pointerup", r.left + 20 + dx, r.top + 10 + dy);
    await frames();
  };
  const id = dragText().id;
  await dragBody(id, 5000, 5000);
  let now = dragText();
  assert(Math.abs(now.x + now.w - pageW) < 0.5, `right edge at the page edge: ${now.x + now.w} vs ${pageW}`);
  assert(Math.abs(now.y + now.h - pageH) < 0.5, `bottom edge at the page edge: ${now.y + now.h} vs ${pageH}`);
  await tapOverlay(300, 200);
  await dragBody(id, -5000, -5000);
  now = dragText();
  assertEq(now.x, 0, "left edge at 0");
  assertEq(now.y, 0, "top edge at 0");

  await tapOverlay(300, 200);
  const loop = anns().find((a) => a.type === "drawing" && a.points.length > 40 && a.points.some((p) => Math.abs(p.x - 300 / z) < 2));
  assert(loop, "the square loop from earlier");
  const offset = Math.min(...loop.points.map((p) => p.x)) - loop.x;
  const ov = overlay();
  const r = ov.getBoundingClientRect();
  pointer(ov, "pointerdown", r.left + 300, r.top + 350);
  pointer(ov, "pointermove", r.left - 1500, r.top + 350);
  pointer(ov, "pointerup", r.left - 1500, r.top + 350);
  await frames();
  const moved = anns().find((a) => a.id === loop.id);
  assertEq(moved.x, 0, "box stopped at the left edge");
  const movedOffset = Math.min(...moved.points.map((p) => p.x)) - moved.x;
  assert(Math.abs(movedOffset - offset) < 0.01, `stroke stays inside its box: offset ${movedOffset} vs ${offset}`);
  assert(Math.abs(moved.y - loop.y) < 0.01, "a straight-left drag doesn't move it vertically");
});

await test("Undo after rotating the view restores marks in the rotated view", async () => {
  const d = doc();
  const text = dragText();
  const box = { x: text.x, y: text.y, w: text.w, h: text.h };
  if (dbg().selectedId() !== text.id) {
    const el = d.querySelector(`.ann[data-id="${text.id}"]`);
    const r = el.getBoundingClientRect();
    pointer(el, "pointerdown", r.left + 4, r.top + 4);
    pointer(el, "pointerup", r.left + 4, r.top + 4);
    await frames();
  }
  assertEq(dbg().selectedId(), text.id, "text box selected");
  d.getElementById("deleteBtn").click();
  await frames();
  assert(!dragText(), "deleted");
  const rotate = () => d.getElementById("rotateBtn").onclick();
  await rotate();
  await frames(3);
  d.getElementById("undoBtn").click();
  await frames();
  assert(dragText(), "Undo brings it back");
  for (let i = 0; i < 3; i += 1) {
    await rotate();
    await frames(2);
  }
  const back = dragText();
  const near = (a, b) => Math.abs(a - b) < 0.5;
  assert(
    near(back.x, box.x) && near(back.y, box.y) && near(back.w, box.w) && near(back.h, box.h),
    `after a full turn it's where it started: ${JSON.stringify(box)} vs ${JSON.stringify({ x: back.x, y: back.y, w: back.w, h: back.h })}`,
  );
});

await test("Ctrl+wheel past max zoom: one notch back zooms out right away", async () => {
  const d = doc();
  const viewer = d.getElementById("viewer");
  const r = viewer.getBoundingClientRect();
  const wheel = (deltaY) =>
    viewer.dispatchEvent(new (win().WheelEvent)("wheel", {
      deltaY,
      ctrlKey: true,
      clientX: r.left + r.width / 2,
      clientY: r.top + r.height / 2,
      bubbles: true,
      cancelable: true,
    }));
  const live = () => win().pdfEditorZoom.getLiveZoom();
  for (let i = 0; i < 60; i += 1) wheel(-100);
  assert(Math.abs(live() - 3) < 1e-6, `capped at max (${live()})`);
  wheel(100);
  assert(live() < 2.9, `one notch out leaves max immediately (${live()})`);
  await waitFor(() => Math.abs(win().pdfEditorZoom.getZoom() - live()) < 0.01, 5000, "zoom commit");
  for (let i = 0; i < 60; i += 1) wheel(100);
  const floor = live();
  wheel(-100);
  assert(live() > floor + 0.01, `one notch in leaves min immediately (${floor} → ${live()})`);
});

await test("opening another file after rotating the view shows it upright, marks in place", async () => {
  const d = doc();
  const w = win();
  await d.getElementById("rotateBtn").onclick();
  await frames(2);
  assertEq(dbg().rotation(), 90, "view turned");
  const tag = Date.now().toString(36);
  const { PDFDocument } = w.PDFLib;
  const pdf = await PDFDocument.create();
  pdf.addPage(w.Array.of(500, 700));
  const { bytes } = await buildPdfFile({
    baseBytes: await pdf.save(),
    annotations: [{ id: "up1", type: "highlight", page: 1, x: 50, y: 60, w: 100, h: 20, color: "#ffe600" }],
    docId: `upright-${tag}`,
    studyDeck: null,
    viewRotation: 0,
  });
  const input = d.getElementById("pdfFile");
  const dt = new w.DataTransfer();
  dt.items.add(new w.File([bytes], `upright-${tag}.pdf`, { type: "application/pdf" }));
  input.files = dt.files;
  input.dispatchEvent(new w.Event("change"));
  await waitFor(() => d.getElementById("fileNameLabel").textContent.includes(tag) && !dbg().opening() && anns().some((a) => a.id === "up1"), 30000, "second file open");
  assertEq(dbg().rotation(), 0, "new file starts upright");
  const a = anns().find((x) => x.id === "up1");
  assertEq(JSON.stringify([a.x, a.y, a.w, a.h].map(Math.round)), JSON.stringify([50, 60, 100, 20]), "embedded mark read without a turn");
});

finish("text-edit");
