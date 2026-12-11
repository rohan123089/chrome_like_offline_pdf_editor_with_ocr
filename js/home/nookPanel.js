/**
 * Settings → Nook: send notes/EPUBs; Wi‑Fi library is automatic.
 */
import { registerHomeConnection } from "./connections.js";
import { statusLine, itemStates } from "./nookPanelModel.js";

const host = () => (typeof window !== "undefined" ? window.electronAPI : null);

let modal;
let bodyEl;
let statusEl;
let unsubQueue;

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

function ago(iso) {
  const t = Date.parse(iso || "");
  if (!t) return "never";
  const min = Math.round((Date.now() - t) / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const hours = Math.round(min / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
}

function close() {
  if (modal) modal.style.display = "none";
}

async function refresh() {
  const api = host();
  if (!api?.nookGetSettings || !bodyEl) return;
  statusEl.textContent = "";
  const settings = await api.nookGetSettings();
  const lan = api.nookLanStatus ? await api.nookLanStatus() : null;
  const queueState = api.deviceSendQueueList ? await api.deviceSendQueueList() : { queue: [], nookConnected: false };
  const log = api.nookSyncLog ? await api.nookSyncLog().catch(() => []) : [];
  const delivery = api.nookDeliveryStatus ? await api.nookDeliveryStatus().catch(() => null) : null;
  const lib = delivery ? null : await api.nookListLibrary(settings.kulaRoot || "");
  const items = delivery ? delivery.items : (lib?.items || []).map((it) => ({ ...it, onUsb: null }));
  const queue = (queueState.queue || []).filter((q) => q.dest === "nook");
  const connected = Boolean(queueState.nookConnected);
  const line = statusLine(log, connected);
  const states = itemStates({ items, queue, log, usbConnected: connected });
  const byTitle = new Map(items.map((it) => [it.title, it]));
  const lanHost = lan?.hosts?.[0] || "";

  const stateRow = (st) => {
    const it = byTitle.get(st.title);
    return h(
      "li",
      { class: `nookItem is-${st.state}` },
      h("div", { class: "nookItemMain" }, h("strong", { text: st.title }), h("span", { class: `nookBadge is-${st.state}`, text: st.label })),
      st.reason ? h("div", { class: "mini", text: st.reason }) : null,
      st.queueId && api.deviceSendQueueCancel
        ? h("button", { type: "button", class: "mini", onclick: () => void cancelQueued(st.queueId) }, "Cancel")
        : it && api.nookRemoveItem
          ? h("button", { type: "button", class: "mini", onclick: () => void removeFromShelf(it) }, "Remove from Nook")
          : null,
    );
  };
  const when = (at) => new Date(at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

  bodyEl.replaceChildren(
    h("div", { class: `nookStatusLine is-${line.tone}`, role: "status", text: line.text }),
    h(
      "div",
      { class: "panelRow" },
      api.nookPickAndSend ? h("button", { type: "button", class: "primary", onclick: () => void pickAndSend() }, "Send note or EPUB…") : null,
      api.nookDeliveryFix ? h("button", { type: "button", onclick: () => void sendOverUsb() }, "Copy to Nook now") : null,
    ),
    h("h3", { text: "On the Nook" }),
    states.length === 0
      ? h("p", { class: "mini", text: "Nothing sent yet. Use “Send note or EPUB…” or Send to Nook on a note." })
      : h("ul", { class: "nookItemList" }, ...states.map(stateRow)),
    h(
      "details",
      { class: "nookDetails" },
      h("summary", { text: `History (${log.length})` }),
      log.length
        ? h("ul", { class: "nookItemList" }, ...log.slice(0, 15).map((e) => h("li", { class: `is-${e.kind}`, text: `${when(e.at)} · ${String(e.text).replace(/^Nook:\s*/i, "")}` })))
        : h("p", { class: "mini", text: "Nothing yet. Each plug-in check is listed here." }),
    ),
    h(
      "details",
      { class: "nookDetails" },
      h("summary", { text: "Wi‑Fi and other ways to get notes" }),
      h("p", { class: "mini", text: lan?.running && lanHost ? `On the Nook: Get new things → Get from Kula (${lanHost}). Only needed without the cable.` : lan?.error ? `Wi‑Fi share failed: ${lan.error}` : "Wi‑Fi share is starting…" }),
      h("p", { class: "mini", text: delivery?.ack ? `Nook last confirmed over Wi‑Fi ${ago(delivery.ack.at)}.` : "The Nook hasn’t used Wi‑Fi yet. That’s fine when the cable worked." }),
      delivery?.app?.adb ? h("p", { class: "mini", text: `Inside the Nook app (checked over the cable): ${delivery.app.count} items.` }) : null,
    ),
  );
}

async function pickAndSend() {
  const api = host();
  if (!api?.nookPickAndSend) {
    statusEl.textContent = "Restart Kula to use Send.";
    return;
  }
  try {
    statusEl.textContent = "Pick files…";
    const results = await api.nookPickAndSend({ queueIfOffline: true });
    if (!results) {
      statusEl.textContent = "Cancelled.";
      return;
    }
    await refresh();
    const sent = results.filter((r) => r && !r.queued && !r.waiting);
    if (sent.length) {
      statusEl.textContent =
        sent.length === 1
          ? `Sent ${sent[0].title}. On Nook: Get from Kula.`
          : `Sent ${sent.length}. On Nook: Get from Kula.`;
    } else {
      statusEl.textContent = "Queued.";
    }
  } catch (error) {
    statusEl.textContent = error?.message || "Could not send.";
  }
}

async function sendOverUsb() {
  const api = host();
  if (!api?.nookDeliveryFix) {
    statusEl.textContent = "Restart Kula to use USB send.";
    return;
  }
  try {
    statusEl.textContent = "Copying to the Nook over the cable…";
    const r = await api.nookDeliveryFix();
    await refresh();
    statusEl.textContent = r?.ok
      ? "Copied over USB. On the Nook, open Library (no Wi‑Fi needed)."
      : r?.error || "Could not copy over USB.";
  } catch (error) {
    statusEl.textContent = error?.message || "Could not copy over USB.";
  }
}

async function cancelQueued(id) {
  const api = host();
  try {
    await api.deviceSendQueueCancel(id);
    await refresh();
    statusEl.textContent = "Cancelled.";
  } catch (error) {
    statusEl.textContent = error?.message || "Could not cancel.";
  }
}

async function removeFromShelf(it) {
  const api = host();
  if (!api?.nookRemoveItem || !it?.id) return;
  const label = it.title || it.id;
  if (!window.confirm?.(`Remove “${label}” from the Nook shelf? Your vault note stays on the PC.`)) {
    return;
  }
  try {
    statusEl.textContent = "Removing…";
    const settings = await api.nookGetSettings();
    const result = await api.nookRemoveItem(it.id, { kulaRoot: settings.kulaRoot || "" });
    if (result?.error) {
      statusEl.textContent = result.error;
      return;
    }
    await refresh();
    statusEl.textContent = result?.ok ? `Removed “${label}”.` : "Nothing to remove.";
  } catch (error) {
    statusEl.textContent = error?.message || "Could not remove.";
  }
}

function ensureModal() {
  if (modal) return;
  statusEl = h("p", { class: "mini nookStatus" });
  bodyEl = h("div", { class: "nookBody" });
  modal = h(
    "div",
    { id: "nookModal", class: "panelModal", role: "dialog", "aria-modal": "true", "aria-labelledby": "nookTitle" },
    h(
      "div",
      { class: "panelCard nookCard" },
      h("h2", { id: "nookTitle", text: "Nook" }),
      h("p", { class: "mini", text: "Plug the Nook in with the cable and Kula copies new and edited notes by itself." }),
      bodyEl,
      statusEl,
      h("div", { class: "panelRow", style: "margin-top:12px" }, h("button", { type: "button", onclick: close }, "Close")),
    ),
  );
  modal.addEventListener("click", (e) => {
    if (e.target === modal) close();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && modal.style.display === "flex") close();
  });
  document.head.append(
    h(
      "style",
      {},
      `
.nookCard{width:min(440px,96vw)}
.nookCard h3{margin:14px 0 6px;font-size:15px}
.nookItemList{margin:6px 0;padding-left:1.2em;max-height:240px;overflow:auto}
.nookItemList li{margin:4px 0}
.nookStatus{min-height:1.2em;margin-top:8px}
.nookStatusLine{padding:10px 12px;border-radius:var(--radius-sm);border-left:4px solid var(--color-neutral-400);background:var(--color-surface);margin:8px 0 12px;font-size:14px}
.nookStatusLine.is-ok{border-left-color:var(--color-green-600)}
.nookStatusLine.is-warn{border-left-color:var(--color-amber-550)}
.nookStatusLine.is-error{border-left-color:var(--color-red-600,#c0392b)}
.nookCard .nookItemList{list-style:none;padding:0}
.nookItem{padding:8px 0;border-bottom:1px solid var(--color-divider)}
.nookItemMain{display:flex;gap:8px;align-items:baseline;justify-content:space-between}
.nookBadge{font-size:12px;white-space:nowrap;color:var(--color-green-800)}
.nookBadge.is-waiting{color:var(--color-amber-ink)}
.nookBadge.is-failed{color:var(--color-red-600,#c0392b)}
.nookItem button.mini{margin-top:4px}
.nookDetails{margin-top:12px}
.nookDetails summary{cursor:pointer;font-size:14px}
`,
    ),
  );
  document.body.append(modal);
}

async function open() {
  if (!host()?.nookGetSettings) {
    window.alert?.("Nook needs the desktop app.");
    return;
  }
  ensureModal();
  modal.style.display = "flex";
  const api = host();
  if (!unsubQueue && api.onDeviceSendQueue) {
    unsubQueue = api.onDeviceSendQueue(() => {
      if (modal?.style.display === "flex") void refresh();
    });
  }
  await refresh();
}

let unsubConnect;
let toastEl;
let toastTimer = 0;
/** Clickable bubble: tap it to open the Nook panel. */
function showNookToast(text, kind) {
  if (!toastEl) {
    toastEl = h("button", { type: "button", class: "nookToast", "aria-live": "polite", onclick: () => { toastEl.classList.remove("show"); void open(); } });
    document.head.append(h("style", {}, ".nookToast{position:fixed;right:16px;bottom:56px;z-index:80;max-width:360px;text-align:left;padding:10px 14px;border-radius:var(--radius-md);border:1px solid var(--color-divider);background:var(--color-surface);color:var(--color-text);box-shadow:var(--shadow-lg);cursor:pointer;display:none;font:inherit;font-size:14px}.nookToast.show{display:block}.nookToast.is-error{border-color:var(--color-red-600,#c0392b)}"));
    document.body.append(toastEl);
  }
  toastEl.className = `nookToast show${kind === "error" ? " is-error" : ""}`;
  toastEl.textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("show"), Math.min(12000, 5000 + text.length * 50));
}
function watchConnect() {
  const api = host();
  if (unsubConnect || !api?.onNookConnectEvent) return;
  unsubConnect = api.onNookConnectEvent((ev) => {
    if (ev?.type === "progress") {
      // Live "Updating 2 of 3…" in the panel; no bubble for these.
      const line = modal?.querySelector(".nookStatusLine");
      if (line && modal.style.display === "flex") {
        line.className = "nookStatusLine is-idle";
        line.textContent = ev.text;
      }
      return;
    }
    if (ev?.text) showNookToast(ev.text, ev.kind);
    if (modal?.style.display === "flex") void refresh();
  });
}

function init() {
  watchConnect();
  registerHomeConnection({
    id: "nook",
    label: "Nook…",
    icon: "bundle",
    order: 25,
    onClick: () => void open(),
  });
}

if (host()?.nookGetSettings) {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
}

export { open as openNookPanel };
