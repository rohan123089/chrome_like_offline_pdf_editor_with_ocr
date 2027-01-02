/**
 * The charts in an Excel file, beside the grid, redrawn as you type. The grid's engine has no charts, so Kula reads them
 * from the file (they are always saved back untouched) and draws them with core/chartDraw.js from the live cells.
 */
import { chartSvg, domReader, layoutChart, readChart } from "../core/chartDraw.js";

const CSS = `
.scRow{position:absolute;inset:0;display:flex;min-height:0}
.scGrid{flex:1;min-width:0;position:relative}
.scPane{flex:0 0 clamp(280px,30%,440px);overflow:auto;padding:12px 12px 80px;background:var(--k-bg);border-left:1px solid var(--k-line);display:flex;flex-direction:column;gap:12px}
.scRow.shut .scPane{display:none}
.scPane h3{margin:4px 2px -4px;font-size:.78rem;font-weight:600;color:var(--k-muted)}
.scPane figure{margin:0;background:var(--k-surface);border-radius:3px 12px 12px 12px;padding:8px;box-shadow:0 1px 2px color-mix(in srgb,var(--k-ink) 13%,transparent)}
.scPane svg{display:block;width:100%;height:auto;font-family:inherit}
.scPane figcaption{padding:14px 8px;color:var(--k-muted);font-size:.85rem;line-height:1.45}
`;
const utf8 = new TextDecoder();
const join = (from, to) => { const out = to.startsWith("/") ? [] : from.split("/").slice(0, -1); for (const p of to.replace(/^\//, "").split("/")) { if (p === "..") out.pop(); else if (p !== ".") out.push(p); } return out.join("/"); };
const byName = (root, n) => [...root.getElementsByTagNameNS("*", n)];
const relId = (el) => [...el.attributes].find((a) => a.localName === "id" && a.prefix)?.value;

/** Every chart in the workbook, sheet by sheet. */
export function chartsIn(files, parse) {
  const xml = (p) => (files[p] ? parse(utf8.decode(files[p])) : null);
  const rels = (p) => { const r = xml(p.replace(/([^/]+)$/, "_rels/$1.rels")); return new Map(r ? byName(r, "Relationship").filter((e) => e.getAttribute("TargetMode") !== "External").map((e) => [e.getAttribute("Id"), { type: e.getAttribute("Type").split("/").pop(), path: join(p, e.getAttribute("Target")) }]) : []); };
  const book = xml("xl/workbook.xml"); if (!book) return [];
  const links = rels("xl/workbook.xml"), out = [];
  for (const s of byName(book, "sheet")) {
    const sheet = links.get(relId(s)); if (!sheet || s.getAttribute("state") === "veryHidden") continue;
    for (const d of rels(sheet.path).values()) if (d.type === "drawing") {
      const drawing = xml(d.path), parts = rels(d.path); if (!drawing) continue;
      for (const c of byName(drawing, "chart")) { const p = parts.get(relId(c)), doc = p && xml(p.path); if (!doc) continue; const ext = byName(c.closest?.("*|graphicFrame") || drawing, "ext")[0]; out.push({ sheet: s.getAttribute("name"), space: doc.documentElement, w: Number(ext?.getAttribute("cx")) || 0, h: Number(ext?.getAttribute("cy")) || 0 }); }
    }
  }
  const theme = Object.keys(files).find((p) => /^xl\/theme\/theme\d*\.xml$/.test(p)), scheme = theme && byName(xml(theme), "clrScheme")[0], colors = {};
  if (scheme) for (const c of domReader.kids(scheme)) { const v = domReader.kids(c)[0]; colors[c.localName] = v?.getAttribute("lastClr") || v?.getAttribute("val"); }
  Object.assign(colors, { tx1: colors.dk1, bg1: colors.lt1, tx2: colors.dk2, bg2: colors.lt2 });
  return out.map((c) => ({ ...c, scheme: (n) => (/^[0-9a-f]{6}$/i.test(colors[n] || "") ? colors[n].toUpperCase() : null) }));
}

const column = (s) => [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
/** "Hours!$C$2:$C$9" as live values: exact numbers from the engine's own export, words as the grid shows them. */
export function liveValues(model, unzipSync) {
  const names = model.getWorksheetsProperties().map((s) => s.name), numbers = new Map();
  let files = null;
  const sheetNumbers = (i) => {
    if (numbers.has(i)) return numbers.get(i);
    files ||= unzipSync(model.toXlsx(), { filter: (f) => /^xl\/worksheets\/sheet\d+\.xml$/.test(f.name) });
    const map = new Map(); for (const m of utf8.decode(files[`xl/worksheets/sheet${i + 1}.xml`] || new Uint8Array()).matchAll(/<c r="([A-Z]+\d+)"([^>]*)>(?:<f[^>]*\/>|<f[^>]*>[^<]*<\/f>)?<v>([^<]*)<\/v>/g)) if (!/ t="(?!n")/.test(m[2])) map.set(m[1], Number(m[3]));
    numbers.set(i, map); return map;
  };
  return (ref) => {
    const m = /^(?:'((?:[^']|'')+)'|([^'!,()]+))!\$?([A-Z]{1,3})\$?(\d+)(?::\$?([A-Z]{1,3})\$?(\d+))?$/.exec(ref); if (!m) return null;
    const sheet = names.indexOf((m[1] || m[2]).replace(/''/g, "'")); if (sheet < 0) return null;
    const c0 = column(m[3]), r0 = Number(m[4]), c1 = m[5] ? column(m[5]) : c0, r1 = m[6] ? Number(m[6]) : r0; if ((c1 - c0 + 1) * (r1 - r0 + 1) > 4000) return null;
    const exact = sheetNumbers(sheet), out = [], letters = (c) => { let s = ""; for (; c > 0; c = Math.floor((c - 1) / 26)) s = String.fromCharCode(65 + ((c - 1) % 26)) + s; return s; };
    for (let r = r0; r <= r1; r += 1) for (let c = c0; c <= c1; c += 1) { const n = exact.get(letters(c) + r); out.push(n !== undefined && Number.isFinite(n) ? n : model.getFormattedCellValue(sheet, r, c) || null); }
    return out;
  };
}

/** @returns {{ grid: HTMLElement, count: number, changed: () => void, toggle: () => void, open: boolean, destroy: () => void }} */
export function createSheetCharts(host, { charts, getModel, unzipSync }) {
  if (!document.getElementById("sheetChartsCss")) document.head.append(Object.assign(document.createElement("style"), { id: "sheetChartsCss", textContent: CSS }));
  const row = document.createElement("div"), grid = document.createElement("div"), pane = document.createElement("aside");
  row.className = "scRow"; grid.className = "scGrid"; pane.className = "scPane"; pane.setAttribute("aria-label", "Charts in this file");
  row.append(grid, pane); host.replaceChildren(row);
  let timer = 0, open = charts.length > 0;
  row.classList.toggle("shut", !open);
  const many = new Set(charts.map((c) => c.sheet)).size > 1;
  function draw() {
    clearTimeout(timer); timer = 0; if (!open) return;
    let values = null; try { values = liveValues(getModel(), unzipSync); } catch (error) { console.warn("[charts] live values", error); }
    const nodes = []; let last = null;
    for (const c of charts) {
      if (many && c.sheet !== last) nodes.push(Object.assign(document.createElement("h3"), { textContent: (last = c.sheet) }));
      const fig = document.createElement("figure"), w = 420, h = c.w > 0 && c.h > 0 ? Math.round(Math.min(460, Math.max(200, (420 * c.h) / c.w))) : 260;
      let model = null; try { model = readChart(c.space, domReader, { scheme: c.scheme, values: values || undefined }); if (model) fig.innerHTML = chartSvg(layoutChart(model, w, h), w, h, { ink: "var(--k-muted)", grid: "var(--k-line)", axis: "var(--k-muted)", page: "var(--k-surface)", label: model.title || "Chart" }); } catch (error) { model = null; console.warn("[charts] draw", error); }
      if (!model) fig.replaceChildren(Object.assign(document.createElement("figcaption"), { textContent: "Kula can't draw this kind of chart. It's still in the file, and Excel will show it." }));
      nodes.push(fig);
    }
    pane.replaceChildren(...nodes);
  }
  return { grid, count: charts.length, draw, changed() { clearTimeout(timer); timer = setTimeout(draw, 250); }, toggle() { open = !open; row.classList.toggle("shut", !open); draw(); }, get open() { return open; }, destroy() { clearTimeout(timer); } };
}
