/** Makes relay/kula-mcp/bundle/worker.mjs, the ready-made online copy that "Sign in with Cloudflare" puts online. Run after changing relay/kula-mcp/src. */
const path = require("node:path");
const dir = path.join(__dirname, "..", "relay", "kula-mcp");
/** @returns {Promise<string>} the bundled code */
async function bundle() {
  const esbuild = require(require.resolve("esbuild", { paths: [path.join(__dirname, ".."), dir] }));
  const r = await esbuild.build({ absWorkingDir: dir, entryPoints: ["src/index.js"], bundle: true, format: "esm", target: "es2022", platform: "browser", conditions: ["workerd", "worker", "browser"], external: ["cloudflare:*", "node:*"], legalComments: "inline", write: false, logLevel: "silent" });
  return r.outputFiles[0].text;
}
module.exports = { bundle };
if (require.main === module) bundle().then((t) => {
  const fs = require("node:fs");
  fs.mkdirSync(path.join(dir, "bundle"), { recursive: true }); fs.writeFileSync(path.join(dir, "bundle", "worker.mjs"), t);
  console.log(`bundle/worker.mjs: ${(t.length / 1024).toFixed(0)} KB`);
}).catch((e) => { console.error(e.message); process.exit(1); });
