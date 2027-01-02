/**
 * Charts from Word and Excel files, drawn by Kula: reads a chart's XML, works out the picture, and hands back plain
 * shapes and labels. Excel shows them as SVG (chartSvg); Word's page paints them itself (scripts/office-editors/chartRenderer.js).
 * Column, bar, line, area, pie, doughnut, scatter, bubble and radar, alone or combined. Anything else returns null, so
 * nothing half-right is ever shown. Flat drawing: 3-D charts are drawn without the depth. No DOM, no dependencies.
 *
 * XML comes in through `x`, two small readers, so the browser's DOM and the Word engine's own tree both work:
 *   x.kids(el) -> child elements, x.name(el) -> local name, x.attr(el, name) -> string|undefined, x.text(el) -> string
 */
export const domReader = {
  kids: (el) => [...(el.childNodes || [])].filter((n) => n.nodeType === 1),
  name: (el) => el.localName,
  attr: (el, name) => { const v = el.getAttribute(name); return v == null || v === "" ? undefined : v; },
  text: (el) => el.textContent || "",
};

const OFFICE = { accent1: "4F81BD", accent2: "C0504D", accent3: "9BBB59", accent4: "8064A2", accent5: "4BACC6", accent6: "F79646", dk1: "000000", lt1: "FFFFFF", tx1: "000000", bg1: "FFFFFF", dk2: "1F497D", lt2: "EEECE1", tx2: "1F497D", bg2: "EEECE1" };
const TYPES = { barChart: "bar", bar3DChart: "bar", lineChart: "line", line3DChart: "line", areaChart: "area", area3DChart: "area", pieChart: "pie", pie3DChart: "pie", ofPieChart: "pie", doughnutChart: "doughnut", scatterChart: "scatter", bubbleChart: "bubble", radarChart: "radar" };
const LIMIT = 4000; // points per series worth drawing

function shift(hex, mods) {
  let [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  for (const [name, amount] of mods) {
    if (name === "shade") [r, g, b] = [r * amount, g * amount, b * amount];
    else if (name === "tint") [r, g, b] = [r, g, b].map((c) => c * amount + 1 - amount);
    else if (name === "lumMod" || name === "lumOff") {
      const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
      let l = (max + min) / 2;
      const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0, h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      l = Math.min(1, Math.max(0, name === "lumMod" ? l * amount : l + amount));
      const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h % 2) - 1)), m = l - c / 2;
      [r, g, b] = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][Math.floor(h) % 6].map((v) => v + m);
    }
  }
  return [r, g, b].map((c) => Math.round(Math.min(1, Math.max(0, c)) * 255).toString(16).padStart(2, "0")).join("").toUpperCase();
}

/** Read a c:chartSpace. `values(formula)` may give live cell values; the ones stored in the chart are the fallback. */
export function readChart(space, x, { scheme = () => null, values = () => null } = {}) {
  const all = (el, n) => (el ? x.kids(el).filter((k) => x.name(k) === n) : []), one = (el, n) => all(el, n)[0];
  const dig = (el, ...names) => names.reduce((at, n) => at && one(at, n), el);
  const val = (el, n) => { const k = one(el, n); return k && (x.attr(k, "val") ?? "1"); }, flag = (el, n, other = false) => { const v = val(el, n); return v === undefined ? other : v === "1" || v === "true"; };
  const num = (v) => { const n = v === undefined || v === "" ? NaN : Number(v); return Number.isFinite(n) ? n : null; };
  const every = (el, n, out = []) => { for (const k of el ? x.kids(el) : []) { if (x.name(k) === n) out.push(k); every(k, n, out); } return out; };

  const colorOf = (holder) => {
    const el = holder && x.kids(holder)[0]; if (!el) return null;
    const kind = x.name(el), v = x.attr(el, "val");
    const base = kind === "srgbClr" ? v : kind === "schemeClr" ? scheme(v) || OFFICE[v] : kind === "sysClr" ? x.attr(el, "lastClr") : null;
    return /^[0-9a-f]{6}$/i.test(base || "") ? shift(base, x.kids(el).map((m) => [x.name(m), Number(x.attr(m, "val")) / 100000])) : null;
  };
  const paint = (sp) => {
    if (!sp) return {};
    const grad = dig(sp, "gradFill", "gsLst", "gs"), ln = one(sp, "ln");
    return { fill: one(sp, "noFill") ? "none" : colorOf(one(sp, "solidFill")) || colorOf(grad) || colorOf(dig(sp, "pattFill", "fgClr")), line: ln && one(ln, "noFill") ? "none" : colorOf(one(ln, "solidFill")), width: ln && x.attr(ln, "w") ? Number(x.attr(ln, "w")) / 9525 : null, dash: Boolean(ln && one(ln, "prstDash") && !/^solid$/.test(val(ln, "prstDash"))) };
  };
  const words = (el) => { const rich = dig(el, "tx", "rich"); if (rich) return all(rich, "p").map((p) => every(p, "t").map((t) => x.text(t)).join("")).join(" ").trim(); return refs(one(el, "tx"))[0] ?? ""; };
  /** A reference or literal as a list, live values first. */
  function refs(el, numeric = false) {
    if (!el) return [];
    const ref = one(el, "numRef") || one(el, "strRef") || one(el, "multiLvlStrRef"), f = ref && one(ref, "f");
    const live = f && values(x.text(f).trim());
    if (live?.length) return live.slice(0, LIMIT).map((v) => (numeric ? (typeof v === "number" ? v : null) : v == null ? "" : String(v)));
    const cache = one(ref || el, "numCache") || one(ref || el, "strCache") || dig(ref, "multiLvlStrCache") || one(el, "numLit") || one(el, "strLit");
    if (!cache) { const v = one(el, "v"); return v ? [x.text(v)] : []; }
    const from = x.name(cache) === "multiLvlStrCache" ? one(cache, "lvl") : cache;
    const points = all(from, "pt"), n = Math.min(LIMIT, num(val(cache, "ptCount")) ?? points.length), out = Array(n).fill(numeric ? null : "");
    for (const p of points) { const i = Number(x.attr(p, "idx")); if (i >= 0 && i < n) out[i] = numeric ? num(x.text(one(p, "v"))) : x.text(one(p, "v")); }
    return out;
  }

  const chart = one(space, "chart"), area = one(chart, "plotArea"); if (!area) return null;
  const axes = new Map();
  for (const a of x.kids(area)) if (/^(cat|val|date|ser)Ax$/.test(x.name(a))) {
    const s = one(a, "scaling");
    axes.set(val(a, "axId"), { kind: x.name(a), pos: val(a, "axPos"), off: flag(a, "delete"), title: one(a, "title") ? words(one(a, "title")) : "", grid: Boolean(one(a, "majorGridlines")), min: num(val(s, "min")), max: num(val(s, "max")), log: num(val(s, "logBase")), back: val(s, "orientation") === "maxMin", step: num(val(a, "majorUnit")), format: one(a, "numFmt") ? x.attr(one(a, "numFmt"), "formatCode") : "", labels: val(a, "tickLblPos") !== "none", right: val(a, "crosses") === "max" });
  }
  const groups = [];
  let order = 0;
  for (const g of x.kids(area)) {
    const n = x.name(g); if (!/Chart$/.test(n)) continue;
    const type = TYPES[n]; if (!type) return null;
    const ids = all(g, "axId").map((a) => x.attr(a, "val")), own = one(g, "dLbls"), grouping = val(g, "grouping") || "standard";
    const series = all(g, "ser").map((s) => {
      const at = order++, idx = num(val(s, "idx")) ?? at, p = paint(one(s, "spPr")), dots = one(s, "marker"), dp = paint(one(dots, "spPr")), lb = one(s, "dLbls") || own;
      const xs = one(s, "xVal"), points = new Map(all(s, "dPt").map((d) => [Number(val(d, "idx")), paint(one(d, "spPr")).fill || null]));
      const auto = scheme(`accent${(idx % 6) + 1}`) || OFFICE[`accent${(idx % 6) + 1}`], base = idx < 6 ? auto : shift(auto, idx < 12 ? [["lumMod", 0.6]] : [["lumMod", 0.8], ["lumOff", 0.2]]);
      const strokes = type === "line" || type === "scatter" || type === "radar";
      return {
        name: words(s) || `Series ${idx + 1}`, cats: refs(one(s, "cat")), xs: xs ? refs(xs, true) : null, vals: refs(one(s, "val") || one(s, "yVal"), true), sizes: refs(one(s, "bubbleSize"), true),
        color: (strokes ? (p.line && p.line !== "none" ? p.line : dp.fill && dp.fill !== "none" ? dp.fill : null) : p.fill) || base, edge: strokes ? null : p.line && p.line !== "none" ? p.line : null, bare: strokes && p.line === "none", width: p.width, dash: p.dash, points, smooth: flag(s, "smooth", type === "line" || type === "scatter"), // Excel curves a line that says nothing
       
        marker: type === "scatter" ? val(dots, "symbol") !== "none" : dots ? val(dots, "symbol") !== "none" : type === "line" && flag(g, "marker"),
        labels: lb && !flag(lb, "delete") ? { value: flag(lb, "showVal"), percent: flag(lb, "showPercent"), cat: flag(lb, "showCatName") } : null,
        format: (() => { const c = dig(one(s, "val") || one(s, "yVal"), "numRef", "numCache", "formatCode"); return c ? x.text(c) : ""; })(),
      };
    });
    groups.push({ type, across: val(g, "barDir") === "bar", stacked: /stacked/i.test(grouping), percent: grouping === "percentStacked", gap: (num(val(g, "gapWidth")) ?? 150) / 100, overlap: (num(val(g, "overlap")) ?? 0) / 100, vary: flag(g, "varyColors", type === "pie" || type === "doughnut"), hole: (num(val(g, "holeSize")) ?? 50) / 100, turn: num(val(g, "firstSliceAng")) ?? 0, filled: val(g, "radarStyle") === "filled", style: val(g, "scatterStyle") || "", series, cat: axes.get(ids.find((i) => /^(cat|date)Ax$/.test(axes.get(i)?.kind))) || axes.get(ids[0]) || {}, val: axes.get(ids.filter((i) => axes.get(i)?.kind === "valAx").at(-1)) || {}, second: false });
  }
  const live = groups.filter((g) => g.series.some((s) => s.vals.some((v) => v !== null)));
  if (!live.length) return null;
  const mix = new Set(live.map((g) => (/pie|doughnut/.test(g.type) ? "round" : g.type === "radar" ? "radar" : /scatter|bubble/.test(g.type) ? "xy" : g.across ? "across" : "up")));
  if (mix.size > 1 || (mix.has("round") && live.length > 1)) return null; // combinations Kula can't place honestly
  const main = live[0].val;
  for (const g of live) g.second = g.val !== main;
  const only = live.length === 1 && live[0].series.length === 1 ? live[0].series[0].name : "";
  const title = one(chart, "title") ? words(one(chart, "title")) || only || "Chart Title" : !flag(chart, "autoTitleDeleted") && only && !/^Series \d+$/.test(only) ? only : "";
  const legend = one(chart, "legend");
  return { title, legend: legend ? val(legend, "legendPos") || "r" : null, shape: [...mix][0], groups: live, palette: [1, 2, 3, 4, 5, 6].map((i) => scheme(`accent${i}`) || OFFICE[`accent${i}`]) };
}

/* Numbers in everyday form, following the file's own number format where it is a common one. */
export function showNumber(v, format = "") {
  if (v === null || v === undefined || !Number.isFinite(v)) return "";
  const f = format.split(";")[0].replace(/"([^"]*)"|\\(.)/g, "$1$2").replace(/\[[^\]]*\]/g, "");
  if (/[ymd]/i.test(f) && !/[0#]/.test(f)) { const d = new Date(Math.round((v - 25569) * 864e5)); return d.toLocaleDateString(undefined, { timeZone: "UTC", ...(/d/i.test(f) ? { month: "short", day: "numeric" } : { month: "short", year: "numeric" }) }); }
  const pct = /%/.test(f), n = pct ? v * 100 : v, spot = /[0#]\.([0#?]+)/.exec(f);
  if (!/[0#]/.test(f)) { const a = Math.abs(n); return a !== 0 && (a >= 1e12 || a < 1e-4) ? n.toExponential(1) : String(Number(n.toPrecision(10))).replace(/^(-?\d+)/, (m) => m.replace(/\B(?=(\d{3})+(?!\d))/g, a >= 1e5 ? "," : "")); }
  const digits = spot ? spot[1].length : 0, text = Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: spot ? (spot[1].match(/0/g) || []).length : 0, maximumFractionDigits: digits, useGrouping: /,/.test(f) });
  return `${n < 0 && Number(text.replace(/,/g, "")) !== 0 ? "-" : ""}${/[$€£₹¥]/.exec(f)?.[0] || ""}${text}${pct ? "%" : ""}`;
}

function scaleOf(low, high, { min = null, max = null, step = null, log = null } = {}, room = 5, zero = true) {
  if (log && low > 0) { const a = min > 0 ? min : 10 ** Math.floor(Math.log10(low)), b = max > 0 ? max : 10 ** Math.ceil(Math.log10(high)), ticks = []; for (let t = a; t <= b * 1.0001 && ticks.length < 20; t *= log) ticks.push(t); return { min: a, max: b, ticks, at: (v) => (Math.log(Math.max(v, a)) - Math.log(a)) / (Math.log(b) - Math.log(a) || 1) }; }
  let a = min ?? (zero || low < 0 || low < (high - low) * 5 ? Math.min(0, low) : low), b = max ?? Math.max(zero ? 0 : -Infinity, high);
  if (a === b) b = a + 1;
  if (b < a) [a, b] = [b, a];
  const raw = (b - a) / Math.max(2, room), mag = 10 ** Math.floor(Math.log10(raw)), nice = [1, 2, 5, 10].map((m) => m * mag).find((m) => m >= raw * 0.999);
  const s = step > 0 && (b - a) / step <= 40 ? step : nice, clean = (v) => Number(v.toPrecision(12));
  if (min === null) a = clean(Math.floor(a / s + 1e-9) * s);
  if (max === null) { const top = clean(Math.ceil(b / s - 1e-9) * s); b = top === b && b !== 0 && high === b ? clean(top + s) : top; }
  const ticks = []; for (let i = 0; i < 60; i += 1) { const t = clean(a + i * s); if (t > b + s * 1e-6) break; ticks.push(t); }
  return { min: a, max: b, ticks, at: (v) => (v - a) / (b - a) };
}

const wide = (s, size) => { let w = 0; for (const c of String(s)) w += /[ilj.,:;|!' ]/.test(c) ? 0.3 : /[mwMW@%]/.test(c) ? 0.88 : /[A-Z0-9]/.test(c) ? 0.62 : c.charCodeAt(0) > 0x2e80 ? 1 : 0.53; return w * size; };
const short = (s, size, room) => { s = String(s); if (wide(s, size) <= room) return s; while (s.length > 1 && wide(`${s}…`, size) > room) s = s.slice(0, -1); return `${s.trimEnd()}…`; };

/**
 * Lay a chart out in a w × h pixel box.
 * @returns {{ shapes: {points:[number,number][], closed:boolean, fill:string|null, stroke:string|null, width:number, dash?:boolean, alpha?:number}[],
 *   texts: {x:number,y:number,w:number,h:number,text:string,size:number,align:"left"|"center"|"right",bold?:boolean,turn?:number,color:string}[] }}
 *   Colours are six-digit hex, or "ink" / "grid" for the page's own text and hairline colours.
 */
export function layoutChart(model, w, h) {
  const shapes = [], texts = [], size = Math.max(8, Math.min(12, Math.min(w, h) / 22)), pad = Math.max(5, size * 0.8), lineH = size * 1.45;
  const poly = (points, fill, stroke = null, width = 1, more = {}) => shapes.push({ points, closed: Boolean(fill), fill, stroke, width, ...more });
  const line = (a, b, stroke, width = 1, more) => poly([a, b], null, stroke, width, more);
  const rect = (x0, y0, x1, y1, fill, edge) => { if (Math.abs(x1 - x0) > 0.05 && Math.abs(y1 - y0) > 0.05) poly([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], fill, edge, 1); };
  const say = (text, x, y, tw, align = "center", more = {}) => { if (text !== "" && tw > 4) texts.push({ text: short(text, more.size || size, tw), x: align === "left" ? x : align === "right" ? x - tw : x - tw / 2, y: y - (more.size || size) * 0.725, w: tw, h: (more.size || size) * 1.45, size, align, color: "ink", ...more }); };
  const dot = (x, y, r, fill, more) => poly(Array.from({ length: 16 }, (_, i) => [x + r * Math.cos(i * Math.PI / 8), y + r * Math.sin(i * Math.PI / 8)]), fill, null, 1, more);
  const box = { l: pad, t: pad, r: w - pad, b: h - pad };
  if (model.title) { const big = size * 1.35; say(model.title, w / 2, box.t + big * 0.75, w - 2 * pad, "center", { size: big, bold: true }); box.t += big * 1.9; }

  /* legend */
  const round = model.shape === "round", first = model.groups[0], varied = first.vary && model.groups.length === 1 && first.series.length === 1;
  const pointColor = (s, i, vary) => s.points.get(i) || (vary ? varyColor(model, i) : s.color);
  const catsOf = (g) => g.series.reduce((best, s) => (s.cats.length > best.length ? s.cats : best), []);
  const keys = round || (varied && first.type === "bar") ? first.series[0].vals.map((_, i) => ({ name: catsOf(first)[i] || String(i + 1), color: pointColor(first.series[0], i, true) })) : model.groups.flatMap((g) => g.series.map((s) => ({ name: s.name, color: s.color, line: /line|scatter|radar/.test(g.type) && !s.bare })));
  if (model.legend && keys.length) {
    const swatch = size * 0.8, one = (k) => swatch + size * 0.45 + wide(k.name, size) + size * 1.3;
    const draw = (k, x, y, room) => { if (k.line) line([x, y], [x + swatch, y], k.color, 2.2); else rect(x, y - swatch / 2, x + swatch, y + swatch / 2, k.color); say(k.name, x + swatch + size * 0.45, y, room - swatch - size * 0.45, "left"); };
    if (/^(l|r|tr)$/.test(model.legend)) {
      const room = Math.min((box.r - box.l) * 0.34, Math.max(...keys.map(one))), n = Math.max(1, Math.min(keys.length, Math.floor((box.b - box.t) / lineH))), y0 = (box.t + box.b) / 2 - ((n - 1) * lineH) / 2, x0 = model.legend === "l" ? box.l : box.r - room;
      keys.slice(0, n).forEach((k, i) => draw(i === n - 1 && keys.length > n ? { ...k, name: `and ${keys.length - n + 1} more` } : k, x0, y0 + i * lineH, room));
      if (model.legend === "l") box.l += room + pad; else box.r -= room + pad;
    } else {
      const rows = [[]]; let used = 0; const room = box.r - box.l;
      for (const k of keys) { const kw = Math.min(room, one(k)); if (used + kw > room && rows.at(-1).length) { rows.push([]); used = 0; } rows.at(-1).push([k, kw]); used += kw; }
      const show = rows.slice(0, 3), y0 = model.legend === "t" ? box.t + lineH / 2 : box.b - lineH * (show.length - 0.5);
      show.forEach((row, r) => { let x = (box.l + box.r) / 2 - row.reduce((a, [, kw]) => a + kw, 0) / 2; for (const [k, kw] of row) { draw(k, x, y0 + r * lineH, kw); x += kw; } });
      if (model.legend === "t") box.t += lineH * show.length + pad / 2; else box.b -= lineH * show.length + pad / 2;
    }
  }
  if (box.r - box.l < 20 || box.b - box.t < 20) return { shapes, texts };
  const label = (s, i, v, total, x, y, align = "center", format) => { const l = s.labels; if (!l || v === null) return; const t = [l.cat && s.cats[i], l.value && showNumber(v, format || s.format), l.percent && total && `${Math.round((v / total) * 100)}%`].filter(Boolean).join(", "); if (t) say(t, x, y, wide(t, size) + size, align); };

  if (round) {
    const cx = (box.l + box.r) / 2, cy = (box.t + box.b) / 2, R = Math.min(box.r - box.l, box.b - box.t) / 2, rings = first.type === "doughnut" ? first.series : first.series.slice(0, 1), hole = first.type === "doughnut" ? R * Math.min(0.9, Math.max(0.1, first.hole)) : 0, thick = (R - hole) / rings.length;
    rings.forEach((s, ring) => {
      const total = s.vals.reduce((a, v) => a + Math.abs(v || 0), 0); if (!total) return;
      const r0 = hole + ring * thick, r1 = r0 + thick; let a = ((first.turn - 90) * Math.PI) / 180;
      s.vals.forEach((v, i) => {
        const part = Math.abs(v || 0) / total, b = a + part * 2 * Math.PI; if (!part) return;
        const n = Math.max(2, Math.ceil(part * 96)), arc = (r, from, to) => Array.from({ length: n + 1 }, (_, k) => { const t = from + ((to - from) * k) / n; return [cx + r * Math.cos(t), cy + r * Math.sin(t)]; });
        poly([...arc(r1, a, b), ...(r0 ? arc(r0, b, a) : part < 1 ? [[cx, cy]] : [])], pointColor(s, i, true), "page", part < 1 ? 1.5 : 0);
        const mid = (a + b) / 2, lr = r0 ? (r0 + r1) / 2 : r1 * 0.68; if (part > 0.03) label(s, i, Math.abs(v), total, cx + lr * Math.cos(mid), cy + lr * Math.sin(mid), "center"); a = b;
      });
    });
    for (const t of texts) if (t.color === "ink" && t.x + t.w / 2 > cx - R && t.x + t.w / 2 < cx + R && t.y > cy - R && t.y + t.h < cy + R) t.color = "FFFFFF";
    return { shapes, texts };
  }

  if (model.shape === "radar") {
    const cats = catsOf(first), n = Math.max(3, ...first.series.map((s) => s.vals.length)), cx = (box.l + box.r) / 2, cy = (box.t + box.b) / 2, R = Math.min(box.r - box.l, box.b - box.t) / 2 - lineH * 1.4, vals = first.series.flatMap((s) => s.vals).filter((v) => v !== null);
    const sc = scaleOf(Math.min(...vals), Math.max(...vals), first.val, 4), at = (i, v) => { const t = -Math.PI / 2 + (i / n) * 2 * Math.PI, r = R * Math.max(0, sc.at(v)); return [cx + r * Math.cos(t), cy + r * Math.sin(t)]; };
    for (const t of sc.ticks) { const ring = Array.from({ length: n }, (_, i) => at(i, t)); poly([...ring, ring[0]], null, "grid"); say(showNumber(t, first.val.format), cx - 3, cy - R * sc.at(t), 60, "right"); }
    for (let i = 0; i < n; i += 1) { line([cx, cy], at(i, sc.max), "grid"); const [x, y] = at(i, sc.max), dx = x - cx, side = Math.abs(dx) < R * 0.2 ? "center" : dx > 0 ? "left" : "right"; say(cats[i] || String(i + 1), x + (side === "left" ? 4 : side === "right" ? -4 : 0), y + (side === "center" ? Math.sign(y - cy) * size * 1.25 : 0), side === "center" ? R : Math.max(10, side === "left" ? w - pad - x : x - pad), side); }
    for (const s of first.series) { const pts = s.vals.map((v, i) => at(i, v ?? 0)); if (first.filled) poly(pts, s.color, null, 1, { alpha: 0.55 }); poly([...pts, pts[0]], null, s.color, s.width || 2); if (s.marker) for (const p of pts) dot(p[0], p[1], 3, s.color); }
    return { shapes, texts };
  }

  /* everything with two axes */
  const across = model.shape === "across", xy = model.shape === "xy", axis = first.cat, main = model.groups.find((g) => !g.second).val, other = model.groups.find((g) => g.second)?.val;
  const bars = model.groups.filter((g) => g.type === "bar"), cats = model.groups.map(catsOf).reduce((a, b) => (b.length > a.length ? b : a), []), n = Math.max(cats.length, ...model.groups.flatMap((g) => g.series.map((s) => s.vals.length)));
  for (const g of model.groups) { // running totals
    const up = Array(n).fill(0), down = Array(n).fill(0), sum = Array.from({ length: n }, (_, i) => g.series.reduce((a, s) => a + Math.abs(s.vals[i] || 0), 0));
    for (const s of g.series) s.span = s.vals.map((raw, i) => { if (!g.stacked) return raw === null ? null : [0, raw]; if (raw === null && g.type === "bar") return null; const v = g.percent ? (sum[i] ? (raw || 0) / sum[i] : 0) : raw || 0, base = v < 0 && g.type === "bar" ? down : up, from = base[i]; base[i] += v; return [from, base[i]]; });
  }
  const spread = (second) => { const v = model.groups.filter((g) => g.second === second).flatMap((g) => g.series.flatMap((s) => s.span.filter(Boolean).flatMap(([a, b]) => (g.stacked ? [a, b] : [b])))); return v.length ? [Math.min(...v), Math.max(...v)] : [0, 1]; };
  const pct = model.groups.some((g) => g.percent && !g.second), solid = model.groups.some((g) => /bar|area/.test(g.type)), room = Math.max(2, Math.min(8, Math.floor((across ? box.r - box.l : box.b - box.t) / (across ? size * 5 : size * 3))));
  const mk = (ax, second) => { const [a, b] = spread(second); return scaleOf(a, b, pct && !second ? { min: ax.min ?? (a < 0 ? null : 0), max: ax.max ?? 1, step: ax.step } : ax, room, solid); };
  const vs = mk(main, false), vs2 = other && mk(other, true);
  const fmtOf = (ax, second) => (ax.format && !/^general$/i.test(ax.format) ? ax.format : pct && !second ? "0%" : model.groups.find((g) => g.second === second)?.series[0].format || ""), fmt = fmtOf(main, false), fmt2 = other && fmtOf(other, true);
  const valueText = vs.ticks.map((t) => showNumber(t, fmt)), showVal = !main.off && main.labels !== false, showCat = !axis.off && axis.labels !== false;
  let xs = null; if (xy) { const all = model.groups.flatMap((g) => g.series.flatMap((s) => s.vals.map((_, i) => s.xs?.[i] ?? i + 1))); xs = scaleOf(Math.min(...all), Math.max(...all), axis, Math.max(2, Math.min(9, Math.floor((box.r - box.l) / (size * 5)))), false); }
  const catName = (i) => { const c = cats[i]; return c === undefined || c === "" ? String(i + 1) : axis.kind === "dateAx" && c !== "" && Number.isFinite(Number(c)) ? showNumber(Number(c), axis.format || "m/d") : c; };
  const left = across ? axis : main, under = across ? main : axis;
  if (left.title) { say(left.title, box.l + size * 0.8, (box.t + box.b) / 2, box.b - box.t, "center", { turn: -90 }); box.l += lineH; }
  if (under.title) { say(under.title, (box.l + box.r) / 2, box.b - size * 0.7, box.r - box.l); box.b -= lineH; }
  if (other?.title && !across) { say(other.title, box.r - size * 0.8, (box.t + box.b) / 2, box.b - box.t, "center", { turn: 90 }); box.r -= lineH; }
  const leftWords = across ? (showCat ? Array.from({ length: n }, (_, i) => catName(i)) : []) : showVal ? valueText : [], lw = leftWords.length ? Math.min((box.r - box.l) * 0.35, Math.max(...leftWords.map((t) => wide(t, size))) + size * 0.8) : 0;
  box.l += lw; if (vs2 && !across && !other.off) box.r -= Math.max(...vs2.ticks.map((t) => wide(showNumber(t, fmt2), size))) + size * 0.8;
  const bottomShown = across ? showVal : showCat; if (bottomShown) box.b -= lineH; box.t += size * 0.4; if (xy || across) box.r -= size;
  const W = box.r - box.l, H = box.b - box.t; if (W < 10 || H < 10) return { shapes, texts };
  const V = (v, second) => { const s = second && vs2 ? vs2 : vs, ax = second && vs2 ? other : main, k = Math.min(1, Math.max(0, s.at(v))), f = ax.back ? 1 - k : k; return across ? box.l + f * W : box.b - f * H; };
  const slot = (across ? H : W) / n, C = (i) => { const k = axis.back !== across ? n - 1 - i : i; return (across ? box.t : box.l) + (k + 0.5) * slot; };
  const zero = V(Math.min(vs.max, Math.max(vs.min, 0)));
  vs.ticks.forEach((t, i) => { const p = V(t); if (main.grid !== false) line(...(across ? [[p, box.t], [p, box.b]] : [[box.l, p], [box.r, p]]), "grid"); if (showVal) { if (across) say(valueText[i], p, box.b + lineH / 2, W / vs.ticks.length + size); else say(valueText[i], box.l - size * 0.4, p, lw, "right"); } });
  if (vs2 && !across && !other.off) for (const t of vs2.ticks) say(showNumber(t, fmt2), box.r + size * 0.4, V(t, true), 200, "left");
  if (xs) for (const t of xs.ticks) { const p = box.l + xs.at(t) * W; if (axis.grid) line([p, box.t], [p, box.b], "grid"); if (showCat) say(showNumber(t, axis.format), p, box.b + lineH / 2, W / xs.ticks.length + size); }
  else if (showCat) {
    if (across) for (let i = 0, every = Math.max(1, Math.ceil(lineH / slot)); i < n; i += every) say(catName(i), box.l - size * 0.4, C(i), lw - size * 0.4, "right");
    else { const widest = Math.max(...Array.from({ length: Math.min(n, 200) }, (_, i) => wide(catName(i), size))), every = Math.max(1, Math.ceil(Math.min(widest + size * 0.6, size * 7) / slot)); for (let i = 0; i < n; i += every) say(catName(i), C(i), box.b + lineH / 2, slot * every); }
  }
  const order = { area: 0, bar: 1, line: 2, scatter: 3, bubble: 3 };
  const lanes = bars.length ? bars.reduce((a, g) => a + (g.stacked ? 1 : g.series.length), 0) : 0; let lane = 0;
  for (const g of [...model.groups].sort((a, b) => order[a.type] - order[b.type])) {
    if (g.type === "bar") {
      const lap = g.stacked ? 0 : Math.max(-1, Math.min(1, g.overlap)), thick = slot / (1 + (lanes - 1) * (1 - lap) + g.gap), start = -((1 + (lanes - 1) * (1 - lap)) * thick) / 2;
      g.series.forEach((s) => {
        s.span.forEach((span, i) => { if (!span) return; const a = C(i) + (across && !g.stacked && !axis.back ? -(start + lane * thick * (1 - lap)) - thick : start + lane * thick * (1 - lap)), p = V(span[0], g.second), q = V(span[1], g.second), fill = pointColor(s, i, varied); if (fill !== "none") rect(...(across ? [p, a, q, a + thick] : [a, p, a + thick, q]), fill, s.edge);
          const v = s.vals[i], inside = g.stacked; if (across) label(s, i, v, 0, inside ? (p + q) / 2 : q + (v < 0 ? -3 : 3), a + thick / 2, inside ? "center" : v < 0 ? "right" : "left", g.percent ? "" : s.format); else label(s, i, v, 0, a + thick / 2, inside ? (p + q) / 2 : q + (v < 0 ? size * 0.8 : -size * 0.8), "center", s.format); });
        if (!g.stacked) lane += 1;
      });
      if (g.stacked) lane += 1;
    } else if (g.type === "area") {
      for (const s of (g.stacked ? g.series : [...g.series])) { const top = s.span.map((sp, i) => [C(i), V(sp ? sp[1] : 0, g.second)]), low = s.span.map((sp, i) => [C(i), V(sp ? sp[0] : 0, g.second)]).reverse(); if (top.length > 1) poly([...top, ...low], s.color, s.edge, 1, { alpha: g.stacked ? 0.92 : 0.7 }); }
    } else {
      const biggest = Math.max(1e-9, ...g.series.flatMap((s) => s.sizes.map((v) => Math.abs(v || 0))));
      for (const s of g.series) {
        const pts = s.span.map((sp, i) => (sp ? [xs ? box.l + xs.at(s.xs?.[i] ?? i + 1) * W : C(i), V(sp[1], g.second)] : null));
        if (g.type === "bubble") { pts.forEach((p, i) => p && dot(p[0], p[1], Math.max(2, Math.sqrt(Math.abs(s.sizes[i] ?? biggest) / biggest) * Math.min(W, H) * 0.11), s.color, { alpha: 0.65 })); continue; }
        const joined = g.type === "line" || !(s.bare || /^(marker|lineMarker)$/.test(g.style) && s.bare); let run = [];
        const flush = () => { if (run.length > 1 && joined && !s.bare) poly(s.smooth ? curve(run) : run, null, s.color, s.width || 2.2, { dash: s.dash }); run = []; };
        for (const p of pts) { if (p) run.push(p); else flush(); } flush();
        if (s.marker || (g.type === "scatter" && s.bare)) for (const p of pts) if (p) dot(p[0], p[1], 3.2, s.color);
        pts.forEach((p, i) => p && label(s, i, s.vals[i], 0, p[0], p[1] - size, "center", s.format));
      }
    }
  }
  line(...(across ? [[zero, box.t], [zero, box.b]] : [[box.l, zero], [box.r, zero]]), "axis");
  if (xy) line([box.l, box.t], [box.l, box.b], "axis");
  return { shapes, texts };
}

const varyColor = (model, i) => { const base = model.palette?.[i % 6] || OFFICE[`accent${(i % 6) + 1}`]; return i < 6 ? base : shift(base, i % 12 < 6 ? [["lumMod", 0.8], ["lumOff", 0.2]] : [["lumMod", 0.6]]); };
function curve(p) {
  const out = [p[0]];
  for (let i = 0; i < p.length - 1; i += 1) { const [a, b, c, d] = [p[i - 1] || p[i], p[i], p[i + 1], p[i + 2] || p[i + 1]]; for (let k = 1; k <= 8; k += 1) { const t = k / 8, t2 = t * t, t3 = t2 * t; out.push([0, 1].map((j) => 0.5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t2 + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t3))); } }
  return out;
}

/** The drawing as SVG markup. Text is escaped; colours come only from hex values or the four names. */
export function chartSvg({ shapes, texts }, w, h, { ink = "#595959", grid = "#d9d9d9", axis = "#a6a6a6", page = "#ffffff", label = "Chart" } = {}) {
  const named = { ink, grid, axis, page }, color = (c) => (!c ? "none" : named[c] || `#${c}`), esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`), f = (v) => Number(v.toFixed(2));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}">${shapes.map((s) => `<path d="M${s.points.map(([x, y]) => `${f(x)} ${f(y)}`).join("L")}${s.closed ? "Z" : ""}" fill="${color(s.fill)}" stroke="${s.width ? color(s.stroke) : "none"}" stroke-width="${f(s.width || 0)}" stroke-linejoin="round"${s.dash ? ' stroke-dasharray="5 4"' : ""}${s.alpha ? ` opacity="${s.alpha}"` : ""}/>`).join("")}${texts.map((t) => { const x = t.align === "left" ? t.x : t.align === "right" ? t.x + t.w : t.x + t.w / 2, y = t.y + t.h / 2; return `<text x="${f(x)}" y="${f(y)}" dy=".35em" font-size="${f(t.size)}"${t.bold ? ' font-weight="650"' : ""} text-anchor="${{ left: "start", center: "middle", right: "end" }[t.align]}" fill="${color(t.color)}"${t.turn ? ` transform="rotate(${t.turn} ${f(x)} ${f(y)})"` : ""}>${esc(t.text)}</text>`; }).join("")}</svg>`;
}
