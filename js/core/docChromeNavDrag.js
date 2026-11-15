/**
 * Drag payloads for bottom doc-chrome → split drop.
 * MIME: application/x-kula-doc-chrome
 */

export const DOC_CHROME_DRAG_MIME = "application/x-kula-doc-chrome";

/**
 * @typedef {"tab"|"recent"|"chapter-file"|"chapter-page"} DocChromeDragKind
 */

/**
 * @typedef {object} DocChromeDragPayload
 * @property {DocChromeDragKind} kind
 * @property {string} [tabId]
 * @property {string} [key]
 * @property {string} [sourcePath]
 * @property {string} [fileHandleKey]
 * @property {string} [docId]
 * @property {string} [fingerprint]
 * @property {string} [name]
 * @property {number} [page]
 * @property {string} [bookmarkId]
 */

/**
 * @param {DocChromeDragPayload} payload
 * @returns {string}
 */
export function serializeDocChromeDrag(payload) {
  if (!payload || typeof payload !== "object" || !payload.kind) {
    throw new Error("docChrome drag needs a kind");
  }
  return JSON.stringify({
    kind: payload.kind,
    tabId: payload.tabId || "",
    key: payload.key || "",
    sourcePath: payload.sourcePath || "",
    fileHandleKey: payload.fileHandleKey || "",
    docId: payload.docId || "",
    fingerprint: payload.fingerprint || "",
    name: payload.name || "",
    page: payload.page != null ? Number(payload.page) : undefined,
    bookmarkId: payload.bookmarkId || "",
  });
}

/**
 * @param {string} raw
 * @returns {DocChromeDragPayload|null}
 */
export function parseDocChromeDrag(raw) {
  if (!raw || typeof raw !== "string") return null;
  try {
    const o = JSON.parse(raw);
    if (!o || typeof o !== "object" || !o.kind) return null;
    const kind = String(o.kind);
    if (!["tab", "recent", "chapter-file", "chapter-page"].includes(kind)) return null;
    /** @type {DocChromeDragPayload} */
    const out = { kind: /** @type {DocChromeDragKind} */ (kind) };
    if (o.tabId) out.tabId = String(o.tabId);
    if (o.key) out.key = String(o.key);
    if (o.sourcePath) out.sourcePath = String(o.sourcePath);
    if (o.fileHandleKey) out.fileHandleKey = String(o.fileHandleKey);
    if (o.docId) out.docId = String(o.docId);
    if (o.fingerprint) out.fingerprint = String(o.fingerprint);
    if (o.name) out.name = String(o.name);
    if (o.bookmarkId) out.bookmarkId = String(o.bookmarkId);
    const page = Number(o.page);
    if (Number.isFinite(page) && page >= 1) out.page = Math.floor(page);
    return out;
  } catch {
    return null;
  }
}

/**
 * @param {DataTransfer|null|undefined} dt
 * @returns {DocChromeDragPayload|null}
 */
export function readDocChromeDrag(dt) {
  if (!dt?.getData) return null;
  return parseDocChromeDrag(dt.getData(DOC_CHROME_DRAG_MIME) || "");
}

/**
 * @param {DataTransfer} dt
 * @param {DocChromeDragPayload} payload
 * @param {string} [label]
 */
export function writeDocChromeDrag(dt, payload, label = "") {
  const raw = serializeDocChromeDrag(payload);
  dt.setData(DOC_CHROME_DRAG_MIME, raw);
  dt.setData("text/plain", label || payload.name || payload.sourcePath || payload.kind);
  dt.effectAllowed = "copyMove";
}
