/**
 * Live PDF annotations over Sync Kit (same encrypted WS + ydoc snapshot as notes).
 * Shared layer: Y.Map("annotations") id → JSON fields; Y.Array("pageIds") for stable pages.
 */

import {
  Doc,
  UndoManager,
  Awareness,
  applyUpdate,
  encodeStateAsUpdate,
  encodeAwarenessUpdate,
  applyAwarenessUpdate,
  removeAwarenessStates,
  YMap,
} from "../../libs/codemirror/codemirror.mjs";
import { encrypt, decrypt, keyFromB64url, bytesToB64url } from "./cryptoBrowser.js";
import { colorFor } from "./yDocSession.js";
import { applyPlanToPageIds } from "../core/pagePlan.js";

function b64ToU8(b64) {
  if (!b64) return null;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function annToPlain(ymap) {
  if (!ymap || typeof ymap.toJSON !== "function") return null;
  return ymap.toJSON();
}

/**
 * @param {{
 *   session: object,
 *   seedAnnotations?: object[],
 *   pageCount?: number,
 *   onStatus?: (status: string, detail?: object) => void,
 *   onRemoteAnnotations?: (annotations: object[], pageIds: string[]) => void,
 *   persist?: (updateB64: string) => Promise<void>,
 *   putRelayYdoc?: (box: object) => Promise<void>,
 *   getRelayYdoc?: () => Promise<object|null>,
 * }} opts
 */
export async function createAnnotSession(opts) {
  const session = opts.session;
  if (!session?.keyB64 || !session.fileId) throw new Error("Missing annot collab session.");
  const keyBytes = keyFromB64url(session.keyB64);
  const ydoc = new Doc();
  const yanns = ydoc.getMap("annotations");
  const ypages = ydoc.getArray("pageIds");
  const awareness = new Awareness(ydoc);
  awareness.setLocalStateField("user", {
    name: session.displayName || "You",
    color: colorFor(session.displayName || session.fileId),
  });
  // Track tracked types for undo (map + array).
  const undoManager = new UndoManager([yanns, ypages]);

  let status = "offline";
  let ws = null;
  let closed = false;
  let reconnectTimer = 0;
  let persistTimer = 0;
  let applyingRemote = false;
  let suppressEmit = false;

  function setStatus(next, detail) {
    if (status === next && !detail) return;
    status = next;
    opts.onStatus?.(status, detail);
  }

  function listAnnotations() {
    const out = [];
    yanns.forEach((val) => {
      const plain = val instanceof YMap ? annToPlain(val) : val && typeof val === "object" ? { ...val } : null;
      if (plain?.id) out.push(plain);
    });
    return out;
  }

  function listPageIds() {
    return ypages.toArray().map(String);
  }

  function emitRemote() {
    if (suppressEmit) return;
    opts.onRemoteAnnotations?.(listAnnotations(), listPageIds());
  }

  function schedulePersist() {
    clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      void flushPersist();
    }, 800);
  }

  async function flushPersist() {
    if (!opts.persist) return;
    try {
      const update = encodeStateAsUpdate(ydoc);
      await opts.persist(bytesToB64url(update));
    } catch {
      /* best-effort */
    }
  }

  function ensurePageIds(pageCount) {
    const n = Math.max(0, Number(pageCount) || 0);
    if (!n || ypages.length > 0) return;
    ydoc.transact(() => {
      for (let i = 1; i <= n; i += 1) ypages.push([`p${i}`]);
    }, "seed");
  }

  function seedFromAnnotations(annotations, pageCount) {
    ensurePageIds(pageCount);
    if (!annotations?.length || yanns.size > 0) return;
    ydoc.transact(() => {
      for (const ann of annotations) {
        if (!ann?.id) continue;
        const m = new YMap();
        const pageId = ann.pageId || (Number.isFinite(ann.page) ? `p${ann.page}` : "p1");
        const record = { ...ann, pageId, updatedAt: ann.updatedAt || new Date().toISOString() };
        for (const [k, v] of Object.entries(record)) {
          if (v !== undefined) m.set(k, v);
        }
        yanns.set(String(ann.id), m);
      }
    }, "seed");
  }

  const local = b64ToU8(session.localYdocB64);
  if (local?.length) {
    applyUpdate(ydoc, local);
  } else {
    seedFromAnnotations(opts.seedAnnotations || [], opts.pageCount || 0);
  }
  if (ypages.length === 0) ensurePageIds(opts.pageCount || 0);

  yanns.observeDeep(() => {
    if (applyingRemote) emitRemote();
    if (!applyingRemote) schedulePersist();
  });
  ypages.observe(() => {
    if (applyingRemote) emitRemote();
    if (!applyingRemote) schedulePersist();
  });

  ydoc.on("update", (update, origin) => {
    if (origin === "remote" || origin === "seed") return;
    schedulePersist();
    if (ws && ws.readyState === WebSocket.OPEN) void sendBox("u", update);
  });

  awareness.on("update", ({ added, updated, removed }) => {
    const changed = added.concat(updated, removed);
    if (!changed.length || !ws || ws.readyState !== WebSocket.OPEN) return;
    try {
      const encoded = encodeAwarenessUpdate(awareness, changed);
      void sendBox("a", encoded);
    } catch {
      /* ignore */
    }
  });

  async function sendBox(t, bytes) {
    try {
      const box = await encrypt(keyBytes, bytes);
      ws?.send(JSON.stringify({ t, ...box }));
    } catch {
      /* ignore */
    }
  }

  async function handleMessage(raw) {
    let msg;
    try {
      msg = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw));
    } catch {
      return;
    }
    if (msg.t === "ready") {
      setStatus("live", { peers: msg.peers || 0 });
      return;
    }
    if ((msg.t === "u" || msg.t === "sync") && msg.nonceB64 && msg.cipherB64) {
      try {
        const update = await decrypt(keyBytes, msg);
        applyingRemote = true;
        applyUpdate(ydoc, update, "remote");
        applyingRemote = false;
        schedulePersist();
        emitRemote();
        setStatus("live");
      } catch {
        applyingRemote = false;
      }
      return;
    }
    if (msg.t === "a" && msg.nonceB64 && msg.cipherB64) {
      try {
        const update = await decrypt(keyBytes, msg);
        applyAwarenessUpdate(awareness, update, "remote");
      } catch {
        /* ignore */
      }
    }
  }

  async function pullRelaySnapshot() {
    if (!opts.getRelayYdoc) return;
    setStatus("catching-up");
    try {
      const box = await opts.getRelayYdoc();
      if (box?.nonceB64 && box?.cipherB64) {
        const update = await decrypt(keyBytes, box);
        applyingRemote = true;
        applyUpdate(ydoc, update, "remote");
        applyingRemote = false;
        schedulePersist();
        emitRemote();
      }
    } catch {
      /* missing ok */
    }
  }

  async function pushRelaySnapshot() {
    if (!opts.putRelayYdoc) return;
    try {
      const update = encodeStateAsUpdate(ydoc);
      const box = await encrypt(keyBytes, update);
      await opts.putRelayYdoc(box);
    } catch {
      /* best-effort */
    }
  }

  function connect() {
    if (closed || !session.relayWsUrl) {
      setStatus("offline");
      return;
    }
    try {
      ws = new WebSocket(session.relayWsUrl);
    } catch {
      setStatus("offline");
      scheduleReconnect();
      return;
    }
    setStatus("catching-up");
    ws.addEventListener("open", () => {
      void (async () => {
        await pullRelaySnapshot();
        await sendBox("sync", encodeStateAsUpdate(ydoc));
        await pushRelaySnapshot();
        setStatus("live");
        emitRemote();
      })();
    });
    ws.addEventListener("message", (ev) => {
      void handleMessage(ev.data);
    });
    ws.addEventListener("close", () => {
      ws = null;
      if (!closed) {
        setStatus("offline");
        scheduleReconnect();
      }
    });
    ws.addEventListener("error", () => {
      try {
        ws?.close();
      } catch {
        /* ignore */
      }
    });
  }

  function scheduleReconnect() {
    clearTimeout(reconnectTimer);
    if (closed) return;
    reconnectTimer = setTimeout(connect, 1500);
  }

  function upsertAnnotation(ann) {
    if (!ann?.id) return;
    const id = String(ann.id);
    const pageId = ann.pageId || (Number.isFinite(ann.page) ? `p${ann.page}` : listPageIds()[0] || "p1");
    const pageIndex = listPageIds().indexOf(pageId);
    const page = pageIndex >= 0 ? pageIndex + 1 : Number(ann.page) || 1;
    const record = {
      ...ann,
      id,
      pageId,
      page,
      updatedAt: new Date().toISOString(),
      author: ann.author || session.displayName || undefined,
    };
    ydoc.transact(() => {
      let m = yanns.get(id);
      if (!(m instanceof YMap)) {
        m = new YMap();
        yanns.set(id, m);
      }
      for (const [k, v] of Object.entries(record)) {
        if (v === undefined) m.delete(k);
        else if (m.get(k) !== v) m.set(k, v);
      }
    }, "local");
  }

  function removeAnnotation(id) {
    if (!id) return;
    ydoc.transact(() => {
      yanns.delete(String(id));
    }, "local");
  }

  function replaceAllAnnotations(annotations) {
    const list = annotations || [];
    ydoc.transact(() => {
      const keep = new Set(list.map((a) => String(a?.id || "")).filter(Boolean));
      for (const key of [...yanns.keys()]) {
        if (!keep.has(key)) yanns.delete(key);
      }
      for (const ann of list) {
        if (!ann?.id) continue;
        const id = String(ann.id);
        const pageId = ann.pageId || (Number.isFinite(ann.page) ? `p${ann.page}` : listPageIds()[0] || "p1");
        const pageIndex = listPageIds().indexOf(pageId);
        const page = pageIndex >= 0 ? pageIndex + 1 : Number(ann.page) || 1;
        const record = {
          ...ann,
          id,
          pageId,
          page,
          updatedAt: ann.updatedAt || new Date().toISOString(),
          author: ann.author || session.displayName || undefined,
        };
        let m = yanns.get(id);
        if (!(m instanceof YMap)) {
          m = new YMap();
          yanns.set(id, m);
        }
        for (const [k, v] of Object.entries(record)) {
          if (v === undefined) m.delete(k);
          else if (m.get(k) !== v) m.set(k, v);
        }
      }
    }, "local");
  }

  /**
   * Reorder / insert / delete stable pageIds from a page plan.
   * Annotations keep their pageId; page numbers are re-derived. Copies get new ids
   * (no annotation duplication). Removed pages drop their annotations.
   */
  function applyPagePlan(plan) {
    if (!plan?.length) return;
    const nextIds = applyPlanToPageIds(listPageIds(), plan);
    const keep = new Set(nextIds);
    ydoc.transact(() => {
      while (ypages.length) ypages.delete(0);
      for (const id of nextIds) ypages.push([id]);
      for (const key of [...yanns.keys()]) {
        const val = yanns.get(key);
        const plain = val instanceof YMap ? annToPlain(val) : val && typeof val === "object" ? { ...val } : null;
        if (!plain?.id) {
          yanns.delete(key);
          continue;
        }
        const pageId = String(plain.pageId || (Number.isFinite(plain.page) ? `p${plain.page}` : ""));
        if (!pageId || !keep.has(pageId)) {
          yanns.delete(key);
          continue;
        }
        const page = nextIds.indexOf(pageId) + 1;
        if (!(val instanceof YMap)) continue;
        if (val.get("pageId") !== pageId) val.set("pageId", pageId);
        if (val.get("page") !== page) val.set("page", page);
      }
    }, "local");
    emitRemote();
  }

  /** Local undo that only reverts this client's tracked types (does not wipe peers). */
  function undo() {
    undoManager.undo();
    emitRemote();
  }
  function redo() {
    undoManager.redo();
    emitRemote();
  }

  connect();

  return {
    ydoc,
    yanns,
    ypages,
    awareness,
    undoManager,
    get status() {
      return status;
    },
    listAnnotations,
    listPageIds,
    upsertAnnotation,
    removeAnnotation,
    replaceAllAnnotations,
    applyPagePlan,
    undo,
    redo,
    async destroy() {
      closed = true;
      clearTimeout(reconnectTimer);
      clearTimeout(persistTimer);
      await flushPersist();
      await pushRelaySnapshot();
      try {
        removeAwarenessStates(awareness, [ydoc.clientID], "local");
      } catch {
        /* ignore */
      }
      try {
        ws?.close();
      } catch {
        /* ignore */
      }
      ws = null;
      awareness.destroy();
      ydoc.destroy();
    },
  };
}
