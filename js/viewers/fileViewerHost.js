/**
 * Full-window file viewer shell (P5): media / images / sheets / slides over the PDF viewer.
 * Mirrors noteDoc: covers #pages while open; Esc / Close dismisses.
 */

import { openKindForName } from "../home/openKinds.js";

/**
 * @param {{
 *   $: (id: string) => HTMLElement,
 *   status?: (msg: string) => void,
 *   onOpen?: (info: { kind: string, name: string, path: string }) => void,
 *   onClose?: () => void,
 * }} deps
 */
export function createFileViewerHost({ $, status = () => {}, onOpen = () => {}, onClose = () => {} }) {
  let session = null; // { kind, name, path, destroy, editor }

  let unfold = false; // this shell folded the left panel

  function root() {
    return $("fileViewer");
  }

  function titleEl() {
    return $("fileViewerTitle");
  }

  function bodyEl() {
    return $("fileViewerBody");
  }

  function isOpen() {
    return Boolean(session) && !root()?.hidden;
  }

  function current() {
    return session ? { kind: session.kind, name: session.name, path: session.path || "" } : null;
  }

  /** Resolves false when an edited file couldn't be saved and the person chose to stay. */
  async function close() {
    const editor = session?.editor;
    if (editor?.dirty || editor?.finish) {
      const here = session;
      const ok = await editor.finish().catch(() => false);
      if (session !== here) return true;
      if (!ok && !window.confirm(`Your changes to “${here.name}” aren't saved.\n\nOK = close and lose them · Cancel = keep it open`)) return false;
      if (!ok) editor.discard();
    }
    if (!session) {
      const el = root();
      if (el) el.hidden = true;
      document.body.classList.remove("file-viewer-open");
      return true;
    }
    const prev = session;
    session = null;
    try {
      prev.destroy?.();
    } catch {
      /* ignore */
    }
    const el = root();
    if (el) el.hidden = true;
    bodyEl()?.replaceChildren();
    document.body.classList.remove("file-viewer-open", "office-editing");
    if (unfold) document.body.classList.remove("sidebar-collapsed");
    unfold = false;
    onClose();
    return true;
  }

  /**
   * @param {{ kind: string, name: string, bytes: ArrayBuffer|Uint8Array, path?: string }} file
   */
  async function open(file) {
    const kind = file.kind || openKindForName(file.name);
    if (!(await close())) return;
    const host = bodyEl();
    const shell = root();
    if (!host || !shell) throw new Error("File viewer UI is missing.");
    if (titleEl()) titleEl().textContent = file.name || "File";
    shell.hidden = false;
    document.body.classList.add("file-viewer-open");
    host.replaceChildren();
    host.className = `fileViewerBody fvKind-${kind}`;
    host.setAttribute("aria-busy", "true");
    status(`Opening “${file.name}”…`);

    let mounted;
    try {
      if (kind === "media") {
        const { mountMediaPlayer } = await import("./mediaPlayer.js");
        mounted = mountMediaPlayer(host, file);
      } else if (kind === "image") {
        const { mountImageViewer } = await import("./imageViewer.js");
        mounted = mountImageViewer(host, file);
      } else if (kind === "sheet") {
        if (file.path && window.electronAPI?.officeInfo) {
          const { mountSheetEditor } = await import("./sheetEditor.js");
          mounted = await mountSheetEditor(host, file);
        } else {
          const { mountSheetPreview } = await import("./sheetViewer.js");
          mounted = await mountSheetPreview(host, file);
        }
      } else if (kind === "pptx") {
        const { mountPptxViewer } = await import("./pptxViewer.js");
        mounted = await mountPptxViewer(host, file);
      } else if (kind === "docx") {
        if (file.path && window.electronAPI?.officeInfo) {
          const { mountWordEditor } = await import("./wordEditor.js");
          mounted = await mountWordEditor(host, file);
        } else {
          const { mountDocxPreview } = await import("./docxPreview.js");
          mounted = await mountDocxPreview(host, file);
        }
      } else {
        throw new Error(`No in-app viewer for “${file.name}”.`);
      }
    } catch (error) {
      await close();
      throw error;
    } finally {
      host.removeAttribute("aria-busy");
    }

    session = {
      kind,
      name: file.name || "",
      path: file.path || "",
      destroy: () => mounted?.destroy?.(),
      editor: mounted?.editing ? mounted : null,
    };
    const label =
      kind === "media"
        ? "Playing"
        : kind === "image"
          ? "Opened"
          : kind === "sheet"
            ? "Opened spreadsheet"
            : kind === "pptx"
              ? "Opened slides"
              : "Opened";
    status(`${label} “${file.name}”.`);
    onOpen({ kind, name: file.name || "", path: file.path || "" });
    if (session.editor) {
      // The left panel is about PDFs: fold it away while a document is being edited, and put it back after.
      document.body.classList.add("office-editing");
      if (!document.body.classList.contains("sidebar-collapsed")) { document.body.classList.add("sidebar-collapsed"); unfold = true; }
    }
    if (session.editor) requestAnimationFrame(() => session?.editor?.focus?.());
    else shell.focus?.();
  }

  /**
   * The same file can change elsewhere while it's open: another laptop, Drive, Word itself. If you haven't edited it here,
   * show the new version. If you have, ask. Nothing is ever replaced under your typing.
   */
  let looking = false, seenAt = 0, asked = 0;
  async function lookForNewer() {
    const here = session, editor = here?.editor, api = window.electronAPI;
    if (looking || !editor?.newer || document.hidden || !api?.officeRead) return;
    looking = true;
    try {
      const state = await editor.newer();
      if (!state || session !== here) { if (!state) seenAt = 0; return; }
      const { mtimeMs } = await api.officeInfo(editor.path);
      if (mtimeMs !== seenAt) { seenAt = mtimeMs; return; } // wait until whoever is writing it has finished
      const typing = /^(TEXTAREA|INPUT)$/.test(document.activeElement?.tagName) && bodyEl().contains(document.activeElement) && document.activeElement.value;
      if (state === "newer" && !typing) return void (await showNewer(here));
      if (asked === mtimeMs) return;
      asked = mtimeMs;
      editor.say("hold", state === "newer" ? "This file was changed somewhere else." : "This file was changed somewhere else after you edited it here.", [
        ["Show that version", () => void showNewer(here)],
        ["Keep mine as a copy", () => void editor.keepBoth()],
      ]);
    } catch (error) { console.warn("[office] newer version", error); } finally { looking = false; }
  }
  async function showNewer(here) {
    const path = here.editor.path, { bytes } = await window.electronAPI.officeRead(path);
    if (session !== here || here.editor.dirty) return;
    const scroller = [...bodyEl().querySelectorAll("*")].find((n) => n.scrollTop > 0 && n.clientHeight > 200), top = scroller?.scrollTop || 0;
    here.editor.discard();
    await open({ kind: here.kind, name: here.name, path, bytes });
    session?.editor?.say("saved", "Updated: this is the newer version from somewhere else.");
    if (top) setTimeout(() => { const n = [...(bodyEl()?.querySelectorAll("*") || [])].find((e) => e.clientHeight > 200 && e.scrollHeight > e.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(e).overflowY) && !e.closest("aside")); if (n) n.scrollTop = top; }, 700);
  }
  setInterval(() => void lookForNewer(), 2500);

  function wire() {
    // Typing in a document must not set off Kula's own keys. (React listens inside this element, so it still hears them.)
    bodyEl()?.addEventListener("keydown", (event) => { if (session?.editor) event.stopPropagation(); });
    $("fileViewerCloseBtn")?.addEventListener("click", () => {
      close().catch(() => {});
    });
    $("fileViewerOpenOsBtn")?.addEventListener("click", () => {
      const path = session?.editor?.path || session?.path;
      const api = window.electronAPI;
      if (path && api?.openPathDefault) {
        // Save and step aside first: two programs editing one file is how edits get lost.
        if (session.editor) { close().then((ok) => ok && api.openPathDefault(path)).catch((error) => status(error?.message || "Couldn't open with the default app.")); return; }
        api.openPathDefault(path).catch((error) => status(error?.message || "Couldn't open with the default app."));
      } else {
        status("Open with the default app needs the desktop build and a file on disk.");
      }
    });
  }

  wire();

  return { open, close, isOpen, current, editor: () => session?.editor || null };
}
