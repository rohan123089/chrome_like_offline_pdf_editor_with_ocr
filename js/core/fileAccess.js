/**

 * Browser File System Access helpers for open/save-in-place.

 * Chromium-only (Chrome/Edge). Safari/Firefox callers should use fallbacks.

 */



export function canUseFileSystemAccess() {

  return typeof window !== "undefined" && typeof window.showOpenFilePicker === "function";

}



export function canUseSaveFilePicker() {

  return typeof window !== "undefined" && typeof window.showSaveFilePicker === "function";

}



const PDF_HTML_TYPES = [

  {

    description: "PDF, HTML, Markdown or text",

    accept: {

      "application/pdf": [".pdf"],

      "text/html": [".html", ".htm"],

      "text/markdown": [".md", ".markdown"],

      "text/plain": [".txt"],

    },

  },

];



const PDF_SAVE_TYPES = [

  {

    description: "PDF",

    accept: { "application/pdf": [".pdf"] },

  },

];



/**

 * Ensure a FileSystemHandle can be written (prompts in a user gesture when needed).

 * @param {FileSystemFileHandle} handle

 * @returns {Promise<boolean>}

 */

export async function ensureReadWritePermission(handle) {

  if (!handle?.createWritable) return false;

  if (typeof handle.queryPermission !== "function") return true;

  const opts = { mode: "readwrite" };

  try {

    let state = await handle.queryPermission(opts);

    if (state === "granted") return true;

    if (typeof handle.requestPermission === "function") {

      state = await handle.requestPermission(opts);

      return state === "granted";

    }

  } catch {

    return false;

  }

  return false;

}



/**

 * @returns {Promise<{ handle: FileSystemFileHandle, file: File } | null>}

 */

export async function pickOpenDocumentHandle() {

  if (!canUseFileSystemAccess()) return null;

  try {

    const [handle] = await window.showOpenFilePicker({

      multiple: false,

      types: PDF_HTML_TYPES,

      excludeAcceptAllOption: false,

    });

    if (!handle) return null;

    // Best-effort: request write now (still in the open gesture) so Save can overwrite later.

    await ensureReadWritePermission(handle).catch(() => false);

    const file = await handle.getFile();

    return { handle, file };

  } catch (error) {

    if (error?.name === "AbortError") return null;

    throw error;

  }

}



/**

 * Prefer a writable handle from a drag-and-drop DataTransfer when the browser supports it.

 * @param {DataTransfer | null | undefined} dataTransfer

 * @param {(file: File) => boolean} [acceptFile]

 * @returns {Promise<{ handle: FileSystemFileHandle | null, file: File } | null>}

 */

export async function fileFromDataTransfer(dataTransfer, acceptFile = () => true) {

  const items = [...(dataTransfer?.items || [])];

  for (const item of items) {

    if (item.kind !== "file") continue;

    if (typeof item.getAsFileSystemHandle === "function") {

      try {

        const handle = await item.getAsFileSystemHandle();

        if (handle?.kind === "file") {

          const file = await handle.getFile();

          if (acceptFile(file)) {

            await ensureReadWritePermission(handle).catch(() => false);

            return { handle, file };

          }

        }

      } catch {

        /* fall through to File list */

      }

    }

  }

  const file = [...(dataTransfer?.files || [])].find((f) => acceptFile(f));

  if (!file) return null;

  return { handle: null, file };

}



/**

 * @param {FileSystemFileHandle} handle

 * @param {Blob|Uint8Array|ArrayBuffer} data

 */

export async function writeToFileHandle(handle, data) {

  if (!handle?.createWritable) throw new Error("No writable file handle.");

  const allowed = await ensureReadWritePermission(handle);

  if (!allowed) throw new Error("Write permission was not granted for this file.");

  const writable = await handle.createWritable();

  try {

    await writable.write(data instanceof Blob ? data : new Blob([data], { type: "application/pdf" }));

    await writable.close();

  } catch (error) {

    try {

      await writable.abort();

    } catch {

      /* ignore */

    }

    throw error;

  }

}



/**

 * @param {{ suggestedName?: string, data: Blob|Uint8Array|ArrayBuffer }} opts

 * @returns {Promise<FileSystemFileHandle | null>}

 */

export async function pickSavePdfHandleAndWrite({ suggestedName = "document.pdf", data } = {}) {

  if (!canUseSaveFilePicker()) return null;

  try {

    const handle = await window.showSaveFilePicker({

      suggestedName,

      types: PDF_SAVE_TYPES,

    });

    if (!handle) return null;

    await writeToFileHandle(handle, data);

    return handle;

  } catch (error) {

    if (error?.name === "AbortError") return null;

    throw error;

  }

}



/** True when Save can target an existing handle / path without forcing a download rename. */

export function canSaveInPlace({ fileHandle = null, sourcePath = "" } = {}) {

  if (fileHandle?.createWritable) return true;

  if (sourcePath && typeof window !== "undefined" && window.electronAPI?.writePdfFile) return true;

  if (typeof window !== "undefined" && window.electronAPI?.savePdfFile) return true;

  return canUseSaveFilePicker();

}


