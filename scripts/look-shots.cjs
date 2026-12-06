/**
 * Look gate screenshots: Home, a note and a PDF page, light and dark,
 * at desktop (1280x800), phone (390x844) and tablet (768x1024).
 * Saves PNGs to docs/look-checks/ (name: <look>-<mode>-<screen>[-<viewport>].png).
 * Desktop keeps the short name (<look>-<mode>-<screen>.png) for existing shots.
 *
 *   npx electron scripts/look-shots.cjs [paper|classic ...]
 *
 * Not part of npm test (needs Electron). Re-run after changing tokens.
 */
"use strict";
const { app, BrowserWindow } = require("electron");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { VIEWPORTS } = require("./look-viewports.cjs");

const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(ROOT, "docs", "look-checks");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2", ".wasm": "application/wasm", ".png": "image/png", ".ico": "image/x-icon", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json" };
const looks = process.argv.slice(2).filter((a) => a === "paper" || a === "classic");
if (!looks.length) looks.push("paper");

const NOTE_MD = `---
tags: [cardiology, lecture-4]
---
# Heart failure: the short version

Heart failure is a **syndrome**, not a diagnosis. The heart cannot keep up with the body's demand, so pressure backs up or output falls.

## Two questions to ask first

1. Is the ejection fraction reduced (HFrEF) or preserved (HFpEF)?
2. Is the patient congested, cold, or both?

> Warm and wet is the common picture. Cold and wet needs help sooner.

- Loop diuretics relieve congestion
- ACE inhibitors, beta-blockers and MRAs lengthen life in HFrEF
- Check [[Renal function]] before each dose change

\`\`\`
BNP > 400 pg/mL  ->  likely heart failure
\`\`\`
`;

function serve() {
  return new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      const p = path.normalize(path.join(ROOT, decodeURIComponent(req.url.split("?")[0])));
      if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { "Content-Type": MIME[path.extname(p)] || "application/octet-stream" });
      fs.createReadStream(p).pipe(res);
    });
    s.listen(0, "127.0.0.1", () => resolve(s));
  });
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function shotName(look, mode, screen, viewportId) {
  return viewportId === "desktop" ? `${look}-${mode}-${screen}` : `${look}-${mode}-${screen}-${viewportId}`;
}

async function shot(win, name) {
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(OUT, name + ".png"), img.toPNG());
  console.log("saved", name + ".png");
}

async function captureLookMode(win, url, look, mode, viewport) {
  await win.setContentSize(viewport.width, viewport.height);
  await win.loadURL(url);
  await win.webContents.executeJavaScript(`localStorage.setItem("kula.appearance.v1", ${JSON.stringify(JSON.stringify({ look, mode }))}); localStorage.removeItem("kula.comfort"); true`);
  await win.loadURL(url);
  await wait(1500);
  await win.webContents.executeJavaScript(`(async () => {
    const send = (file) => { const dt = new DataTransfer(); dt.items.add(file); const i = document.getElementById("pdfFile"); i.files = dt.files; i.dispatchEvent(new Event("change", { bubbles: true })); };
    send(new File([${JSON.stringify(NOTE_MD)}], "Heart failure.md", { type: "text/markdown" }));
    return true;
  })()`);
  await wait(1800);
  await shot(win, shotName(look, mode, "note", viewport.id));
  const pdfBytes = await win.webContents.executeJavaScript(`(async () => {
    const { PDFDocument, StandardFonts, rgb } = PDFLib;
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    const serif = await doc.embedFont(StandardFonts.TimesRoman), bold = await doc.embedFont(StandardFonts.TimesRomanBold);
    const ink = rgb(0.12, 0.11, 0.09);
    page.drawText("Cardiac output", { x: 60, y: 710, size: 26, font: bold, color: ink });
    page.drawText("Lecture 4 - Physiology", { x: 60, y: 686, size: 12, font: serif, color: rgb(0.42, 0.39, 0.34) });
    const lines = ["Cardiac output is the volume of blood the heart pumps each minute.", "It equals stroke volume multiplied by heart rate.", "", "Stroke volume depends on three things:", "   preload, the stretch of the ventricle before it contracts;", "   afterload, the pressure it pumps against;", "   contractility, how hard it squeezes at a given stretch.", "", "At rest an adult makes about five litres a minute. In hard exercise", "this can rise five-fold, mostly through heart rate and contractility."];
    lines.forEach((t, i) => page.drawText(t, { x: 60, y: 640 - i * 20, size: 13, font: serif, color: ink }));
    page.drawRectangle({ x: 60, y: 330, width: 220, height: 70, borderColor: ink, borderWidth: 1 });
    page.drawText("Stroke volume", { x: 92, y: 358, size: 14, font: serif, color: ink });
    page.drawText("x", { x: 296, y: 358, size: 16, font: bold, color: ink });
    page.drawRectangle({ x: 320, y: 330, width: 220, height: 70, borderColor: ink, borderWidth: 1 });
    page.drawText("Heart rate", { x: 372, y: 358, size: 14, font: serif, color: ink });
    page.drawRectangle({ x: 60, y: 625, width: 400, height: 16, color: rgb(0.99, 0.9, 0.54), opacity: 0.6 });
    return Array.from(await doc.save());
  })()`);
  await win.webContents.executeJavaScript(`(() => {
    const bytes = new Uint8Array(${JSON.stringify(pdfBytes)});
    const dt = new DataTransfer(); dt.items.add(new File([bytes], "Cardiac output.pdf", { type: "application/pdf" }));
    const i = document.getElementById("pdfFile"); i.files = dt.files; i.dispatchEvent(new Event("change", { bubbles: true })); return true;
  })()`);
  await wait(3500);
  await win.webContents.executeJavaScript(`(() => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === "Got it" && x.offsetParent); if (b) b.click(); return true; })()`);
  await wait(4500);
  await shot(win, shotName(look, mode, "pdf", viewport.id));
  await win.webContents.executeJavaScript(`(() => { document.getElementById("libraryBtn")?.click(); return true; })()`);
  await wait(1500);
  await shot(win, shotName(look, mode, "home", viewport.id));
}

app.whenReady().then(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const server = await serve();
  const url = `http://127.0.0.1:${server.address().port}/chrome_like_offline_pdf_editor.html`;
  let win = null;
  for (const viewport of VIEWPORTS) {
    for (const look of looks) {
      for (const mode of ["light", "dark"]) {
        if (!win) {
          win = new BrowserWindow({
            width: viewport.width,
            height: viewport.height,
            show: false,
            useContentSize: true,
            webPreferences: { backgroundThrottling: false },
          });
        }
        console.log(`viewport ${viewport.id} ${viewport.width}x${viewport.height} look=${look} mode=${mode}`);
        await captureLookMode(win, url, look, mode, viewport);
      }
    }
  }
  win?.destroy();
  server.close();
  app.quit();
});
