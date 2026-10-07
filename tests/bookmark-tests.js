import { createHarness } from "./harness.js";
import { writeOutline } from "../js/core/outlineTree.js";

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
const frames = (n = 2) =>
  new Promise((resolve) => {
    const step = (k) => (k <= 0 ? resolve() : win().requestAnimationFrame(() => step(k - 1)));
    step(n);
  });
const rows = () => [...doc().querySelectorAll("#outline .outlineRow")];
const shown = () => rows().map((r) => `${"-".repeat(Number(r.dataset.depth))}${r.querySelector(".outlineItem")?.textContent ?? ""}`).join("|");
const rowOf = (title) => rows().find((r) => r.querySelector(".outlineItem")?.textContent === title);
const labelOf = (title) => rowOf(title)?.querySelector(".outlineItem");
const findNode = (items, title) => {
  for (const n of items) {
    if (n.title === title) return n;
    const hit = findNode(n.items, title);
    if (hit) return hit;
  }
  return null;
};

function key(target, k, opts = {}) {
  target.dispatchEvent(new (win().KeyboardEvent)("keydown", { key: k, bubbles: true, cancelable: true, ...opts }));
}

/** Titles (nesting as dashes) and target pages of the outline in some bytes, as pdf.js reads them. */
async function outlineIn(bytes) {
  // pdf.js transfers the buffer to its worker; keep the caller's bytes usable.
  const pdf = await win().pdfjsLib.getDocument({ data: bytes.slice() }).promise;
  const lines = [];
  const walk = async (items, depth) => {
    for (const it of items || []) {
      let dest = it.dest;
      if (typeof dest === "string") dest = await pdf.getDestination(dest);
      const page = Array.isArray(dest) ? (await pdf.getPageIndex(dest[0]).catch(() => -1)) + 1 : 0;
      lines.push(`${"-".repeat(depth)}${it.title}@${page}`);
      await walk(it.items, depth + 1);
    }
  };
  await walk(await pdf.getOutline(), 0);
  await pdf.destroy();
  return lines.join("|");
}

async function openBytes(bytes, name) {
  const d = doc();
  const w = win();
  const input = d.getElementById("pdfFile");
  const dt = new w.DataTransfer();
  dt.items.add(new w.File([bytes], name, { type: "application/pdf" }));
  input.files = dt.files;
  input.dispatchEvent(new w.Event("change"));
  await waitFor(() => d.getElementById("fileNameLabel").textContent.includes(name.replace(/\.pdf$/, "")) && !dbg().opening() && dbg().pageCount() > 0, 30000, `${name} open`);
}

const runTag = Date.now().toString(36);

await test("boot + open a PDF with nested bookmarks; the Outline tab lists them, nothing changed yet", async () => {
  await waitFor(() => win()?.__pdfEditorBooted && win().__pdfEditorDebug, 45000, "editor boot");
  const d = doc();
  const w = win();
  const { PDFDocument, StandardFonts } = w.PDFLib;
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 6; i += 1) pdf.addPage(w.Array.of(400, 520)).drawText(`Page ${i} body`, { x: 40, y: 460, size: 18, font });
  writeOutline(w.PDFLib, pdf, [
    { title: "Intro", page: 1 },
    { title: "Cortex", page: 2, items: [{ title: "Cortisol", page: 3 }, { title: "Aldosterone", page: 4 }] },
    { title: "Medulla", page: 5 },
  ]);
  await openBytes(await pdf.save(), `bookmarks-${runTag}.pdf`);
  d.getElementById("outlineTab").click();
  if (!(d.getElementById("outline").getBoundingClientRect().width > 0)) d.getElementById("sidebarToggle")?.click();
  await waitFor(() => rows().length === 5, 8000, "outline rows");
  await frames(20);
  assertEq(shown(), "Intro|Cortex|-Cortisol|-Aldosterone|Medulla");
  assert(d.getElementById("outlineAddBtn"), "Add bookmark button");
  assertEq(dbg().outline().dirty, false, "reading isn't an edit");
  assertEq(await outlineIn(await dbg().fileBytes()), "Intro@1|Cortex@2|-Cortisol@3|-Aldosterone@4|Medulla@5", "file's outline saved as it was");
});

await test("Ctrl+B bookmarks the page in view and opens the name for typing", async () => {
  const d = doc();
  d.querySelector('.pageShell[data-page="6"]').scrollIntoView({ block: "start" });
  await frames(6);
  d.activeElement?.blur?.();
  key(d.body, "b", { ctrlKey: true });
  await waitFor(() => d.querySelector("#outline .outlineRename"), 3000, "rename box");
  const input = d.querySelector("#outline .outlineRename");
  assertEq(input.value, "Page 6", "default name");
  input.value = "Summary";
  key(input, "Enter");
  await frames();
  assertEq(shown(), "Intro|Cortex|-Cortisol|-Aldosterone|Medulla|Summary", "placed after the last bookmark before page 6");
  const node = findNode(dbg().outline().items, "Summary");
  assertEq(node.page, 6);
  assert(dbg().outline().dirty, "now an edit");
  assert(dbg().docFile().dirty, "document marked changed");
});

await test("Alt+Up moves it, Alt+Right nests it, Alt+Left takes it back out", async () => {
  key(labelOf("Summary"), "ArrowUp", { altKey: true });
  await frames();
  assertEq(shown(), "Intro|Cortex|-Cortisol|-Aldosterone|Summary|Medulla");
  key(labelOf("Summary"), "ArrowRight", { altKey: true });
  await frames();
  assertEq(shown(), "Intro|Cortex|-Cortisol|-Aldosterone|-Summary|Medulla", "nested under Cortex");
  assertEq(doc().activeElement, labelOf("Summary"), "focus follows the bookmark");
  key(labelOf("Summary"), "ArrowLeft", { altKey: true });
  await frames();
  assertEq(shown(), "Intro|Cortex|-Cortisol|-Aldosterone|Summary|Medulla");
});

await test("drag a bookmark onto another to nest it, between two to reorder", async () => {
  const w = win();
  const drag = (fromTitle, toTitle, fraction) => {
    const src = rowOf(fromTitle);
    const dst = rowOf(toTitle);
    const dt = new w.DataTransfer();
    const r = dst.getBoundingClientRect();
    const y = r.top + r.height * fraction;
    src.dispatchEvent(new w.DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: dt }));
    dst.dispatchEvent(new w.DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + 20, clientY: y }));
    dst.dispatchEvent(new w.DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + 20, clientY: y }));
    src.dispatchEvent(new w.DragEvent("dragend", { bubbles: true, dataTransfer: dt }));
  };
  drag("Medulla", "Intro", 0.5);
  await frames();
  assertEq(shown(), "Intro|-Medulla|Cortex|-Cortisol|-Aldosterone|Summary", "dropped in the middle: nested");
  drag("Summary", "Intro", 0.1);
  await frames();
  assertEq(shown(), "Summary|Intro|-Medulla|Cortex|-Cortisol|-Aldosterone", "dropped on the top edge: before");
  drag("Cortex", "Medulla", 0.5);
  await frames();
  assertEq(shown(), "Summary|Intro|-Medulla|--Cortex|---Cortisol|---Aldosterone", "children travel with their parent");
  drag("Intro", "Cortisol", 0.5);
  await frames();
  assertEq(shown(), "Summary|Intro|-Medulla|--Cortex|---Cortisol|---Aldosterone", "can't drop a bookmark inside its own child");
});

await test("rename by double-click; delete from the ⋯ menu; Undo brings it back", async () => {
  const d = doc();
  labelOf("Aldosterone").dispatchEvent(new (win().MouseEvent)("dblclick", { bubbles: true, cancelable: true }));
  const input = d.querySelector("#outline .outlineRename");
  assert(input, "rename box");
  input.value = "Aldosterone (RAAS)";
  key(input, "Enter");
  await frames();
  assert(labelOf("Aldosterone (RAAS)"), "renamed");
  rowOf("Cortex").querySelector(".outlineMore").click();
  await frames();
  const items = [...d.querySelectorAll(".outlineMenu button")];
  const del = items.find((b) => b.dataset.action === "delete");
  assertEq(del.textContent, "Delete with nested bookmarks");
  assert(items.find((b) => b.dataset.action === "down").disabled, "only child: can't move down");
  del.click();
  await frames();
  assertEq(shown(), "Summary|Intro|-Medulla", "removed with its children");
  assert(!d.getElementById("undoToast").hidden, "undo toast");
  d.getElementById("undoToastBtn").click();
  await frames();
  assertEq(shown(), "Summary|Intro|-Medulla|--Cortex|---Cortisol|---Aldosterone (RAAS)");
  assert(!d.querySelector(".outlineMenu"), "menu closed");
});

await test("a page delete renumbers bookmarks set here; Undo puts them back", async () => {
  const d = doc();
  const thumbs = () => [...d.querySelectorAll("#thumbs .thumb")];
  thumbs()[0].querySelector('[data-thumb-action="delete"]').click();
  await waitFor(() => thumbs().length === 5, 3000, "page removed");
  await dbg().pageEditsIdle();
  assertEq(findNode(dbg().outline().items, "Summary").page, 5, "page 6 is now page 5");
  assertEq(shown(), "Summary|Intro|-Medulla|--Cortex|---Cortisol|---Aldosterone (RAAS)", "tree kept");
  d.getElementById("undoToastBtn").click();
  await waitFor(() => thumbs().length === 6, 3000, "page restored");
  await dbg().pageEditsIdle();
  assertEq(findNode(dbg().outline().items, "Summary").page, 6, "back on page 6");
  d.getElementById("outlineTab").click();
  await frames(4);
});

await test("the saved file carries the edited outline; reopening shows it", async () => {
  const bytes = await dbg().fileBytes();
  const expected = "Summary@6|Intro@1|-Medulla@5|--Cortex@2|---Cortisol@3|---Aldosterone (RAAS)@4";
  assertEq(await outlineIn(bytes), expected, "pdf.js reads the new outline with working targets");
  await openBytes(bytes, `bookmarks-saved-${runTag}.pdf`);
  doc().getElementById("outlineTab").click();
  await waitFor(() => rows().length >= 3, 8000, "outline rows after reopen");
  await frames(4);
  // Medulla was open, so its child shows; Cortex's children show too (its /Count is positive).
  assertEq(shown(), "Summary|Intro|-Medulla|--Cortex|---Cortisol|---Aldosterone (RAAS)");
  const shell5 = () => doc().querySelector('.pageShell[data-page="5"]');
  await waitFor(() => shell5(), 8000, "page 5 laid out");
  labelOf("Medulla").click();
  const offset = () => Math.abs(shell5().getBoundingClientRect().top - doc().getElementById("viewer").getBoundingClientRect().top);
  await waitFor(() => offset() < 120, 4000, "scrolled to page 5").catch(() => {
    throw new Error(`clicking a bookmark goes to its page (page 5 is ${Math.round(offset())}px from the top)`);
  });
});

finish("bookmarks");
