/**
 * Bundle Sync Kit (Yjs + crypto + sessions) for Satchel WebView.
 * Output: C:/KulaAgents/wt-a6-satchel/satchel/app/src/main/assets/live/bundle.js
 * Also copies host.html shell if missing.
 */
const esbuild = require("esbuild");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const entry = path.join(root, "js", "syncKit", "phoneLiveEntry.js");
const shim = path.join(root, "js", "syncKit", "yjsShim.js");
const outDir = path.join("C:", "KulaAgents", "wt-a6-satchel", "satchel", "app", "src", "main", "assets", "live");
const outFile = path.join(outDir, "bundle.js");

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    format: "iife",
    platform: "browser",
    target: ["es2020"],
    outfile: outFile,
    sourcemap: false,
    minify: false,
    plugins: [
      {
        name: "yjs-shim-for-phone",
        setup(build) {
          build.onResolve({ filter: /codemirror\.mjs$/ }, () => ({ path: shim }));
        },
      },
    ],
    logLevel: "info",
  });
  console.log("Wrote", outFile, `(${(fs.statSync(outFile).size / 1024).toFixed(1)} KiB)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
