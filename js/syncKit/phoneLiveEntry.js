/**
 * Satchel Live WebView entry — real Sync Kit yDocSession / annotSession over the CF relay.
 * Bundled to satchel/.../assets/live/bundle.js via scripts/bundle-satchel-live.cjs.
 */

import { createYDocSession } from "./yDocSession.js";
import { createAnnotSession } from "./annotSession.js";
import { bytesToB64url } from "./cryptoBrowser.js";

function httpToWs(httpUrl, workspaceId, fileId, token) {
  const u = new URL(httpUrl);
  u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
  u.pathname = `/v1/workspaces/${encodeURIComponent(workspaceId)}/ydocs/${encodeURIComponent(fileId)}/ws`;
  u.search = "";
  if (token) u.searchParams.set("token", token);
  return u.toString();
}

function relayFetch(session, method, box) {
  if (!session?.relayHttpUrl || !session.remoteWorkspaceId || !session.fileId) return Promise.resolve(null);
  const base = String(session.relayHttpUrl).replace(/\/+$/, "");
  const url = `${base}/v1/workspaces/${encodeURIComponent(session.remoteWorkspaceId)}/ydocs/${encodeURIComponent(session.fileId)}`;
  const headers = {
    ...(session.relayToken ? { authorization: `Bearer ${session.relayToken}` } : {}),
    ...(box ? { "content-type": "application/json" } : {}),
  };
  return fetch(url, {
    method,
    headers,
    body: box ? JSON.stringify(box) : undefined,
  }).then(async (res) => {
    if (method === "GET" && res.status === 404) return null;
    if (!res.ok) throw new Error(`Relay ydoc ${res.status}`);
    if (method === "GET") return res.json();
    return true;
  });
}

function peerNameFromAwareness(awareness, selfId) {
  if (!awareness) return "";
  const states = awareness.getStates?.() || new Map();
  for (const [id, st] of states) {
    if (id === selfId) continue;
    const name = st?.user?.name;
    if (name) return String(name);
  }
  return "your other device";
}

function normalizeSession(raw) {
  const s = typeof raw === "string" ? JSON.parse(raw) : { ...raw };
  const relayHttp = String(s.relayUrl || s.relayHttpUrl || "").replace(/\/+$/, "");
  const wsId = s.remoteWorkspaceId || s.workspaceId;
  const fileId = s.fileId;
  s.relayHttpUrl = relayHttp;
  s.remoteWorkspaceId = wsId;
  s.relayWsUrl =
    s.relayWsUrl ||
    (relayHttp && wsId && fileId ? httpToWs(relayHttp, wsId, fileId, s.relayToken || "") : "");
  return s;
}

/** @returns {Promise<{ peers: number, hasSnapshot: boolean }>} */
export async function probeLiveRoom(rawSession) {
  const session = normalizeSession(rawSession);
  if (!session.relayHttpUrl || !session.keyB64) return { peers: 0, hasSnapshot: false };
  let hasSnapshot = false;
  try {
    const box = await relayFetch(session, "GET");
    hasSnapshot = Boolean(box?.nonceB64 && box?.cipherB64);
  } catch {
    /* */
  }
  if (!session.relayWsUrl) return { peers: 0, hasSnapshot };
  return await new Promise((resolve) => {
    let settled = false;
    const done = (peers) => {
      if (settled) return;
      settled = true;
      try {
        ws.close();
      } catch {
        /* */
      }
      resolve({ peers, hasSnapshot });
    };
    let ws;
    try {
      ws = new WebSocket(session.relayWsUrl);
    } catch {
      resolve({ peers: 0, hasSnapshot });
      return;
    }
    const t = setTimeout(() => done(0), 2500);
    ws.addEventListener("open", () => {
      /* wait for ready */
    });
    ws.addEventListener("message", (ev) => {
      try {
        const msg = JSON.parse(typeof ev.data === "string" ? ev.data : "");
        if (msg.t === "ready") {
          clearTimeout(t);
          done(Number(msg.peers) || 0);
        }
      } catch {
        /* */
      }
    });
    ws.addEventListener("error", () => {
      clearTimeout(t);
      done(0);
    });
    ws.addEventListener("close", () => {
      clearTimeout(t);
      if (!settled) done(0);
    });
  });
}

function bootUi() {
  const chip = document.getElementById("chip");
  const editor = document.getElementById("editor");
  const ink = document.getElementById("ink");
  const leaveBtn = document.getElementById("leave");
  let noteSession = null;
  let annotSession = null;
  let sessionInfo = null;
  let kind = "note";
  let applying = false;

  function setStatus(s, peer) {
    if (!chip) return;
    chip.className = s === "live" ? "live" : "";
    if (s === "live") chip.textContent = peer ? `Live with ${peer}` : "Live";
    else if (s === "catching-up") chip.textContent = "Catching up…";
    else if (s === "synced") chip.textContent = "Synced";
    else chip.textContent = "Only on this device";
    try {
      SatchelLive?.onStatus?.(s, peer || "");
    } catch {
      /* */
    }
  }

  async function openLive(payload) {
    await destroySessions();
    sessionInfo = normalizeSession(payload);
    kind = sessionInfo.kind || "note";
    const persist = async (updateB64) => {
      try {
        SatchelLive?.persistYdoc?.(updateB64);
      } catch {
        /* */
      }
    };

    if (kind === "pdf") {
      editor?.classList.add("hide");
      ink?.classList.add("on");
      let seedAnnotations = [];
      try {
        seedAnnotations = JSON.parse(sessionInfo.seedInk || "[]");
      } catch {
        seedAnnotations = [];
      }
      annotSession = await createAnnotSession({
        session: sessionInfo,
        seedAnnotations,
        pageCount: Number(sessionInfo.pageCount) || 1,
        onStatus: (st, detail) => {
          const peer =
            st === "live"
              ? peerNameFromAwareness(annotSession?.awareness, annotSession?.ydoc?.clientID)
              : "";
          setStatus(st, peer);
          if (detail?.peers > 0) {
            try {
              SatchelLive?.onPeers?.(Number(detail.peers));
            } catch {
              /* */
            }
          }
        },
        onRemoteAnnotations: (anns) => {
          drawInk(anns);
          try {
            SatchelLive?.onInk?.(JSON.stringify(anns));
          } catch {
            /* */
          }
        },
        persist,
        getRelayYdoc: () => relayFetch(sessionInfo, "GET"),
        putRelayYdoc: (box) => relayFetch(sessionInfo, "PUT", box),
      });
      drawInk(annotSession.listAnnotations?.() || seedAnnotations);
      wireInk(annotSession);
    } else {
      editor?.classList.remove("hide");
      ink?.classList.remove("on");
      noteSession = await createYDocSession({
        session: sessionInfo,
        seedText: sessionInfo.seedText || "",
        onStatus: (st, detail) => {
          const peer =
            st === "live"
              ? peerNameFromAwareness(noteSession?.awareness, noteSession?.ydoc?.clientID)
              : "";
          setStatus(st, peer);
          if (detail?.peers > 0) {
            try {
              SatchelLive?.onPeers?.(Number(detail.peers));
            } catch {
              /* */
            }
          }
        },
        onRemoteText: (text) => {
          if (!editor || applying) return;
          if (editor.value === text) return;
          applying = true;
          const start = editor.selectionStart;
          editor.value = text;
          try {
            editor.setSelectionRange(start, start);
          } catch {
            /* */
          }
          applying = false;
          try {
            SatchelLive?.onText?.(text);
          } catch {
            /* */
          }
        },
        persist,
        getRelayYdoc: () => relayFetch(sessionInfo, "GET"),
        putRelayYdoc: (box) => relayFetch(sessionInfo, "PUT", box),
      });
      if (editor) {
        applying = true;
        editor.value = noteSession.getText();
        applying = false;
        editor.oninput = () => {
          if (applying || !noteSession) return;
          noteSession.replaceText(editor.value);
        };
      }
    }
    try {
      SatchelLive?.onReady?.(
        JSON.stringify({ fileId: sessionInfo.fileId, relPath: sessionInfo.relPath, kind }),
      );
    } catch {
      /* */
    }
  }

  function drawInk(anns) {
    if (!ink) return;
    const ctx = ink.getContext("2d");
    ctx.clearRect(0, 0, ink.width, ink.height);
    ctx.strokeStyle = "#c8441b";
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    for (const a of anns || []) {
      const pts = a.points || a.path;
      if (!Array.isArray(pts) || pts.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(pts[0][0] ?? pts[0].x, pts[0][1] ?? pts[0].y);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i][0] ?? pts[i].x, pts[i][1] ?? pts[i].y);
      }
      ctx.stroke();
    }
  }

  function wireInk(session) {
    if (!ink || !session) return;
    let drawing = false;
    let cur = null;
    const pt = (e) => {
      const r = ink.getBoundingClientRect();
      const t = e.touches ? e.touches[0] : e;
      return [
        ((t.clientX - r.left) / r.width) * ink.width,
        ((t.clientY - r.top) / r.height) * ink.height,
      ];
    };
    ink.onpointerdown = (e) => {
      drawing = true;
      cur = { id: `s-${Date.now()}`, type: "ink", points: [pt(e)], page: 1, pageId: "p1" };
      ink.setPointerCapture(e.pointerId);
    };
    ink.onpointermove = (e) => {
      if (!drawing || !cur) return;
      cur.points.push(pt(e));
      session.upsertAnnotation?.(cur);
      drawInk(session.listAnnotations?.() || []);
    };
    ink.onpointerup = () => {
      drawing = false;
      cur = null;
    };
  }

  async function flush() {
    if (kind === "pdf" && annotSession) {
      const anns = annotSession.listAnnotations?.() || [];
      try {
        SatchelLive?.flushInk?.(JSON.stringify(anns));
      } catch {
        /* */
      }
    } else if (noteSession) {
      try {
        SatchelLive?.flushText?.(noteSession.getText());
      } catch {
        /* */
      }
    }
    setStatus("synced");
  }

  async function destroySessions() {
    try {
      await noteSession?.destroy?.();
    } catch {
      /* */
    }
    try {
      await annotSession?.destroy?.();
    } catch {
      /* */
    }
    noteSession = null;
    annotSession = null;
  }

  async function leaveLive() {
    await flush();
    await destroySessions();
    try {
      SatchelLive?.leaveLive?.();
    } catch {
      /* */
    }
  }

  if (leaveBtn) leaveBtn.onclick = () => void leaveLive();

  window.SatchelLiveHost = {
    openLive: (p) => openLive(p),
    flush: () => flush(),
    leave: () => leaveLive(),
    probeLiveRoom,
    setStatus,
    /** @internal test helper */
    _bytesToB64url: bytesToB64url,
  };
  try {
    SatchelLive?.hostReady?.();
  } catch {
    /* */
  }
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bootUi);
  else bootUi();
}

export { normalizeSession, httpToWs };
