/**
 * Browser suite for the font registry + custom folder loading.
 * Also verifies fonts.css @font-face rules are present.
 */
import { createHarness } from "./harness.js";
import {
  BUNDLED_FONTS,
  clearCustomFonts,
  cssStackFor,
  fontLibraryStats,
  getFont,
  isVariableFont,
  listFonts,
  loadCustomFontFolder,
  registerCustomFont,
} from "../js/core/fonts.js";

const out = document.getElementById("out");
const { test, finish, assert, assertEq } = createHarness(out);

await test("bundled registry matches curated library", () => {
  assertEq(BUNDLED_FONTS.length, 18);
  const stats = fontLibraryStats();
  assertEq(stats.byGroup.sans, 7);
  assertEq(stats.byGroup.serif, 7);
  assertEq(stats.byGroup.mono, 3);
  assertEq(stats.byGroup["reading-aid"], 1);
  assert(isVariableFont("lexend"));
  assert(!isVariableFont("opendyslexic"));
  assert(getFont("ibm-plex-sans")?.license === "OFL-1.1");
});

await test("fonts.css declares @font-face for bundled families", () => {
  const sheets = [...document.styleSheets];
  let faceCount = 0;
  const families = new Set();
  for (const sheet of sheets) {
    let rules;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    for (const rule of rules) {
      if (rule instanceof CSSFontFaceRule) {
        faceCount += 1;
        const family = String(rule.style.getPropertyValue("font-family") || "").replace(/['"]/g, "");
        if (family) families.add(family);
      }
    }
  }
  assert(faceCount >= 18, `expected >=18 @font-face rules, got ${faceCount}`);
  assert(families.has("Source Sans 3"), "Source Sans 3 missing from CSS");
  assert(families.has("JetBrains Mono"), "JetBrains Mono missing from CSS");
  assert(families.has("OpenDyslexic"), "OpenDyslexic missing from CSS");
});

await test("custom folder File entries register and appear in listFonts", async () => {
  clearCustomFonts({ document });
  // Minimal valid-enough bytes; FontFace may fail to parse — register without face when needed.
  const bytes = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const file = new File([bytes], "Vault-Notes.woff2", { type: "font/woff2" });
  let loaded;
  try {
    loaded = await registerCustomFont(
      { name: file.name, file, family: "Vault Notes" },
      { document, registerFace: true },
    );
  } catch {
    loaded = await registerCustomFont(
      { name: file.name, data: bytes, family: "Vault Notes" },
      { document: null, registerFace: false },
    );
  }
  assertEq(loaded.id, "custom-vault-notes");
  assert(listFonts({ group: "custom" }).some((f) => f.id === "custom-vault-notes"));
  assert(cssStackFor("custom-vault-notes").includes("Vault Notes"));

  const folder = await loadCustomFontFolder([file, new File([bytes], "readme.txt")], {
    document: null,
    registerFace: false,
  });
  assert(folder.loaded.length >= 1);
  clearCustomFonts({ document });
  assertEq(listFonts({ group: "custom" }).length, 0);
});

finish();
