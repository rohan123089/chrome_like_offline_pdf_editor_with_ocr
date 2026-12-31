/**
 * Spreadsheet without a file on disk (web build, attachments): look only. The desktop app edits, see sheetEditor.js.
 */
import { openWorkbook, sheetNames, sheetToGrid } from "../core/sheetWorkbook.js";

export { isSheetName } from "../core/sheetWorkbook.js";

export async function mountSheetPreview(host, { bytes, name }) {
  const { XLSX, wb } = await openWorkbook(bytes, { name });
  const pick = document.createElement("select"), table = document.createElement("table"), wrap = document.createElement("div");
  pick.setAttribute("aria-label", "Sheet");
  pick.append(...sheetNames(wb).map((n) => new Option(n, n)));
  table.style.cssText = "border-collapse:collapse;font-size:13px;margin-top:8px";
  const draw = () => table.replaceChildren(...sheetToGrid(XLSX, wb, pick.value).rows.map((row) => {
    const tr = document.createElement("tr");
    tr.append(...row.map((v) => { const td = document.createElement("td"); td.textContent = v ?? ""; td.style.cssText = "border:1px solid var(--line);padding:3px 7px"; return td; }));
    return tr;
  }));
  pick.addEventListener("change", draw);
  wrap.style.padding = "12px";
  wrap.append(pick, table);
  host.replaceChildren(wrap);
  draw();
  return { destroy: () => host.replaceChildren() };
}
