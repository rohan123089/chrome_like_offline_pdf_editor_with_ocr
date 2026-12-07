/**
 * Home Clipboard panel — 7-day shared history (Live when paired; mock fallback).
 */
import { captureNoteText, captureRelPath, pickCaptureRoot } from "../capture/captureFormat.js";
import { placePage, releasePage, toolClosed, toolOpened } from "../ui/tools.js";
import { openClipboardSession } from "../syncKit/clipboardSession.js";

let layer = null;
let live = null;
let stopWatch = null;
let offChanged = null;
let items = [];
let statusFn = null;
let vaultRoot = "";

const MOCK = [
  { id: "m1", t: Date.now() - 2 * 60_000, kind: "text", text: "podocyte foot process effacement", device: "phone" },
  { id: "m2", t: Date.now() - 18 * 60_000, kind: "image", text: "", device: "laptop" },
  { id: "m3", t: Date.now() - 3_600_000, kind: "text", text: "https://pubmed.ncbi.nlm.nih.gov/example", device: "laptop" },
  { id: "m4", t: Date.now() - 3 * 3_600_000, kind: "text", text: "Remember: ACE inhibitors ↑ creatinine transiently — recheck in a week", device: "phone" },
  { id: "m5", t: Date.now() - 8 * 3_600_000, kind: "image", text: "", device: "phone" },
  { id: "m6", t: Date.now() - 86_400_000, kind: "text", text: "Meeting notes: ask about clerkship schedule", device: "laptop" },
  { id: "m7", t: Date.now() - 2 * 86_400_000, kind: "text", text: "Type IV hypersensitivity — delayed, T-cell mediated", device: "phone" },
  { id: "m8", t: Date.now() - 3 * 86_400_000, kind: "text", text: "grocery: oat milk, eggs, spinach", device: "phone" },
];

const STYLE = `
.cbLayer{display:flex;flex-direction:column;min-height:0;height:100%;background:var(--bg);color:var(--ink)}
.cbHead{display:flex;align-items:center;gap:12px;padding:18px 22px 10px;border-bottom:1px solid color-mix(in srgb,var(--ink) 10%,transparent)}
.cbHead h1{margin:0;font-size:1.35rem;font-weight:650;flex:1}
.cbHead .cbSub{color:var(--muted);font-size:.85rem;margin:0}
.cbClose{border:0;background:transparent;color:var(--muted);font-size:1.1rem;cursor:pointer;padding:6px 10px;border-radius:999px}
.cbClose:hover{background:color-mix(in srgb,var(--ink) 6%,transparent);color:var(--ink)}
.cbBody{flex:1;overflow:auto;padding:16px 22px 28px;display:flex;flex-direction:column;gap:10px}
.cbRecent{display:flex;gap:10px;overflow-x:auto;padding-bottom:6px;scrollbar-width:thin}
.cbChip{flex:0 0 120px;min-height:100px;border:0;border-radius:20px;padding:12px;background:color-mix(in srgb,var(--accent, #c8441b) 8%, var(--bg));cursor:pointer;text-align:left;color:var(--ink);font:inherit;line-height:1.3;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ink) 6%,transparent)}
.cbChip:hover{box-shadow:inset 0 0 0 2px color-mix(in srgb,var(--accent, #c8441b) 45%,transparent)}
.cbThumb{width:40px;height:40px;border-radius:50%;background:color-mix(in srgb,var(--ink) 12%, #e8d5c4);margin-bottom:8px;object-fit:cover}
.cbLabel{font-size:.72rem;letter-spacing:.04em;text-transform:uppercase;color:var(--muted);margin:4px 0 8px}
.cbRow{display:flex;align-items:center;gap:12px;width:100%;border:0;border-radius:16px;padding:12px 14px;background:color-mix(in srgb,var(--ink) 3.5%, var(--bg));cursor:pointer;text-align:left;font:inherit;color:var(--ink)}
.cbRow:hover{background:color-mix(in srgb,var(--accent, #c8441b) 8%, var(--bg))}
.cbRow .cbBodyText{flex:1;line-height:1.35}
.cbMeta{font-size:.75rem;color:var(--muted);margin-top:2px}
.cbActions{display:flex;gap:6px}
.cbActions button{border:0;background:transparent;color:var(--muted);cursor:pointer;padding:4px 8px;border-radius:999px;font-size:.8rem}
.cbActions button:hover{background:color-mix(in srgb,var(--ink) 7%,transparent);color:var(--ink)}
.cbEmpty{color:var(--muted);padding:28px 8px}
.cbBanner{font-size:.85rem;color:var(--muted);padding:0 22px 4px}
`;

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "text") el.textContent = v;
    else if (k === "class") el.className = v;
    else if (k === "html") el.innerHTML = v;
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

function ensureCss() {
  if (document.getElementById("clipboardPanelCss")) return;
  const s = document.createElement("style");
  s.id = "clipboardPanelCss";
  s.textContent = STYLE;
  document.head.append(s);
}

function peek(text, max) {
  const t = String(text || "").trim();
  if (t.length <= max) return t;
  return `${t.slice(0, max - 1).trimEnd()}…`;
}

function whenLabel(t) {
  const d = Date.now() - t;
  if (d < 60_000) return "just now";
  if (d < 3_600_000) return `${Math.round(d / 60_000)}m ago`;
  if (d < 86_400_000) return `${Math.round(d / 3_600_000)}h ago`;
  return `${Math.round(d / 86_400_000)}d ago`;
}

function api() {
  return window.electronAPI || {};
}

function rootPath(root) {
  if (!root) return "";
  if (typeof root === "string") return root;
  return root.path || root.rootPath || "";
}

async function copyClip(clip) {
  const a = api();
  try {
    if (clip.kind === "image") {
      let b64 = clip.bytes;
      if (!b64 && clip.blobRel && vaultRoot && a.clipboardReadBlob) {
        const r = await a.clipboardReadBlob({ vaultRoot, blobRel: clip.blobRel });
        b64 = r?.bytesB64;
      }
      if (!b64) {
        statusFn?.("Photo isn’t on this device yet.");
        return;
      }
      await a.clipboardSuppress?.(1500);
      await a.clipboardWriteImageB64?.(b64);
      statusFn?.("Photo copied.");
      return;
    }
    await a.clipboardSuppress?.(1500);
    if (a.clipboardWriteText) await a.clipboardWriteText(clip.text);
    else await navigator.clipboard?.writeText?.(clip.text);
    statusFn?.("Copied.");
  } catch (err) {
    statusFn?.(String(err?.message || err).slice(0, 80));
  }
}

async function keepCapture(clip) {
  const a = api();
  const root = vaultRoot;
  if (!root || !a.writeNewFileInFolder) {
    statusFn?.("Pin your Organized vault on Home first.");
    return;
  }
  try {
    if (clip.kind === "image") {
      let b64 = clip.bytes;
      if (!b64 && clip.blobRel) {
        const r = await a.clipboardReadBlob?.({ vaultRoot: root, blobRel: clip.blobRel });
        b64 = r?.bytesB64;
      }
      if (!b64) {
        statusFn?.("Photo isn’t available to keep yet.");
        return;
      }
      const attachName = `clipboard-${clip.id || Date.now()}.jpg`;
      const attachRel = `Inbox/_attachments/${attachName}`;
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      await a.writeNewFileInFolder(root, attachRel, bytes);
      const body = captureNoteText(`![[${attachName}]]`, { source: "clipboard", kind: "note" });
      const rel = captureRelPath("photo");
      await a.writeNewFileInFolder(root, rel, new TextEncoder().encode(body));
      statusFn?.("Kept photo in Inbox.");
      return;
    }
    const kind = /^https?:\/\//i.test(clip.text.trim()) ? "link" : "note";
    const body = captureNoteText(clip.text, {
      source: "clipboard",
      kind,
      url: kind === "link" ? clip.text.trim() : undefined,
    });
    const rel = captureRelPath(clip.text);
    await a.writeNewFileInFolder(root, rel, new TextEncoder().encode(body));
    statusFn?.("Kept in Inbox.");
  } catch (err) {
    statusFn?.(String(err?.message || err).slice(0, 100));
  }
}

function thumbEl(clip) {
  if (clip.bytes) {
    return h("img", {
      class: "cbThumb",
      src: `data:${clip.mime || "image/jpeg"};base64,${clip.bytes}`,
      alt: "",
    });
  }
  return h("div", { class: "cbThumb" });
}

function renderBody(body) {
  body.replaceChildren();
  const list = items.length ? items : [];
  if (!list.length) {
    body.append(h("div", { class: "cbEmpty", text: "Nothing here yet — copy something on this PC or your phone." }));
    return;
  }
  const recent = list.slice(0, 8);
  body.append(h("div", { class: "cbLabel", text: "Just now" }));
  const chipRow = h("div", { class: "cbRecent" });
  for (const clip of recent) {
    const chip = h("button", { class: "cbChip", type: "button", onClick: () => copyClip(clip) });
    if (clip.kind === "image") {
      chip.append(thumbEl(clip), document.createTextNode("Photo"));
    } else {
      chip.append(document.createTextNode(peek(clip.text, 54)));
    }
    chipRow.append(chip);
  }
  body.append(chipRow);
  body.append(h("div", { class: "cbLabel", text: "This week" }));
  for (const clip of list) {
    const row = h("button", { class: "cbRow", type: "button", onClick: () => copyClip(clip) });
    if (clip.kind === "image") row.append(thumbEl(clip));
    const textCol = h("div", { class: "cbBodyText" });
    textCol.append(
      document.createTextNode(clip.kind === "image" ? "Photo" : peek(clip.text, 120)),
      h("div", { class: "cbMeta", text: `${clip.device || "device"} · ${whenLabel(clip.t)}` }),
    );
    row.append(textCol);
    const actions = h("div", { class: "cbActions" });
    actions.append(
      h("button", {
        type: "button",
        text: "Copy",
        onClick: (e) => {
          e.stopPropagation();
          copyClip(clip);
        },
      }),
      h("button", {
        type: "button",
        text: "Keep",
        onClick: (e) => {
          e.stopPropagation();
          void keepCapture(clip);
        },
      }),
      h("button", {
        type: "button",
        text: "Delete",
        onClick: (e) => {
          e.stopPropagation();
          if (live) {
            items = live.remove(clip.id);
            renderBody(body);
          } else {
            items = items.filter((x) => x.id !== clip.id);
            renderBody(body);
          }
        },
      }),
    );
    row.append(actions);
    body.append(row);
  }
}

async function onSystemClip(payload) {
  if (!payload || !live) return;
  if (payload.kind === "text") {
    const text = String(payload.text || "").trim();
    if (!text) return;
    if (live.lastPushHash === `t:${text.slice(0, 80)}`) return;
    items = live.upsert({ kind: "text", text, device: "laptop", t: payload.t, hash: `t:${text.slice(0, 80)}` });
  } else if (payload.kind === "image") {
    if (payload.hash && live.lastPushHash === `i:${payload.hash}`) return;
    items = live.upsert({
      id: payload.id,
      kind: "image",
      device: "laptop",
      t: payload.t,
      mime: payload.mime,
      w: payload.w,
      h: payload.h,
      bytes: payload.bytesB64 || undefined,
      blobRel: payload.blobRel || undefined,
      hash: payload.hash,
    });
  }
  const body = layer?.querySelector(".cbBody");
  if (body) renderBody(body);
}

export function closeClipboardScreen() {
  offChanged?.();
  offChanged = null;
  void api().clipboardWatchStop?.();
  stopWatch = null;
  if (live) {
    void live.destroy();
    live = null;
  }
  if (!layer) {
    toolClosed("clipboard");
    return;
  }
  releasePage(layer);
  layer.remove();
  layer = null;
  toolClosed("clipboard");
}

export async function openClipboardScreen({ status, page = true, roots } = {}) {
  ensureCss();
  closeClipboardScreen();
  statusFn = status;

  const rootList = roots || [];
  vaultRoot = rootPath(pickCaptureRoot(rootList)) || rootPath(rootList[0]);

  layer = h("div", { class: "cbLayer", role: "dialog", "aria-label": "Clipboard" });
  const sub = h("p", { class: "cbSub", text: "Connecting…" });
  const head = h(
    "div",
    { class: "cbHead" },
    h("div", {}, h("h1", { text: "Clipboard" }), sub),
    h("button", { class: "cbClose", type: "button", text: "Close", onClick: () => closeClipboardScreen() }),
  );
  const banner = h("p", {
    class: "cbBanner",
    text: "Copies from this PC and your phone (when Live-paired). Older than a week drop unless you Keep.",
  });
  const body = h("div", { class: "cbBody" });
  layer.append(head, banner, body);
  document.body.append(layer);
  if (page) placePage(layer);
  toolOpened("clipboard");

  items = MOCK.slice();
  renderBody(body);

  const a = api();
  try {
    if (vaultRoot && a.syncKitCollabSession) {
      await a.ensureClipboardBacking?.({ vaultRoot });
      await a.clipboardSetVault?.({ vaultRoot });
      live = await openClipboardSession({
        api: a,
        vaultRoot,
        deviceLabel: "laptop",
        onChange: (next) => {
          items = next?.length ? next : items;
          if (!next?.length && !live) items = MOCK.slice();
          else if (next) items = next;
          renderBody(body);
        },
        onStatus: (st) => {
          sub.textContent = st === "live" ? "Live · last 7 days" : st === "catching-up" ? "Catching up…" : "Offline · local only";
        },
      });
      items = live.getItems();
      if (!items.length) {
        // keep mock only when empty for first-run feel; clear once user copies
        items = [];
      }
      renderBody(body);
      sub.textContent = "Live · last 7 days";
      offChanged = a.onClipboardChanged?.(onSystemClip) || null;
      await a.clipboardWatchStart?.({ vaultRoot });
    } else {
      sub.textContent = "Mock data · pin vault + pair Live for sync";
    }
  } catch (err) {
    sub.textContent = "Mock data · Live not ready";
    statusFn?.(String(err?.message || err).slice(0, 100));
    items = MOCK.slice();
    renderBody(body);
  }

  return layer;
}
