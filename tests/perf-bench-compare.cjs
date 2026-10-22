/**
 * Side-by-side of two viewer perf bench runs (see electron-viewer-perf-bench.cjs).
 *   node tests/perf-bench-compare.cjs baseline after
 */
const fs = require("fs");
const path = require("path");

const [a = "baseline", b = "after"] = process.argv.slice(2);
const load = (label) => JSON.parse(fs.readFileSync(path.join(__dirname, `.perf-bench-${label}.json`), "utf8"));
const A = load(a);
const B = load(b);

const num = (v) => (v && typeof v === "object" ? v.p50 : v);
const fmt = (v) => (v == null || Number.isNaN(v) ? "-" : String(Math.round(Number(v))));

const rows = [];
for (const doc of Object.keys(A.docs)) {
  const da = A.docs[doc];
  const db = B.docs[doc] || {};
  const t = (d, k) => num(d?.open?.timings?.[k]);
  for (const k of ["open.total", "loadPdf.extractText", "loadPdf.pdfiumOpen", "open.firstPaint", "open.allVisibleSharp"]) {
    rows.push([doc, k, t(da, k), t(db, k)]);
  }
  for (const s of ["fling", "slow", "scrollAndStop"]) {
    for (const k of ["blankFrames", "partialFrames", "previewFrames", "settleToSharpP50", "neverSharp"]) {
      rows.push([doc, `${s}.${k}`, da?.[s]?.[k], db?.[s]?.[k]]);
    }
    rows.push([doc, `${s}.longTaskMs`, da?.[s]?.longTasks?.totalMs, db?.[s]?.longTasks?.totalMs]);
  }
}
if (A.tabSwitch || B.tabSwitch) {
  for (const k of Object.keys(A.tabSwitch || B.tabSwitch || {})) {
    const va = A.tabSwitch?.[k];
    const vb = B.tabSwitch?.[k];
    if (typeof va === "object" || typeof vb === "object") continue;
    rows.push(["tab", k, va, vb]);
  }
}

const w = [6, 34, 10, 10];
const line = (cols) => cols.map((c, i) => String(c).padEnd(w[i])).join(" ");
console.log(line(["doc", "metric", a, b]));
for (const [doc, k, va, vb] of rows) console.log(line([doc, k, fmt(va), fmt(vb)]));
