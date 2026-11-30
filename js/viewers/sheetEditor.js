/**
 * Spreadsheet tab: SheetJS-backed editable grid for .xlsx (P5 F3).
 *
 * Saves through electronAPI.saveOfficeBinary → save-as-copy by default
 * (optional Replace original). Does not own Home routing — call mountSheetEditor
 * from the kind-router / tab host when an .xlsx opens.
 *
 * Source engine: SheetJS CE (see js/core/sheetWorkbook.js + PARTS.md).
 */

import {
  isSheetName,
  openWorkbook,
  sheetNames,
  sheetToGrid,
  setCell,
  writeWorkbookBytes,
} from "../core/sheetWorkbook.js";

export { isSheetName };

let stylesInjected = false;
function ensureStyles() {
  if (stylesInjected || typeof document === "undefined") return;
  stylesInjected = true;
  const style = document.createElement("style");
  style.dataset.sheetEditor = "1";
  style.textContent = `
.sheetEditorHost{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--bg,#fff);color:var(--fg,#111);box-sizing:border-box}
.fileViewerBody.fvKind-sheet{display:flex;flex-direction:column;padding:0;overflow:hidden}
.fileViewerBody.fvKind-sheet .sheetEditorHost{flex:1;min-height:0}
.sheetEditorBar{display:flex;gap:.5rem;align-items:center;padding:.4rem .6rem;border-bottom:1px solid var(--border,#ddd);flex:0 0 auto}
.sheetEditorBar button,.sheetEditorBar select{font:inherit}
.sheetEditorHint{opacity:.75;margin-left:auto}
.sheetEditorTableWrap{flex:1;min-height:0;overflow:auto}
.sheetEditorTable{border-collapse:collapse;font:12px/1.3 ui-monospace,Consolas,monospace}
.sheetEditorTable th,.sheetEditorTable td{border:1px solid var(--border,#ccc);padding:0;min-width:4.5rem}
.sheetEditorTable th{background:var(--muted-bg,#f3f3f3);text-align:center;padding:.15rem .35rem;position:sticky;top:0;z-index:1}
.sheetEditorTable tbody th{position:sticky;left:0;z-index:1}
.sheetEditorTable input{width:100%;border:0;padding:.2rem .35rem;background:transparent;font:inherit;color:inherit;box-sizing:border-box}
.sheetEditorTable input:focus{outline:2px solid var(--accent,#3b82f6);outline-offset:-2px}
`;
  document.head.append(style);
}

function electron() {
  return globalThis.electronAPI || null;
}

function colLabel(c) {
  let n = c + 1;
  let s = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/**
 * @param {HTMLElement} host
 * @param {{
 *   bytes: ArrayBuffer|Uint8Array,
 *   name?: string,
 *   sourcePath?: string,
 *   onStatus?: (msg: string) => void,
 *   onSaved?: (info: { path: string, copied: boolean }) => void,
 * }} opts
 */
export async function mountSheetEditor(host, opts = {}) {
  if (!host) throw new Error("Missing host element.");
  // Accept editor opts or the fileViewerHost shape `{ name, bytes, path }`.
  const bytes = opts.bytes;
  const name = opts.name || "book.xlsx";
  const sourcePath = opts.sourcePath || opts.path || "";
  const onStatus = opts.onStatus || (() => {});
  const onSaved = opts.onSaved || (() => {});
  if (!bytes) throw new Error("Missing spreadsheet bytes.");
  const opened = await openWorkbook(bytes, { name });
  let { XLSX, wb } = opened;
  let activeSheet = sheetNames(wb)[0] || "Sheet1";
  let dirty = false;
  let lastSavedPath = sourcePath;

  ensureStyles();
  host.replaceChildren();
  host.classList.add("sheetEditorHost");

  const bar = document.createElement("div");
  bar.className = "sheetEditorBar";
  bar.innerHTML = `
    <select class="sheetEditorSheets" title="Sheet"></select>
    <button type="button" class="sheetEditorSave" title="Save as copy next to the original">Save as copy</button>
    <button type="button" class="sheetEditorReplace" title="Replace the original file">Replace original</button>
    <span class="sheetEditorHint mini"></span>
  `;
  const tableWrap = document.createElement("div");
  tableWrap.className = "sheetEditorTableWrap";
  host.append(bar, tableWrap);

  const sheetSelect = bar.querySelector(".sheetEditorSheets");
  const hint = bar.querySelector(".sheetEditorHint");
  const saveBtn = bar.querySelector(".sheetEditorSave");
  const replaceBtn = bar.querySelector(".sheetEditorReplace");

  function setHint(text) {
    hint.textContent = text || "";
    onStatus(text || "");
  }

  function refillSheets() {
    const names = sheetNames(wb);
    sheetSelect.replaceChildren(
      ...names.map((n) => {
        const o = document.createElement("option");
        o.value = n;
        o.textContent = n;
        if (n === activeSheet) o.selected = true;
        return o;
      }),
    );
  }

  function renderGrid() {
    const { rows, cols } = sheetToGrid(XLSX, wb, activeSheet);
    const colCount = Math.max(cols, 1);
    const rowCount = Math.max(rows.length, 1);
    const table = document.createElement("table");
    table.className = "sheetEditorTable";
    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");
    headRow.append(document.createElement("th"));
    for (let c = 0; c < colCount; c += 1) {
      const th = document.createElement("th");
      th.textContent = colLabel(c);
      headRow.append(th);
    }
    thead.append(headRow);
    const tbody = document.createElement("tbody");
    for (let r = 0; r < rowCount; r += 1) {
      const tr = document.createElement("tr");
      const rh = document.createElement("th");
      rh.textContent = String(r + 1);
      tr.append(rh);
      for (let c = 0; c < colCount; c += 1) {
        const td = document.createElement("td");
        const input = document.createElement("input");
        input.type = "text";
        input.value = rows[r]?.[c] ?? "";
        input.dataset.r = String(r);
        input.dataset.c = String(c);
        input.addEventListener("change", () => {
          setCell(XLSX, wb, activeSheet, { r, c }, input.value);
          dirty = true;
          setHint("Unsaved edits");
        });
        td.append(input);
        tr.append(td);
      }
      tbody.append(tr);
    }
    table.append(thead, tbody);
    tableWrap.replaceChildren(table);
  }

  async function save({ replace = false } = {}) {
    if (!electron()?.saveOfficeBinary) {
      setHint("Desktop app required to save spreadsheets.");
      return null;
    }
    const out = await writeWorkbookBytes(XLSX, wb);
    const result = await electron().saveOfficeBinary({
      sourcePath: sourcePath || lastSavedPath || name,
      buffer: out,
      replace: Boolean(replace),
    });
    dirty = false;
    lastSavedPath = result?.path || lastSavedPath;
    const label = result?.copied ? `Saved copy: ${result.path}` : `Saved: ${result.path}`;
    setHint(label);
    onSaved(result || {});
    return result;
  }

  sheetSelect.addEventListener("change", () => {
    activeSheet = sheetSelect.value;
    renderGrid();
  });
  saveBtn.addEventListener("click", () => save({ replace: false }));
  replaceBtn.addEventListener("click", () => {
    if (!sourcePath) {
      setHint("No original path — use Save as copy.");
      return;
    }
    if (!globalThis.confirm?.(`Replace the original file?\n${sourcePath}`)) return;
    save({ replace: true });
  });

  refillSheets();
  renderGrid();
  setHint(sourcePath ? `Editing ${name} — Save as copy keeps the original.` : `Editing ${name}`);

  return {
    isDirty: () => dirty,
    getWorkbook: () => wb,
    save,
    destroy() {
      host.replaceChildren();
      host.classList.remove("sheetEditorHost");
    },
  };
}
