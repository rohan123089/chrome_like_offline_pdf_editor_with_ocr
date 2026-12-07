/**
 * Shared clipboard Live room — personal Sync Kit session on `.kula/shared-clipboard.md`.
 * Clips live as JSON in Y.Text (merge by id); prune > 7 days. Images may carry small base64.
 */
import { createYDocSession } from "./yDocSession.js";

export const CLIPBOARD_REL = ".kula/shared-clipboard.md";
export const CLIPBOARD_BLOB_DIR = ".kula/clipboard-blobs";
export const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
export const INLINE_IMAGE_MAX = 1_000_000;

const SEED = '{\n  "v": 1,\n  "items": []\n}\n';

function parseDoc(text) {
  try {
    const raw = JSON.parse(String(text || "").trim() || '{"v":1,"items":[]}');
    const items = Array.isArray(raw.items) ? raw.items : [];
    return { v: 1, items };
  } catch {
    return { v: 1, items: [] };
  }
}

function serialize(doc) {
  return `${JSON.stringify({ v: 1, items: doc.items }, null, 2)}\n`;
}

function prune(items, now = Date.now()) {
  const cut = now - WEEK_MS;
  const seen = new Set();
  const out = [];
  for (const it of items) {
    if (!it || typeof it !== "object") continue;
    const id = String(it.id || "");
    const t = Number(it.t) || 0;
    if (!id || t < cut) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(it);
  }
  out.sort((a, b) => (Number(b.t) || 0) - (Number(a.t) || 0));
  return out;
}

function mergeItems(local, remote) {
  const byId = new Map();
  for (const it of [...remote, ...local]) {
    if (!it?.id) continue;
    const prev = byId.get(it.id);
    if (!prev || Number(it.t) >= Number(prev.t)) byId.set(it.id, it);
  }
  return prune([...byId.values()]);
}

function newId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

async function relayYdocFetch(session, method, box) {
  const base = String(session.relayHttpUrl || "").replace(/\/$/, "");
  const wsId = session.remoteWorkspaceId || session.workspaceId;
  if (!base || !wsId || !session.fileId) return null;
  const url = `${base}/v1/workspaces/${encodeURIComponent(wsId)}/ydocs/${encodeURIComponent(session.fileId)}`;
  const headers = { Accept: "application/json" };
  if (session.relayToken) headers.Authorization = `Bearer ${session.relayToken}`;
  if (method === "PUT" && box) {
    headers["Content-Type"] = "application/json";
    const res = await fetch(url, { method: "PUT", headers, body: JSON.stringify(box) });
    if (!res.ok) throw new Error(`relay put ${res.status}`);
    return null;
  }
  const res = await fetch(url, { method: "GET", headers });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`relay get ${res.status}`);
  return res.json();
}

/**
 * Ensure the backing markdown exists under the vault, then open a Live session.
 * @param {{
 *   api: object,
 *   vaultRoot: string,
 *   deviceLabel?: string,
 *   onChange?: (items: object[]) => void,
 *   onStatus?: (status: string, detail?: object) => void,
 * }} opts
 */
export async function openClipboardSession(opts) {
  const api = opts.api;
  const vaultRoot = String(opts.vaultRoot || "").trim();
  if (!api?.syncKitCollabSession || !vaultRoot) {
    throw new Error("Clipboard Live needs a vault and Sync Kit.");
  }

  let notePath = "";
  if (typeof api.ensureClipboardBacking === "function") {
    const ensured = await api.ensureClipboardBacking({ vaultRoot });
    notePath = ensured?.path || "";
  }
  if (!notePath && typeof api.writeNewFileInFolder === "function") {
    try {
      await api.writeNewFileInFolder(vaultRoot, CLIPBOARD_REL, new TextEncoder().encode(SEED));
    } catch {
      /* may already exist */
    }
    notePath = `${vaultRoot.replace(/[\\/]+$/, "")}\\${CLIPBOARD_REL.replace(/\//g, "\\")}`;
  }
  if (!notePath) {
    notePath = `${vaultRoot.replace(/[\\/]+$/, "")}\\${CLIPBOARD_REL.replace(/\//g, "\\")}`;
  }
  const sessionInfo = await api.syncKitCollabSession({ notePath });
  if (!sessionInfo) throw new Error("Couldn't open the clipboard Live room. Pair Live in Settings first.");

  let applying = false;
  let lastPushHash = "";

  const session = await createYDocSession({
    session: sessionInfo,
    seedText: SEED,
    onStatus: opts.onStatus,
    onRemoteText: (text) => {
      if (applying) return;
      const doc = parseDoc(text);
      doc.items = prune(doc.items);
      opts.onChange?.(doc.items);
    },
    persist: (updateB64) => api.syncKitYdocSave?.({
      workspaceId: sessionInfo.workspaceId,
      fileId: sessionInfo.fileId,
      updateB64,
      workspacePath: sessionInfo.workspacePath,
    }),
    getRelayYdoc: () => relayYdocFetch(sessionInfo, "GET"),
    putRelayYdoc: (box) => relayYdocFetch(sessionInfo, "PUT", box),
  });

  function readItems() {
    return prune(parseDoc(session.getText()).items);
  }

  function writeItems(items) {
    applying = true;
    try {
      const next = prune(items);
      session.replaceText(serialize({ v: 1, items: next }));
      opts.onChange?.(next);
      return next;
    } finally {
      applying = false;
    }
  }

  function upsert(item) {
    const id = item.id || newId();
    const entry = {
      id,
      t: Number(item.t) || Date.now(),
      kind: item.kind === "image" ? "image" : "text",
      text: item.kind === "image" ? "" : String(item.text || ""),
      device: String(item.device || opts.deviceLabel || "device"),
      mime: item.mime || undefined,
      w: item.w,
      h: item.h,
      bytes: item.bytes,
      blobRel: item.blobRel,
      hash: item.hash,
    };
    if (entry.kind === "text") {
      const text = entry.text.trim();
      if (!text) return readItems();
      const items = readItems();
      const dup = items.find(
        (x) => x.kind === "text" && x.text === text && Math.abs((x.t || 0) - entry.t) < 5_000,
      );
      if (dup) return items;
      lastPushHash = entry.hash || `t:${text.slice(0, 80)}`;
      return writeItems([entry, ...items]);
    }
    lastPushHash = entry.hash || `i:${entry.id}`;
    return writeItems([entry, ...readItems().filter((x) => x.id !== id)]);
  }

  function remove(id) {
    return writeItems(readItems().filter((x) => x.id !== id));
  }

  // Initial emit
  opts.onChange?.(readItems());

  return {
    sessionInfo,
    getItems: readItems,
    upsert,
    remove,
    get lastPushHash() {
      return lastPushHash;
    },
    setLastPushHash(h) {
      lastPushHash = String(h || "");
    },
    mergeRemote(remoteItems) {
      return writeItems(mergeItems(readItems(), remoteItems || []));
    },
    async destroy() {
      await session.destroy();
    },
  };
}

export { parseDoc, prune, mergeItems, newId, SEED };
