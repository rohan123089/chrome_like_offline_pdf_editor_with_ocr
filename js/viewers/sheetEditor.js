/**
 * Excel files, edited in a real spreadsheet grid. Engine: IronCalc (MIT / Apache-2.0, see PARTS.md).
 *
 * Saving goes through core/xlsxPatch.js, which writes only what changed into the original file, so charts, pictures,
 * comments, dropdowns and macros survive. A few actions (adding rows, sheets, merges) can't be written that way.
 * Those use the engine's own export, and if that would leave something out, Kula stops saving by itself and asks.
 */
import { isSheetName, resolveXlsx } from "../core/sheetWorkbook.js";
import { patchWorkbook, sameContent, wouldLose } from "../core/xlsxPatch.js";
import { chartsIn, createSheetCharts } from "./sheetCharts.js";
import { createOfficeSaver, isDark, kulaColor, officeBar, officeCss, showSaving } from "./officeSave.js";

export { isSheetName };

// Looking around, not editing.
const QUIET = /^(get|is|can|to[A-Z]|on(?!ApplyNamedStyle)|free$|copy|has|check|flush|evaluate|pause|resume|format|resolve|parse|constructor|namedFunctionUsageCount|setSelected|setWindow|setTopLeft|setFocusOnOpen|clearFocusOnOpen|__)/;
// Edits that patchWorkbook can write into the original.
const PATCHABLE = new Set(["setUserInput", "rangeClearAll", "rangeClearContents", "rangeClearFormatting", "updateRangeStyle", "setAreaWithBorder", "paintFormat", "onApplyNamedStyle", "autoFillRows", "autoFillColumns",
  "pasteCsvText", "setColumnsWidth", "setRowsHeight", "setColumnsHidden", "setRowsHidden", "setFrozenRowsCount", "setFrozenColumnsCount", "undo", "redo", "cycleReference"]);

function watchModel(model, onEdit) {
  for (const name of Object.getOwnPropertyNames(Object.getPrototypeOf(model))) {
    if (QUIET.test(name) || typeof model[name] !== "function") continue;
    const real = model[name].bind(model);
    model[name] = (...args) => { const out = real(...args); onEdit(name); return out; };
  }
}

/** @param {{ bytes: ArrayBuffer|Uint8Array, name: string, path: string }} file */
export async function mountSheetEditor(host, { bytes, name, path }) {
  const [lib, info] = await Promise.all([import(new URL("../../libs/sheet-editor.mjs", import.meta.url).href), window.electronAPI.officeInfo(path), officeCss("sheet-editor")]);
  await lib.start();
  const env = { DOMParser, XMLSerializer, unzipSync: lib.unzipSync, zipSync: lib.zipSync };
  let original = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const old = !/\.(xlsx|xlsm)$/i.test(name); // .xls and .ods: read them, but edits need a new .xlsx
  if (old) {
    const XLSX = await resolveXlsx();
    original = new Uint8Array(XLSX.write(XLSX.read(original, { type: "array" }), { bookType: "xlsx", type: "array" }));
  }
  const model = lib.openBook(original, name.replace(/\.\w+$/, ""));
  const baseline = model.toXlsx();

  const bar = officeBar(), page = Object.assign(document.createElement("div"), { className: "officePage" }), wrap = Object.assign(document.createElement("div"), { className: "officeEdit" });
  wrap.append(page); bar.place(wrap);
  host.replaceChildren(wrap);

  let whole = false; // an edit happened that needs the engine's own export
  let held = false; // saving by itself is off
  let dirtyHeld = false;
  const build = () => {
    const current = model.toXlsx();
    if (whole) return current;
    const out = patchWorkbook({ original, baseline, current, env });
    // Read the finished file back before it goes anywhere near the original.
    if (!sameContent(lib.openBook(out, "check").toXlsx(), current, env)) throw new Error("Kula couldn't write this edit safely, so the file was left alone. Use Save as a copy.");
    return out;
  };
  const saver = createOfficeSaver({ path, info, getBytes: async () => build(), onState: (s) => showSaving(bar, s, () => saver.flush()) });

  async function saveCopy() {
    try {
      const r = await window.electronAPI.saveOfficeBinary({ sourcePath: path.replace(/\.\w+$/, ".xlsx"), buffer: whole || old ? model.toXlsx() : build(), replace: false });
      dirtyHeld = false; saver.discard();
      bar.set("saved", `Saved as “${r.path.split(/[\\/]/).pop()}” next to the original. The original wasn't changed.`, [["Save another copy", saveCopy]]);
      return true;
    } catch (error) { bar.set("error", `Couldn't save the copy: ${error.message}`, [["Try again", saveCopy]]); return false; }
  }
  function hold(message) {
    held = true; dirtyHeld = true; saver.discard();
    bar.set("hold", message, [["Save as a copy", saveCopy]]);
  }
  let charts = null;
  watchModel(model, (action) => {
    charts?.changed();
    if (info.readOnly) return;
    if (held) { if (!dirtyHeld) hold(old ? "Your new changes aren't saved yet." : "Your new changes aren't saved yet. The original stays as it was."); return; }
    if (old) return hold(`Kula can't write ${name.split(".").pop().toUpperCase()} files. Save your changes as a new Excel file.`);
    if (!PATCHABLE.has(action) && !whole) {
      const lost = wouldLose(original, model.toXlsx(), env);
      whole = true;
      if (lost.length) return hold(`That change can't be saved into this file without losing its ${lost.join(", ").replace(/, ([^,]*)$/, " and $1")}. Save it as a copy without them, or make this change in Excel.`);
    }
    saver.changed();
  });

  const accent = kulaColor("var(--accent)"), paper = kulaColor("var(--bg)"), band = kulaColor("color-mix(in srgb,var(--accent) 18%,var(--bg))");
  const theme = {
    "--palette-primary-main": accent, "--palette-primary-light": accent, "--palette-primary-dark": accent, "--palette-sheet-outline-color": accent,
    "--palette-sheet-outline-background-color": accent.replace("rgb(", "rgba(").replace(")", ", 0.1)"),
    "--palette-sheet-header-background": paper, "--palette-sheet-header-corner-background": paper, "--palette-sheet-header-selected-background": band, "--palette-sheet-header-full-selected-background": band,
  };
  let found = [];
  try { found = chartsIn(lib.unzipSync(original), (t) => new DOMParser().parseFromString(t, "application/xml")); } catch (error) { console.warn("[charts] read", error); }
  if (found.length) charts = createSheetCharts(page, { charts: found, getModel: () => model, unzipSync: lib.unzipSync });
  const chartsButton = () => bar.side(`Charts (${charts.count})`, () => { charts.toggle(); chartsButton(); }, charts.open);
  if (charts) { chartsButton(); charts.draw(); }
  const mounted = lib.mountSheet(charts?.grid || page, { model, readOnly: info.readOnly, dark: isDark(), theme });
  bar.set("saved", info.readOnly ? "View only" : old ? "Changes are saved as a new Excel file" : "Changes save by themselves");
  return {
    editing: true, model,
    focus() {
      // The grid appears a moment after the file opens, and may redraw once: keep offering it the keyboard until it takes it.
      const until = Date.now() + 3000, offer = () => {
        if (!page.isConnected || Date.now() > until || (document.activeElement !== document.body && !page.contains(document.activeElement) && document.activeElement?.id !== "fileViewer")) return;
        const cell = page.querySelector('.ic-widget [tabindex="0"]');
        if (cell && !page.contains(document.activeElement)) cell.focus({ preventScroll: true });
        setTimeout(offer, 80);
      };
      (document.activeElement && !page.contains(document.activeElement)) && document.activeElement.blur?.();
      offer();
    },
    get dirty() { return saver.dirty || dirtyHeld; },
    get path() { return saver.path; },
    newer: () => (held ? Promise.resolve("") : saver.newer()),
    keepBoth: () => saver.keepBoth(),
    say: (...args) => bar.set(...args),
    flush: () => (held ? Promise.resolve(!dirtyHeld) : saver.flush()),
    async finish() {
      // Closing with a cell still being typed in: finish it, the way clicking another cell would.
      const box = page.contains(document.activeElement) && /^(TEXTAREA|INPUT)$/.test(document.activeElement.tagName) ? document.activeElement : null;
      if (box?.value) { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 60)); }
      return held ? !dirtyHeld : saver.finish();
    },
    discard: () => { dirtyHeld = false; saver.discard(); },
    destroy() { bar.el.remove(); charts?.destroy(); mounted.destroy(); host.replaceChildren(); },
  };
}
