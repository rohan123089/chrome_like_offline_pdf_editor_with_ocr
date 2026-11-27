/**
 * W3: Yjs note session — local doc + encrypted WebSocket to the Sync Kit relay.
 * Status: "live" | "catching-up" | "offline".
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
} from "../../libs/codemirror/codemirror.mjs";
import { encrypt, decrypt, keyFromB64url, bytesToB64url } from "./cryptoBrowser.js";

const COLORS = ["#e67e22", "#2980b9", "#27ae60", "#8e44ad", "#c0392b", "#16a085", "#d35400"];

function colorFor(name) {
  let h = 0;
  const s = String(name || "");
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return COLORS[h % COLORS.length];
}

function b64ToU8(b64) {
  if (!b64) return null;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * @param {{
 *   session: object,           // from syncKitCollabSession
 *   seedText?: string,
 *   onStatus?: (status: string, detail?: object) => void,
 *   onRemoteText?: (text: string) => void,
 *   persist?: (updateB64: string) => Promise<void>,
 *   putRelayYdoc?: (box: object) => Promise<void>,
 *   getRelayYdoc?: () => Promise<object|null>,
 * }} opts
 */
export async function createYDocSession(opts) {
  const session = opts.session;
  if (!session?.keyB64 || !session.fileId) throw new Error("Missing collab session.");
  const keyBytes = keyFromB64url(session.keyB64);
  const ydoc = new Doc();
  const ytext = ydoc.getText("content");
  const awareness = new Awareness(ydoc);
  awareness.setLocalStateField("user", {
    name: session.displayName || "You",
    color: colorFor(session.displayName || session.fileId),
  });
  const undoManager = new UndoManager(ytext);

  let status = "offline";
  let ws = null;
  let closed = false;
  let reconnectTimer = 0;
  let persistTimer = 0;
  let applyingRemote = false;

  function setStatus(next, detail) {
    if (status === next && !detail) return;
    status = next;
    opts.onStatus?.(status, detail);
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
      /* disk persist best-effort */
    }
  }

  // Seed: local ydoc snapshot → else markdown text
  const local = b64ToU8(session.localYdocB64);
  if (local?.length) {
    applyUpdate(ydoc, local);
  } else if (opts.seedText != null && ytext.length === 0) {
    ydoc.transact(() => {
      ytext.insert(0, String(opts.seedText));
    }, "seed");
  }

  ydoc.on("update", (update, origin) => {
    if (origin === "remote" || origin === "seed") return;
    schedulePersist();
    if (ws && ws.readyState === WebSocket.OPEN) {
      void sendBox("u", update);
    }
    opts.onRemoteText?.(ytext.toString());
  });

  // Observe text for disk-mirror callbacks when remote applies
  ytext.observe(() => {
    if (applyingRemote) opts.onRemoteText?.(ytext.toString());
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
      }
    } catch {
      /* missing snapshot is fine */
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
        // Offer our state to peers
        await sendBox("sync", encodeStateAsUpdate(ydoc));
        await pushRelaySnapshot();
        setStatus("live");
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

  /** Replace whole doc from outside (Obsidian / disk) as one Yjs edit. */
  function replaceText(text) {
    const next = String(text ?? "");
    if (ytext.toString() === next) return;
    ydoc.transact(() => {
      ytext.delete(0, ytext.length);
      if (next) ytext.insert(0, next);
    }, "disk");
  }

  connect();

  return {
    ydoc,
    ytext,
    awareness,
    undoManager,
    get status() {
      return status;
    },
    getText: () => ytext.toString(),
    replaceText,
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

export { colorFor };
