/**
 * Vendor Office / sheet / Word-preview engines into libs/ for offline ESM import.
 * Run: node scripts/sync-office-libs.cjs
 */
const fs = require("fs");
const path = require("path");
const esbuild = require("esbuild");

const ROOT = path.join(__dirname, "..");
const LIBS = path.join(ROOT, "libs");
const NM = path.join(ROOT, "node_modules");

function stripMap(text) {
  return String(text).replace(/\n\/\/# sourceMappingURL=.*\s*$/, "\n");
}

async function main() {
  fs.mkdirSync(LIBS, { recursive: true });

  const xlsxSrc = path.join(NM, "xlsx", "xlsx.mjs");
  if (!fs.existsSync(xlsxSrc)) throw new Error("xlsx missing — npm install --save-dev xlsx@0.18.5");
  fs.writeFileSync(path.join(LIBS, "xlsx.mjs"), stripMap(fs.readFileSync(xlsxSrc, "utf8")));
  console.log("synced libs/xlsx.mjs");

  const xlsxMin = path.join(NM, "xlsx", "dist", "xlsx.full.min.js");
  if (fs.existsSync(xlsxMin)) {
    fs.copyFileSync(xlsxMin, path.join(LIBS, "xlsx.full.min.js"));
    console.log("synced libs/xlsx.full.min.js");
  }

  const docxEntry = path.join(NM, "docx-preview", "dist", "docx-preview.mjs");
  if (!fs.existsSync(docxEntry)) throw new Error("docx-preview missing — npm install --save-dev docx-preview");
  await esbuild.build({
    entryPoints: [docxEntry],
    outfile: path.join(LIBS, "docx-preview.mjs"),
    bundle: true,
    format: "esm",
    platform: "browser",
    minify: true,
    logLevel: "warning",
  });
  console.log("synced libs/docx-preview.mjs");

  const pptxEntry = path.join(NM, "pptx-vanilla-viewer", "dist", "index.js");
  const pptxCss = path.join(NM, "pptx-vanilla-viewer", "dist", "styles.css");
  if (!fs.existsSync(pptxEntry)) throw new Error("pptx-vanilla-viewer missing — npm install --save-dev pptx-vanilla-viewer");
  await esbuild.build({
    entryPoints: [pptxEntry],
    outfile: path.join(LIBS, "pptx-vanilla-viewer.mjs"),
    bundle: true,
    format: "esm",
    platform: "browser",
    minify: true,
    logLevel: "warning",
  });
  if (fs.existsSync(pptxCss)) {
    fs.copyFileSync(pptxCss, path.join(LIBS, "pptx-vanilla-viewer.css"));
  }
  const pptxSize = fs.statSync(path.join(LIBS, "pptx-vanilla-viewer.mjs")).size;
  console.log(`synced libs/pptx-vanilla-viewer.mjs (${(pptxSize / 1e6).toFixed(1)} MB) + css`);

  // Word and Excel editors (React inside; Kula only sees mountWord / mountSheet).
  const EDITORS = path.join(__dirname, "office-editors");
  const shared = {
    bundle: true, format: "esm", platform: "browser", minify: true, jsx: "automatic", legalComments: "none", logLevel: "warning",
    define: { "process.env.NODE_ENV": '"production"' }, loader: { ".wasm": "binary" },
  };
  const wordOut = path.join(LIBS, "word-editor.mjs");
  await esbuild.build({ ...shared, entryPoints: [path.join(EDITORS, "word.jsx")], outfile: wordOut });
  // The bundle asks for its fonts and text-shaping engine by address; point those at libs/office/.
  const OFFICE = path.join(LIBS, "office");
  fs.rmSync(OFFICE, { recursive: true, force: true });
  fs.mkdirSync(OFFICE, { recursive: true });
  let word = fs.readFileSync(wordOut, "utf8");
  const take = (from, name) => { fs.copyFileSync(from, path.join(OFFICE, name)); return `new URL("./office/${name}",import.meta.url)`; };
  word = word.replace(/new URL\("\.\.\/assets\/([\w-]+\.(?:ttf|otf))",import\.meta\.url\)/g, (_m, name) => take(path.join(NM, "@docx-editor.dev", "fonts", "assets", name), name));
  word = word.replace(/new URL\("harfbuzz\.wasm",import\.meta\.url\)/g, () => take(path.join(NM, "harfbuzzjs", "dist", "harfbuzz.wasm"), "harfbuzz.wasm"));
  if (/new URL\("\.\.\/assets\//.test(word) || !fs.existsSync(path.join(OFFICE, "harfbuzz.wasm"))) throw new Error("word-editor.mjs: a font or engine address changed; update this script.");
  fs.writeFileSync(wordOut, word);
  await esbuild.build({ ...shared, entryPoints: [path.join(EDITORS, "sheet.jsx")], outfile: path.join(LIBS, "sheet-editor.mjs"), alias: { "@ironcalc/wasm": "@ironcalc/wasm-xlsx" } });
  const licenses = [
    ["@docx-editor.dev/react", ["LICENSE", "THIRD_PARTY_NOTICES.md"]], ["@docx-editor.dev/core", ["LICENSE", "THIRD_PARTY_NOTICES.md"]],
    ["@ironcalc/workbook", ["LICENSE-MIT", "THIRD-PARTY-NOTICES.md"]], ["@ironcalc/wasm-xlsx", ["LICENSE-MIT", "THIRD-PARTY-NOTICES.md"]], ["react", ["LICENSE"]], ["fflate", ["LICENSE"]],
  ].flatMap(([pkg, files]) => files.map((f) => path.join(NM, pkg, f)).filter((f) => fs.existsSync(f)).map((f) => `===== ${path.relative(NM, f).replace(/\\/g, "/")} =====\n${fs.readFileSync(f, "utf8")}`));
  fs.writeFileSync(path.join(OFFICE, "LICENSES.txt"), licenses.join("\n\n"));
  fs.cpSync(path.join(NM, "@docx-editor.dev", "fonts", "licenses"), path.join(OFFICE, "font-licenses"), { recursive: true });
  for (const f of ["word-editor.mjs", "sheet-editor.mjs"]) console.log(`synced libs/${f} (${(fs.statSync(path.join(LIBS, f)).size / 1e6).toFixed(1)} MB)`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
