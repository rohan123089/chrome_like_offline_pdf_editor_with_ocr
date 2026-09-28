/**
 * Copy transformers.js (self-contained browser bundle) and the matching ONNX Runtime
 * WebAssembly files into libs/transformers/ so the built-in AI model works offline.
 *
 * Usage: npm run sync:transformers
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(ROOT, "libs", "transformers");
const TJS = path.join(ROOT, "node_modules", "@huggingface", "transformers");
const bundledOrt = path.join(TJS, "node_modules", "onnxruntime-web", "dist");
const ORT = fs.existsSync(bundledOrt) ? bundledOrt : path.join(ROOT, "node_modules", "onnxruntime-web", "dist");

const tjsVersion = require(path.join(TJS, "package.json")).version;
const wantedOrt = require(path.join(TJS, "package.json")).dependencies["onnxruntime-web"];
const ortVersion = require(path.join(ORT, "..", "package.json")).version;
if (ortVersion !== wantedOrt) {
  throw new Error(`onnxruntime-web ${ortVersion} does not match transformers.js's ${wantedOrt}`);
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const bundle = fs
  .readFileSync(path.join(TJS, "dist", "transformers.min.js"), "utf8")
  .replace(/\n\/\/# sourceMappingURL=.*\s*$/, "\n");
fs.writeFileSync(path.join(OUT, "transformers.min.js"), bundle);

// transformers.js loads the asyncify build for both WebGPU and plain WebAssembly.
for (const name of ["ort-wasm-simd-threaded.asyncify.mjs", "ort-wasm-simd-threaded.asyncify.wasm"]) {
  fs.copyFileSync(path.join(ORT, name), path.join(OUT, name));
}
fs.writeFileSync(
  path.join(OUT, "VERSION.json"),
  `${JSON.stringify({ transformers: tjsVersion, onnxruntimeWeb: ortVersion }, null, 2)}\n`,
);
console.log(`synced libs/transformers (transformers.js ${tjsVersion}, onnxruntime-web ${ortVersion})`);
