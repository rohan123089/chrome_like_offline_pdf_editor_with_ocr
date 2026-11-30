/**
 * .xlsx cell edit via SheetJS Community Edition (Apache-2.0).
 *
 * P5 F3 first kind: parse → edit cells → write bytes. Save goes through
 * electron/binaryWrite.cjs (save-as-copy + journal before-image).
 *
 * Source: https://cdn.sheetjs.com/xlsx-0.20.3 (SheetJS CE)
 * License: Apache-2.0
 * Vendored browser builds: libs/xlsx.mjs (ESM, preferred) + libs/xlsx.full.min.js.
 *
 * Pure module: inject `XLSX` in tests; Node resolves `xlsx` from node_modules;
 * the browser prefers the ESM build next to this file.
 */

/** @type {Promise<any>|null} */
let xlsxLoading = null;

export function isSheetName(name) {
  return /\.(xlsx|xlsm|xls|csv|tsv)$/i.test(String(name || ""));
}

function asXlsxApi(mod) {
  if (!mod) return null;
  const api = mod.default && mod.default.read ? mod.default : mod;
  return api?.read ? api : null;
}

/**
 * Resolve a SheetJS-like API.
 * @param {any} [injected]
 */
export async function resolveXlsx(injected) {
  if (injected) return asXlsxApi(injected) || injected;
  if (globalThis.XLSX?.read) return globalThis.XLSX;
  if (!xlsxLoading) {
    xlsxLoading = (async () => {
      // Browser / Electron renderer: same ESM build P5 F2 uses.
      if (typeof document !== "undefined") {
        try {
          const mod = await import(new URL("../../libs/xlsx.mjs", import.meta.url).href);
          const api = asXlsxApi(mod);
          if (api) return api;
        } catch {
          /* fall through */
        }
        const api = await new Promise((resolve, reject) => {
          const s = document.createElement("script");
          s.src = new URL("../../libs/xlsx.full.min.js", import.meta.url).href;
          s.onload = () =>
            globalThis.XLSX?.read ? resolve(globalThis.XLSX) : reject(new Error("SheetJS didn't load."));
          s.onerror = () => reject(new Error("Couldn't load the spreadsheet engine (libs/xlsx.full.min.js)."));
          document.head.append(s);
        });
        return api;
      }
      const mod = await import("xlsx");
      const api = asXlsxApi(mod);
      if (!api) throw new Error("SheetJS is not available.");
      return api;
    })().catch((error) => {
      xlsxLoading = null;
      throw new Error(`SheetJS is not available (${error?.message || error}).`);
    });
  }
  return xlsxLoading;
}

/**
 * @param {ArrayBuffer|Uint8Array|Buffer} bytes
 * @param {{ XLSX?: any, name?: string }} [opts]
 */
export async function openWorkbook(bytes, opts = {}) {
  const XLSX = await resolveXlsx(opts.XLSX);
  const name = String(opts.name || "book.xlsx");
  const data = bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes;
  const type = /\.csv$/i.test(name) ? "string" : "array";
  const input = type === "string" ? new TextDecoder("utf-8").decode(data) : data;
  const wb = XLSX.read(input, { type, cellDates: true });
  return { XLSX, wb, name };
}

/** Sheet names in workbook order. */
export function sheetNames(wb) {
  return [...(wb?.SheetNames || [])];
}

/**
 * Dense AOA for one sheet (display values). Empty cells → "".
 * @returns {{ rows: any[][], cols: number, rowCount: number }}
 */
export function sheetToGrid(XLSX, wb, sheetName) {
  const name = sheetName || wb.SheetNames[0];
  const sheet = wb.Sheets[name];
  if (!sheet) return { rows: [], cols: 0, rowCount: 0, sheetName: name };
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "", raw: false });
  const cols = rows.reduce((m, r) => Math.max(m, Array.isArray(r) ? r.length : 0), 0);
  return { rows, cols, rowCount: rows.length, sheetName: name };
}

/**
 * Set one cell (A1 address or { r, c } 0-based). Mutates the workbook.
 */
export function setCell(XLSX, wb, sheetName, address, value) {
  const name = sheetName || wb.SheetNames[0];
  let sheet = wb.Sheets[name];
  if (!sheet) {
    sheet = {};
    wb.Sheets[name] = sheet;
    if (!wb.SheetNames.includes(name)) wb.SheetNames.push(name);
  }
  let addr = address;
  if (addr && typeof addr === "object" && Number.isFinite(addr.r) && Number.isFinite(addr.c)) {
    addr = XLSX.utils.encode_cell({ r: addr.r, c: addr.c });
  }
  addr = String(addr || "").toUpperCase();
  if (!addr) throw new Error("Missing cell address.");

  if (value === "" || value == null) {
    delete sheet[addr];
  } else if (typeof value === "number" && Number.isFinite(value)) {
    sheet[addr] = { t: "n", v: value };
  } else if (typeof value === "boolean") {
    sheet[addr] = { t: "b", v: value };
  } else {
    const text = String(value);
    const asNum = Number(text);
    sheet[addr] = text.trim() !== "" && Number.isFinite(asNum) && String(asNum) === text.trim()
      ? { t: "n", v: asNum }
      : { t: "s", v: text };
  }

  // Keep !ref covering the edited cell.
  const range = sheet["!ref"] ? XLSX.utils.decode_range(sheet["!ref"]) : { s: { r: 0, c: 0 }, e: { r: 0, c: 0 } };
  const cell = XLSX.utils.decode_cell(addr);
  range.s.r = Math.min(range.s.r, cell.r);
  range.s.c = Math.min(range.s.c, cell.c);
  range.e.r = Math.max(range.e.r, cell.r);
  range.e.c = Math.max(range.e.c, cell.c);
  sheet["!ref"] = XLSX.utils.encode_range(range);
  return addr;
}

/**
 * Write workbook bytes (xlsx). Returns Uint8Array.
 */
export async function writeWorkbookBytes(XLSX, wb, { bookType = "xlsx" } = {}) {
  const api = XLSX || (await resolveXlsx());
  const out = api.write(wb, { bookType, type: "array" });
  return out instanceof Uint8Array ? out : new Uint8Array(out);
}
