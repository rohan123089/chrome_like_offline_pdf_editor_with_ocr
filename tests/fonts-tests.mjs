/**
 * Font library registry + custom-folder loading (Node).
 * Run: node tests/fonts-tests.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createNodeHarness } from "./node-harness.mjs";
import {
  BUNDLED_FONTS,
  FONT_GROUPS,
  bundledFaceUrl,
  clearCustomFonts,
  cssStackFor,
  customIdFromFileName,
  familyNameFromFileName,
  fontLibraryStats,
  getFont,
  getFontSample,
  isFontFileName,
  isVariableFont,
  listBundledFonts,
  listCustomFonts,
  listFonts,
  loadCustomFontFolder,
  normalizeFontFolderEntries,
  registerCustomFont,
} from "../js/core/fonts.js";

const { test, finish, assert, assertEq } = createNodeHarness("fonts");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const EXPECTED_IDS = [
  "atkinson-hyperlegible",
  "lexend",
  "source-sans-3",
  "public-sans",
  "ibm-plex-sans",
  "instrument-sans",
  "hanken-grotesk",
  "source-serif-4",
  "literata",
  "newsreader",
  "lora",
  "crimson-pro",
  "eb-garamond",
  "merriweather",
  "jetbrains-mono",
  "ibm-plex-mono",
  "fira-code",
  "opendyslexic",
];

await test("bundled registry has the curated 18 OFL families", () => {
  assertEq(BUNDLED_FONTS.length, 18);
  assertEq(listBundledFonts().length, 18);
  const ids = BUNDLED_FONTS.map((f) => f.id);
  for (const id of EXPECTED_IDS) {
    assert(ids.includes(id), `missing ${id}`);
  }
  assertEq(new Set(ids).size, 18, "ids must be unique");
});

await test("groups cover sans, serif, mono, reading-aid", () => {
  const stats = fontLibraryStats();
  assertEq(stats.byGroup.sans, 7);
  assertEq(stats.byGroup.serif, 7);
  assertEq(stats.byGroup.mono, 3);
  assertEq(stats.byGroup["reading-aid"], 1);
  assert(FONT_GROUPS.includes("custom"));
  assertEq(listFonts({ group: "mono" }).length, 3);
  assertEq(listFonts({ group: "reading-aid" })[0].id, "opendyslexic");
});

await test("variable-weight flag and sample text are set", () => {
  assert(isVariableFont("source-sans-3"));
  assert(isVariableFont("jetbrains-mono"));
  assert(!isVariableFont("atkinson-hyperlegible"));
  assert(!isVariableFont("opendyslexic"));
  assert(!isVariableFont("ibm-plex-mono"));
  const sample = getFontSample("literata");
  assert(/lecture note/i.test(sample), "sample should be a real sentence");
  const entry = getFont("newsreader");
  assert(entry.variable && entry.axes?.wght?.min === 200 && entry.axes?.wght?.max === 800);
});

await test("css stack and bundled face urls are stable", () => {
  assert(cssStackFor("ibm-plex-sans").includes("IBM Plex Sans"));
  assert(cssStackFor("source-serif-4").includes("Georgia"));
  assert(cssStackFor("fira-code").includes("monospace"));
  assertEq(
    bundledFaceUrl("lexend", "lexend-variable.woff2"),
    "./fonts/lexend/lexend-variable.woff2",
  );
  assertEq(getFont("nope"), null);
});

await test("each bundled face file and OFL license exist on disk", () => {
  for (const font of BUNDLED_FONTS) {
    const dir = path.join(ROOT, "fonts", font.id);
    const ofl = path.join(dir, "OFL.txt");
    assert(fs.existsSync(ofl), `missing OFL for ${font.id}`);
    const oflText = fs.readFileSync(ofl, "utf8");
    assert(/Open Font License/i.test(oflText), `${font.id} OFL.txt is not OFL`);
    assert(font.faces?.length >= 1, `${font.id} has no faces`);
    for (const face of font.faces) {
      const file = path.join(dir, face.file);
      assert(fs.existsSync(file), `missing ${file}`);
      const size = fs.statSync(file).size;
      assert(size > 4000, `${face.file} looks too small (${size})`);
    }
  }
  assert(fs.existsSync(path.join(ROOT, "fonts.css")), "fonts.css missing");
  const css = fs.readFileSync(path.join(ROOT, "fonts.css"), "utf8");
  assert(css.includes("@font-face"), "fonts.css should declare faces");
  assert(css.includes("Source Serif 4"));
  assert(css.includes("OpenDyslexic"));
});

await test("file-name helpers recognize fonts and build ids", () => {
  assert(isFontFileName("Notes.woff2"));
  assert(isFontFileName("a.TTF"));
  assert(isFontFileName("b.otf"));
  assert(!isFontFileName("readme.txt"));
  assertEq(familyNameFromFileName("my-cool_font.woff2"), "My Cool Font");
  assertEq(customIdFromFileName("My Cool Font.ttf"), "custom-my-cool-font");
  const norm = normalizeFontFolderEntries([
    "keep.woff2",
    "skip.txt",
    { name: "Also.otf", data: new Uint8Array([1, 2, 3]) },
  ]);
  assertEq(norm.length, 2);
  assertEq(norm[0].name, "keep.woff2");
});

await test("custom folder loading registers fonts without touching bundled list", async () => {
  clearCustomFonts();
  const payload = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]);
  const result = await loadCustomFontFolder(
    [
      { name: "Lecture-Serif.woff2", data: payload },
      { name: "ignore.md", data: payload },
    ],
    { registerFace: false, document: null },
  );
  assertEq(result.loaded.length, 1, "Lecture-Serif should load; md skipped by normalize");
  assertEq(result.loaded[0].id, "custom-lecture-serif");
  assertEq(listCustomFonts().length, 1);
  assertEq(listBundledFonts().length, 18);
  assertEq(listFonts({ group: "custom" }).length, 1);
  assert(getFont("custom-lecture-serif")?.custom === true);
  assert(cssStackFor("custom-lecture-serif").includes("Lecture Serif"));

  const viaReader = await loadCustomFontFolder(["C:\\Fonts\\StudyMono.otf", "nope.txt"], {
    registerFace: false,
    document: null,
    readFile: async () => payload,
  });
  assert(viaReader.loaded.some((f) => f.id === "custom-studymono"));
  assert(viaReader.skipped.includes("nope.txt"));

  clearCustomFonts();
  assertEq(listCustomFonts().length, 0);
});

await test("registerCustomFont overwrites same id", async () => {
  clearCustomFonts();
  await registerCustomFont(
    { name: "Dup.woff2", data: new Uint8Array([9]), family: "Dup One" },
    { registerFace: false, document: null },
  );
  await registerCustomFont(
    { name: "Dup.woff2", data: new Uint8Array([9, 9]), family: "Dup Two" },
    { registerFace: false, document: null },
  );
  assertEq(listCustomFonts().length, 1);
  assertEq(getFont("custom-dup").family, "Dup Two");
  clearCustomFonts();
});

const summary = finish();
if (!summary.ok) process.exitCode = 1;
