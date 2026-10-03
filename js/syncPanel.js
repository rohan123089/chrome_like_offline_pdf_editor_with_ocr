/**
 * Device sync panel (desktop only): turn the shared Syncthing engine on, pair the tablet, choose
 * what to sync. Contract: Organized/Projects/_Shared/Device-Sync/Shared-Sync-Engine.md
 *
 * Self-contained: adds its own Home header button and modal, so app.js doesn't need to know about it.
 */
import {
  FOLDER_IDS,
  createSyncthingClient,
  excludedTopFolders,
  ignoreLines,
  normalizeDeviceId,
  shortDeviceId,
} from "./core/syncthingClient.js";
import { folderChip } from "./core/syncFolderChip.js";

const host = window.electronAPI;
const client = createSyncthingClient();
const BIG_FOLDER = 2 * 1024 ** 3;
const POLL_MS = 3000;

let modal;
let parts = {};
let timer = 0;
let lastError = "";
let busy = false;
/** Subfolder chooser: null, or { mode: "setup" | "edit", root, sizes, excluded:Set, loading } */
let chooser = null;
const signatures = new Map();

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "onclick") el.addEventListener("click", v);
    else if (k === "onchange") el.addEventListener("change", v);
    else if (k === "checked") el.checked = Boolean(v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

function formatBytes(n) {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`;
  if (n >= 1024 ** 2) return `${Math.round(n / 1024 ** 2)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

function ago(iso) {
  const t = Date.parse(iso || "");
  if (!t || t < Date.UTC(2000, 0, 1)) return "never";
  const min = Math.round((Date.now() - t) / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const hours = Math.round(min / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
}

/** Replace a part's content only when its data changed, so typing and focus survive the poll. */
function paint(name, data, build) {
  const sig = JSON.stringify(data);
  if (signatures.get(name) === sig) return;
  signatures.set(name, sig);
  parts[name].replaceChildren(...[build()].flat().filter(Boolean));
}

async function run(action) {
  if (busy) return;
  busy = true;
  lastError = "";
  try {
    await action();
  } catch (error) {
    lastError = String(error?.message || error);
  } finally {
    busy = false;
    signatures.clear();
    refresh();
  }
}

async function load() {
  const status = await host.syncEngineStatus();
  if (!status.running) return { status };
  const [login, devices, folders, conns, stats, pendingDevices, pendingFolders, discovery] = await Promise.all([
    host.syncLoginGet().catch(() => false),
    client.devices(),
    client.folders(),
    client.connections().catch(() => ({})),
    host.syncApi({ route: "/rest/stats/device" }).catch(() => ({})),
    client.pendingDevices().catch(() => ({})),
    client.pendingFolders().catch(() => ({})),
    host.syncApi({ route: "/rest/system/discovery" }).catch(() => ({})),
  ]);
  const folderStatus = {};
  await Promise.all(
    folders.map(async (f) => {
      folderStatus[f.id] = await client.folderStatus(f.id).catch(() => null);
    }),
  );
  const others = devices
    .filter((d) => d.deviceID !== status.myID)
    .map((d) => ({
      id: d.deviceID,
      name: d.name || shortDeviceId(d.deviceID),
      connected: Boolean(conns?.connections?.[d.deviceID]?.connected),
      lastSeen: stats?.[d.deviceID]?.lastSeen || "",
    }));
  const known = new Set(devices.map((d) => d.deviceID));
  const nearby = Object.keys(discovery || {}).filter((id) => !known.has(id) && !pendingDevices?.[id]);
  return { status, login, others, folders, folderStatus, pendingDevices, pendingFolders, nearby };
}

async function refresh() {
  if (!modal || modal.style.display !== "flex") return;
  let data;
  try {
    data = await load();
  } catch (error) {
    data = { status: { running: false }, loadError: String(error?.message || error) };
  }
  renderEngine(data);
  renderPc(data);
  renderRequests(data);
  renderDevices(data);
  renderFolders(data);
  renderChooser();
}

function renderEngine({ status, login, loadError }) {
  paint("engine", { status, login, lastError, loadError, busy }, () => {
    const err = lastError || loadError;
    if (!status.running) {
      return [
        h("p", {}, "Sync is off. Turning it on starts Syncthing in the background; it keeps running after you close the editor."),
        h("div", { class: "panelRow" }, h("button", { class: "primary", onclick: () => run(turnOn) }, "Turn on sync")),
        err && h("p", { class: "syncErr" }, err),
      ];
    }
    return [
      h("p", {}, `Sync is on. Syncthing ${status.version || ""}.`),
      h(
        "div",
        { class: "panelRow" },
        h("button", { onclick: () => run(() => host.syncEngineStop()) }, "Turn off sync"),
        h(
          "label",
          { class: "mini syncCheck" },
          h("input", { type: "checkbox", checked: login, onchange: (e) => run(() => host.syncLoginSet(e.target.checked)) }),
          " Start sync when Windows starts",
        ),
      ),
      err && h("p", { class: "syncErr" }, err),
    ];
  });
}

async function turnOn() {
  const result = await host.syncEngineEnsure();
  if (!result?.ok) throw new Error(result?.message || "Sync didn't start.");
}

function renderPc({ status }) {
  paint("pc", { running: status.running, id: status.myID }, () => {
    if (!status.running) return null;
    const qr = h("div", { class: "syncQr", "aria-label": "QR code of this PC's device ID" });
    if (typeof QRCode !== "undefined") {
      // eslint-disable-next-line no-new
      new QRCode(qr, { text: status.myID, width: 132, height: 132, correctLevel: QRCode.CorrectLevel.M });
    }
    return [
      h("h3", {}, "This PC"),
      h(
        "div",
        { class: "syncPc" },
        qr,
        h(
          "div",
          {},
          h("code", { class: "syncId" }, status.myID),
          h(
            "div",
            { class: "panelRow" },
            h("button", { onclick: () => navigator.clipboard?.writeText(status.myID) }, "Copy ID"),
          ),
          h(
            "p",
            { class: "mini" },
            "To pair the tablet: turn sync on in its PDF Sync screen, then add it below (it shows up under Nearby when both are on the same Wi-Fi), and accept this PC on the tablet.",
          ),
        ),
      ),
    ];
  });
}

function renderRequests({ status, pendingDevices = {}, pendingFolders = {}, nearby = [], others = [] }) {
  const names = Object.fromEntries(others.map((d) => [d.id, d.name]));
  const folderOffers = [];
  for (const [folderId, entry] of Object.entries(pendingFolders || {})) {
    for (const [deviceId, offer] of Object.entries(entry?.offeredBy || {})) {
      folderOffers.push({ folderId, deviceId, label: offer?.label || folderId });
    }
  }
  paint("requests", { running: status.running, pendingDevices, folderOffers, nearby, names }, () => {
    if (!status.running) return null;
    const rows = [];
    for (const [id, d] of Object.entries(pendingDevices || {})) {
      const name = d?.name || "A device";
      rows.push(
        h(
          "div",
          { class: "syncRow" },
          h("span", {}, `${name} (${shortDeviceId(id)}) wants to connect.`),
          h("button", { class: "primary", onclick: () => run(() => client.addDevice({ deviceID: id, name: d?.name || shortDeviceId(id) })) }, "Accept"),
          h("button", { onclick: () => run(() => client.dismissPendingDevice(id)) }, "Ignore"),
        ),
      );
    }
    for (const id of nearby) {
      rows.push(
        h(
          "div",
          { class: "syncRow" },
          h("span", {}, `Nearby: ${shortDeviceId(id)} (not paired)`),
          h("button", { onclick: () => run(() => addDevice(id)) }, "Add"),
        ),
      );
    }
    for (const o of folderOffers) {
      rows.push(
        h(
          "div",
          { class: "syncRow" },
          h("span", {}, `${names[o.deviceId] || shortDeviceId(o.deviceId)} shares "${o.label}".`),
          h("button", { onclick: () => run(() => acceptOffer(o)) }, "Choose where to save"),
          h(
            "button",
            {
              onclick: () =>
                run(() => host.syncApi({ method: "DELETE", route: `/rest/cluster/pending/folders?folder=${encodeURIComponent(o.folderId)}&device=${encodeURIComponent(o.deviceId)}` })),
            },
            "Ignore",
          ),
        ),
      );
    }
    return rows.length ? [h("h3", {}, "Waiting for you"), ...rows] : null;
  });
}

async function addDevice(rawId, name) {
  const id = normalizeDeviceId(rawId);
  if (!id) throw new Error("That doesn't look like a Syncthing device ID (8 groups of 7 letters and digits).");
  await client.addDevice({ deviceID: id, name: (name || "").trim() || `Device ${shortDeviceId(id)}` });
}

async function acceptOffer({ folderId, deviceId, label }) {
  const dir = await host.pickFolder();
  if (!dir) return;
  await client.putFolder({ id: folderId, label, path: dir, devices: [deviceId] });
}

function renderDevices({ status, others = [] }) {
  paint("devices", { running: status.running, others }, () => {
    if (!status.running) return null;
    const list = others.length
      ? others.map((d) =>
          h(
            "div",
            { class: "syncRow" },
            h("span", { class: `syncDot ${d.connected ? "on" : ""}` }),
            h("span", {}, `${d.name} (${shortDeviceId(d.id)}): ${d.connected ? "connected" : `last seen ${ago(d.lastSeen)}`}`),
            h(
              "button",
              { onclick: () => confirm(`Stop syncing with ${d.name}?`) && run(() => client.removeDevice(d.id)) },
              "Remove",
            ),
          ),
        )
      : [h("p", { class: "mini" }, "Not paired with anything yet.")];
    return [h("h3", {}, "Devices"), ...list];
  });
}

function renderAddDevice(running) {
  if (parts.add.dataset.ready === String(running)) return;
  parts.add.dataset.ready = String(running);
  if (!running) {
    parts.add.replaceChildren();
    return;
  }
  const idInput = h("input", { type: "text", placeholder: "Device ID from the tablet", spellcheck: "false", class: "syncIdInput" });
  const nameInput = h("input", { type: "text", placeholder: "Name (e.g. Tablet)" });
  parts.add.replaceChildren(
    h(
      "div",
      { class: "panelRow" },
      idInput,
      nameInput,
      h(
        "button",
        {
          onclick: () =>
            run(async () => {
              await addDevice(idInput.value, nameInput.value);
              idInput.value = "";
              nameInput.value = "";
            }),
        },
        "Add device",
      ),
    ),
  );
}

function renderFolders({ status, folders = [], folderStatus = {}, others = [] }) {
  renderAddDevice(status.running);
  paint("folders", { running: status.running, folders, folderStatus, others }, () => {
    if (!status.running) return null;
    const rows = folders.map((f) => {
      const sharedWith = new Set((f.devices || []).map((d) => d.deviceID));
      const peers = others.filter((d) => sharedWith.has(d.id));
      const chip = folderChip(folderStatus[f.id], peers);
      return h(
        "div",
        { class: "syncFolder" },
        h(
          "div",
          { class: "syncRow" },
          h("b", {}, f.label || f.id),
          h("span", { class: `capabilityTag syncTone-${chip.tone}` }, chip.text),
          f.id === FOLDER_IDS.organized && h("button", { onclick: () => run(() => openChooser("edit", f.path)) }, "Choose subfolders"),
        ),
        h("div", { class: "mini" }, f.path),
        others.length
          ? h(
              "div",
              { class: "panelRow" },
              h("span", { class: "mini" }, "Share with:"),
              others.map((d) =>
                h(
                  "label",
                  { class: "mini syncCheck" },
                  h("input", { type: "checkbox", checked: sharedWith.has(d.id), onchange: (e) => run(() => setShared(f, d.id, e.target.checked)) }),
                  ` ${d.name}`,
                ),
              ),
            )
          : null,
      );
    });
    const ids = new Set(folders.map((f) => f.id));
    const setup = h(
      "div",
      { class: "panelRow" },
      !ids.has(FOLDER_IDS.organized) && h("button", { class: "primary", onclick: () => run(setupOrganized) }, "Set up Organized folder"),
      !ids.has(FOLDER_IDS.inbox) && h("button", { onclick: () => run(setupInbox) }, "Set up Device Inbox"),
      h("button", { onclick: () => run(addOtherFolder) }, "Add another folder"),
    );
    return [h("h3", {}, "Folders"), ...(rows.length ? rows : [h("p", { class: "mini" }, "No folders yet.")]), setup];
  });
}

async function setShared(folder, deviceId, on) {
  if (on) return client.shareFolder(folder.id, deviceId);
  const devices = (folder.devices || []).filter((d) => d.deviceID !== deviceId);
  return client.patchFolder(folder.id, { devices });
}

async function setupOrganized() {
  const paths = await host.syncDefaultPaths();
  await openChooser("setup", paths.organized);
}

async function setupInbox() {
  const paths = await host.syncDefaultPaths();
  const dir = await host.syncPrepareFolder(paths.inbox);
  await client.putFolder({ id: FOLDER_IDS.inbox, label: "Device Inbox", path: dir });
}

async function addOtherFolder() {
  const dir = await host.pickFolder();
  if (!dir) return;
  const base = dir.split(/[\\/]/).filter(Boolean).pop() || "folder";
  const slug = base.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "folder";
  const id = `${slug}-${Math.random().toString(36).slice(2, 6)}`;
  await client.putFolder({ id, label: base, path: dir });
}

async function openChooser(mode, root) {
  chooser = { mode, root, sizes: [], excluded: new Set(), loading: true };
  parts.chooser.dataset.sig = "";
  renderChooser();
  const [sizes, current] = await Promise.all([
    host.syncTopFolders(root),
    mode === "edit" ? client.getIgnores(FOLDER_IDS.organized).catch(() => []) : Promise.resolve(null),
  ]);
  if (!chooser) return;
  chooser.sizes = sizes;
  chooser.excluded = current ? new Set(excludedTopFolders(current)) : new Set(sizes.filter((s) => s.bytes > BIG_FOLDER).map((s) => s.name));
  chooser.loading = false;
  renderChooser();
}

function renderChooser() {
  const c = chooser;
  parts.chooser.hidden = !c;
  if (!c) return;
  if (parts.chooser.dataset.sig === JSON.stringify([c.mode, c.loading, c.sizes.length])) return;
  parts.chooser.dataset.sig = JSON.stringify([c.mode, c.loading, c.sizes.length]);
  const title = c.mode === "setup" ? "Set up the Organized folder" : "Organized: which folders sync";
  if (c.loading) {
    parts.chooser.replaceChildren(h("h3", {}, title), h("p", { class: "mini" }, `Measuring folders in ${c.root}...`));
    return;
  }
  const rows = c.sizes.map((s) =>
    h(
      "label",
      { class: "syncSize" },
      h("input", {
        type: "checkbox",
        checked: !c.excluded.has(s.name),
        onchange: (e) => (e.target.checked ? c.excluded.delete(s.name) : c.excluded.add(s.name)),
      }),
      h("span", {}, s.name),
      h("span", { class: "mini" }, `${s.partial ? "over " : ""}${formatBytes(s.bytes)}`),
    ),
  );
  parts.chooser.replaceChildren(
    h("h3", {}, title),
    h("p", { class: "mini" }, `${c.root}. Unticked folders stay on this PC only. Folders over 2 GB start unticked. node_modules, dist, build and .git never sync.`),
    h("div", { class: "syncSizes" }, rows),
    h(
      "div",
      { class: "panelRow" },
      h("button", { class: "primary", onclick: () => run(saveChooser) }, c.mode === "setup" ? "Create folder" : "Save"),
      h("button", { onclick: () => ((chooser = null), renderChooser()) }, "Cancel"),
    ),
  );
}

async function saveChooser() {
  const c = chooser;
  if (!c || c.loading) return;
  const lines = ignoreLines([...c.excluded]);
  if (c.mode === "setup") {
    await client.putFolder({
      id: FOLDER_IDS.organized,
      label: "Organized",
      path: c.root,
      versioning: { type: "simple", params: { keep: "5" }, cleanupIntervalS: 3600 },
    });
  }
  await client.setIgnores(FOLDER_IDS.organized, lines);
  chooser = null;
  renderChooser();
}

function open() {
  modal.style.display = "flex";
  signatures.clear();
  refresh();
  clearInterval(timer);
  timer = setInterval(refresh, POLL_MS);
}

function close() {
  modal.style.display = "none";
  clearInterval(timer);
  chooser = null;
}

function injectStyles() {
  document.head.append(
    h(
      "style",
      {},
      `
.syncCard{width:min(720px,96vw)}
.syncCard h3{margin:16px 0 6px}
.syncCard section:empty{display:none}
.syncPc{display:flex;gap:14px;align-items:flex-start}
.syncQr{background:#fff;padding:6px;border-radius:8px;flex:none}
.syncId{display:block;font-size:12px;word-break:break-all;margin-bottom:6px;user-select:all}
.syncRow{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:4px 0}
.syncFolder{padding:8px 0;border-top:1px solid var(--color-divider)}
.syncCheck{display:inline-flex;align-items:center;gap:4px}
.syncDot{width:8px;height:8px;border-radius:50%;background:var(--muted)}
.syncDot.on{background:var(--color-accent-2-600)}
.syncErr{color:#b42318}
.syncIdInput{flex:1;min-width:260px;font-family:monospace}
.syncSizes{max-height:260px;overflow:auto;border:1px solid var(--color-divider);border-radius:8px;padding:6px 10px;margin:6px 0}
.syncSize{display:grid;grid-template-columns:auto 1fr auto;gap:8px;align-items:center;padding:3px 0}
.syncTone-ok{border-color:var(--color-accent-2-300);color:var(--color-accent-2-600)}
.syncTone-error{border-color:#fda4af;color:#9f1239}
`,
    ),
  );
}

function init() {
  injectStyles();
  parts = {
    engine: h("section"),
    pc: h("section"),
    requests: h("section"),
    devices: h("section"),
    add: h("section"),
    folders: h("section"),
    chooser: h("section", { class: "syncChooser", hidden: true }),
  };
  modal = h(
    "div",
    { id: "syncModal", class: "panelModal", role: "dialog", "aria-modal": "true", "aria-labelledby": "syncTitle" },
    h(
      "div",
      { class: "panelCard syncCard" },
      h("h2", { id: "syncTitle" }, "Device sync ", h("span", { class: "capabilityTag local" }, "Direct, no cloud")),
      h("p", { class: "mini" }, "Keeps folders in step between this PC and your tablet with Syncthing, over your own network."),
      parts.engine,
      parts.pc,
      parts.requests,
      parts.devices,
      parts.add,
      parts.folders,
      parts.chooser,
      h("div", { class: "panelRow", style: "margin-top:12px" }, h("button", { onclick: close }, "Close")),
    ),
  );
  modal.addEventListener("click", (e) => e.target === modal && close());
  document.addEventListener("keydown", (e) => e.key === "Escape" && modal.style.display === "flex" && close());
  document.body.append(modal);

  const button = h("button", { type: "button", id: "homeDeviceSyncBtn", class: "icon-btn homeSyncBtn", title: "Device sync (tablet)", "aria-label": "Device sync", onclick: open });
  button.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="13" height="10" rx="1.5"/><path d="M5 18h7"/><rect x="16" y="8" width="6" height="12" rx="1.5"/><path d="M18.5 17h1"/></svg>';
  const anchor = document.getElementById("driveLibraryConnectBtn");
  if (anchor) anchor.after(button);
  else document.getElementById("homeHeader")?.append(button);
}

if (host?.syncApi) {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
}

export { open as openSyncPanel };
