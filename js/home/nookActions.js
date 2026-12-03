/**
 * Home → Send to… Nook / Tablet: copy now, or queue until the device is connected.
 * Markdown notes open the linked-files dialog (Send to Nook); EPUBs still send directly.
 */

import { sendNoteBundleToNook } from "./bundleActions.js";

const api = () => (typeof window !== "undefined" ? window.electronAPI : null);

export function canSendToNook() {
  return Boolean(api()?.nookSendFile || api()?.nookSendNote || api()?.nookSendFromPlan);
}

export function canSendToTablet() {
  return Boolean(api()?.tabletSendFile);
}

export function canSendToDevice() {
  return canSendToNook() || canSendToTablet();
}

export function isSendableToNookName(name) {
  return /\.(md|epub)$/i.test(String(name || ""));
}

export function isSendableName(name) {
  // Nook: md/epub. Tablet: any non-junk file (copy as-is into the drop folder).
  return Boolean(String(name || "").trim());
}

/**
 * @param {{ absPath: string, status?: (msg: string) => void }} opts
 * @deprecated prefer sendFileToNook
 */
export async function sendNoteToNook(opts) {
  return sendFileToNook(opts);
}

/**
 * @param {{ absPath: string, status?: (msg: string) => void, forcePick?: boolean }} opts
 */
export async function sendFileToNook({ absPath, status, forcePick = false } = {}) {
  const electron = api();
  if (!electron?.nookSendFile && !electron?.nookSendNote && !electron?.nookSendFromPlan) {
    status?.("Send to Nook needs the desktop app.");
    return null;
  }
  if (!absPath) {
    status?.("Nothing to send.");
    return null;
  }
  if (!isSendableToNookName(absPath)) {
    status?.("Nook takes Markdown notes and DRM-free EPUBs.");
    return null;
  }
  // .md → linked-files dialog so the user picks depth / inclusion set
  if (/\.md$/i.test(absPath) && electron?.nookSendFromPlan && electron?.bundlePreview) {
    return sendNoteBundleToNook(absPath, { status });
  }
  status?.("Sending to the Nook…");
  try {
    const result = electron.nookSendFile
      ? await electron.nookSendFile(absPath, { forcePick, queueIfOffline: true })
      : await electron.nookSendNote(absPath, forcePick);
    if (!result) {
      status?.("Cancelled — pick the Nook Library folder when ready.");
      return null;
    }
    if (result.queued || result.waiting) {
      status?.(`Waiting for the Nook: ${result.title || "file"} will copy when it’s plugged in.`);
      return result;
    }
    const where = result.kulaRoot || "Library";
    status?.(
      result.unchanged
        ? `Already on the Nook: ${result.title}`
        : `On the Nook: ${result.title} (${where})`,
    );
    return result;
  } catch (error) {
    status?.(error?.message || "Could not send to the Nook.");
    return null;
  }
}

/**
 * @param {{ absPath: string, status?: (msg: string) => void, forcePick?: boolean }} opts
 */
export async function sendFileToTablet({ absPath, status, forcePick = false } = {}) {
  const electron = api();
  if (!electron?.tabletSendFile) {
    status?.("Send to tablet needs the desktop app.");
    return null;
  }
  if (!absPath) {
    status?.("Nothing to send.");
    return null;
  }
  status?.("Sending to the tablet…");
  try {
    const result = await electron.tabletSendFile(absPath, { forcePick, queueIfOffline: true });
    if (!result) {
      status?.("Cancelled — pick the tablet drop folder when ready.");
      return null;
    }
    if (result.queued || result.waiting) {
      status?.(`Waiting for the tablet folder: ${result.title || "file"} will copy when it’s available.`);
      return result;
    }
    status?.(`Copied for the tablet: ${result.title}`);
    return result;
  } catch (error) {
    status?.(error?.message || "Could not send to the tablet.");
    return null;
  }
}
