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
  let session = null; // { kind, name, path, destroy }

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

  async function close() {
    if (!session) {
      const el = root();
      if (el) el.hidden = true;
      document.body.classList.remove("file-viewer-open");
      return;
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
    document.body.classList.remove("file-viewer-open");
    onClose();
  }

  /**
   * @param {{ kind: string, name: string, bytes: ArrayBuffer|Uint8Array, path?: string }} file
   */
  async function open(file) {
    const kind = file.kind || openKindForName(file.name);
    await close();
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
        const { mountSheetEditor } = await import("./sheetEditor.js");
        mounted = await mountSheetEditor(host, {
          ...file,
          sourcePath: file.path || "",
          onStatus: (msg) => status(msg),
          onSaved: (info) => {
            if (info?.path && session) session.path = info.path;
            status(info?.copied ? `Saved copy: ${info.path}` : `Saved: ${info?.path || file.name}`);
          },
        });
      } else if (kind === "pptx") {
        const { mountPptxViewer } = await import("./pptxViewer.js");
        mounted = await mountPptxViewer(host, file);
      } else if (kind === "docx") {
        const { mountDocxPreview } = await import("./docxPreview.js");
        mounted = await mountDocxPreview(host, file);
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
    shell.focus?.();
  }

  function wire() {
    $("fileViewerCloseBtn")?.addEventListener("click", () => {
      close().catch(() => {});
    });
    $("fileViewerOpenOsBtn")?.addEventListener("click", () => {
      const path = session?.path;
      const api = window.electronAPI;
      if (path && api?.openPathDefault) {
        api.openPathDefault(path).catch((error) => status(error?.message || "Couldn't open with the default app."));
      } else {
        status("Open with the default app needs the desktop build and a file on disk.");
      }
    });
  }

  wire();

  return { open, close, isOpen, current };
}
