/** Word editing for Kula: docx-editor (Apache-2.0 packages only) behind a small plain-JS door. */
import { createRef } from "react";
import { createRoot } from "react-dom/client";
import { DocxEditor } from "@docx-editor.dev/react";
import { packagedFonts } from "@docx-editor.dev/fonts";
import { kulaReview } from "./reviewModule.js";
import "@docx-editor.dev/core/styles/editor.css";

export function mountWord(host, { bytes, title, author, readOnly, dark, onChange, onSave }) {
  const root = createRoot(host);
  const ref = createRef();
  const fonts = packagedFonts(), modules = [kulaReview()];
  const draw = (name) => root.render(
    <DocxEditor ref={ref} document={bytes} title={title} fonts={fonts} modules={modules} author={name} mode={readOnly ? "view" : undefined}
      colorMode={dark ? "dark" : "light"} onChange={onChange} onSave={onSave} />,
  );
  draw(author);
  return {
    save: () => ref.current?.save(),
    focus: () => ref.current?.focus(),
    editor: () => ref.current?.getEditor() || null,
    setAuthor: draw,
    destroy: () => root.unmount(),
  };
}
export { unzipSync, zipSync } from "fflate";
