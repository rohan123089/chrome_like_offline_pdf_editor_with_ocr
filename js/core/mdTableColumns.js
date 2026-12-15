/**
 * Reading-view tables: drag a column edge to set its width, right-click a cell to hide that column.
 * Choices are remembered for the session. The note file is not changed.
 */

const STORE = "md.tableColumns.v1";
const MIN_COL = 40;
let openMenu = null;

function headerRow(table) {
  return table.tHead?.rows[0] || table.rows[0] || null;
}

function headerLabels(table) {
  const row = headerRow(table);
  if (!row) return [];
  const labels = [];
  for (const cell of row.cells) {
    const text = cell.textContent.replace(/\s+/g, " ").trim();
    const span = cell.colSpan || 1;
    for (let i = 0; i < span; i++) labels.push((text || `Column ${labels.length + 1}`).slice(0, 48));
  }
  return labels;
}

function columnIndex(cell) {
  let index = 0;
  for (const prev of cell.parentElement.cells) {
    if (prev === cell) return index;
    index += prev.colSpan || 1;
  }
  return 0;
}

function ensureCols(table) {
  const n = headerLabels(table).length;
  let group = table.querySelector(":scope > colgroup");
  if (!group) {
    group = document.createElement("colgroup");
    table.prepend(group);
  }
  while (group.children.length < n) group.append(document.createElement("col"));
  while (group.children.length > n) group.lastElementChild.remove();
  return [...group.children];
}

function cellsInColumn(table, index) {
  const out = [];
  for (const row of table.rows) {
    let at = 0;
    for (const cell of row.cells) {
      const span = cell.colSpan || 1;
      if (span === 1 && at === index) out.push(cell);
      at += span;
    }
  }
  return out;
}

function hiddenIndexes(table) {
  return ensureCols(table).flatMap((col, i) => (col.classList.contains("mdColHidden") ? [i] : []));
}

function visibleCount(table) {
  const cols = ensureCols(table);
  return cols.filter((col) => !col.classList.contains("mdColHidden")).length;
}

function readingLimit(table) {
  const parent = table.parentElement?.parentElement;
  if (!parent) return 760;
  const parentW = parent.clientWidth || 0;
  const capped =
    parent.classList.contains("noteBody") ||
    (parent.classList.contains("homeQLNoteBody") && !parent.classList.contains("cm-rendered"));
  return capped ? Math.min(760, parentW) : parentW;
}

/** After a resize, keep the breakout only while the table is wider than the reading column. */
function syncWideBreakout(table) {
  const wrap = table.parentElement;
  if (!wrap?.classList.contains("mdTableWrap")) return;
  const width =
    table.dataset.colsSized === "1"
      ? parseFloat(table.style.width) || table.getBoundingClientRect().width
      : Math.max(table.scrollWidth, table.getBoundingClientRect().width);
  markWideTable(wrap, width > readingLimit(table) + 8);
}

/**
 * Tables fit the reading column by default. One that is naturally wider gets an "Enlarge" button
 * that breaks it out to the pane (`is-wide`); the choice is kept on the wrap while it lives.
 */
export function markWideTable(wrap, canWiden) {
  wrap.classList.toggle("can-widen", canWiden);
  let btn = wrap.querySelector(":scope > .mdTableExpand");
  if (!canWiden) {
    btn?.remove();
    wrap.classList.remove("is-wide");
    return;
  }
  if (!btn) {
    btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mdTableExpand";
    btn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      wrap.dataset.expanded = wrap.dataset.expanded === "1" ? "0" : "1";
      markWideTable(wrap, true);
    });
    wrap.prepend(btn);
  }
  const open = wrap.dataset.expanded === "1";
  wrap.classList.toggle("is-wide", open);
  btn.textContent = open ? "Fit to page" : "Enlarge";
  btn.title = open ? "Shrink this table back to the page width" : "Make this table wider than the page";
}

function syncTableWidth(table) {
  if (table.dataset.colsSized !== "1") return;
  const sum = ensureCols(table).reduce((n, col) => n + (col.classList.contains("mdColHidden") ? 0 : parseFloat(col.style.width) || 0), 0);
  table.style.width = `${Math.max(MIN_COL, Math.round(sum))}px`;
  syncWideBreakout(table);
}

function freezeWidths(table) {
  const cols = ensureCols(table);
  const row = headerRow(table);
  cols.forEach((col, i) => {
    if (col.classList.contains("mdColHidden") || col.style.width) return;
    const cell = [...(row?.cells || [])].find((c) => columnIndex(c) === i);
    const measured = cell?.getBoundingClientRect().width || 0;
    col.style.width = `${Math.max(MIN_COL, Math.round(measured || 120))}px`;
  });
  table.dataset.colsSized = "1";
  table.style.tableLayout = "fixed";
  syncTableWidth(table);
}

function setColumnHidden(table, index, hidden) {
  const cols = ensureCols(table);
  const col = cols[index];
  if (!col || col.classList.contains("mdColHidden") === hidden) return;
  if (hidden && visibleCount(table) <= 1) return;
  if (hidden) {
    freezeWidths(table);
    const w = parseFloat(col.style.width) || parseFloat(col.dataset.w);
    if (w) col.dataset.w = String(w);
    col.style.width = "0px";
  }
  col.classList.toggle("mdColHidden", hidden);
  for (const cell of cellsInColumn(table, index)) cell.classList.toggle("mdColHidden", hidden);
  if (!hidden && table.dataset.colsSized === "1") {
    col.style.width = `${Math.max(MIN_COL, parseFloat(col.dataset.w) || 120)}px`;
  }
  syncTableWidth(table);
}

function noteKeyOf(table) {
  return table.closest("[data-note-key]")?.dataset.noteKey || "";
}

function tableKey(table) {
  const host = table.closest(".noteBody, .homeQLNoteBody, .obsMd");
  const index = host ? [...host.querySelectorAll("table")].indexOf(table) : 0;
  return `${noteKeyOf(table)}|${index}|${headerLabels(table).join("\t")}`;
}

function readAll() {
  try {
    return JSON.parse(sessionStorage.getItem(STORE) || "{}");
  } catch {
    return {};
  }
}

function writeAll(data) {
  const keys = Object.keys(data);
  while (keys.length > 80) delete data[keys.shift()];
  try {
    sessionStorage.setItem(STORE, JSON.stringify(data));
  } catch {
    /* a full or blocked store just forgets the choice */
  }
}

function loadState(table) {
  return readAll()[tableKey(table)] || null;
}

function saveState(table) {
  const key = tableKey(table);
  const data = readAll();
  const hidden = hiddenIndexes(table);
  const widths = ensureCols(table).map((col) => {
    const saved = parseFloat(col.dataset.w);
    const current = parseFloat(col.style.width);
    if (col.classList.contains("mdColHidden")) return saved || current || null;
    return table.dataset.colsSized === "1" ? current || null : null;
  });
  delete data[key];
  if (hidden.length || widths.some((w) => w)) data[key] = { hidden, widths };
  writeAll(data);
}

function applyState(table) {
  const saved = loadState(table);
  if (!saved) return;
  const cols = ensureCols(table);
  for (const index of saved.hidden || []) {
    const w = saved.widths?.[index];
    if (w > 0 && cols[index]) cols[index].dataset.w = String(w);
    setColumnHidden(table, index, true);
  }
  if ((saved.widths || []).some((w) => w > 0)) {
    cols.forEach((col, i) => {
      const w = saved.widths[i];
      if (!(w > 0) || col.classList.contains("mdColHidden")) return;
      col.style.width = `${Math.max(MIN_COL, Math.round(w))}px`;
    });
    table.dataset.colsSized = "1";
    table.style.tableLayout = "fixed";
    syncTableWidth(table);
  }
}

function closeMenu() {
  openMenu?.remove();
  openMenu = null;
  document.removeEventListener("keydown", onMenuKey, true);
  document.removeEventListener("pointerdown", onMenuPointer, true);
}

function onMenuKey(event) {
  if (event.key === "Escape") {
    event.preventDefault();
    closeMenu();
  }
}

function onMenuPointer(event) {
  if (openMenu?.contains(event.target)) return;
  closeMenu();
}

function menuItem(label, run) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "mdColMenuItem";
  button.textContent = label;
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    closeMenu();
    run();
  });
  return button;
}

function openColumnMenu(table, index, x, y) {
  closeMenu();
  const labels = headerLabels(table);
  const hidden = new Set(hiddenIndexes(table));
  const menu = document.createElement("div");
  menu.className = "mdColMenu";
  menu.setAttribute("role", "menu");
  if (!hidden.has(index) && visibleCount(table) > 1) {
    menu.append(menuItem(`Hide ${labels[index] || "column"}`, () => {
      setColumnHidden(table, index, true);
      saveState(table);
    }));
  }
  const hiddenList = [...hidden];
  if (hiddenList.length && menu.childElementCount) {
    const rule = document.createElement("div");
    rule.className = "mdColMenuRule";
    menu.append(rule);
  }
  for (const i of hiddenList) {
    menu.append(menuItem(`Show ${labels[i] || "column"}`, () => {
      setColumnHidden(table, i, false);
      saveState(table);
    }));
  }
  if (hiddenList.length > 1) {
    menu.append(menuItem("Show all columns", () => {
      for (const i of hiddenIndexes(table)) setColumnHidden(table, i, false);
      saveState(table);
    }));
  }
  if (!menu.childElementCount) return false;
  document.body.append(menu);
  menu.style.left = `${x}px`;
  menu.style.top = `${y}px`;
  const rect = menu.getBoundingClientRect();
  if (rect.right > innerWidth - 8) menu.style.left = `${Math.max(8, innerWidth - rect.width - 8)}px`;
  if (rect.bottom > innerHeight - 8) menu.style.top = `${Math.max(8, innerHeight - rect.height - 8)}px`;
  openMenu = menu;
  document.addEventListener("keydown", onMenuKey, true);
  document.addEventListener("pointerdown", onMenuPointer, true);
  return true;
}

function bindResize(table, handle, index) {
  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    freezeWidths(table);
    const col = ensureCols(table)[index];
    if (!col || col.classList.contains("mdColHidden")) return;
    const startX = event.clientX;
    const startW = parseFloat(col.style.width) || MIN_COL;
    table.dataset.colDrag = "1";
    handle.classList.add("is-active");
    const move = (e) => {
      col.style.width = `${Math.max(MIN_COL, Math.round(startW + e.clientX - startX))}px`;
      syncTableWidth(table);
    };
    const up = () => {
      handle.classList.remove("is-active");
      delete table.dataset.colDrag;
      document.removeEventListener("pointermove", move, true);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("pointercancel", up, true);
      saveState(table);
    };
    document.addEventListener("pointermove", move, true);
    document.addEventListener("pointerup", up, true);
    document.addEventListener("pointercancel", up, true);
  });
  handle.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
  });
}

/** Reading view only (the note scroller and Quick Look). Editor tables stay click-to-edit. */
export function setupReadingTable(table) {
  if (!table || table.dataset.colReady === "1") return;
  if (!table.closest(".noteScroll, .homeQLBody") || table.closest(".cm-rendered, .cm-editor")) return;
  if (!headerRow(table)) return;
  table.dataset.colReady = "1";
  ensureCols(table);
  const row = headerRow(table);
  let seen = 0;
  for (const cell of row.cells) {
    const index = seen;
    seen += cell.colSpan || 1;
    if ((cell.colSpan || 1) !== 1) continue;
    cell.classList.add("mdColHead");
    const handle = document.createElement("span");
    handle.className = "mdColResize";
    handle.title = "Drag to resize this column";
    handle.dataset.col = String(index);
    cell.append(handle);
    bindResize(table, handle, index);
  }
  table.addEventListener("contextmenu", (event) => {
    const target = event.target?.nodeType === 1 ? event.target : event.target?.parentElement;
    const cell = target?.closest?.("td, th");
    if (!cell || !table.contains(cell)) return;
    const shown = openColumnMenu(table, columnIndex(cell), event.clientX, event.clientY);
    if (shown) {
      event.preventDefault();
      event.stopPropagation();
    }
  });
  applyState(table);
}
