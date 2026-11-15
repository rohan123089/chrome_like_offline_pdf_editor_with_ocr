/**
 * Writing comfort presets + per-surface prefs (Node).
 * Run: node tests/writing-comfort-tests.mjs
 */
import { createNodeHarness } from "./node-harness.mjs";
import {
  DEFAULT_FONT_IDS,
  PRESETS,
  STORAGE_KEY,
  SURFACES,
  applyComfortCssVars,
  clearComfortCache,
  defaultComfort,
  getAllComfort,
  getComfort,
  getComfortFont,
  lastPersistOk,
  listComfortFonts,
  normalizeComfort,
  normalizeHex,
  normalizeSurface,
  prefsFromPreset,
  resetComfort,
  resolveFontStack,
  setComfort,
} from "../js/core/writingComfort.js";

const { test, finish, assert, assertEq, assertApprox } = createNodeHarness("writing-comfort");

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    raw: map,
  };
}

function fakeElement() {
  const attrs = new Map();
  const props = new Map();
  return {
    attrs,
    props,
    style: {
      setProperty: (k, v) => props.set(k, String(v)),
      getPropertyValue: (k) => props.get(k) || "",
    },
    setAttribute: (k, v) => attrs.set(k, String(v)),
    removeAttribute: (k) => attrs.delete(k),
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
  };
}

clearComfortCache();

await test("PRESETS cover standard, comfort, dim with expected defaults", () => {
  assertEq(Object.keys(PRESETS).sort().join(","), "comfort,dim,standard");
  assertEq(PRESETS.standard.textColor.toLowerCase(), "#1f1b16");
  assertEq(PRESETS.comfort.textColor.toLowerCase(), "#2b2620");
  assertEq(PRESETS.comfort.pageColor.toLowerCase(), "#f6f1e7");
  assertApprox(PRESETS.comfort.lineHeight, 1.65, 0.001);
  assert(PRESETS.dim.brightness < 1, "dim lowers brightness");
  assertEq(PRESETS.dim.pdfTint, "dim");
  assertEq(PRESETS.standard.pdfTint, null);
  assertEq(PRESETS.comfort.pdfTint, "warm");
});

await test("surfaces are note, pdf, app", () => {
  assertEq(SURFACES.join(","), "note,pdf,app");
  assertEq(normalizeSurface("PDF"), "pdf");
  assertEq(normalizeSurface("weird"), "note");
});

await test("defaultComfort uses Standard + theme-A font trio", () => {
  const d = defaultComfort("note");
  assertEq(d.preset, "standard");
  assertEq(d.fontId, DEFAULT_FONT_IDS.fontId);
  assertEq(d.appFontId, DEFAULT_FONT_IDS.appFontId);
  assertEq(d.monoFontId, DEFAULT_FONT_IDS.monoFontId);
  assertEq(d.fontSizePx, 16);
  assertApprox(d.lineHeight, 1.5, 0.001);
});

await test("prefsFromPreset expands comfort / dim visuals", () => {
  const c = prefsFromPreset("comfort", { fontId: "literata", fontSizePx: 18 });
  assertEq(c.preset, "comfort");
  assertEq(c.fontId, "literata");
  assertEq(c.fontSizePx, 18);
  assertEq(c.textColor.toLowerCase(), "#2b2620");
  assertApprox(c.lineHeight, 1.65, 0.001);
  const dim = prefsFromPreset("dim");
  assertApprox(dim.brightness, 0.85, 0.001);
  assertEq(dim.pdfTint, "dim");
});

await test("resolveFontStack / listComfortFonts integrate with fonts.js", () => {
  const stack = resolveFontStack("source-serif-4");
  assert(stack.includes("Source Serif 4"), stack);
  assert(stack.includes("Georgia"), stack);
  assertEq(resolveFontStack("nope-font"), "system-ui, sans-serif");
  const serifs = listComfortFonts({ group: "serif" });
  assert(serifs.some((f) => f.id === "literata"));
  assertEq(getComfortFont("jetbrains-mono")?.group, "mono");
  assertEq(getComfortFont("missing"), null);
});

await test("get/set/resetComfort persist per surface to localStorage", () => {
  clearComfortCache();
  const storage = memoryStorage();
  const note = setComfort("note", { preset: "comfort", fontSizePx: 18 }, storage);
  assertEq(note.preset, "comfort");
  assertApprox(note.lineHeight, 1.65, 0.001);
  assertEq(note.fontSizePx, 18);

  setComfort("pdf", { preset: "dim", pdfTint: "grey" }, storage);
  const pdf = getComfort("pdf", storage);
  assertEq(pdf.preset, "dim");
  assertEq(pdf.pdfTint, "grey");
  assertApprox(pdf.brightness, 0.85, 0.001);

  // note untouched by pdf write
  assertEq(getComfort("note", storage).preset, "comfort");
  assertEq(getComfort("app", storage).preset, "standard");

  assert(storage.raw.has(STORAGE_KEY));
  const raw = JSON.parse(storage.getItem(STORAGE_KEY));
  assertEq(raw.note.preset, "comfort");
  assertEq(raw.pdf.preset, "dim");

  const reset = resetComfort("note", storage);
  assertEq(reset.preset, "standard");
  assertEq(getComfort("note", storage).preset, "standard");
  assertEq(getComfort("pdf", storage).preset, "dim");
});

await test("tweaks stay on named preset; Dim↔Comfort restores each slot", () => {
  clearComfortCache();
  const storage = memoryStorage();
  setComfort("note", { preset: "comfort" }, storage);
  const comfortEdit = setComfort("note", { pageColor: "#FFEEDD", textColor: "#334455" }, storage);
  assertEq(comfortEdit.preset, "comfort", "edits keep Comfort selected");
  assertEq(comfortEdit.pageColor.toLowerCase(), "#ffeedd");

  setComfort("note", { preset: "dim" }, storage);
  const dimEdit = setComfort("note", { pageColor: "#112233", fontSizePx: 20 }, storage);
  assertEq(dimEdit.preset, "dim");
  assertEq(dimEdit.pageColor.toLowerCase(), "#112233");
  assertEq(dimEdit.fontSizePx, 20);

  const back = setComfort("note", { preset: "comfort" }, storage);
  assertEq(back.preset, "comfort");
  assertEq(back.pageColor.toLowerCase(), "#ffeedd", "Comfort tweaks restored");
  assertEq(back.textColor.toLowerCase(), "#334455");

  const dimAgain = setComfort("note", { preset: "dim" }, storage);
  assertEq(dimAgain.pageColor.toLowerCase(), "#112233", "Dim tweaks restored");
  assertEq(dimAgain.fontSizePx, 20);
});

await test("explicit custom still works; broken storage falls back", () => {
  const storage = memoryStorage();
  setComfort("note", { preset: "standard" }, storage);
  const custom = setComfort("note", { preset: "custom", pageColor: "#FFEEDD", textColor: "#334455" }, storage);
  assertEq(custom.preset, "custom");
  assertEq(custom.pageColor.toLowerCase(), "#ffeedd");

  storage.setItem(STORAGE_KEY, "{not-json");
  clearComfortCache();
  const fallback = getComfort("note", storage);
  assertEq(fallback.preset, "standard");

  storage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      note: { preset: "comfort", fontId: "not-a-real-font", fontSizePx: 99, lineHeight: 0.1 },
    }),
  );
  clearComfortCache();
  const clamped = getComfort("note", storage);
  assertEq(clamped.preset, "comfort");
  assertEq(clamped.fontId, DEFAULT_FONT_IDS.fontId); // unknown id → default
  assertEq(clamped.fontSizePx, 32); // clamped max
  assertApprox(clamped.lineHeight, 1.2, 0.001); // clamped min
});

await test("normalizeHex and normalizeComfort reject garbage", () => {
  assertEq(normalizeHex("#ABC"), "#aabbcc");
  assertEq(normalizeHex("not-a-color", "#112233"), "#112233");
  const n = normalizeComfort({
    preset: "nope",
    brightness: 2,
    pdfTint: "neon",
    fontSizePx: "twelve",
  });
  assertEq(n.preset, "standard");
  assertApprox(n.brightness, 1, 0.001);
  assertEq(n.pdfTint, null);
  assertEq(n.fontSizePx, 16);
});

await test("applyComfortCssVars sets data attrs and CSS variables only", () => {
  const el = fakeElement();
  const prefs = prefsFromPreset("comfort", {
    fontId: "literata",
    appFontId: "atkinson-hyperlegible",
    monoFontId: "fira-code",
    fontSizePx: 17,
  });
  const applied = applyComfortCssVars(el, prefs);
  assertEq(applied.preset, "comfort");
  assertEq(el.getAttribute("data-comfort-preset"), "comfort");
  assertEq(el.getAttribute("data-comfort-pdf-tint"), "warm");
  assertEq(el.style.getPropertyValue("--comfort-page").toLowerCase(), "#f6f1e7");
  assertEq(el.style.getPropertyValue("--comfort-ink").toLowerCase(), "#2b2620");
  assertEq(el.style.getPropertyValue("--comfort-line-height"), "1.65");
  assertEq(el.style.getPropertyValue("--comfort-font-size"), "17px");
  assert(el.style.getPropertyValue("--comfort-font-writing").includes("Literata"));
  assert(el.style.getPropertyValue("--comfort-font-app").includes("Atkinson Hyperlegible"));
  assert(el.style.getPropertyValue("--comfort-font-mono").includes("Fira Code"));
  assertEq(el.style.getPropertyValue("--comfort-brightness"), "1");
  assertEq(el.style.getPropertyValue("--comfort-pdf-tint"), "warm");

  applyComfortCssVars(el, prefsFromPreset("standard"));
  assertEq(el.getAttribute("data-comfort-pdf-tint"), null);
  assertEq(el.style.getPropertyValue("--comfort-pdf-tint"), "none");
});

await test("getAllComfort returns all three surfaces", () => {
  const storage = memoryStorage();
  setComfort("app", { preset: "dim" }, storage);
  const all = getAllComfort(storage);
  assertEq(Object.keys(all).sort().join(","), "app,note,pdf");
  assertEq(all.app.preset, "dim");
  assertEq(all.note.preset, "standard");
});

await test("storage null keeps a shared in-memory session store", () => {
  clearComfortCache();
  const a = setComfort("note", { preset: "comfort", fontSizePx: 20 }, null);
  assertEq(a.preset, "comfort");
  assert(lastPersistOk(), "null storage counts as persisted in-memory");
  assertEq(getComfort("note", null).fontSizePx, 20);
  assertEq(getComfort("pdf", null).preset, "standard");
  setComfort("pdf", { preset: "dim", pdfTint: "grey" }, null);
  assertEq(getComfort("pdf", null).preset, "dim");
  assertEq(getComfort("pdf", null).pdfTint, "grey");
  assertEq(getComfort("note", null).preset, "comfort");
  // Clearing session memory drops null-store prefs
  clearComfortCache();
  assertEq(getComfort("note", null).preset, "standard");
});

await test("persist failure still returns prefs; lastPersistOk is false", () => {
  clearComfortCache();
  const failing = {
    getItem: () => null,
    setItem: () => {
      throw new Error("quota");
    },
  };
  const prefs = setComfort("note", { preset: "dim", fontSizePx: 18 }, failing);
  assertEq(prefs.preset, "dim");
  assertEq(prefs.fontSizePx, 18);
  assertEq(lastPersistOk(), false);
  // Successful write flips the flag back
  const okStore = memoryStorage();
  setComfort("note", { preset: "standard" }, okStore);
  assert(lastPersistOk());
});

clearComfortCache();
const summary = finish();
if (!summary.ok) process.exitCode = 1;
