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

await test("Classic Caprasimo and Figtree are bundled offline (no Google Fonts CDN)", () => {
  const css = fs.readFileSync(path.join(ROOT, "fonts.css"), "utf8");
  assert(css.includes("font-family: 'Caprasimo'"), "fonts.css must declare Caprasimo");
  assert(css.includes("font-family: 'Figtree'"), "fonts.css must declare Figtree");
  assert(css.includes("./fonts/caprasimo/caprasimo-400.woff2"));
  assert(css.includes("./fonts/figtree/figtree-400.woff2"));
  assert(css.includes("./fonts/figtree/figtree-600.woff2"));
  assert(css.includes("./fonts/figtree/figtree-700.woff2"));
  for (const rel of [
    "fonts/caprasimo/caprasimo-400.woff2",
    "fonts/figtree/figtree-400.woff2",
    "fonts/figtree/figtree-600.woff2",
    "fonts/figtree/figtree-700.woff2",
  ]) {
    const file = path.join(ROOT, rel);
    assert(fs.existsSync(file), `missing ${rel}`);
    assert(fs.statSync(file).size > 4000, `${rel} looks too small`);
  }
  for (const page of ["chrome_like_offline_pdf_editor.html", "note.html"]) {
    const html = fs.readFileSync(path.join(ROOT, page), "utf8");
    assert(!/fonts\.googleapis\.com/i.test(html), `${page} still loads Google Fonts`);
  }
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

await test("BUNDLED_FONTS ids and faces match fonts/manifest.json", () => {
  const manifestPath = path.join(ROOT, "fonts", "manifest.json");
  assert(fs.existsSync(manifestPath), "fonts/manifest.json missing");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  assertEq(manifest.length, BUNDLED_FONTS.length, "manifest length vs BUNDLED_FONTS");
  const byId = new Map(manifest.map((e) => [e.id, e]));
  for (const font of BUNDLED_FONTS) {
    const m = byId.get(font.id);
    assert(m, `manifest missing id ${font.id}`);
    assertEq(m.family, font.family, `${font.id} family`);
    assertEq(Boolean(m.variable), Boolean(font.variable), `${font.id} variable`);
    assertEq(m.group, font.group, `${font.id} group`);
    const mFaces = (m.faces || []).map((f) => f.file).sort();
    const rFaces = (font.faces || []).map((f) => f.file).sort();
    assertEq(JSON.stringify(rFaces), JSON.stringify(mFaces), `${font.id} face files`);
  }
  for (const m of manifest) {
    assert(
      BUNDLED_FONTS.some((f) => f.id === m.id),
      `registry missing manifest id ${m.id}`,
    );
  }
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
  assertEq(result.loaded[0].weight ?? result.loaded[0].faces[0].weight, 400);
  assertEq(result.loaded[0].variable, false);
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

await test("readFile merges with File entries instead of replacing them", async () => {
  clearCustomFonts();
  const payload = new Uint8Array([1, 2, 3, 4]);
  const FakeFile = class {
    constructor(name, data) {
      this.name = name;
      this._data = data;
    }
    async arrayBuffer() {
      return this._data.buffer.slice(
        this._data.byteOffset,
        this._data.byteOffset + this._data.byteLength,
      );
    }
  };
  // Without a real browser File, pass a descriptor with .file-like + a path for readFile.
  const mixed = [
    { name: "FromFile.woff2", data: payload },
    "D:\\Fonts\\FromPath.ttf",
  ];
  const result = await loadCustomFontFolder(mixed, {
    registerFace: false,
    document: null,
    readFile: async (p) => {
      assert(/FromPath\.ttf$/i.test(p), `expected full path, got ${p}`);
      return payload;
    },
  });
  const ids = result.loaded.map((f) => f.id).sort();
  assert(ids.includes("custom-fromfile"), `missing FromFile: ${ids}`);
  assert(ids.includes("custom-frompath"), `missing FromPath: ${ids}`);
  assertEq(result.loaded.length, 2);
  void FakeFile;
  clearCustomFonts();
});

await test("folder load suffixes colliding ids instead of silent overwrite", async () => {
  clearCustomFonts();
  const payload = new Uint8Array([9]);
  const first = await loadCustomFontFolder([{ name: "Dup.woff2", data: payload }], {
    registerFace: false,
    document: null,
  });
  assertEq(first.loaded[0].id, "custom-dup");
  const second = await loadCustomFontFolder(
    [
      { name: "Dup.woff2", data: payload, family: "Dup Two" },
      { name: "lecture-serif.otf", data: payload }, // distinct file → distinct id
    ],
    { registerFace: false, document: null },
  );
  assert(
    second.loaded.some((f) => f.id === "custom-dup-2"),
    `expected custom-dup-2, got ${second.loaded.map((f) => f.id)}`,
  );
  assert(
    second.errors.some((e) => /id collision: custom-dup → custom-dup-2/.test(e.message)),
    "collision should be reported in errors",
  );
  assertEq(listCustomFonts().length, 3);
  assertEq(getFont("custom-dup").family, "Dup"); // first kept
  assertEq(getFont("custom-dup-2").family, "Dup Two");
  clearCustomFonts();
});

await test("explicit registerCustomFont may overwrite same id", async () => {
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

await test("custom defaults are weight 400 and not variable", async () => {
  clearCustomFonts();
  const entry = await registerCustomFont(
    { name: "Plain.woff2", data: new Uint8Array([1]) },
    { registerFace: false, document: null },
  );
  assertEq(entry.variable, false);
  assertEq(entry.faces[0].weight, 400);
  const ranged = await registerCustomFont(
    { name: "Var.woff2", data: new Uint8Array([1]), weight: "200 800", variable: true },
    { registerFace: false, document: null },
  );
  assertEq(ranged.variable, true);
  assertEq(ranged.faces[0].weight, "200 800");
  clearCustomFonts();
});

const summary = finish();
if (!summary.ok) process.exitCode = 1;
