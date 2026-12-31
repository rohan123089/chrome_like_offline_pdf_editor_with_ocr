/**
 * Word files (.docx), edited as Word pages. Engine: docx-editor, Apache-2.0 packages only (see PARTS.md).
 * It keeps document parts it doesn't show, including comments and tracked changes, which it can't edit.
 */
import { createOfficeSaver, isDark, officeBar, officeCss, showSaving } from "./officeSave.js";

export async function mountWordEditor(host, { bytes, name, path }) {
  const original = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const [lib, info] = await Promise.all([import(new URL("../../libs/word-editor.mjs", import.meta.url).href), window.electronAPI.officeInfo(path), officeCss("word-editor")]);
  const parts = Object.keys(lib.unzipSync(original, { filter: () => true })); // also proves it is a real .docx
  if (!parts.some((p) => /word\/document\d*\.xml$/i.test(p))) throw new Error("This isn't a Word document Kula can read.");
  const files = parts.filter((p) => /\/(media|embeddings|charts|diagrams)\/|comments|footnotes|endnotes|vbaProject/i.test(p));

  const page = Object.assign(document.createElement("div"), { className: "officePage" });
  const bar = officeBar(), wrap = Object.assign(document.createElement("div"), { className: "officeEdit" });
  wrap.append(bar.el, page);
  host.replaceChildren(wrap);

  let editor = null;
  const saver = createOfficeSaver({
    path, info,
    async getBytes() {
      const out = new Uint8Array(await editor.save());
      const now = new Set(Object.keys(lib.unzipSync(out)));
      if (![...now].some((p) => /word\/document\d*\.xml$/i.test(p))) throw new Error("The editor returned an incomplete document.");
      const gone = files.filter((p) => !now.has(p) && !/\/media\//i.test(p)); // deleting a picture is a normal edit
      if (gone.length) console.warn("[word] parts removed by this edit", gone);
      return out;
    },
    onState: (s) => showSaving(bar, s, () => saver.flush()),
  });
  editor = lib.mountWord(page, {
    bytes: original, title: name, readOnly: info.readOnly, dark: isDark(),
    onChange: (change) => { if (!change?.source && !info.readOnly) saver.changed(); }, // `source` marks loading, not editing
    onSave: () => void saver.flush(),
  });
  bar.set("saved", info.readOnly ? "View only" : "Changes save by themselves");
  return {
    editing: true,
    focus: () => editor.focus(),
    get dirty() { return saver.dirty; },
    get path() { return saver.path; },
    flush: () => saver.flush(),
    finish: () => saver.finish(),
    discard: () => saver.discard(),
    editor: () => editor.editor(),
    destroy() { editor.destroy(); host.replaceChildren(); },
  };
}
