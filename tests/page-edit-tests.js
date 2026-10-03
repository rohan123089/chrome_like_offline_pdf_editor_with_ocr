import { createHarness } from "./harness.js";
import { buildPdfFile } from "../js/core/saveEngine.js";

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

const iframe = document.getElementById("editorFrame");
iframe.src = "../chrome_like_offline_pdf_editor.html";
const doc = () => iframe.contentDocument;
const win = () => iframe.contentWindow;
const dbg = () => win().__pdfEditorDebug;
const anns = () => dbg().annotations();
const pageOf = (id) => anns().find((a) => a.id === id)?.page ?? null;
const frames = (n = 2) =>
  new Promise((resolve) => {
    const step = (k) => (k <= 0 ? resolve() : win().requestAnimationFrame(() => step(k - 1)));
    step(n);
  });
const thumbs = () => [...doc().querySelectorAll("#thumbs .thumb")];
const shellPages = () => [...doc().querySelectorAll("#pages .pageShell")].map((s) => Number(s.dataset.page));

function pointer(target, type, x, y) {
  const w = win();
  target.dispatchEvent(new w.PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    composed: true,
    clientX: x,
    clientY: y,
    pointerId: 7,
    pointerType: "mouse",
    isPrimary: true,
    button: 0,
    buttons: type === "pointerup" ? 0 : 1,
  }));
}

/** "Page N body" text of every page in the bytes the app would save. */
async function savedPageLabels() {
  await dbg().pageEditsIdle();
  const bytes = dbg().pdfBytes();
  const pdf = await win().pdfjsLib.getDocument({ data: bytes }).promise;
  const labels = [];
  for (let i = 1; i <= pdf.numPages; i += 1) {
    const page = await pdf.getPage(i);
    const text = (await page.getTextContent()).items.map((t) => t.str).join(" ");
    labels.push(Number(/Page (\d+) body/.exec(text)?.[1] || 0));
  }
  await pdf.destroy();
  return labels;
}

async function savedRotations() {
  await dbg().pageEditsIdle();
  const pdf = await win().PDFLib.PDFDocument.load(dbg().pdfBytes());
  return pdf.getPages().map((p) => p.getRotation().angle);
}

/** Drag thumbnail `from` (1-based) so it lands at position `to`, the way a mouse does. */
async function dragThumb(from, to) {
  const list = thumbs();
  const src = list[from - 1];
  // Keep the drop point away from the sidebar's auto-scroll edges.
  const others0 = list.filter((t) => t !== src);
  (others0[to - 1] || others0[others0.length - 1]).scrollIntoView({ block: "center" });
  await frames(3);
  const r = src.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y0 = r.top + r.height / 2;
  pointer(src, "pointerdown", x, y0);
  pointer(src, "pointermove", x, y0 + 14);
  await frames();
  // The gap goes before the first other thumbnail whose middle is below the pointer.
  const others = list.filter((t) => t !== src);
  const before = others[to - 1];
  const tr = (before || others[others.length - 1]).getBoundingClientRect();
  const y = before ? tr.top + tr.height * 0.25 : tr.top + tr.height * 0.75;
  pointer(src, "pointermove", x, y);
  await frames(3);
  pointer(src, "pointerup", x, y);
}

const runTag = Date.now().toString(36);

await test("boot + open a 5-page PDF with highlights on pages 1 and 3", async () => {
  await waitFor(() => win()?.__pdfEditorBooted && win().__pdfEditorDebug, 45000, "editor boot");
  const d = doc();
  const w = win();
  const { PDFDocument, StandardFonts } = w.PDFLib;
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 5; i += 1) {
    const page = pdf.addPage(w.Array.of(400, 520));
    page.drawText(`Page ${i} body`, { x: 40, y: 460, size: 18, font });
  }
  const base = await pdf.save();
  const { bytes } = await buildPdfFile({
    baseBytes: base,
    annotations: [
      { id: "h1", type: "highlight", page: 1, x: 40, y: 40, w: 160, h: 20, color: "#ffe600" },
      { id: "h3", type: "highlight", page: 3, x: 40, y: 40, w: 160, h: 20, color: "#ffe600" },
    ],
    // Unique per run: the previous run's restored session and journal must not stand in for this file.
    docId: `page-edit-${runTag}`,
    studyDeck: null,
    viewRotation: 0,
  });
  const input = d.getElementById("pdfFile");
  const dt = new w.DataTransfer();
  dt.items.add(new w.File([bytes], `page-edit-${runTag}.pdf`, { type: "application/pdf" }));
  input.files = dt.files;
  input.dispatchEvent(new w.Event("change"));
  await waitFor(
    () => d.getElementById("fileNameLabel").textContent.includes(runTag) && !dbg().opening() && thumbs().length === 5,
    30000,
    "PDF open with 5 thumbnails",
  );
  try {
    await waitFor(() => anns().length === 2, 5000, "annotations imported");
  } catch (error) {
    throw new Error(`${error.message}; anns=${JSON.stringify(anns().map((a) => [a.id, a.type, a.page]))}`);
  }
  assertEq(pageOf("h1"), 1, "h1 on page 1");
  assertEq(pageOf("h3"), 3, "h3 on page 3");
  d.getElementById("thumbTab")?.click();
  if (!(thumbs()[0].getBoundingClientRect().height > 0)) d.getElementById("sidebarToggle")?.click();
  try {
    await waitFor(() => thumbs()[0].getBoundingClientRect().height > 0, 3000, "visible thumbnails");
    await frames(20); // sidebar slide-in
  } catch (error) {
    const pages = d.getElementById("pages");
    throw new Error(`${error.message}; body=${d.body.className} pages=${pages?.className} pagesH=${pages?.getBoundingClientRect().height} stage=${d.getElementById("debugStage")?.textContent}`);
  }
  // Two-page view is a remembered preference (another suite may have left it on); these checks
  // rely on one page per row for "the page in view".
  if (d.getElementById("twoPageBtn")?.classList.contains("active")) {
    d.getElementById("twoPageBtn").click();
    await waitFor(() => !d.getElementById("pages").classList.contains("twoPage"), 5000, "single-page view");
    await frames(4);
  }
});

await test("dragging page 1 to slot 3 updates the screen at once and the file after", async () => {
  await dragThumb(1, 3);
  // Synchronously after the drop: numbering and annotations already follow.
  assertEq(JSON.stringify(thumbs().map((t) => t.dataset.page)), JSON.stringify(["1", "2", "3", "4", "5"]), "thumbs renumbered");
  assertEq(JSON.stringify(shellPages()), JSON.stringify([1, 2, 3, 4, 5]), "page shells renumbered");
  assertEq(pageOf("h1"), 3, "h1 follows its page to 3");
  assertEq(pageOf("h3"), 2, "h3 shifts up to 2");
  assertEq(JSON.stringify(await savedPageLabels()), JSON.stringify([2, 3, 1, 4, 5]), "saved page order");
  assertEq(dbg().pageCount(), 5, "page count");
  assert(!dbg().pageStructurePending(), "painting resumed");
  assert(!doc().querySelector(".thumbGhost.lifted"), "no lifted copy left behind");
});

await test("two quick moves (Alt+Down twice) compose into one consistent file", async () => {
  const d = doc();
  d.getElementById("viewer").scrollTop = 0;
  await frames(3);
  const key = () => d.body.dispatchEvent(new (win().KeyboardEvent)("keydown", { key: "ArrowDown", altKey: true, bubbles: true, cancelable: true }));
  key();
  await frames(2);
  key();
  // The page in view (original page 2) stays in view and moves down twice: [2,3,1] → [3,2,1] → [3,1,2].
  assertEq(pageOf("h3"), 1, "h3 (original page 3) now first");
  assertEq(pageOf("h1"), 2, "h1 (original page 1) now second");
  assertEq(JSON.stringify(await savedPageLabels()), JSON.stringify([3, 1, 2, 4, 5]), "saved order after both moves");
});

await test("delete from the thumbnail, then Undo restores page and annotation", async () => {
  const d = doc();
  const victim = thumbs()[1]; // page 2 holds h1
  victim.querySelector('[data-thumb-action="delete"]').click();
  await waitFor(() => thumbs().length === 4, 3000, "thumbnail removed");
  assertEq(pageOf("h1"), null, "h1 removed with its page");
  assert(!d.getElementById("undoToast").hidden, "undo toast shown");
  assertEq(JSON.stringify(await savedPageLabels()), JSON.stringify([3, 2, 4, 5]), "page deleted from the file");
  d.getElementById("undoToastBtn").click();
  await waitFor(() => thumbs().length === 5, 3000, "thumbnail restored");
  assertEq(pageOf("h1"), 2, "h1 back on page 2");
  assertEq(JSON.stringify(await savedPageLabels()), JSON.stringify([3, 1, 2, 4, 5]), "file restored");
  assertEq(JSON.stringify(shellPages()), JSON.stringify([1, 2, 3, 4, 5]), "shells restored");
});

await test("rotate and duplicate from the thumbnail actions", async () => {
  thumbs()[0].querySelector('[data-thumb-action="rotate"]').click();
  await frames();
  assertEq(JSON.stringify(await savedRotations()), JSON.stringify([90, 0, 0, 0, 0]), "page 1 turned in the file");
  // 400×520 page turned clockwise: the 160×20 band at (40,40) becomes 20×160 at (520−40−20, 40).
  const h3 = anns().find((a) => a.id === "h3");
  const box = [h3.x, h3.y, h3.w, h3.h].map((v) => Math.round(v * 100) / 100);
  assertEq(JSON.stringify(box), JSON.stringify([460, 40, 20, 160]), "h3 turns with its page");
  const h1 = anns().find((a) => a.id === "h1");
  assertEq(JSON.stringify([h1.x, h1.y, h1.w, h1.h]), JSON.stringify([40, 40, 160, 20]), "h1 on an unturned page is untouched");
  thumbs()[1].querySelector('[data-thumb-action="duplicate"]').click();
  await waitFor(() => thumbs().length === 6, 3000, "duplicate thumbnail added");
  assertEq(JSON.stringify(await savedPageLabels()), JSON.stringify([3, 1, 1, 2, 4, 5]), "copy placed after the original");
  assertEq(dbg().pageCount(), 6, "six pages");
  assertEq(pageOf("h3"), 1, "h3 stays on page 1");
  assertEq(pageOf("h1"), 2, "h1 stays on the original, not the copy");
});

finish("page-edit");
