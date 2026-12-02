import chromium from "/sessions/rcw-01gefeebrrnlnoygvybkztde/esb/node_modules/@sparticuz/chromium/build/esm/index.js"; import puppeteer from "/sessions/rcw-01gefeebrrnlnoygvybkztde/esb/node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";
const [,, out, query = "", w = "1500", h = "985", act = ""] = process.argv;
const b = await puppeteer.launch({ args: [...chromium.args, "--allow-file-access-from-files"], executablePath: await chromium.executablePath(), headless: "shell" });
const p = await b.newPage(); await p.setViewport({ width: +w, height: +h });
p.on("pageerror", e => console.log("PAGEERR", e.message)); p.on("console", m => { if (m.type()==="error") console.log("CONSOLE", m.text()); });
await p.goto("file:///sessions/rcw-01gefeebrrnlnoygvybkztde/mnt/chrome_like_offline_pdf_editor_with_ocr/chrome_like_offline_pdf_editor_with_ocr/sandbox/home-preview/index.html" + query);
await new Promise(r => setTimeout(r, 1200));
if (act) { await p.evaluate(act); await new Promise(r => setTimeout(r, 700)); }
await p.screenshot({ path: out }); await b.close();
