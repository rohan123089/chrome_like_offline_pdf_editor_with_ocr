/**
 * Talks to the shared Syncthing engine's REST API.
 *
 * Contract (frozen, keep this module identical in the editor and Organizer):
 *   Organized/Projects/_Shared/Device-Sync/Shared-Sync-Engine.md
 *
 * The client never holds the API key. It calls a transport `(method, route, body) => json`:
 * - Electron: the `sync-api` IPC proxy in electron/syncEngine.cjs.
 * - Organizer: its own server-side proxy.
 * The tablet engine lives in the native Android app, which has its own Kotlin client
 * (android-native/syncthing/.../SyncthingApi.kt) for the same routes.
 * Without a transport (web and Capacitor builds) everything reports "unavailable".
 */

export const FOLDER_IDS = Object.freeze({ organized: "organized", inbox: "inbox", ocrMirror: "ocr-mirror" });

export const DEFAULT_IGNORES = Object.freeze([
  "node_modules",
  "dist",
  "dist-fresh",
  "dist-verify",
  "build",
  ".git",
  ".obsidian/workspace*",
]);

const TEMP_RE = /^(~syncthing~.*\.tmp|\.syncthing\..*\.tmp)$/i;
const CONFLICT_RE = /^(.*)\.sync-conflict-(\d{8})-(\d{6})-([A-Z0-9]{7})(\.[^.]*)?$/;
const DEVICE_ID_RE = /^[A-Z2-7]{7}(-[A-Z2-7]{7}){7}$/;

export function isSyncthingTempName(name) {
  return TEMP_RE.test(String(name || ""));
}

export function isSyncthingInternalName(name) {
  const n = String(name || "");
  return n === ".stfolder" || n === ".stversions" || n === ".stignore" || isSyncthingTempName(n);
}

/** "Lecture.sync-conflict-20260930-221500-ABCDEFG.pdf" -> { original: "Lecture.pdf", at, device } */
export function parseConflictName(name) {
  const m = CONFLICT_RE.exec(String(name || ""));
  if (!m) return null;
  const [, stem, d, t, device, ext = ""] = m;
  const at = new Date(
    Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8), +t.slice(0, 2), +t.slice(2, 4), +t.slice(4, 6)),
  );
  return { original: `${stem}${ext}`, at, device };
}

export function isConflictName(name) {
  return parseConflictName(name) !== null;
}

/** Accepts pasted or scanned IDs with spaces, lowercase or missing dashes. Returns "" if invalid. */
export function normalizeDeviceId(raw) {
  const compact = String(raw || "")
    .toUpperCase()
    .replace(/[^A-Z2-7]/g, "");
  if (compact.length !== 56) return "";
  const id = compact.match(/.{7}/g).join("-");
  return DEVICE_ID_RE.test(id) ? id : "";
}

export function shortDeviceId(id) {
  return String(id || "").slice(0, 7);
}

function normPath(p) {
  return String(p || "")
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .toLowerCase();
}

/** The synced folder containing `absPath`, plus the path inside it ("" for the folder itself). */
export function folderForPath(folders, absPath) {
  const target = normPath(absPath);
  let best = null;
  for (const f of folders || []) {
    const root = normPath(f.path);
    if (!root) continue;
    if (target === root || target.startsWith(`${root}/`)) {
      if (!best || root.length > normPath(best.path).length) best = f;
    }
  }
  if (!best) return null;
  const rel = String(absPath).replace(/\\/g, "/").slice(normPath(best.path).length).replace(/^\/+/, "");
  return { folder: best, rel };
}

/** .stignore lines: the defaults plus top-level folders the user unticked (anchored with a leading slash). */
export function ignoreLines(excludedTopFolders = []) {
  const tops = excludedTopFolders.map((n) => `/${String(n).replace(/^\/+|\/+$/g, "")}`).filter((n) => n !== "/");
  return [...DEFAULT_IGNORES, ...tops];
}

/** Top-level folders currently excluded by `lines` (the reverse of ignoreLines). */
export function excludedTopFolders(lines = []) {
  return lines.filter((l) => /^\/[^/*?[\]]+$/.test(l)).map((l) => l.slice(1));
}

/**
 * One-line state for a folder, for chips and the tray.
 * @param {{ state?: string, needBytes?: number, globalBytes?: number }} folderStatus  /rest/db/status
 * @param {Array<{ name?: string, connected?: boolean, lastSeen?: string }>} devices  peers sharing it
 */
export function describeFolderSync(folderStatus, devices = [], now = Date.now()) {
  const state = folderStatus?.state || "unknown";
  const need = folderStatus?.needBytes || 0;
  const total = folderStatus?.globalBytes || 0;
  if (state === "error") return { tone: "error", text: "Sync problem" };
  if (state === "syncing" || state === "sync-preparing" || need > 0) {
    const pct = total ? Math.max(0, Math.min(99, Math.floor(((total - need) / total) * 100))) : 0;
    return { tone: "busy", text: `Syncing ${pct}%` };
  }
  if (state === "scanning" || state === "scan-waiting") return { tone: "busy", text: "Checking for changes" };
  const offline = devices.filter((d) => !d.connected);
  if (devices.length && offline.length === devices.length) {
    const seen = offline.map((d) => Date.parse(d.lastSeen || "") || 0).sort((a, b) => b - a)[0];
    const name = offline.length === 1 ? offline[0].name || "Device" : "Devices";
    return { tone: "idle", text: `${name} offline${seen > 0 ? `, last seen ${agoText(now - seen)}` : ""}` };
  }
  return { tone: "ok", text: "Up to date" };
}

function agoText(ms) {
  const min = Math.round(ms / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

export function defaultTransport() {
  if (typeof window === "undefined") return null;
  const electron = window.electronAPI;
  if (electron?.syncApi) return (method, route, body) => electron.syncApi({ method, route, body });
  return null;
}

/** @param {(method: string, route: string, body?: any) => Promise<any>} [transport] */
export function createSyncthingClient(transport = defaultTransport()) {
  const call = (method, route, body) => {
    if (!transport) return Promise.reject(new Error("Sync isn't available in this build."));
    return transport(method, route, body);
  };
  const q = (params) => {
    const s = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "")).toString();
    return s ? `?${s}` : "";
  };

  return {
    available: Boolean(transport),

    status: () => call("GET", "/rest/system/status"),
    version: () => call("GET", "/rest/system/version"),
    connections: () => call("GET", "/rest/system/connections"),

    devices: () => call("GET", "/rest/config/devices"),
    folders: () => call("GET", "/rest/config/folders"),
    folderStatus: (folder) => call("GET", `/rest/db/status${q({ folder })}`),
    completion: (folder, device) => call("GET", `/rest/db/completion${q({ folder, device })}`),
    need: (folder, page = 1, perpage = 100) => call("GET", `/rest/db/need${q({ folder, page, perpage })}`),

    pendingDevices: () => call("GET", "/rest/cluster/pending/devices"),
    pendingFolders: (device) => call("GET", `/rest/cluster/pending/folders${q({ device })}`),
    dismissPendingDevice: (device) => call("DELETE", `/rest/cluster/pending/devices${q({ device })}`),

    addDevice: ({ deviceID, name }) => call("PUT", `/rest/config/devices/${encodeURIComponent(deviceID)}`, { deviceID, name, autoAcceptFolders: false }),
    removeDevice: (deviceID) => call("DELETE", `/rest/config/devices/${encodeURIComponent(deviceID)}`),

    /** Creates or replaces a folder. `devices` are device IDs to share it with (this device is added by Syncthing). */
    putFolder: ({ id, label, path, type = "sendreceive", devices = [], versioning }) =>
      call("PUT", `/rest/config/folders/${encodeURIComponent(id)}`, {
        id,
        label: label || id,
        path,
        type,
        devices: devices.map((deviceID) => ({ deviceID })),
        fsWatcherEnabled: true,
        ...(versioning ? { versioning } : {}),
      }),
    patchFolder: (id, patch) => call("PATCH", `/rest/config/folders/${encodeURIComponent(id)}`, patch),

    async shareFolder(id, deviceID) {
      const folder = await call("GET", `/rest/config/folders/${encodeURIComponent(id)}`);
      const devices = folder.devices || [];
      if (devices.some((d) => d.deviceID === deviceID)) return folder;
      return call("PATCH", `/rest/config/folders/${encodeURIComponent(id)}`, { devices: [...devices, { deviceID }] });
    },

    getIgnores: async (folder) => (await call("GET", `/rest/db/ignores${q({ folder })}`))?.ignore || [],
    setIgnores: (folder, lines) => call("POST", `/rest/db/ignores${q({ folder })}`, { ignore: lines }),

    /** Long-poll. Resolves with the events after `since` (may be empty after `timeout` seconds). */
    events: ({ since = 0, timeout = 60, events } = {}) =>
      call("GET", `/rest/events${q({ since, timeout, events: Array.isArray(events) ? events.join(",") : events })}`),
  };
}
