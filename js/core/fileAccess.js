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

    description: "PDF, Word, HTML, Markdown or text",

    accept: {

      "application/pdf": [".pdf"],

      "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [".docx"],

      "application/vnd.openxmlformats-officedocument.presentationml.presentation": [".pptx"],

      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx", ".xls"],

      "image/png": [".png"],

      "image/jpeg": [".jpg", ".jpeg"],

      "image/webp": [".webp"],

      "image/gif": [".gif"],

      "audio/mpeg": [".mp3"],

      "video/mp4": [".mp4"],

      "text/html": [".html", ".htm"],

      "text/markdown": [".md", ".markdown"],

      "text/plain": [".txt"],

      "application/json": [".json"],

      "text/yaml": [".yaml", ".yml"],

      "application/toml": [".toml"],

      "text/csv": [".csv"],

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
 * Chromium on Android caps in-memory Blob storage at ~1% of RAM; one write of a whole large PDF
 * (plus earlier saves not yet collected) can exceed it and fails with InvalidStateError.
 */
export const WRITE_CHUNK_BYTES = 4 * 1024 * 1024;

/** Android's content-URI writer (swap file in the app cache, copied back on close) fails transiently with these. */
const RETRYABLE_WRITE_ERRORS = new Set(["InvalidStateError", "NotReadableError", "NoModificationAllowedError"]);

async function writeOnce(handle, data) {
  const writable = await handle.createWritable();
  try {
    const size = data instanceof Blob ? data.size : data.byteLength;
    if (size <= WRITE_CHUNK_BYTES) {
      await writable.write(data);
    } else {
      for (let at = 0; at < size; at += WRITE_CHUNK_BYTES) {
        const end = Math.min(size, at + WRITE_CHUNK_BYTES);
        await writable.write(data instanceof Blob ? data.slice(at, end) : data.subarray(at, end));
      }
    }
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
 * @param {FileSystemFileHandle} handle
 * @param {Blob|Uint8Array|ArrayBuffer} data
 * @param {{ retries?: number, retryDelayMs?: number }} [opts]
 */
export async function writeToFileHandle(handle, data, { retries = 1, retryDelayMs = 400 } = {}) {
  if (!handle?.createWritable) throw new Error("No writable file handle.");
  const allowed = await ensureReadWritePermission(handle);
  if (!allowed) throw new Error("Write permission was not granted for this file.");
  const payload = data instanceof Blob ? data : data instanceof Uint8Array ? data : new Uint8Array(data);
  for (let attempt = 0; ; attempt += 1) {
    try {
      await writeOnce(handle, payload);
      return;
    } catch (error) {
      if (attempt >= retries || !RETRYABLE_WRITE_ERRORS.has(error?.name)) throw error;
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs * (attempt + 1)));
    }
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


