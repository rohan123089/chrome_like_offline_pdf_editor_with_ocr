import { createHarness } from "./harness.js";
import { buildPdfFile } from "../js/core/saveEngine.js";
import { reconcileChildren, keyed } from "../js/home/reconcile.js";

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
const thumbs = () => [...doc().querySelectorAll("#thumbs .thumb")];
const painted = () => thumbs().filter((t) => t.dataset.painted === "1").length;
const buildInfo = () => JSON.stringify({ painted: painted(), n: thumbs().length, ...dbg().thumbBuild() });
const runTag = Date.now().toString(36);

async function makePdf(pages, width, label, annotations = []) {
  const { PDFDocument, StandardFonts } = win().PDFLib;
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pages; i += 1) {
    const page = pdf.addPage(win().Array.of(width, 600));
    page.drawText(`${label} ${i}`, { x: 30, y: 540, size: 24, font });
  }
  const base = await pdf.save();
  if (!annotations.length) return base;
  const { bytes } = await buildPdfFile({ baseBytes: base, annotations, docId: `${label}-${runTag}`, studyDeck: null, viewRotation: 0 });
  return bytes;
}

function openFile(bytes, name) {
  const d = doc();
  const w = win();
  const input = d.getElementById("pdfFile");
  const dt = new w.DataTransfer();
  dt.items.add(new w.File([bytes], name, { type: "application/pdf" }));
  input.files = dt.files;
  input.dispatchEvent(new w.Event("change"));
}

const label = () => doc().getElementById("fileNameLabel").textContent;
let bytesA = null;
let bytesB = null;

await test("boot", async () => {
  await waitFor(() => win()?.__pdfEditorBooted && win().__pdfEditorDebug, 45000, "editor boot");
  bytesA = await makePdf(150, 420, "Alpha");
  bytesB = await makePdf(3, 560, "Bravo", [
    { id: "b1", type: "highlight", page: 1, x: 30, y: 60, w: 160, h: 20, color: "#ffe600" },
    { id: "b2", type: "highlight", page: 1, x: 30, y: 120, w: 160, h: 20, color: "#ffe600" },
  ]);
});

await test("opening B while A's thumbnails are still building shows B's pages in the sidebar", async () => {
  openFile(bytesA, `alpha-${runTag}.pdf`);
  await waitFor(() => label().includes(`alpha-${runTag}`) && thumbs().length === 150, 30000, "A laid out");
  assert(painted() < 150, `A still building when B opens (painted=${painted()})`);
  openFile(bytesB, `bravo-${runTag}.pdf`);
  await waitFor(() => label().includes(`bravo-${runTag}`) && !dbg().opening(), 30000, "B open");
  await waitFor(() => thumbs().length === 3 && painted() === 3, 10000, "B's 3 thumbnails painted");
  await frames(10);
  assertEq(thumbs().length, 3, "no late A thumbnails appended");
  assertEq(JSON.stringify(thumbs().map((t) => t.dataset.page)), JSON.stringify(["1", "2", "3"]), "B's page numbers");
  const c = thumbs()[0].querySelector("canvas");
  assert(c.width > c.height * 0.8, `B's (wide) page shape in the thumbnail (${c.width}x${c.height})`);
});

await test("re-rendering keeps unchanged annotation nodes (no overlay wipe)", async () => {
  doc().querySelector('[data-tool="select"]')?.click();
  await waitFor(() => doc().querySelectorAll(".ann.highlight").length === 2, 5000, "B's highlights mounted");
  await frames(4);
  const node = (id) => doc().querySelector(`.ann[data-id="${id}"]`);
  const b2 = node("b2");
  // Selecting b1 re-renders the annotations; b2 didn't change, so its node must survive.
  node("b1").click();
  await frames(4);
  assertEq(dbg().selectedId(), "b1", "b1 selected");
  assert(node("b2") === b2, "b2's node was kept across the selection re-render");
  // Scrolling re-paints pages, which re-renders annotations too.
  const viewer = doc().getElementById("viewer");
  viewer.scrollTop += 300;
  await frames(8);
  viewer.scrollTop = 0;
  await new Promise((r) => setTimeout(r, 400));
  assert(node("b2") === b2, "b2's node was kept across page repaints");
});

await test("switching back to A paints its sidebar from the cache", async () => {
  openFile(bytesA, `alpha-${runTag}.pdf`);
  await waitFor(() => label().includes(`alpha-${runTag}`) && !dbg().opening() && thumbs().length === 150, 30000, "A reopened");
  try {
    await waitFor(() => painted() === 150, 30000, "A fully painted");
  } catch (error) {
    throw new Error(`${error.message} ${buildInfo()}`);
  }
  // Bitmaps are cached asynchronously after each paint; wait until all of A's are in.
  await waitFor(() => dbg().thumbBuild().cached >= 150, 10000, `A's 150 bitmaps cached ${buildInfo()}`);

  openFile(bytesB, `bravo-${runTag}.pdf`);
  await waitFor(() => label().includes(`bravo-${runTag}`) && !dbg().opening() && painted() === 3, 15000, "B again");
  const hitsBefore = dbg().thumbBuild().cacheHits;
  openFile(bytesA, `alpha-${runTag}.pdf`);
  await waitFor(() => label().includes(`alpha-${runTag}`) && !dbg().opening() && thumbs().length === 150 && painted() === 150, 30000, "A from cache");
  const info = dbg().thumbBuild();
  assertEq(info.cacheHits - hitsBefore, 150, `every A thumbnail came from the cache ${buildInfo()}`);
  assert(info.cached <= info.cacheLimit, `cache stays within its LRU bound (${info.cached}/${info.cacheLimit})`);
  const c = thumbs()[0].querySelector("canvas");
  assert(c.height > c.width * 1.2, `A's tall page shape, not B's (${c.width}x${c.height})`);
});

await test("resizing the window during a build still ends with every thumbnail", async () => {
  const bytesC = await makePdf(60, 400, "Charlie");
  openFile(bytesC, `charlie-${runTag}.pdf`);
  await waitFor(() => label().includes(`charlie-${runTag}`) && thumbs().length === 60, 30000, "C laid out");
  for (const w of ["900px", "1100px", "1000px", "1200px"]) {
    iframe.style.width = w;
    win().dispatchEvent(new (win().Event)("resize"));
    await new Promise((r) => setTimeout(r, 120));
  }
  try {
    await waitFor(() => painted() === 60, 45000, "all 60 painted");
  } catch (error) {
    throw new Error(`${error.message} ${buildInfo()}`);
  }
  assertEq(thumbs().length, 60, "60 thumbnails");
});

await test("Home reconcile keeps unchanged cards and never drops a thumbnail", async () => {
  const card = (rel, meta, img) => {
    const b = document.createElement("button");
    b.className = "homeCard";
    b.dataset.rel = rel;
    const box = document.createElement("span");
    box.className = `homeThumb${img ? " loaded" : ""}`;
    box.dataset.key = `${rel}|${meta}`;
    if (img) {
      const i = document.createElement("img");
      i.src = img;
      box.append(i);
    }
    const m = document.createElement("span");
    m.className = "homeCardMeta";
    m.textContent = meta;
    b.append(box, m);
    return keyed(b, `file:${rel}`);
  };
  const grid = (cards) => {
    const g = document.createElement("div");
    g.append(...cards);
    return keyed(g, "items:grid", { box: true });
  };
  const host = document.createElement("div");
  const pic = "data:image/gif;base64,R0lGODlhAQABAAAAACw=";
  reconcileChildren(host, [grid([card("a.pdf", "1 page", pic), card("b.pdf", "2 pages", pic)])]);
  const [a1, b1] = host.querySelectorAll(".homeCard");
  const imgA = a1.querySelector("img");
  const imgB = b1.querySelector("img");

  reconcileChildren(host, [grid([card("a.pdf", "1 page", pic), card("b.pdf", "2 pages", pic)])]);
  const [a2, b2] = host.querySelectorAll(".homeCard");
  assert(a2 === a1 && b2 === b1, "unchanged cards are the same nodes");

  // b was saved: new size/date → new thumbnail key, picture not rendered yet.
  reconcileChildren(host, [grid([card("a.pdf", "1 page", pic), card("b.pdf", "3 pages", null)])]);
  const [a3, b3] = host.querySelectorAll(".homeCard");
  assert(a3 === a1, "the other card is untouched");
  assert(b3 !== b1 && b3.querySelector(".homeCardMeta").textContent === "3 pages", "the changed card shows its new text");
  assert(b3.querySelector("img") === imgB && b3.querySelector(".homeThumb").dataset.staleImg === "1", "the old picture stays until the new one is ready");
  assert(a3.querySelector("img") === imgA, "a's image element was never replaced");

  reconcileChildren(host, [grid([card("b.pdf", "3 pages", null)])]);
  assertEq(host.querySelectorAll(".homeCard").length, 1, "removed cards go away");
});

finish("sidebar");
