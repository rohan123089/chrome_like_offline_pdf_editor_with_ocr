/**
 * Puts edits back into the ORIGINAL .xlsx instead of writing a new one.
 *
 * Any spreadsheet engine that exports a workbook drops what it doesn't understand (charts, pictures, comments,
 * dropdowns, macros). So Kula never saves the engine's export as is. It compares two exports from the same engine,
 * `baseline` (straight after opening) and `current` (after editing), and writes only what differs into the file the
 * person opened. Every part that wasn't touched stays byte for byte.
 *
 * Pure: needs DOMParser / XMLSerializer (browser, or passed in) and fflate's unzipSync / zipSync.
 */
const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const dec = new TextDecoder(), enc = new TextEncoder();

const kids = (node, name) => [...(node?.childNodes || [])].filter((n) => n.nodeType === 1 && (!name || n.localName === name));
const kid = (node, name) => kids(node, name)[0] || null;
const text = (node) => node?.textContent ?? "";

export function colNumber(letters) { let n = 0; for (const c of letters) n = n * 26 + c.charCodeAt(0) - 64; return n; }
const splitRef = (ref) => { const m = /^\$?([A-Z]+)\$?(\d+)$/.exec(ref); return { col: colNumber(m[1]), row: Number(m[2]) }; };

function openZip(bytes, env) {
  const files = env.unzipSync(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  const docs = new Map();
  const real = new Map(Object.keys(files).map((k) => [k.toLowerCase(), k])); // part names ignore case
  const name = (p) => real.get(p.toLowerCase());
  return {
    files, name,
    has: (p) => Boolean(name(p)),
    xml(p) {
      const key = name(p);
      if (!key) return null;
      if (!docs.has(key)) docs.set(key, new env.DOMParser().parseFromString(dec.decode(files[key]).replace(/^\uFEFF/, ""), "application/xml"));
      return docs.get(key);
    },
    put(p) {
      const key = name(p);
      const body = new env.XMLSerializer().serializeToString(docs.get(key)).replace(/^\s*<\?xml[^>]*\?>\s*/, "");
      files[key] = enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n${body}`);
    },
    drop(p) { const key = name(p); if (key) { delete files[key]; real.delete(p.toLowerCase()); docs.delete(key); } },
  };
}

function resolvePart(from, target) {
  if (target.startsWith("/")) return target.slice(1);
  const parts = from.split("/").slice(0, -1);
  for (const p of target.split("/")) { if (p === "..") parts.pop(); else if (p !== ".") parts.push(p); }
  return parts.join("/");
}
const relsPath = (p) => p.replace(/([^/]+)$/, "_rels/$1.rels");
function relations(zip, part) {
  const doc = zip.xml(relsPath(part));
  return kids(doc?.documentElement, "Relationship").filter((r) => r.getAttribute("TargetMode") !== "External")
    .map((r) => ({ node: r, id: r.getAttribute("Id"), type: (r.getAttribute("Type") || "").split("/").pop(), path: resolvePart(part, r.getAttribute("Target") || "") }));
}

function readBook(bytes, env) {
  const zip = openZip(bytes, env);
  const main = relations({ xml: () => zip.xml("_rels/.rels") }, "x").find((r) => r.type === "officeDocument")?.path || "xl/workbook.xml";
  const wb = zip.xml(main), rels = relations(zip, main), byId = new Map(rels.map((r) => [r.id, r]));
  const part = (type) => rels.find((r) => r.type === type)?.path || "";
  const sheets = kids(kid(wb.documentElement, "sheets"), "sheet").map((s) => ({ name: s.getAttribute("name"), rel: byId.get(s.getAttributeNS(REL, "id") || s.getAttribute("r:id")) }))
    .filter((s) => s.rel?.type === "worksheet").map((s) => ({ name: s.name, path: s.rel.path }));
  const sst = part("sharedStrings") ? kids(zip.xml(part("sharedStrings"))?.documentElement, "si").map(plain) : [];
  return { zip, main, wb, rels, sheets, sst, styles: part("styles") };
}
/** Text of a string item, without phonetic hints. */
function plain(si) {
  return kids(si).map((n) => (n.localName === "t" ? text(n) : n.localName === "r" ? text(kid(n, "t")) : "")).join("");
}

function readCells(book, path) {
  const out = new Map(), rows = new Map();
  let r = 0;
  for (const row of kids(kid(book.zip.xml(path).documentElement, "sheetData"), "row")) {
    r = Number(row.getAttribute("r")) || r + 1;
    rows.set(r, row);
    let c = 0;
    for (const cell of kids(row, "c")) {
      const ref = cell.getAttribute("r");
      c = ref ? splitRef(ref).col : c + 1;
      const t = cell.getAttribute("t") || "n", v = kid(cell, "v"), f = kid(cell, "f");
      const type = t === "s" || t === "inlineStr" || t === "str" ? "s" : t;
      const value = t === "s" ? book.sst[Number(text(v))] ?? "" : t === "inlineStr" ? plain(kid(cell, "is")) : v ? text(v) : null;
      out.set(ref || `${letters(c)}${r}`, { node: cell, f: f ? text(f) : null, type, value: type === "n" && value !== null && value !== "" ? String(Number(value)) : value, s: Number(cell.getAttribute("s")) || 0 });
    }
  }
  return { cells: out, rows };
}
function letters(n) { let s = ""; while (n > 0) { s = String.fromCharCode(65 + ((n - 1) % 26)) + s; n = Math.floor((n - 1) / 26); } return s; }

const contentKey = (c) => (!c || (c.f === null && (c.value === null || (c.type === "s" && c.value === "")))) ? "" : JSON.stringify([c.f, c.type, c.value]);

/* ---------- styles ---------- */
const PARTS = [["font", "fonts", "fontId"], ["fill", "fills", "fillId"], ["border", "borders", "borderId"]];
function readStyles(book, env) {
  const doc = book.styles ? book.zip.xml(book.styles) : null, root = doc?.documentElement;
  const ser = new env.XMLSerializer();
  const lists = Object.fromEntries(PARTS.map(([, list]) => [list, kids(kid(root, list))]));
  const formats = new Map(kids(kid(root, "numFmts")).map((n) => [Number(n.getAttribute("numFmtId")), n.getAttribute("formatCode")]));
  const xfs = kids(kid(root, "cellXfs"));
  const seen = new Map();
  const get = (i) => {
    if (seen.has(i)) return seen.get(i);
    const xf = xfs[i] || xfs[0], out = { xf };
    for (const [name, list, id] of PARTS) { const node = lists[list][Number(xf?.getAttribute(id)) || 0]; out[name] = node ? ser.serializeToString(node) : ""; out[`${name}Node`] = node; }
    const fmt = Number(xf?.getAttribute("numFmtId")) || 0;
    out.format = formats.get(fmt) ?? fmt;
    out.formatId = fmt;
    out.alignNode = kid(xf, "alignment");
    out.align = out.alignNode ? ser.serializeToString(out.alignNode) : "";
    seen.set(i, out);
    return out;
  };
  return { doc, root, get, xfs };
}
const LOOK = ["font", "fill", "border", "format", "align"];
const lookKey = (st, s) => { const x = st.get(s); return JSON.stringify(LOOK.map((k) => x[k])); };

/** Adds styles to the original file: the cell's own style with only the changed aspects replaced. */
function styleWriter(book, env) {
  const st = readStyles(book, env), made = new Map();
  if (!st.root) return () => null;
  const make = (tag, attrs = {}) => { const n = st.doc.createElementNS(NS, st.root.prefix ? `${st.root.prefix}:${tag}` : tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
  const push = (list, node) => {
    let box = kid(st.root, list);
    if (!box) { box = make(list); st.root.insertBefore(box, st.root.firstChild); }
    box.appendChild(node);
    const n = kids(box).length;
    box.setAttribute("count", String(n));
    return n - 1;
  };
  const adopt = (node) => {
    const copy = make(node.localName);
    for (const a of [...node.attributes]) if (!a.name.startsWith("xmlns")) copy.setAttribute(a.name, a.value);
    for (const c of kids(node)) copy.appendChild(adopt(c));
    return copy;
  };
  return (from, before, after) => {
    const changed = LOOK.filter((k) => before[k] !== after[k]);
    if (!changed.length) return from;
    const key = JSON.stringify([from, changed.map((k) => [k, after[k]])]);
    if (made.has(key)) return made.get(key);
    const xf = (st.xfs[from] || st.xfs[0]).cloneNode(true);
    for (const [name, list, id] of PARTS) if (changed.includes(name) && after[`${name}Node`]) {
      xf.setAttribute(id, String(push(list, adopt(after[`${name}Node`]))));
      xf.setAttribute(`apply${name[0].toUpperCase()}${name.slice(1)}`, "1");
    }
    if (changed.includes("format")) {
      let id = after.formatId;
      if (typeof after.format === "string") {
        const have = kids(kid(st.root, "numFmts"));
        id = Number(have.find((n) => n.getAttribute("formatCode") === after.format)?.getAttribute("numFmtId"));
        if (!id) { id = Math.max(163, ...have.map((n) => Number(n.getAttribute("numFmtId")) || 0)) + 1; push("numFmts", make("numFmt", { numFmtId: String(id), formatCode: after.format })); }
      }
      xf.setAttribute("numFmtId", String(id));
      xf.setAttribute("applyNumberFormat", "1");
    }
    if (changed.includes("align")) {
      const old = kid(xf, "alignment");
      if (old) xf.removeChild(old);
      if (after.alignNode) xf.insertBefore(adopt(after.alignNode), xf.firstChild);
      xf.setAttribute("applyAlignment", "1");
    }
    const index = push("cellXfs", xf);
    made.set(key, index);
    book.zip.put(book.styles);
    return index;
  };
}

/* ---------- column widths, row heights, frozen panes ---------- */
const COL = ["width", "hidden", "customWidth"];
function readCols(root) {
  const map = new Map();
  for (const c of kids(kid(root, "cols"), "col")) for (let i = Number(c.getAttribute("min")); i <= Math.min(16384, Number(c.getAttribute("max"))); i += 1) map.set(i, c);
  return map;
}
const colKey = (c) => (c ? `${Number(c.getAttribute("width")).toFixed(3)}|${/^(1|true)$/.test(c.getAttribute("hidden") || "")}` : "");
const rowKey = (r) => { const on = (a) => /^(1|true)$/.test(r?.getAttribute(a) || ""); return `${on("customHeight") ? Number(r.getAttribute("ht")).toFixed(2) : ""}|${on("hidden")}`; };
const paneOf = (root) => kid(kid(kid(root, "sheetViews"), "sheetView"), "pane");
const paneKey = (root) => { const p = paneOf(root); return p ? `${Number(p.getAttribute("xSplit")) || 0}|${Number(p.getAttribute("ySplit")) || 0}` : "0|0"; };

function patchCols(doc, root, make, before, after) {
  const changed = [];
  for (let i = 1; i <= 16384; i += 1) if (colKey(before.get(i)) !== colKey(after.get(i))) changed.push(i);
  if (!changed.length) return false;
  const now = new Map([...readCols(root)].map(([i, c]) => [i, c]));
  for (const i of changed) {
    const want = after.get(i);
    const node = now.get(i) ? now.get(i).cloneNode(true) : make("col");
    if (want) for (const a of COL) { if (want.hasAttribute(a)) node.setAttribute(a, want.getAttribute(a)); else node.removeAttribute(a); }
    else { node.removeAttribute("width"); node.removeAttribute("hidden"); node.removeAttribute("customWidth"); }
    now.set(i, node);
  }
  let box = kid(root, "cols");
  if (!box) { box = make("cols"); root.insertBefore(box, kid(root, "sheetData")); }
  while (box.firstChild) box.removeChild(box.firstChild);
  const same = (a, b) => [...a.attributes].filter((x) => !/^(min|max)$/.test(x.name)).map((x) => `${x.name}=${x.value}`).sort().join() === [...b.attributes].filter((x) => !/^(min|max)$/.test(x.name)).map((x) => `${x.name}=${x.value}`).sort().join();
  let last = null, end = 0;
  for (const i of [...now.keys()].sort((a, b) => a - b)) {
    if (last && end === i - 1 && same(last, now.get(i))) { end = i; last.setAttribute("max", String(i)); continue; }
    last = now.get(i).cloneNode(true);
    last.setAttribute("min", String(i)); last.setAttribute("max", String(i));
    box.appendChild(last); end = i;
  }
  return true;
}

function patchPane(root, make, now) {
  const views = kid(root, "sheetViews");
  let view = kid(views, "sheetView");
  if (!view) {
    const box = make("sheetViews");
    view = make("sheetView"); view.setAttribute("workbookViewId", "0"); box.appendChild(view);
    root.insertBefore(box, kid(root, "sheetFormatPr") || kid(root, "cols") || kid(root, "sheetData"));
  }
  for (const n of [...kids(view, "pane"), ...kids(view, "selection")]) view.removeChild(n);
  const want = paneOf(now), x = Number(want?.getAttribute("xSplit")) || 0, y = Number(want?.getAttribute("ySplit")) || 0;
  if (!x && !y) return;
  const pane = make("pane");
  if (x) pane.setAttribute("xSplit", String(x));
  if (y) pane.setAttribute("ySplit", String(y));
  pane.setAttribute("topLeftCell", `${letters(x + 1)}${y + 1}`);
  pane.setAttribute("activePane", x && y ? "bottomRight" : x ? "topRight" : "bottomLeft");
  pane.setAttribute("state", "frozen");
  view.insertBefore(pane, view.firstChild);
}

/* ---------- the patch ---------- */
export function patchWorkbook({ original, baseline, current, env }) {
  const src = readBook(original, env), base = readBook(baseline, env), cur = readBook(current, env);
  const baseStyles = readStyles(base, env), curStyles = readStyles(cur, env), restyle = styleWriter(src, env);
  let recalc = false;

  for (const sheet of src.sheets) {
    const b = base.sheets.find((s) => s.name === sheet.name), c = cur.sheets.find((s) => s.name === sheet.name);
    if (!b || !c) throw new Error(`Sheet “${sheet.name}” is missing.`);
    const bRoot = base.zip.xml(b.path).documentElement, cRoot = cur.zip.xml(c.path).documentElement;
    const before = readCells(base, b.path), after = readCells(cur, c.path);
    const edits = [];
    for (const ref of new Set([...before.cells.keys(), ...after.cells.keys()])) {
      const x = before.cells.get(ref), y = after.cells.get(ref);
      const content = contentKey(x) !== contentKey(y), look = lookKey(baseStyles, x?.s || 0) !== lookKey(curStyles, y?.s || 0);
      if (content || look) edits.push({ ref, x, y, content, look });
    }
    const doc = src.zip.xml(sheet.path), root = doc.documentElement;
    const make = (tag) => doc.createElementNS(NS, root.prefix ? `${root.prefix}:${tag}` : tag);
    const data = kid(root, "sheetData"), have = readCells(src, sheet.path);
    let touched = false;

    // Formulas Excel stores once and shares between cells must be written out before one of them changes.
    const groups = new Set(edits.filter((e) => e.content && e.x?.f !== e.y?.f).map((e) => kid(have.cells.get(e.ref)?.node, "f")).filter((f) => f?.getAttribute("t") === "shared").map((f) => f.getAttribute("si")));
    if (groups.size) for (const [ref, cell] of have.cells) {
      const f = kid(cell.node, "f");
      if (f?.getAttribute("t") !== "shared" || !groups.has(f.getAttribute("si"))) continue;
      for (const a of ["t", "si", "ref"]) f.removeAttribute(a);
      f.textContent = before.cells.get(ref)?.f ?? "";
    }

    const rowNode = (r) => {
      if (have.rows.has(r)) return have.rows.get(r);
      const row = make("row");
      row.setAttribute("r", String(r));
      const next = [...have.rows.keys()].filter((n) => n > r).sort((p, q) => p - q)[0];
      data.insertBefore(row, next ? have.rows.get(next) : null);
      have.rows.set(r, row);
      return row;
    };
    for (const { ref, x, y, content, look } of edits) {
      const { row: r, col } = splitRef(ref);
      let node = have.cells.get(ref)?.node;
      if (!node) {
        if (!contentKey(y) && !look) continue;
        const row = rowNode(r);
        node = make("c");
        node.setAttribute("r", ref);
        row.insertBefore(node, kids(row, "c").find((n) => splitRef(n.getAttribute("r")).col > col) || null);
        row.removeAttribute("spans");
        const s = row.getAttribute("s");
        if (s && /^(1|true)$/.test(row.getAttribute("customFormat") || "")) node.setAttribute("s", s);
        have.cells.set(ref, { node });
      }
      if (look) {
        const s = restyle(Number(node.getAttribute("s")) || 0, baseStyles.get(x?.s || 0), curStyles.get(y?.s || 0));
        if (s !== null) node.setAttribute("s", String(s));
      }
      if (content) {
        const oldF = kid(node, "f"), keepF = oldF && y && x?.f === y.f ? oldF : null;
        while (node.firstChild) node.removeChild(node.firstChild);
        for (const a of ["t", "cm", "vm"]) if (!(keepF && a !== "t")) node.removeAttribute(a);
        if (contentKey(y)) {
          if (keepF) node.appendChild(keepF);
          else if (y.f !== null) { const f = make("f"); f.textContent = y.f; node.appendChild(f); }
          if (y.f === null && y.type === "s") {
            node.setAttribute("t", "inlineStr");
            const is = make("is"), t = make("t");
            t.setAttribute("xml:space", "preserve"); t.textContent = y.value;
            is.appendChild(t); node.appendChild(is);
          } else if (y.value !== null) {
            if (y.type !== "n") node.setAttribute("t", y.type === "s" ? "str" : y.type);
            const v = make("v"); v.textContent = y.value; node.appendChild(v);
          }
        }
        recalc = true;
      }
      touched = true;
    }
    for (const r of new Set([...before.rows.keys(), ...after.rows.keys()])) {
      if (rowKey(before.rows.get(r)) === rowKey(after.rows.get(r))) continue;
      const row = rowNode(r), want = after.rows.get(r);
      for (const a of ["ht", "customHeight", "hidden"]) { if (want?.hasAttribute(a)) row.setAttribute(a, want.getAttribute(a)); else row.removeAttribute(a); }
      touched = true;
    }
    if (patchCols(doc, root, make, readCols(bRoot), readCols(cRoot))) touched = true;
    if (paneKey(bRoot) !== paneKey(cRoot)) { patchPane(root, make, cRoot); touched = true; }
    if (!touched) continue;

    const size = kid(root, "dimension"), refs = [...have.cells.keys()].map(splitRef);
    if (size && refs.length) {
      const by = (k, fn) => refs.reduce((m, p) => fn(m, p[k]), refs[0][k]);
      size.setAttribute("ref", `${letters(by("col", Math.min))}${by("row", Math.min)}:${letters(by("col", Math.max))}${by("row", Math.max)}`);
    }
    src.zip.put(sheet.path);
    renameTableColumns(src, sheet.path, edits);
  }

  if (recalc) {
    // Excel keeps a list of formula cells; a stale one makes it "repair" the file. Without it, it rebuilds the list.
    const chain = src.rels.find((r) => r.type === "calcChain");
    if (chain) {
      src.zip.drop(chain.path);
      chain.node.parentNode.removeChild(chain.node); src.zip.put(relsPath(src.main));
      const types = src.zip.xml("[Content_Types].xml");
      for (const o of kids(types.documentElement, "Override")) if (o.getAttribute("PartName")?.toLowerCase() === `/${chain.path}`.toLowerCase()) o.parentNode.removeChild(o);
      src.zip.put("[Content_Types].xml");
    }
    const root = src.wb.documentElement;
    let calc = kid(root, "calcPr");
    if (!calc) {
      calc = src.wb.createElementNS(NS, root.prefix ? `${root.prefix}:calcPr` : "calcPr");
      const later = ["oleSize", "customWorkbookViews", "pivotCaches", "smartTagPr", "smartTagTypes", "webPublishing", "fileRecoveryPr", "webPublishObjects", "extLst"];
      root.insertBefore(calc, kids(root).find((n) => later.includes(n.localName)) || null);
    }
    calc.setAttribute("fullCalcOnLoad", "1");
    src.zip.put(src.main);
  }
  return env.zipSync(src.zip.files, { level: 6 });
}

/** A table's column names must match its header cells, or Excel offers to repair the file. */
function renameTableColumns(book, sheetPath, edits) {
  for (const rel of relations(book.zip, sheetPath).filter((r) => r.type === "table")) {
    const root = book.zip.xml(rel.path)?.documentElement;
    const m = /^([A-Z]+)(\d+):/.exec(root?.getAttribute("ref") || "");
    if (!m || root.getAttribute("headerRowCount") === "0") continue;
    const cols = kids(kid(root, "tableColumns"), "tableColumn");
    let any = false;
    for (const { ref, y, content } of edits) {
      const p = splitRef(ref), col = content && p.row === Number(m[2]) ? cols[p.col - colNumber(m[1])] : null;
      if (col && y?.value) { col.setAttribute("name", y.value); any = true; }
    }
    if (any) book.zip.put(rel.path);
  }
}

/** Does this file say the same as the engine's current state? Run on the finished file before it replaces anything. */
export function sameContent(a, b, env) {
  const x = readBook(a, env), y = readBook(b, env);
  if (x.sheets.length !== y.sheets.length) return false;
  return x.sheets.every((s) => {
    const t = y.sheets.find((o) => o.name === s.name);
    if (!t) return false;
    const p = readCells(x, s.path).cells, q = readCells(y, t.path).cells;
    // Values that change by themselves (NOW, RAND) may differ, so formulas are compared by their text.
    const key = (c) => (c?.f != null ? `=${c.f}` : contentKey(c));
    return [...new Set([...p.keys(), ...q.keys()])].every((ref) => key(p.get(ref)) === key(q.get(ref)));
  });
}

/** Things in the original that the engine's own export would leave out, in everyday words. */
export function wouldLose(original, exported, env) {
  const a = readBook(original, env), b = readBook(exported, env);
  const names = (z) => Object.keys(z.zip.files).join("\n"), p = names(a), q = names(b);
  const sheets = (z) => z.sheets.map((s) => dec.decode(z.zip.files[z.zip.name(s.path)])).join("");
  const s = sheets(a), t = sheets(b);
  return [
    [/\/charts?\//i, "charts", 0], [/\/media\//i, "pictures", 0], [/comments/i, "comments", 0], [/vbaProject/i, "macros", 0], [/pivot/i, "pivot tables", 0],
    [/\/tables?\//i, "tables", 0], [/slicer/i, "slicers", 0], [/externalLinks/i, "links to other workbooks", 0], [/\/drawings\/drawing/i, "shapes", 0],
    [/<(\w+:)?dataValidation /, "dropdowns and entry rules", 1], [/<(\w+:)?sheetProtection/, "sheet protection", 1], [/sparkline/i, "sparklines", 1], [/<(\w+:)?pageSetup/, "print setup", 1],
  ].filter(([re, , inSheet]) => (inSheet ? re.test(s) && !re.test(t) : re.test(p) && !re.test(q))).map(([, label]) => label);
}
