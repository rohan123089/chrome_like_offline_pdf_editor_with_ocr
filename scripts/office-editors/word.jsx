/** Word editing for Kula: docx-editor (Apache-2.0 packages only) behind a small plain-JS door. */
import { createRef } from "react";
import { createRoot } from "react-dom/client";
import { DocxEditor } from "@docx-editor.dev/react";
import { packagedFonts } from "@docx-editor.dev/fonts";
import "@docx-editor.dev/core/styles/editor.css";

export function mountWord(host, { bytes, title, readOnly, dark, onChange, onSave, failureActions }) {
  const root = createRoot(host);
  const ref = createRef();
  root.render(
    <DocxEditor ref={ref} document={bytes} title={title} fonts={packagedFonts()} mode={readOnly ? "view" : "edit"}
      colorMode={dark ? "dark" : "light"} onChange={onChange} onSave={onSave} renderOpenFailureActions={failureActions} />,
  );
  return {
    save: () => ref.current?.save(),
    focus: () => ref.current?.focus(),
    editor: () => ref.current?.getEditor(),
    destroy: () => root.unmount(),
  };
}
export { unzipSync, zipSync } from "fflate";
