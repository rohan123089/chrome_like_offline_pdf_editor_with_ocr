/** Excel editing for Kula: IronCalc (MIT / Apache-2.0) behind a small plain-JS door. */
import { createRoot } from "react-dom/client";
import { init, IronCalc, darkThemeVariables } from "@ironcalc/workbook";
import { Model } from "@ironcalc/wasm-xlsx";
import wasm from "@ironcalc/wasm-xlsx/wasm_bg.wasm";
import "@ironcalc/workbook/style.css";

let ready = null;
/** Starts the engine once (it's inside this file, so nothing is fetched). Call before openBook. */
export const start = () => (ready ||= init({ module_or_path: wasm }));
export const openBook = (bytes, name) => Model.fromXlsx(bytes, name, "en", Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", "en");
export function mountSheet(host, { model, readOnly, dark, theme }) {
  const root = createRoot(host);
  root.render(<IronCalc model={model} canEdit={!readOnly} rootContainer={host} themeVariables={{ ...(dark ? darkThemeVariables : {}), ...theme }} />);
  return { destroy: () => root.unmount() };
}
export { unzipSync, zipSync } from "fflate";
