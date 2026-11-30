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
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
