/**
 * Clipboard channel — a constant, fast copy lane between your devices.
 *
 * Separate from vault sync: no vault file, no Yjs, no Syncthing. Each copy is one
 * small AES-256-GCM message pushed over a WebSocket on the Sync Kit relay (room
 * `clip-ring`). The relay only ever sees ciphertext and is unchanged:
 *   - live fan-out  : WS  /v1/workspaces/:id/ydocs/clip-ring/ws      { t:"clip", nonceB64, cipherB64 }
 *   - catch-up      : GET/PUT /v1/workspaces/:id/ydocs/clip-ring-snap (encrypted last-N text clips)
 *   - photo bytes   : GET/PUT /v1/workspaces/:id/blobs/clip-<hash>    (encrypted JPEG)
 * Same wire format is implemented on Android in satchel/.../clipboard/ClipChannel.kt.
 *
 * Plain Node module (no Electron imports) so it can be tested against localRelay.
 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const cryptoKit = require("./syncKit/crypto.cjs");
const { createRelayClient } = require("./syncKit/relayClient.cjs");

const ROOM = "clip-ring";
const SNAP = "clip-ring-snap";
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const SNAP_MAX = 40;
const MAX_TEXT = 200_000;

function httpToWs(httpUrl, workspaceId, fileId, token) {
  const u = new URL(httpUrl);
  u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
  u.pathname = `/v1/workspaces/${encodeURIComponent(workspaceId)}/ydocs/${encodeURIComponent(fileId)}/ws`;
  u.search = "";
  if (token) u.searchParams.set("token", token);
  return u.toString();
}

function newId() {
  return crypto.randomUUID();
}

/** Local ring on disk: items JSON + image bytes in a sibling folder. */
function createRing(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "clipboard-ring.json");
  const blobDir = path.join(dir, "clipboard-blobs");
  fs.mkdirSync(blobDir, { recursive: true });
  let items = [];
  let gone = {}; // id -> when it was deleted, so a deleted clip never comes back from the shared history
  try {
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    items = saved.items || [];
    gone = saved.gone || {};
  } catch {
    items = [];
  }
  function prune() {
    const cut = Date.now() - WEEK_MS;
    for (const [id, t] of Object.entries(gone)) if (!(Number(t) >= cut)) delete gone[id];
    const seen = new Set();
    const keepBlobs = new Set();
    items = items
      .filter((it) => it && it.id && (it.kept || Number(it.t) >= cut))
      .filter((it) => (seen.has(it.id) ? false : (seen.add(it.id), true)))
      .sort((a, b) => (b.t || 0) - (a.t || 0));
    for (const it of items) if (it.blobId) keepBlobs.add(`${it.blobId}.jpg`);
    try {
      for (const f of fs.readdirSync(blobDir)) if (!keepBlobs.has(f)) fs.unlinkSync(path.join(blobDir, f));
    } catch {
      /* best-effort */
    }
  }
  function save() {
    prune();
    fs.writeFileSync(file, JSON.stringify({ v: 1, items, gone }, null, 1));
  }
  prune();
  return {
    list: () => items.slice(),
    get: (id) => items.find((x) => x.id === id) || null,
    has: (id) => items.some((x) => x.id === id),
    upsert(item) {
      const i = items.findIndex((x) => x.id === item.id);
      if (i >= 0) items[i] = { ...items[i], ...item };
      else items.unshift(item);
      save();
      return item;
    },
    remove(id, at = Date.now()) {
      if (!id) return;
      items = items.filter((x) => x.id !== id);
      gone[id] = Number(at) || Date.now();
      save();
    },
    isGone: (id) => Boolean(gone[id]),
    goneList: () => ({ ...gone }),
    setKept(id, kept) {
      const it = items.find((x) => x.id === id);
      if (it) {
        it.kept = Boolean(kept);
        save();
      }
    },
    writeBlob(blobId, buf) {
      fs.writeFileSync(path.join(blobDir, `${blobId}.jpg`), buf);
    },
    readBlob(blobId) {
      try {
        return fs.readFileSync(path.join(blobDir, `${blobId}.jpg`));
      } catch {
        return null;
      }
    },
    blobPath: (blobId) => path.join(blobDir, `${blobId}.jpg`),
  };
}

/**
 * @param {{
 *   ring: ReturnType<typeof createRing>,
 *   getCreds: () => Promise<{workspaceId:string,keyB64:string,relayUrl:string,relayToken?:string}|null>,
 *   device: string,
 *   onRemote?: (item: object, bytes: Buffer|null) => void,
 *   onChange?: () => void,
 *   onCards?: () => void,
 *   onStatus?: (s: "off"|"connecting"|"live"|"offline", detail?: string) => void,
 *   WebSocketImpl?: any,
 *   pingMs?: number,
 * }} opts
 */
function createClipChannel(opts) {
  const WS = opts.WebSocketImpl || require("ws");
  const ring = opts.ring;
  const pingMs = opts.pingMs ?? 25_000;
  let creds = null;
  let key = null;
  let relay = null;
  let ws = null;
  let closed = false;
  let backoff = 1000;
  let retryTimer = null;
  let pingTimer = null;
  let snapTimer = null;
  let alive = false;
  let status = "off";
  const outbox = [];

  function setStatus(s, detail) {
    status = s;
    opts.onStatus?.(s, detail);
  }

  function box(obj) {
    return cryptoKit.encryptJson(key, obj);
  }

  function wireItem(it) {
    return {
      id: it.id,
      t: it.t,
      kind: it.kind,
      text: it.kind === "text" ? it.text : "",
      device: it.device,
      hash: it.hash || undefined,
      mime: it.mime || undefined,
      w: it.w || undefined,
      h: it.h || undefined,
      blobId: it.blobId || undefined,
    };
  }

  async function loadCreds() {
    const c = await opts.getCreds();
    if (!c?.workspaceId || !c?.keyB64 || !c?.relayUrl) return false;
    creds = c;
    key = cryptoKit.keyFromB64url(c.keyB64);
    relay = createRelayClient(c.relayUrl, { token: c.relayToken || "" });
    return true;
  }

  /** Merge a decoded remote item; fetch photo bytes first. Returns true when it was new. */
  async function ingest(raw, { announce }) {
    if (!raw?.id) return false;
    if (raw.gone) {
      if (ring.isGone(raw.id)) return false;
      ring.remove(String(raw.id));
      opts.onChange?.();
      return true;
    }
    if (ring.has(raw.id) || ring.isGone(raw.id)) return false;
    if (Number(raw.t) < Date.now() - WEEK_MS) return false;
    const item = {
      id: String(raw.id),
      t: Number(raw.t) || Date.now(),
      kind: raw.kind === "image" ? "image" : "text",
      text: raw.kind === "image" ? "" : String(raw.text || "").slice(0, MAX_TEXT),
      device: String(raw.device || "device"),
      hash: raw.hash || "",
      mime: raw.mime || "",
      w: raw.w || 0,
      h: raw.h || 0,
      blobId: raw.blobId || "",
    };
    if (item.kind === "text" && !item.text.trim()) return false;
    let bytes = null;
    if (item.kind === "image") {
      if (!/^[a-zA-Z0-9_-]{4,80}$/.test(item.blobId)) return false;
      try {
        const b = await relay.getBlob(creds.workspaceId, item.blobId);
        bytes = cryptoKit.decrypt(key, b);
        ring.writeBlob(item.blobId, bytes);
      } catch {
        return false; // photo not uploaded yet / gone; the snapshot pass will retry on reconnect
      }
    }
    ring.upsert(item);
    opts.onChange?.();
    if (announce) opts.onRemote?.(item, bytes);
    return true;
  }

  async function pullSnapshot() {
    try {
      const snap = await relay.getYdoc(creds.workspaceId, SNAP);
      if (!snap) return;
      const doc = cryptoKit.decryptJson(key, snap);
      let dropped = false;
      for (const [id, t] of Object.entries(doc?.gone || {})) {
        if (ring.isGone(id) || !(Number(t) >= Date.now() - WEEK_MS)) continue;
        ring.remove(id, t);
        dropped = true;
      }
      if (dropped) opts.onChange?.();
      const list = Array.isArray(doc?.items) ? doc.items : [];
      // Oldest first so ring order stays by time; catch-up never auto-applies to the clipboard.
      for (const it of list.sort((a, b) => (a.t || 0) - (b.t || 0))) await ingest(it, { announce: false });
    } catch {
      /* offline or no snapshot yet */
    }
  }

  function scheduleSnapshot() {
    if (snapTimer || !relay) return;
    snapTimer = setTimeout(async () => {
      snapTimer = null;
      try {
        // Merge with whatever the other side wrote so two devices never clobber each other's tail.
        let remote = [];
        let gone = {};
        try {
          const prev = await relay.getYdoc(creds.workspaceId, SNAP);
          if (prev) {
            const doc = cryptoKit.decryptJson(key, prev);
            remote = doc.items || [];
            gone = doc.gone || {};
          }
        } catch {
          /* first write */
        }
        const byId = new Map();
        for (const it of [...remote, ...ring.list().map(wireItem)]) if (it?.id) byId.set(it.id, it);
        const cut = Date.now() - WEEK_MS;
        gone = Object.fromEntries(Object.entries({ ...gone, ...ring.goneList() }).filter(([, t]) => Number(t) >= cut));
        const merged = [...byId.values()]
          .filter((x) => Number(x.t) >= cut && !gone[x.id])
          .sort((a, b) => (b.t || 0) - (a.t || 0))
          .slice(0, SNAP_MAX);
        await relay.putYdoc(creds.workspaceId, SNAP, box({ v: 1, items: merged, gone }));
      } catch {
        /* retried on the next copy */
      }
    }, 200);
    if (snapTimer.unref) snapTimer.unref();
  }

  function sendWire(wire) {
    const payload = JSON.stringify({ t: "clip", ...box(wire) });
    if (ws && ws.readyState === 1) {
      ws.send(payload);
      return true;
    }
    return false;
  }

  async function flushOutbox() {
    while (outbox.length) {
      const wire = outbox[0];
      if (!(ws && ws.readyState === 1)) return;
      if (wire.blobId) {
        const bytes = ring.readBlob(wire.blobId);
        try {
          if (bytes) await relay.putBlob(creds.workspaceId, wire.blobId, cryptoKit.encrypt(key, bytes));
        } catch {
          return;
        }
      }
      if (!sendWire(wire)) return;
      outbox.shift();
    }
  }

  function scheduleReconnect() {
    if (closed || retryTimer) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void connect();
    }, backoff);
    if (retryTimer.unref) retryTimer.unref();
    backoff = Math.min(backoff * 2, 30_000);
  }

  function teardownSocket() {
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = null;
    const s = ws;
    ws = null;
    if (s) {
      try {
        s.removeAllListeners?.();
        s.on?.("error", () => {});
        s.terminate ? s.terminate() : s.close();
      } catch {
        /* ignore */
      }
    }
  }

  async function connect() {
    if (closed) return;
    setStatus("connecting");
    try {
      if (!(await loadCreds())) {
        setStatus("off", "Live not paired yet");
        backoff = 30_000;
        scheduleReconnect();
        return;
      }
    } catch (err) {
      setStatus("offline", String(err?.message || err));
      scheduleReconnect();
      return;
    }
    teardownSocket();
    const url = httpToWs(creds.relayUrl, creds.workspaceId, ROOM, creds.relayToken || "");
    const sock = new WS(url);
    ws = sock;
    sock.on("open", () => {
      backoff = 1000;
      alive = true;
      setStatus("live");
      void pullSnapshot()
        .then(() => flushOutbox())
        .then(() => scheduleSnapshot());
      // A peer may have written its snapshot just after we connected; look once more.
      const again = setTimeout(() => ws === sock && void pullSnapshot(), 2500);
      if (again.unref) again.unref();
      pingTimer = setInterval(() => {
        if (!alive) {
          teardownSocket();
          setStatus("offline", "connection went quiet");
          scheduleReconnect();
          return;
        }
        alive = false;
        try {
          sock.ping();
        } catch {
          /* ignore */
        }
      }, pingMs);
      if (pingTimer.unref) pingTimer.unref();
    });
    sock.on("pong", () => {
      alive = true;
    });
    sock.on("message", (data) => {
      alive = true;
      try {
        const msg = JSON.parse(typeof data === "string" ? data : Buffer.from(data).toString("utf8"));
        if (!msg.nonceB64 || !msg.cipherB64) return;
        if (msg.t === "cards") {
          if (cryptoKit.decryptJson(key, msg)?.cards) opts.onCards?.();
          return;
        }
        if (msg.t !== "clip") return;
        const wire = cryptoKit.decryptJson(key, msg);
        void ingest(wire, { announce: true });
      } catch {
        /* wrong key / garbage: ignore */
      }
    });
    const dropped = () => {
      if (ws !== sock) return;
      teardownSocket();
      setStatus("offline");
      scheduleReconnect();
    };
    sock.on("close", dropped);
    sock.on("error", dropped);
  }

  return {
    start() {
      closed = false;
      void connect();
    },
    stop() {
      closed = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (snapTimer) clearTimeout(snapTimer);
      retryTimer = snapTimer = null;
      teardownSocket();
      setStatus("off");
    },
    /** Force a fresh connection (e.g. after pairing, or wake from sleep). */
    reconnect() {
      backoff = 1000;
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = null;
      teardownSocket();
      void connect();
    },
    status: () => status,
    /**
     * Publish a local copy. Text: { kind:"text", text }. Photo: { kind:"image", bytes:Buffer, mime, w, h, hash }.
     * Returns the stored item.
     */
    async publish(input) {
      const kind = input.kind === "image" ? "image" : "text";
      const item = {
        id: input.id || newId(),
        t: Number(input.t) || Date.now(),
        kind,
        text: kind === "text" ? String(input.text || "").slice(0, MAX_TEXT) : "",
        device: opts.device,
        hash: input.hash || "",
        mime: input.mime || (kind === "image" ? "image/jpeg" : ""),
        w: input.w || 0,
        h: input.h || 0,
        blobId: kind === "image" ? `clip-${input.hash || crypto.createHash("sha256").update(input.bytes).digest("hex").slice(0, 24)}` : "",
      };
      if (kind === "text" && !item.text.trim()) return null;
      const dup = ring.list().find(
        (x) => x.kind === kind && ((kind === "text" && x.text === item.text) || (kind === "image" && x.blobId === item.blobId)) && item.t - x.t < 5000,
      );
      if (dup) return dup;
      if (kind === "image") ring.writeBlob(item.blobId, input.bytes);
      ring.upsert(item);
      opts.onChange?.();
      try {
        if (kind === "image" && relay && key) {
          await relay.putBlob(creds.workspaceId, item.blobId, cryptoKit.encrypt(key, input.bytes));
        }
        const wire = wireItem(item);
        if (!sendWire(wire)) outbox.push(wire);
        scheduleSnapshot();
      } catch {
        outbox.push(wireItem(item));
      }
      return item;
    },
    /** Delete a clip here, on the other devices, and from the shared history. */
    remove(id) {
      if (!id) return;
      ring.remove(id);
      const wire = { id, t: Date.now(), kind: "text", text: "", device: opts.device, gone: 1 };
      if (key && !sendWire(wire)) outbox.push(wire);
      scheduleSnapshot();
    },
    /** Tell the other devices that Keep, Inbox, Todo or Read changed, so they fetch it now. Says nothing about what. */
    nudgeCards() {
      if (!key || !(ws && ws.readyState === 1)) return false;
      ws.send(JSON.stringify({ t: "cards", ...box({ cards: 1, at: Date.now() }) }));
      return true;
    },
    scheduleSnapshot,
  };
}

module.exports = { createClipChannel, createRing, ROOM, SNAP, httpToWs };
