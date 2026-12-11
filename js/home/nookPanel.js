/**
 * Settings → Nook: send notes/EPUBs; Wi‑Fi library is automatic.
 */
import { registerHomeConnection } from "./connections.js";
import { flashStatus } from "../topBar.js";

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
  const lib = await api.nookListLibrary(settings.kulaRoot || "");
  const lan = api.nookLanStatus ? await api.nookLanStatus() : null;
  const queueState = api.deviceSendQueueList
    ? await api.deviceSendQueueList()
    : { queue: [], nookConnected: lib.connected, tabletConnected: false };
  const items = lib.items || [];
  const waiting = (queueState.queue || []).filter((q) => q.dest === "nook" || q.dest === "tablet");
  const lanHost = lan?.hosts?.[0] || "10.0.0.32";
  const deliveryEl = h("section", {}, h("h3", { text: "Did it reach the Nook?" }), h("p", { class: "mini", text: "Checking…" }));
  void loadDelivery(deliveryEl);

  bodyEl.replaceChildren(
    h(
      "section",
      {},
      h(
        "div",
        { class: "panelRow" },
        api.nookPickAndSend
          ? h("button", { type: "button", class: "primary", onclick: () => void pickAndSend() }, "Send note or EPUB…")
          : null,
        api.nookDeliveryFix
          ? h("button", { type: "button", onclick: () => void sendOverUsb() }, "Send over USB instead of Wi‑Fi")
          : null,
      ),
      h("p", { class: "mini", text: "No Wi‑Fi? Plug the Nook in with the cable, then press “Send over USB instead of Wi‑Fi”. Notes already on this PC are copied across." }),
      h(
        "p",
        {
          class: "mini",
          text: lan?.running
            ? `Ready. On the Nook: Get new things → Get from Kula (${lanHost}).`
            : lan?.error
              ? `Wi‑Fi share failed: ${lan.error}`
              : "Starting Wi‑Fi share…",
        },
      ),
      h(
        "p",
        {
          class: "mini",
          text: `Last send: ${ago(settings.lastCopyAt)}${settings.lastCopyTitle ? ` · ${settings.lastCopyTitle}` : ""}`,
        },
      ),
    ),
    h(
      "section",
      {},
      h("h3", { text: "On the shelf" }),
      items.length === 0
        ? h("p", { class: "mini", text: "Nothing sent yet." })
        : h(
            "ul",
            { class: "nookItemList" },
            ...items.slice(0, 80).map((it) =>
              h(
                "li",
                {},
                h("strong", { text: it.title || it.id }),
                ` · ${it.type === "book" ? "Book" : "Note"}`,
                api.nookRemoveItem
                  ? h(
                      "button",
                      {
                        type: "button",
                        class: "mini",
                        style: "margin-left:8px",
                        onclick: () => void removeFromShelf(it),
                      },
                      "Remove from Nook",
                    )
                  : null,
              ),
            ),
          ),
    ),
    deliveryEl,
    waiting.length
      ? h(
          "section",
          {},
          h("h3", { text: "Waiting" }),
          h(
            "ul",
            { class: "nookItemList" },
            ...waiting.map((q) =>
              h(
                "li",
                {},
                h("strong", { text: q.title || q.sourcePath }),
                ` → ${q.dest === "tablet" ? "Tablet" : "Nook"}`,
                api.deviceSendQueueCancel
                  ? h(
                      "button",
                      {
                        type: "button",
                        class: "mini",
                        style: "margin-left:8px",
                        onclick: () => void cancelQueued(q.id),
                      },
                      "Cancel",
                    )
                  : null,
              ),
            ),
          ),
        )
      : null,
  );
}

const mark = (v) => (v === null ? "–" : v ? "✓" : "✗");

/** Fills the "Did it reach the Nook?" section: PC copy vs USB drive vs Nook app vs Wi‑Fi confirmation. */
async function loadDelivery(sectionEl) {
  const api = host();
  const note = (text) => h("p", { class: "mini", text });
  const render = (...kids) => sectionEl.replaceChildren(h("h3", { text: "Did it reach the Nook?" }), ...kids);
  if (!api?.nookDeliveryStatus) {
    render(note("Restart Kula to turn this on."));
    return;
  }
  try {
    const d = await api.nookDeliveryStatus();
    const behind = d.items.some((it) => it.onUsb === false || it.inApp === false);
    render(
      note(`On this PC, ready to send: ${d.items.length}`),
      note(d.usb.connected ? `On the Nook’s USB drive: ${d.usb.count}` : "Nook USB drive: not plugged in"),
      note(d.app.adb ? `Inside the Nook app (checked over the cable): ${d.app.count}` : "Inside the Nook app: can’t check without the cable"),
      note(d.ack ? `Nook last confirmed over Wi‑Fi: ${ago(d.ack.at)} (${d.ack.count} items)` : "Nook has not confirmed over Wi‑Fi yet"),
      ...(await syncLogNotes(api, note)),
      h(
        "ul",
        { class: "nookItemList" },
        ...d.items.map((it) =>
          h("li", {}, h("strong", { text: it.title }), ` · USB ${mark(it.onUsb)} · App ${mark(it.inApp)} · Wi‑Fi ${mark(it.confirmedWifi)}`),
        ),
      ),
      behind && api.nookDeliveryFix
        ? h(
            "button",
            {
              type: "button",
              class: "mini",
              onclick: async () => {
                render(note("Copying to the Nook over the cable…"));
                const r = await api.nookDeliveryFix().catch((e) => ({ ok: false, error: e?.message }));
                await loadDelivery(sectionEl);
                if (!r?.ok) sectionEl.append(note(r?.error || "Could not copy."));
              },
            },
            "Copy to Nook over the cable",
          )
        : null,
    );
  } catch (error) {
    render(note(error?.message || "Could not check."));
  }
}

async function syncLogNotes(api, note) {
  if (!api?.nookSyncLog) return [];
  try {
    const log = (await api.nookSyncLog()).slice(0, 5);
    if (!log.length) return [note("Plug-in checks: none yet this install.")];
    return [
      note("Recent plug-in checks:"),
      h("ul", { class: "nookItemList" }, ...log.map((e) => h("li", { text: `${ago(new Date(e.at).toISOString())} · ${e.text}` }))),
    ];
  } catch {
    return [];
  }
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
      h("p", { class: "mini", text: "Send here, then tap Get from Kula on the Nook (same Wi‑Fi)." }),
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
function watchConnect() {
  const api = host();
  if (unsubConnect || !api?.onNookConnectEvent) return;
  unsubConnect = api.onNookConnectEvent((ev) => {
    if (ev?.text) flashStatus(ev.text);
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
