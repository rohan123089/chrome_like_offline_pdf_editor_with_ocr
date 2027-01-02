/**
 * Settings: one place for Kula's settings. Sharing / cloud relay / device sync live together
 * under Sync & devices; AI Access sits with AI; History / Changes embeds here; system defaults stay under Vault.
 */

import { LOOKS, MODES, LOOK_LABELS, MODE_LABELS } from "./ui/appearance.js";
import { getVoiceLimitSec, setVoiceLimitSec } from "./capture/voiceCapture.js";
import { combinePhonePairing, splitPhonePairing, syncPairingText } from "./phonePairing.js";
import { createHistoryPanel } from "./journal/historyPanel.js";
import { buildAmbientOptionsRows } from "./ambient/ambientOptions.js";

const COUNT_KEY = "chromeLikePdf.brokenLinks.count.v1";

const CONNECTION_HINTS = {
  "device-sync": "Files for a phone, tablet or another computer (Syncthing). Not for classmates.",
  "ai-access": "Let Claude, Cursor or ChatGPT read and edit your notes and PDFs, and choose which folders they see.",
  nook: "Send notes or EPUBs to your Nook over Wi‑Fi (Get from Kula on the device). Sleep face is TRMNL on the device.",
};

const STALE_MS = 10 * 60 * 1000;

/** Last broken-link count: { at, broken, names, notesScanned } or null. */
export function readBrokenLinksCount() {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(COUNT_KEY) || "null");
    return v && Number.isFinite(v.at) ? v : null;
  } catch {
    return null;
  }
}

/** Remember a report result (the report panel calls this too). */
export function saveBrokenLinksCount(res) {
  if (!res || !Array.isArray(res.broken)) return null;
  const names = new Set(res.broken.map((b) => b.target)).size;
  const notes = new Set(res.broken.map((b) => b.note)).size;
  const value = { at: Date.now(), broken: res.broken.length, names, notes, notesScanned: res.notesScanned || 0 };
  try {
    globalThis.localStorage?.setItem(COUNT_KEY, JSON.stringify(value));
  } catch {
    /* storage blocked: shown this time only */
  }
  return value;
}

/** Modal: QR + copy for `kula-phone-v1` (one scan: online copy + Live), `kula-cloud-v1` or `kula-live-v1` pairing text. */
function showCloudPairingModal(payload, copyFn) {
  const existing = document.getElementById("kula-cloud-pair-modal");
  if (existing) existing.remove();
  const ver = String(payload || "").split(/\r?\n/).map((l) => l.trim()).find(Boolean) || "";
  const isPhone = /^kula-phone-v[12]$/i.test(ver);
  const isLive = /^kula-live-v1$/i.test(ver);
  const phoneParts = isPhone ? splitPhonePairing(payload) : null;
  // Longer text needs a bigger drawing so a phone camera can still read the small squares.
  const qrSize = String(payload || "").length > 230 ? 400 : 180;
  const backdrop = h("div", {
    id: "kula-cloud-pair-modal",
    style: "position:fixed;inset:0;z-index:10110;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;padding:1.5rem",
    onclick: (e) => { if (e.target === backdrop) backdrop.remove(); },
  });
  const qrHost = h("div", {
    class: "syncQr",
    "aria-label": isPhone ? "QR code to pair your phone or tablet" : isLive ? "QR code of Live pairing text" : "QR code of online-copy pairing text",
    style: "display:flex;justify-content:center;margin:0.75rem 0",
  });
  if (typeof QRCode !== "undefined") {
    try {
      new QRCode(qrHost, { text: payload, width: qrSize, height: qrSize, correctLevel: isPhone ? QRCode.CorrectLevel.L : QRCode.CorrectLevel.M });
    } catch {
      qrHost.appendChild(h("div", { class: "stSub", text: "QR too long for this library — use Copy pairing text." }));
    }
  } else {
    qrHost.appendChild(h("div", { class: "stSub", text: "QR library missing — use Copy pairing text." }));
  }
  const panel = h(
    "div",
    {
      class: "stCard",
      style: `max-width:${isPhone ? "30rem" : "22rem"};width:100%;background:var(--color-surface,#fff);padding:1.25rem;border-radius:12px;box-shadow:0 12px 40px rgba(0,0,0,.25)`,
      onclick: (e) => e.stopPropagation(),
    },
    h("div", {
      class: "stTitle",
      text: isPhone ? "Pair your phone or tablet" : isLive ? "Pair for live editing" : "Pair phone or another computer",
    }),
    h("div", {
      class: "stSub",
      style: "color:var(--color-amber-700,#b45309);margin:0.5rem 0",
      text: isPhone
        ? `Open Satchel (phone) or Kula (tablet) and scan this with its Scan QR button. A normal camera app or Lens can't read it. It sets up ${[phoneParts.sync && "file sync", phoneParts.cloud && "the online copy", phoneParts.live && "live editing"].filter(Boolean).join(", ")}.${phoneParts.sync ? " Then accept the device under Files when it asks." : ""} Treat it like a password and close this when you are done.`
        : isLive
          ? "Only between your devices. Unlocks simultaneous editing (not the online-copy backup)."
          : "Only scan or paste between your devices. This unlocks your online copy — treat it like a password.",
    }),
    qrHost,
    h("div", { class: "stControls", style: "flex-wrap:wrap;gap:0.5rem;margin-top:0.5rem" },
      h("button", {
        type: "button",
        class: "hkBtn primary",
        text: "Copy pairing text",
        onclick: () => copyFn?.(payload, "Copy pairing text"),
      }),
      h("button", {
        type: "button",
        class: "hkBtn",
        text: "Close",
        onclick: () => backdrop.remove(),
      }),
    ),
  );
  backdrop.appendChild(panel);
  document.body.appendChild(backdrop);
}

/** File sync + online copy + Live in one phone code. Any part may be missing; all missing is an error. */
async function buildPhonePairing(cv, api, deviceName) {
  const out = { cloud: null, live: null, sync: null };
  const why = [];
  try {
    out.cloud = await cv?.pairingPayload?.();
  } catch {
    why.push("online copy");
  }
  try {
    out.live = await api?.syncKitLivePairingPayload?.();
  } catch {
    why.push("live editing");
  }
  // File sync (Syncthing) doesn't exist on Mac, so don't list it as missing there.
  if (!isMacDesktop()) {
    try {
      const st = await api?.syncEngineStatus?.();
      if (st?.running && st.myID) out.sync = syncPairingText({ deviceId: st.myID, name: deviceName });
      else why.push("file sync");
    } catch {
      why.push("file sync");
    }
  }
  return { payload: combinePhonePairing(out), left: why };
}

function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "text") node.textContent = v;
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  node.append(...children.filter((c) => c != null && c !== false));
  return node;
}

function ago(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(ts).toLocaleDateString();
}

function isMacDesktop() {
  return globalThis.electronAPI?.platform === "darwin";
}

/**
 * @param {{
 *   status: (msg: string) => void,
 *   rootPaths: () => string[],
 *   openBrokenLinks: () => void,
 *   hotkeys?: { openSettings: () => void, count: () => number } | null,
 *   autoFix: { get: () => boolean, set: (on: boolean) => void },
 *   openComfort?: () => void,
 *   openAiSettings?: () => void,
 *   openAiAccess?: (() => void) | null,
 *   aiEngineText?: (() => string) | null,
 *   comfortSummary?: (() => string) | null,
 *   openAccount?: () => void,
 *   driveSummary?: () => { connected?: boolean, email?: string, available?: boolean } | null,
 *   importBundle?: ((source: "zip"|"folder") => void) | null,
 *   canImportBundles?: (() => boolean) | null,
 *   appearance?: { get: () => { look: string, mode: string }, set: (next: { look?: string, mode?: string }) => unknown } | null,
 *   connections?: () => { id: string, label: string, onClick: () => void }[],
 *   setDefaultPdfApp?: (() => void | Promise<void>) | null,
 *   ambient?: {
 *     get: () => object,
 *     set: (patch: object) => void,
 *     addQuestion: () => void,
 *     summary: () => string,
 *     clearHistory: () => void,
 *     reducedMotion?: boolean,
 *   } | null,
 *   journal?: {
 *     api: object,
 *     getOpenPath?: () => string,
 *     onOpenPath?: (path: string) => void,
 *   } | null,
 * }} deps
 */
export function createSettingsPage(deps) {
  const api = globalThis.electronAPI;
  let layer = null;
  let checking = null;
  let lastGroup = "";
  let lastSyncTab = "";
  let lastAiTab = "AI engine";
  let aiMounted = null;
  let paint = null;
  let historyPanel = null;

  function unmountAi() {
    if (aiMounted === "engine") deps.aiEngine?.()?.unmountSettings?.();
    else if (aiMounted === "access") deps.aiAccess?.()?.unmount?.();
    aiMounted = null;
  }

  function destroyHistory() {
    historyPanel?.destroy?.();
    historyPanel = null;
  }

  function close() {
    unmountAi();
    destroyHistory();
    paint = null;
    layer?.remove();
    layer = null;
    document.removeEventListener("keydown", onEsc, true);
  }
  function onEsc(e) {
    if (e.key === "Escape" && layer && !document.querySelector(".hkLayer + .hkLayer, .hkLayer ~ .hkLayer")) {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  }

  const row = (title, sub, ...controls) =>
    h("div", { class: "stRow" }, h("div", { class: "stText" }, h("div", { class: "stTitle", text: title }), sub ? h("div", { class: "stSub", text: sub }) : null), h("div", { class: "stControls" }, ...controls));
  /** A select bound to one field of the live appearance ({ look } or { mode }). */
  const appearanceSelect = (field, values, labels, label) =>
    h(
      "select",
      { class: "stInput", "aria-label": label, onchange: (e) => deps.appearance.set({ [field]: e.target.value }) },
      ...values.map((v) => h("option", { value: v, text: labels[v], selected: deps.appearance.get()[field] === v })),
    );
  const button = (text, onclick, primary = false) => h("button", { type: "button", class: `hkBtn${primary ? " primary" : ""}`, text, onclick });
  const go = (fn) => () => {
    close();
    fn?.();
  };

  function linksText(c) {
    if (!c) return "Not checked yet.";
    if (!c.broken) return `No broken links in ${c.notesScanned} notes · checked ${ago(c.at)}`;
    return `${c.broken} broken link${c.broken === 1 ? "" : "s"} to ${c.names} name${c.names === 1 ? "" : "s"}, in ${c.notes} note${c.notes === 1 ? "" : "s"} · checked ${ago(c.at)}`;
  }

  async function checkLinks(countEl, badge) {
    if (!api?.vaultBrokenLinks) return;
    if (!checking) {
      countEl.textContent = "Checking every note in your folders…";
      checking = api
        .vaultBrokenLinks({ rootPaths: deps.rootPaths() })
        .then((res) => (res?.ok === false ? null : saveBrokenLinksCount(res)))
        .finally(() => {
          checking = null;
        });
    }
    const c = await checking.catch(() => null);
    if (!layer) return;
    countEl.textContent = c ? linksText(c) : "Couldn't check the links.";
    badge.textContent = c ? String(c.broken) : "?";
    badge.classList.toggle("isZero", Boolean(c && !c.broken));
  }

  function connectionById(id) {
    return (deps.connections?.() || []).find((c) => c.id === id) || null;
  }

  /** Build Advanced relay UI (Cloudflare / custom URL / LAN). Returns { root, refreshStatus, loadFromSettings }. */
  function buildRelayAdvanced(statusEl) {
    const progress = h("div", { class: "stSub", text: "" });
    const modeCloud = h("input", { type: "radio", name: "stRelayMode", value: "cloudflare" });
    const modeCustom = h("input", { type: "radio", name: "stRelayMode", value: "custom" });
    const modeLan = h("input", { type: "radio", name: "stRelayMode", value: "lan" });
    const cfTokenInput = h("input", {
      type: "password",
      class: "stInput",
      placeholder: "Cloudflare API token (Workers Edit)",
      style: "min-width:16rem;max-width:22rem;width:100%",
    });
    const urlInput = h("input", {
      type: "url",
      class: "stInput",
      placeholder: "https://your-relay.example",
      style: "min-width:16rem;max-width:22rem;width:100%",
    });
    const bearerInput = h("input", {
      type: "password",
      class: "stInput",
      placeholder: "Relay bearer token (optional)",
      style: "min-width:12rem;max-width:16rem",
    });
    const cloudPanel = h("div", { class: "stRelayPanel", hidden: true }, cfTokenInput);
    const customPanel = h("div", { class: "stRelayPanel", hidden: true }, urlInput, bearerInput);
    const lanPanel = h(
      "div",
      { class: "stRelayPanel stSub", hidden: true, text: "Share… uses this PC on the same Wi‑Fi. People off campus need the cloud path." },
    );

    let unsubProgress = null;

    function setMode(mode) {
      modeCloud.checked = mode === "cloudflare";
      modeCustom.checked = mode === "custom";
      modeLan.checked = mode === "lan";
      cloudPanel.hidden = mode !== "cloudflare";
      customPanel.hidden = mode !== "custom";
      lanPanel.hidden = mode !== "lan";
    }

    function refreshStatus(s) {
      const url = String(s?.relayUrl || "").trim();
      const def = String(s?.defaultRelayUrl || "").trim();
      if (url) {
        statusEl.textContent = "Ready — Share… sends an invite link";
        if (!modeCloud.checked && !modeCustom.checked) setMode("custom");
      } else if (def) {
        statusEl.textContent = "Ready — using the built-in cloud path";
        if (!modeCloud.checked && !modeCustom.checked && !modeLan.checked) setMode("cloudflare");
      } else {
        statusEl.textContent = "Same Wi‑Fi only until cloud is set up (Advanced)";
        if (!modeCloud.checked && !modeCustom.checked) setMode("lan");
      }
    }

    modeCloud.onchange = () => setMode("cloudflare");
    modeCustom.onchange = () => setMode("custom");
    modeLan.onchange = () => setMode("lan");

    const applyMode = async () => {
      try {
        if (modeLan.checked) {
          await api.syncKitSettingsSet({ relayUrl: "", relayToken: "" });
          urlInput.value = "";
          bearerInput.value = "";
          refreshStatus({ relayUrl: "", defaultRelayUrl: "" });
          deps.status("Shares will use this PC on the same Wi‑Fi.");
          return;
        }
        if (modeCustom.checked) {
          const relayUrl = urlInput.value.trim();
          if (!relayUrl) {
            deps.status("Paste a relay URL, or pick cloud / same Wi‑Fi.");
            return;
          }
          await api.syncKitSettingsSet({
            relayUrl,
            relayToken: bearerInput.value.trim(),
          });
          refreshStatus({ relayUrl });
          deps.status("Cloud path saved. New Share… invites use it.");
          return;
        }
        deps.status("Paste a Cloudflare API token, then Deploy — or leave auto if a default is already set.");
      } catch (err) {
        deps.status(String(err?.message || err));
      }
    };

    const deployCf = async () => {
      const apiToken = cfTokenInput.value.trim();
      if (!apiToken) {
        deps.status("Paste a Cloudflare API token first.");
        return;
      }
      const can = await api.syncKitCanDeployCloudflare?.();
      if (!can) {
        deps.status("Cloudflare relay files aren't in this install.");
        return;
      }
      setMode("cloudflare");
      progress.textContent = "Starting deploy…";
      unsubProgress?.();
      unsubProgress = api.onSyncKitDeployProgress?.((line) => {
        progress.textContent = String(line || "").slice(0, 160);
      });
      try {
        const res = await api.syncKitDeployCloudflare({ apiToken });
        urlInput.value = res.relayUrl || "";
        bearerInput.value = res.relayToken || "";
        setMode("custom");
        refreshStatus({ relayUrl: res.relayUrl });
        progress.textContent = "Deployed. New Share… invites use this path.";
        deps.status(`Share cloud live at ${res.relayUrl}`);
      } catch (err) {
        progress.textContent = "";
        deps.status(String(err?.message || err));
      } finally {
        unsubProgress?.();
        unsubProgress = null;
      }
    };

    const probe = async () => {
      try {
        const res = await api.syncKitRelayProbe?.();
        if (res?.ok && res.open) deps.status("Share path works, but it has no password. Run Deploy cloud relay again to lock it.");
        else if (res?.ok) deps.status(`Share path OK${res.local ? " (same Wi‑Fi)" : ""}`);
        else deps.status(res?.error || "Share path not reachable.");
      } catch (err) {
        deps.status(String(err?.message || err));
      }
    };

    const root = h(
      "details",
      { class: "stAdvanced" },
      h("summary", { text: "Advanced — share path" }),
      h(
        "div",
        { class: "stAdvancedBody" },
        h(
          "div",
          { class: "stSub", text: "Usually leave this alone. Auto uses the built-in cloud when set; classmates never need these controls." },
        ),
        h(
          "div",
          { class: "stRelayModes" },
          h("label", { class: "stSub stRadio" }, modeCloud, h("span", { text: "Cloud (auto)" })),
          h("label", { class: "stSub stRadio" }, modeCustom, h("span", { text: "Other URL" })),
          h("label", { class: "stSub stRadio" }, modeLan, h("span", { text: "Same Wi‑Fi only" })),
        ),
        cloudPanel,
        customPanel,
        lanPanel,
        progress,
        h(
          "div",
          { class: "stControls", style: "justify-content:flex-start;flex-wrap:wrap;gap:0.4rem" },
          button("Deploy cloud", () => void deployCf(), true),
          button("Save", () => void applyMode()),
          button("Test", () => void probe()),
        ),
        h(
          "div",
          { class: "stSub", text: "Cloudflare token: dash.cloudflare.com → My Profile → API Tokens → Create Token → “Edit Cloudflare Workers”." },
        ),
      ),
    );

    return {
      root,
      refreshStatus,
      loadFromSettings(s) {
        urlInput.value = s?.relayUrl || "";
        bearerInput.value = s?.relayToken || "";
        if (s?.relayUrl) setMode("custom");
        else if (s?.defaultRelayUrl) setMode("cloudflare");
        else setMode("lan");
        refreshStatus(s);
      },
    };
  }

  /** Sync & devices: rows grouped as { live, advanced, files } for the sub-tabs. */
  function sharingAndSyncRows() {
    const rows = [];
    const advancedRows = [];
    const fileRows = [];
    const hasSyncKit = Boolean(api?.syncKitSettingsGet);
    const mac = isMacDesktop();

    if (hasSyncKit) {
      const nameInput = h("input", {
        type: "text",
        class: "stInput",
        placeholder: "Your name",
        maxlength: "80",
        style: "min-width:10rem;max-width:16rem",
      });
      const statusEl = h("div", { class: "stSub", text: "Checking…" });
      const advanced = buildRelayAdvanced(statusEl);

      const saveName = async () => {
        try {
          await api.syncKitSettingsSet({ displayName: nameInput.value.trim() });
          deps.status("Share name saved.");
        } catch (err) {
          deps.status(String(err?.message || err));
        }
      };

      void api.syncKitSettingsGet().then((s) => {
        if (!layer) return;
        nameInput.value = s?.displayName || "";
        advanced.loadFromSettings(s);
      });

      rows.push(
        h(
          "div",
          { class: "stRow" },
          h(
            "div",
            { class: "stText" },
            h("div", { class: "stTitle", text: "Share with people" }),
            statusEl,
            h("div", { class: "stSub", text: "Workspace ⋯ → Share…. Your vault stays private." }),
          ),
        ),
        row("Name on shared docs", "Author on live notes and ink.", nameInput, button("Save", () => void saveName())),
      );
      advancedRows.push(advanced.root);
    }

    const deviceSync = connectionById("device-sync");
    if (mac) {
      fileRows.push(row("Files", "Syncthing file sync is on Windows and Android. On Mac your notes sync through Online copy (Online copy tab). You can also share workspaces."));
    } else if (deviceSync) {
      fileRows.push(row("Files (Syncthing)", "Phone, tablet or second PC. Accept new devices here.", button("Open…", go(deviceSync.onClick), true)));
    }

    if (deps.openAccount) {
      const drive = deps.driveSummary?.() || {};
      const driveSub = drive.connected && drive.email
        ? `Connected as ${drive.email}. Optional — live share uses Share with people above.`
        : "Optional backup. Live share uses Share with people above.";
      advancedRows.push(row("Google Drive", driveSub, button(drive.connected ? "Manage…" : "Connect…", go(deps.openAccount), true)));
    }

    if (deps.canImportBundles?.() && deps.importBundle) {
      advancedRows.push(
        row(
          "Note bundles",
          "Import notes someone exported with linked files.",
          button("Import zip…", go(() => deps.importBundle("zip"))),
          button("Import folder…", go(() => deps.importBundle("folder"))),
        ),
      );
    }

    return { live: rows, advanced: advancedRows, files: fileRows };
  }

  /** Online copy: private encrypted backup of chosen folders + optional reading access for Claude. */
  function cloudRows() {
    const cv = api?.cloudVault;
    if (!cv) return [];
    const box = h("div", { class: "stCloud" });
    const bytes = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.max(0, Math.round(n / 1e3))} KB`);
    let unsubP = null, unsubS = null, setupMsg = "", recovery = null, genPass = null, acctPass = null, warned = null, busyLine = "", tab = "overview", cache = { st: null, sug: null, fl: null }, folderQ = "", folderSort = "size";
    const note = (t, tone) => h("div", { class: "stSub", style: tone === "warn" ? "color:var(--color-amber-700,#b45309)" : tone === "bad" ? "color:var(--color-red-700,#b91c1c)" : "", text: t });
    const copyText = (text) =>
      navigator.clipboard.writeText(text).then(
        () => deps.status("Copied."),
        () => deps.status("Couldn't copy. Select it and press Ctrl+C."),
      );
    const copy = (text, label) => button(label, async () => { try { await navigator.clipboard.writeText(text); deps.status("Copied."); } catch { deps.status("Couldn't copy. Select it and press Ctrl+C."); } });
    const bar = (used, total) => {
      const pct = Math.min(100, (used / total) * 100);
      return h("div", { style: "height:8px;border-radius:4px;background:var(--color-slate-200,#e2e8f0);overflow:hidden;margin:6px 0;min-width:12rem" },
        h("div", { style: `height:100%;width:${pct}%;background:${pct >= 80 ? "var(--color-amber-600,#d97706)" : "var(--color-green-600,#16a34a)"}` }));
    };

    function setupForm(st0configured = false) {
      const tok = h("input", { type: "password", class: "stInput", placeholder: "Paste your Cloudflare token", style: "min-width:16rem", autocomplete: "off" });
      // New setup: show a strong passphrase up front so it can be saved before pressing Set up. Updating keeps the existing one, so that field starts empty.
      const makePass = () => { const abc = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"; const r = new Uint32Array(24); crypto.getRandomValues(r); return Array.from(r, (n) => abc[n % abc.length]).join(""); };
      const pass = h("input", { type: st0configured ? "password" : "text", class: "stInput", placeholder: st0configured ? "Your existing Claude passphrase" : "Passphrase", style: "min-width:16rem", autocomplete: "off", spellcheck: "false" });
      if (!st0configured) pass.value = makePass();
      const showPass = button(st0configured ? "Show" : "Hide", () => { const hide = pass.type === "text"; pass.type = hide ? "password" : "text"; showPass.textContent = hide ? "Show" : "Hide"; });
      const copyPass = button("Copy passphrase", async () => { try { await navigator.clipboard.writeText(pass.value); deps.status("Copied."); } catch { deps.status("Couldn't copy. Select it and press Ctrl+C."); } });
      const msg = h("div", { class: "stSub", text: setupMsg });
      const acctIn = h("input", { type: "text", class: "stInput", placeholder: "Account ID (only if you have several Cloudflare accounts)", style: "min-width:16rem", autocomplete: "off" });
      const verdict = h("div", { class: "stSub", text: "" });
      const setVerdict = (t, tone) => { verdict.textContent = t; verdict.style.color = tone === "ok" ? "var(--color-green-700,#15803d)" : tone === "bad" ? "var(--color-red-700,#b91c1c)" : ""; };
      const checkBtn = button("Check token", async () => {
        checkBtn.disabled = true; setVerdict("Checking with Cloudflare…");
        try {
          const r = await cv.checkToken({ apiToken: tok.value.trim(), accountId: acctIn.value.trim() });
          if (r.ok) setVerdict(`Token works for ${r.accountName || "your account"}. Press "Set up" below.`, "ok"); else setVerdict(r.message, "bad");
        } catch (e) { setVerdict(String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""), "bad"); }
        checkBtn.disabled = false;
      });
      const openCf = button("Open Cloudflare token page", () => { api.openExternalUrl?.("https://dash.cloudflare.com/profile/api-tokens"); });
      const goBtn = button("Set up", async () => {
        goBtn.disabled = true; setupMsg = ""; msg.style.color = "";
        unsubS?.(); unsubS = cv.onSetupProgress?.((l) => { msg.textContent = String(l || "").slice(0, 140); });
        try {
          const token = tok.value.trim();
          const r = await cv.setup({ apiToken: token, accountId: acctIn.value.trim(), passphrase: pass.value });
          // Same token also sets up live editing, unless a relay is already chosen. A failure here never undoes the online copy.
          try {
            const sk = await api.syncKitSettingsGet?.();
            if (!sk?.relayUrl && (await api.syncKitCanDeployCloudflare?.())) {
              msg.textContent = "Setting up live editing with the same token…";
              await api.syncKitDeployCloudflare({ apiToken: token });
              deps.status("Online copy and live editing are set up.");
            }
          } catch (e) {
            deps.status("Online copy is ready. Live editing didn't set up: " + String(e?.message || e).slice(0, 120) + " (Advanced has Deploy cloud.)");
          }
          tok.value = ""; pass.value = "";
          recovery = r.recoveryKey || null; genPass = r.passphrase || null;
          if (!recovery && !genPass) deps.status("Online copy reconnected.");
        } catch (e) {
          // Stay on this form and show the reason right here (re-rendering would hide it).
          setupMsg = String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
          msg.textContent = `Didn't work: ${setupMsg}`; msg.style.color = "var(--color-red-700,#b91c1c)";
          goBtn.disabled = false; unsubS?.(); unsubS = null;
          return;
        }
        finally { unsubS?.(); unsubS = null; }
        render();
      }, true);
      const cancel = st0configured ? button("Cancel", () => render(true)) : null;
      return h("div", { class: "stRow", style: "flex-direction:column;align-items:stretch;gap:8px" },
        h("div", { class: "stTitle", text: "Set up your private online copy (about 5 minutes, free)" }),
        note("Cloudflare is the company that hosts it. You need a free Cloudflare account (cloudflare.com, Sign up). Kula needs one \"token\", a long password-like string that lets it build your private space. It uses it once and does not keep it."),
        h("div", { class: "stTitle", text: "Step 1. Make the token on Cloudflare's website" }),
        note("Open Cloudflare with the button below and sign in. The next pages are Cloudflare's, so their look may differ a little."),
        h("div", { class: "stControls" }, openCf),
        note("1) Press Create Token (blue button, top right)."),
        note("2) In the list of templates, find \"Edit Cloudflare Workers\" and press Use template next to it."),
        note("3) You'll see a Policies box with three parts (Zone, Account, User). Leave the Zone and User parts alone."),
        note("4) In the Account part, press the pencil icon. Open the group called \"Developer Platform\" and tick Edit next to \"Workers R2 Storage\". Leave everything already ticked as it is. Save."),
        note("5) Check the Account part says Include and your account name. Name the token anything (for example Kula). Leave expiration as No expiration."),
        note("6) Scroll to the bottom. Press Continue to summary, then Create Token."),
        note("7) Cloudflare shows the token once. Press Copy and come straight back here. Don't paste it anywhere except Kula."),
        note("Free plan note: the first 10 GB are free. If R2 storage isn't turned on yet, Step 2 will say so with a link."),
        h("div", { class: "stTitle", text: "Step 2. Paste it here and check it" }),
        note("Press Check token. Green means it will work, and you can go on. Red tells you exactly what to fix on Cloudflare, then you check again. You can check as many times as you like."),
        tok, acctIn, h("div", { class: "stControls" }, checkBtn), verdict,
        h("div", { class: "stTitle", text: "Step 3. Set a passphrase, then press Set up" }),
        note("The passphrase is the password you'll type once when you connect Claude to your notes. Kula has made a strong one for you below. Press Copy passphrase and save it in a password manager before you press Set up, or type your own (at least 16 characters)."),
        note("Set up takes 1 to 3 minutes. You'll see progress lines, including \"Waiting for Cloudflare to finish\", which is normal. At the end Kula shows a recovery key: save it somewhere safe, it's the only way to get your files back on a new computer."),
        pass, h("div", { class: "stControls" }, showPass, copyPass),
        h("div", { class: "stControls" }, goBtn, cancel), msg);
    }

    /**
     * One press: Cloudflare opens, the person agrees there, and Kula does the rest. They only type something on a second
     * computer (their Kula password) or if they want a password of their own (`own`).
     */
    function accountForm({ signIn = false, own = false } = {}) {
      const wrap = h("div", { class: "stRow", style: "flex-direction:column;align-items:stretch;gap:8px" });
      const clean = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
      const field = (ph, ac) => h("input", { type: "password", class: "stInput", placeholder: ph, autocomplete: ac, "aria-label": ph });
      const title = (text) => h("div", { class: "stTitle", text });
      let run = 0, poll = null;
      const close = () => { run++; clearTimeout(poll); cv.accountCancel?.(); unsubS?.(); unsubS = null; render(true); };
      const show = (...kids) => { clearTimeout(poll); wrap.replaceChildren(...kids.filter(Boolean)); };
      const failed = (e) => show(title("That didn't work"), note(clean(e), "bad"), h("div", { class: "stControls" }, button("Try again", () => start({}), true), button("Close", close)));

      function start(p) {
        const mine = ++run;
        if (p.apiToken || p.accountId) show(title("Checking with Cloudflare…"), h("div", { class: "stControls" }, button("Cancel", close)));
        else if (signIn) show(title("Finish in your browser"), note("Cloudflare's page just opened. Sign in, or make a free account there, and press Authorize. Kula does the rest."), h("div", { class: "stControls" }, button("Cancel", close)));
        else {
          const tok = field("Or paste it here", "off");
          tok.addEventListener("input", () => { const t = tok.value.trim(); if (t.length >= 40) start({ apiToken: t }); });
          show(title("Finish in your browser"),
            note("Cloudflare just opened with everything filled in. There, press Continue to summary, then Create Token, then Copy. Kula notices the copy and does the rest."),
            note("New to Cloudflare? Make a free account in that tab first, then press Open it again."),
            h("div", { class: "stControls" }, button("Open it again", () => start({})), button("Make a Cloudflare account", () => api.openExternalUrl?.("https://dash.cloudflare.com/sign-up")), button("Cancel", close)), tok);
        }
        cv.accountStart(p).then((r) => { if (mine === run) step(r); }, (e) => { if (mine === run) failed(e); });
      }

      async function finish(password, msg) {
        const mine = run;
        if (!msg) { msg = h("div", { class: "stSub", role: "status", text: "Starting…" }); show(title("Setting everything up"), msg, note("This takes a minute or two. You can leave this open.")); }
        unsubS?.(); unsubS = cv.onSetupProgress?.((l) => { if (mine === run) msg.textContent = String(l || "").slice(0, 140); });
        try {
          const x = await cv.accountFinish({ password });
          if (mine !== run) return null;
          if (x.needs === "storage") { storage(); return null; }
          recovery = x.recoveryKey || null; genPass = x.passphrase || null; acctPass = x.password || null; warned = x.warning || null;
          deps.status("Connected. Your notes will sync on every device you connect.");
          unsubS?.(); unsubS = null; render();
          return null;
        } catch (e) { unsubS?.(); unsubS = null; if (mine === run) return clean(e); return null; }
      }
      const auto = async () => { const bad = await finish(); if (bad) failed(bad); };

      function storage() {
        show(title("One more thing: switch on file storage"),
          note("Cloudflare asks each person to switch this on themselves. The first 10 GB are free, and it may ask for a card. Kula checks every few seconds and carries on by itself."),
          h("div", { class: "stControls" }, button("Open file storage page", () => api.openExternalUrl?.("https://dash.cloudflare.com/?to=/:account/r2/overview"), true), button("Cancel", close)));
        poll = setTimeout(async () => { const mine = run; try { const x = await cv.accountFinish({}); if (mine !== run) return; if (x.needs) return storage(); recovery = x.recoveryKey || null; genPass = x.passphrase || null; acctPass = x.password || null; warned = x.warning || null; render(); } catch (e) { if (mine === run) failed(e); } }, 7000);
      }

      function step(r) {
        if (r.next === "pick") return show(title("Which Cloudflare account?"), ...r.accounts.map((a) => h("div", { class: "stControls" }, button(a.name, () => start({ accountId: a.id })))), h("div", { class: "stControls" }, button("Cancel", close)));
        if (r.next === "older") return show(title("Start on your other computer"), note("This Cloudflare account already has a Kula online copy, and only the computer that made it holds the keys. Update Kula there and connect Cloudflare in its settings. After that, this computer can join."), h("div", { class: "stControls" }, button("Close", close)));
        if (r.next === "other") return show(title("That's a different Cloudflare account"), note("Kula on this computer already uses an online copy in another Cloudflare account. Nothing was changed. Try again with that account."), h("div", { class: "stControls" }, button("Try again", () => start({}), true), button("Close", close)));
        const join = r.next === "join";
        if (!join && !own) return auto();
        const pw = field("Kula password", join ? "current-password" : "new-password"), pw2 = join ? null : field("Type it again", "new-password");
        const msg = h("div", { class: "stSub", role: "status" });
        const say = (t, bad) => { msg.textContent = t; msg.style.color = bad ? "var(--color-red-700,#b91c1c)" : ""; };
        const go = button(join ? "Connect" : "Save", async () => {
          if (!join && pw.value.length < 10) return say("Use at least 10 characters.", true);
          if (!join && pw.value !== pw2.value) return say("Those two don't match.", true);
          if (!pw.value) return;
          go.disabled = true; say("Connecting…");
          const bad = await finish(pw.value, msg);
          if (bad) { go.disabled = false; if (/ran out/.test(bad)) failed(bad); else say(bad, true); }
        }, true);
        for (const i of [pw, pw2]) i?.addEventListener("keydown", (e) => { if (e.key === "Enter") go.click(); });
        show(title(join ? "Type your Kula password" : "Choose your Kula password"),
          note(join ? "Your account is already set up. In Kula on your first computer, this is under Settings, Online copy, Show password." : "You need it once on each new device. Devices already connected stay connected."),
          pw, pw2, h("div", { class: "stControls" }, go, button("Cancel", close)), msg);
        pw.focus();
      }
      start({});
      return wrap;
    }

    function recoveryCard() {
      const ok = h("input", { type: "checkbox" });
      const done = button("Done", () => { recovery = null; genPass = null; acctPass = null; warned = null; render(); }, true);
      done.disabled = true; ok.onchange = () => { done.disabled = !ok.checked; };
      return h("div", { class: "stRow", style: "flex-direction:column;align-items:stretch;gap:8px" },
        h("div", { class: "stTitle", text: acctPass ? (recovery ? "You're set up. Save these" : "You're connected") : recovery ? "Save your recovery key" : genPass ? "Save your sign-in passphrase" : "Connected" }),
        warned ? note(warned, "warn") : null,
        acctPass ? note("Your Kula password. Type it once on each new device. You can see it again here in Settings.") : null,
        acctPass ? h("code", { style: "user-select:all;font-size:1.25em;letter-spacing:.02em", text: acctPass }) : null,
        acctPass ? h("div", { class: "stControls" }, copy(acctPass, "Copy password")) : null,
        genPass ? note("This passphrase is what you'll type when you connect Claude. It is shown only now. Put it in a password manager.", "warn") : null,
        genPass ? h("code", { style: "user-select:all;font-size:1.05em;word-break:break-all", text: genPass }) : null,
        genPass ? h("div", { class: "stControls" }, copy(genPass, "Copy passphrase")) : null,
        !recovery ? null : note("This is the only way to get your files back on a new computer or phone. Kula can't recover it for you, and neither can anyone else. Put it in a password manager or print it.", "warn"),
        !recovery ? null : h("code", { style: "user-select:all;font-size:1.05em;word-break:break-all", text: recovery }),
        !recovery ? null : h("div", { class: "stControls" }, copy(recovery, "Copy key")),
        h("label", { class: "stSwitch" }, ok, h("span", { text: "I've saved it somewhere safe" })),
        h("div", { class: "stControls" }, done));
    }

    // Switching tabs reuses what was just fetched (the status and folder checks call the online service and are slow); every other action refreshes.
    async function render(reuse = false) {
      if (!reuse) cache = { st: null, sug: null, fl: null };
      let st = cache.st;
      if (!st) {
        box.replaceChildren(note("Checking…"));
        try { st = await cv.status(); } catch (e) { st = { configured: false, error: String(e?.message || e) }; }
        cache.st = st;
      }
      if (!layer) return;
      const kids = [];
      if (recovery || genPass || acctPass || warned) { box.replaceChildren(recoveryCard()); return; }
      if (!st.configured) {
        kids.push(row("Keep a private copy online", "Back up the folders you choose, encrypted so only you can open them, and let Claude read your notes from anywhere, even with this computer off. Free for up to about 10 GB.", button("Set up with Cloudflare", () => box.replaceChildren(accountForm({ signIn: st.canSignIn })), true)));
        if (!st.canSeal && st.canSeal !== undefined) kids.push(note("This computer's secure key storage isn't available, so this can't be set up yet.", "warn"));
        box.replaceChildren(...kids); return;
      }
      const on = st.enabled;
      const sw = h("input", { type: "checkbox", checked: on, onchange: async (e) => { await cv.setEnabled(e.target.checked); deps.status(e.target.checked ? "Online copy is on." : "Online copy is paused. What's already online stays there."); render(); } });
      const tabs = h("div", { class: "stTabs", role: "tablist" }, ...[["overview", "Overview"], ["folders", "Folders"], ["connect", "Connect AI"]].map(([id, label]) =>
        h("button", { type: "button", role: "tab", class: `stTab${tab === id ? " on" : ""}`, "aria-selected": tab === id ? "true" : "false", text: label, onclick: () => { tab = id; render(true); } })));
      kids.push(h("div", { class: "stRow stHead" }, h("div", { class: "stText" }, h("div", { class: "stTitle", text: "Private copy online" }), h("div", { class: "stSub", text: on ? "On. Chosen folders are backed up about every 10 minutes while Kula is open." : "Paused. Nothing new goes online." })), h("label", { class: "stSwitch" }, sw, h("span", { text: "On" }))), tabs);

      if (tab === "overview") {
        if (st.online === false) kids.push(note(st.error || "Can't reach your online copy right now. Your files here are fine.", "bad"));
        else if (st.usedBytes != null) {
          const pct = (st.usedBytes / st.freeBytes) * 100;
          const top = (st.breakdown || []).slice().sort((a, b) => b.bytes - a.bytes).slice(0, 5);
          kids.push(h("div", { class: "stCard" },
            h("div", { class: "stTitle", text: `${bytes(st.usedBytes)} of ${bytes(st.freeBytes)} free space used` }), bar(st.usedBytes, st.freeBytes),
            pct >= 80 ? note(pct >= 100 ? "Your free space is full, so new files can't go online. Turn off a big folder in Folders, or add space in Cloudflare." : "Getting full. Turn off a big folder in Folders before it runs out.", "warn") : null,
            top.length ? note("Taking the most space: " + top.map((t) => `${t.folder} ${bytes(t.bytes)}`).join(" · ")) : null,
            st.readable ? note(`Claude can read ${st.readable.total ?? st.readable.files ?? 0} notes and PDFs.`) : null));
        }
        const connect = (own) => () => box.replaceChildren(accountForm({ signIn: st.canSignIn, own }));
        if (!st.account) kids.push(row("Use this on your other devices", "Press once to connect your Cloudflare account. Then your notes stay the same on your phone and other computers, even when this computer is off.", button("Connect Cloudflare", connect(false), true)));
        else {
          const shown = h("code", { style: "user-select:all;font-size:1.1em" });
          kids.push(row(`Connected to ${st.account.name}`, st.notesError ? st.notesError : st.notes?.at ? `Notes are the same on all your devices. Checked ${ago(st.notes.at)}.` : "Notes sync for the first time in a moment.",
            shown, st.account.canShow ? button("Show password", async () => { shown.textContent = shown.textContent ? "" : await cv.accountPassword(); }) : null, button("Change password", connect(true))));
        }
        const r = st.lastResult;
        if (st.syncing) kids.push(note(busyLine || "Backing up…"));
        else if (r?.errors?.length) kids.push(h("div", { class: "stCard" }, h("div", { class: "stTitle", text: "Files that couldn't go online" }), ...r.errors.slice(0, 8).map((x) => note(`${x.path}: ${String(x.error).slice(0, 140)}`)), r.errors.length > 8 ? note(`…and ${r.errors.length - 8} more.`) : null));
        if (!st.syncing) kids.push(row(st.lastSync ? `Last backed up ${ago(st.lastSync)}` : "Not backed up yet", r ? (r.errors?.length ? `${r.errors.length} file${r.errors.length === 1 ? "" : "s"} couldn't go online and will be tried again.` : r.storedNew ? `${r.storedNew} new or changed file${r.storedNew === 1 ? "" : "s"} went online.` : "Everything is up to date.") : "", button("Back up now", async () => { busyLine = "Backing up…"; unsubP?.(); unsubP = cv.onProgress?.((p) => { busyLine = p.phase === "files" ? `Backing up ${p.done} of ${p.total}… ${p.current ? p.current.split("/").pop() : ""}` : "Backing up…"; }); deps.status("Backing up…"); try { await cv.sync(); deps.status("Backup finished."); } catch (e) { deps.status(String(e?.message || e)); } unsubP?.(); render(); }, true)));
        kids.push(row("Update the online copy", "Only needed after a Kula update or if Claude can't connect. Backing up does not need this or a token. It re-sends Kula's online part to Cloudflare and asks for a Cloudflare token again (Kula doesn't keep it). Type the same passphrase you use for Claude, or Claude will need the new one.", button("Update…", () => { box.replaceChildren(setupForm(true)); })));
        if (r?.readableWaiting) kids.push(note(`${r.readableWaiting} note${r.readableWaiting === 1 ? " is" : "s are"} waiting to reach the copy Claude searches. Cloudflare's free plan limits how much can change each day, so Kula spreads it out and carries on by itself, newest first.`));
        if (r?.pdfNeedsOcr?.length) kids.push(note(`${r.pdfNeedsOcr.length} PDF${r.pdfNeedsOcr.length === 1 ? " is" : "s are"} scanned pictures with no text, so Claude can't search ${r.pdfNeedsOcr.length === 1 ? "it" : "them"} yet. They're still backed up.`));
        let sug = [];
        if (cache.sug) sug = cache.sug; else { try { sug = await cv.suggestions(); } catch {} cache.sug = sug; }
        if (sug.length) {
          kids.push(h("div", { class: "hkSection", text: "Changes Claude suggested" }));
          const opText = (s) => (s.op === "append" ? "Add to the end" : s.op === "create" ? "New note" : s.op === "delete" ? "Move to _Quarantine (not erased)" : s.op === "move" ? `Move to ${s.to || "a new place"}` : "Replace a section");
          const seen = new Set();
          for (const s of sug) {
            if (s.group) {
              if (seen.has(s.group)) continue; seen.add(s.group);
              const grp = sug.filter((x) => x.group === s.group);
              kids.push(row(`${grp.length} changes together`, grp.map((x) => `${opText(x)}: ${x.path}`).join(" · ") + ". They all apply, or none do.",
                button("Skip all", async () => { await cv.decide(s.id, false); render(); }), button("Apply all", async () => { try { const x = await cv.decide(s.id, true); deps.status(x.applied ? `Applied ${x.applied} changes. Undo each from History.` : `Nothing was applied: ${x.error || "a change failed"}.`); } catch (e) { deps.status(String(e?.message || e)); } render(); }, true)));
              continue;
            }
            kids.push(row(s.path, opText(s),
              button("Skip", async () => { await cv.decide(s.id, false); render(); }), button("Apply", async () => { try { const x = await cv.decide(s.id, true); deps.status(x.applied ? "Applied. Your old version is kept next to it." : "Couldn't apply that change."); } catch (e) { deps.status(String(e?.message || e)); } render(); }, true)));
          }
        }
        kids.push(note("When you save a file, it's saved on this computer first. If its folder has a private copy, it goes online within about 10 minutes. The Saved badge says which."));
      }

      if (tab === "folders") {
        let fl = { folders: [] };
        if (cache.fl) fl = cache.fl; else { try { fl = await cv.folders(); } catch {} cache.fl = fl; }
        const all = fl.folders;
        const kept = all.filter((f) => !f.private && f.store);
        const summary = note("");
        const refreshSummary = () => {
          const eligible = all.filter((f) => !f.private && !f.excluded), on2 = eligible.filter((f) => f.store);
          summary.textContent = `${on2.length} of ${eligible.length} folders backed up (${bytes(on2.reduce((a, f) => a + (f.bytes || 0), 0))}) · ${all.filter((f) => f.readable).length} readable by Claude.`;
        };
        refreshSummary();
        kids.push(summary);
        // "Keep these folders off the online copy": stored in Kula's settings (not the vault); defaults are Personal Documents and Records.
        const exclList = h("div", { class: "stFolders" });
        const paintExcl = () => exclList.replaceChildren(...all.filter((f) => !f.private).sort((a, b) => a.name.localeCompare(b.name)).map((f) => {
          const sw = h("input", { type: "checkbox", checked: !!f.excluded, onchange: async (e) => {
            const want = e.target.checked;
            if (want && f.mirrored > 0 && !confirm(`${f.mirrored} item${f.mirrored === 1 ? "" : "s"} from "${f.name}" ${f.mirrored === 1 ? "is" : "are"} on your online copy. Turning this on removes ${f.mirrored === 1 ? "it" : "them"} from there. Files on this computer aren't touched. Continue?`)) { e.target.checked = false; return; }
            try {
              const res = await cv.setFolder({ name: f.name, excluded: want });
              f.excluded = want; if (want) { f.store = false; f.readable = false; f.mirrored = 0; }
              deps.status(res?.offline || (want ? (res?.removed ? `"${f.name}" is kept off the online copy. Removed ${res.removed} item${res.removed === 1 ? "" : "s"} from it.` : `"${f.name}" is kept off the online copy.`) : `"${f.name}" can be backed up again. Turn on Back up for it below.`));
            } catch (err) { e.target.checked = !want; deps.status(String(err?.message || err)); }
            refreshSummary(); paintExcl(); paint(); }, });
          return h("div", { class: `stFolder${f.excluded ? " isOn" : ""}` }, h("div", { class: "stText" }, h("div", { class: "stTitle", text: f.name }), h("div", { class: "stSub", text: f.mirrored > 0 ? `${f.mirrored} item${f.mirrored === 1 ? "" : "s"} on your online copy now` : "Nothing from here is online" })), h("div", { class: "stControls" }, h("label", { class: "stSwitch" }, sw, h("span", { text: "Keep off" }))));
        }));
        paintExcl();
        kids.push(h("div", { class: "stCard" }, h("div", { class: "stTitle", text: "Keep these folders off the online copy" }),
          note("A folder switched on here is never backed up, never readable by Claude, and Claude can't change notes in it from the online copy. Turning one on removes what is already online from it."),
          st.workerNeedsUpdate ? note("Your online copy is on an older version that can't enforce this on its own. Run Set up again (Overview) to update it. Kula still skips these folders either way.", "warn") : null,
          exclList));
        const q = h("input", { type: "search", class: "stInput stGrow", placeholder: "Filter folders", value: folderQ, oninput: (e) => { folderQ = e.target.value; paint(); } });
        const sortSel = h("select", { class: "stInput", onchange: (e) => { folderSort = e.target.value; paint(); } }, ...[["size", "Biggest first"], ["name", "A to Z"], ["on", "Backed up first"]].map(([v, t]) => h("option", { value: v, text: t, selected: folderSort === v })));
        const bulk = async (store) => {
          const targets = all.filter((f) => !f.private && !f.excluded && !!f.store !== store);
          if (!targets.length) return;
          if (!store && !confirm(`Stop keeping ${targets.length} folder${targets.length === 1 ? "" : "s"} online? Their online copies are removed at the next backup. Files on this computer aren't touched.`)) return;
          for (const f of targets) { await cv.setFolder({ name: f.name, store, readable: store ? f.readable : false }); f.store = store; if (!store) f.readable = false; }
          refreshSummary(); paint();
        };
        kids.push(h("div", { class: "stToolbar" }, q, sortSel, button("Back up all", () => bulk(true)), button("Back up none", () => bulk(false))));
        const list = h("div", { class: "stFolders" });
        const maxB = Math.max(1, ...all.map((f) => f.bytes || 0));
        function paint() {
          const needle = folderQ.trim().toLowerCase();
          const rows = all.filter((f) => !needle || f.name.toLowerCase().includes(needle)).sort((a, b) => folderSort === "name" ? a.name.localeCompare(b.name) : folderSort === "on" ? (Number(!!b.store) - Number(!!a.store)) || b.bytes - a.bytes : b.bytes - a.bytes);
          list.replaceChildren(...(rows.length ? rows.map((f) => {
            const meter = h("div", { class: "stMeter" }, h("div", { style: `width:${Math.max(2, ((f.bytes || 0) / maxB) * 100)}%` }));
            if (f.excluded) return h("div", { class: "stFolder isPrivate" }, h("div", { class: "stText" }, h("div", { class: "stTitle", text: f.name }), h("div", { class: "stSub", text: `Kept off the online copy · ${f.files} file${f.files === 1 ? "" : "s"} · ${bytes(f.bytes)}` })), meter);
            if (f.private) return h("div", { class: "stFolder isPrivate" }, h("div", { class: "stText" }, h("div", { class: "stTitle", text: f.name }), h("div", { class: "stSub", text: `Private · ${f.files} file${f.files === 1 ? "" : "s"} · ${bytes(f.bytes)} · never goes online` })), meter);
            // Update this row in place (no re-render) so you can tick many folders in a row.
            let rowEl = null;
            const store = h("input", { type: "checkbox", checked: !!f.store, onchange: async (e) => {
              const want = e.target.checked;
              if (!want && f.store && !confirm(`Stop keeping "${f.name}" online? Its online copy is removed at the next backup. Files on this computer aren't touched.`)) { e.target.checked = true; return; }
              f.store = want; if (!want) { f.readable = false; read.checked = false; }
              rowEl.classList.toggle("isOn", want); refreshSummary();
              try { await cv.setFolder({ name: f.name, store: want, readable: want ? f.readable : false }); } catch (err) { deps.status(String(err?.message || err)); } } });
            const read = h("input", { type: "checkbox", checked: !!f.readable, onchange: async (e) => {
              const want = e.target.checked;
              f.readable = want; if (want) { f.store = true; store.checked = true; rowEl.classList.add("isOn"); } refreshSummary();
              try { await cv.setFolder({ name: f.name, store: f.store, readable: want }); } catch (err) { deps.status(String(err?.message || err)); } } });
            return rowEl = h("div", { class: `stFolder${f.store ? " isOn" : ""}` },
              h("div", { class: "stText" }, h("div", { class: "stTitle", text: f.name }), h("div", { class: "stSub", text: `${f.files} file${f.files === 1 ? "" : "s"} · ${bytes(f.bytes)}` })),
              h("div", { class: "stControls" },
                h("label", { class: "stSwitch" }, store, h("span", { text: "Back up" })),
                h("label", { class: "stSwitch", title: "Claude can search and read notes and PDF text in this folder, from anywhere" }, read, h("span", { text: "Claude can read" }))),
              meter);
          }) : [note("No folders match.")]));
        }
        paint();
        kids.push(list, note("Back up: every file is locked on this computer before it goes online, so even Cloudflare can't open it. Claude can read: notes and PDF text are also stored in a form Claude can search. Photos and other files are never read by Claude."));
      }

      if (tab === "connect") {
        const addr = `${st.url}/mcp`;
        const agJson = JSON.stringify({ mcpServers: { "kula-online": { serverUrl: addr } } }, null, 2);
        const agStatus = note("");
        const agBtn = button("Add to Antigravity", async () => {
          agBtn.disabled = true;
          agStatus.textContent = "Adding…";
          agStatus.style.color = "";
          try {
            const res = await cv.registerAntigravity();
            agStatus.textContent = res.message || (res.ok ? "Added." : "Couldn't add it.");
            agStatus.style.color = res.ok ? "var(--color-green-700,#15803d)" : "var(--color-red-700,#b91c1c)";
          } catch (e) {
            agStatus.textContent = String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
            agStatus.style.color = "var(--color-red-700,#b91c1c)";
          } finally {
            agBtn.disabled = false;
          }
        }, true);
        kids.push(h("div", { class: "stCard" },
          h("div", { class: "stTitle", text: "Add Kula to Claude" }),
          note("In Claude, open Settings, Connectors, Add custom connector, and paste this address. When it asks you to sign in, type the passphrase you chose."),
          h("code", { style: "user-select:all;word-break:break-all", text: addr }), h("div", { class: "stControls" }, copy(addr, "Copy address"))));
        kids.push(h("div", { class: "stCard" },
          h("div", { class: "stTitle", text: "Add Kula to Antigravity (online)" }),
          note("Writes kula-online into ~/.gemini/config/mcp_config.json (keeps your other servers, including local Kula). Then open Antigravity → Customizations → MCP Servers, click Authenticate on kula-online, and enter your Kula passphrase."),
          note("After updating Kula, click Update… on Overview once so your online copy advertises OAuth discovery metadata for Antigravity."),
          h("pre", { style: "user-select:all;white-space:pre-wrap;word-break:break-all;font-size:12px;margin:6px 0", text: agJson }),
          h("div", { class: "stControls" }, cv.registerAntigravity ? agBtn : null, copy(agJson, "Copy config")),
          agStatus));
        kids.push(row("Recovery key", "Needed to open your online copy on a new computer or phone.", button("Show…", async () => { try { recovery = await cv.recovery(); render(); } catch (e) { deps.status(String(e?.message || e)); } })));
      }
      box.replaceChildren(...kids);
    }

    render();
    return [h("div", {}, box)];
  }

  /** Phone & devices: the one pairing button, what is set up, and the Syncthing entry. */
  function phoneRows(fileRows) {
    const dot = (state) => h("span", { style: `display:inline-block;width:.6rem;height:.6rem;border-radius:50%;margin-right:.4rem;background:${state === "ok" ? "var(--color-green-600,#16a34a)" : state === "warn" ? "var(--color-amber-600,#d97706)" : "var(--color-slate-300,#cbd5e1)"}` });
    const line = (label) => {
      const text = h("span", { class: "stSub", text: "Checking…" });
      const el = h("div", { class: "stSub", style: "display:flex;align-items:center" }, dot("off"), h("strong", { text: `${label}: ` }), text);
      return { el, set(state, t) { el.firstChild.replaceWith(dot(state)); text.textContent = t; } };
    };
    const files = line("Files");
    const online = line("Online copy");
    const live = line("Live editing");
    const cv = api?.cloudVault;
    void (async () => {
      try {
        if (isMacDesktop()) {
          files.set("off", "Not on Mac. Online copy carries your notes between devices");
          throw new Error("mac");
        }
        const st = await api?.syncEngineStatus?.();
        if (st?.running) files.set("ok", "Syncthing is running");
        else files.set("warn", "Off. Open Files below to turn it on");
      } catch (e) { if (e?.message !== "mac") files.set("off", "Not available here"); }
      try {
        const st = await cv?.status?.();
        if (st?.configured) online.set(st.enabled ? "ok" : "warn", st.enabled ? "On" : "Paused");
        else online.set("off", "Not set up (Online copy tab)");
      } catch { online.set("off", "Not available here"); }
      try {
        const sk = await api?.syncKitSettingsGet?.();
        if (sk?.relayUrl || sk?.defaultRelayUrl) live.set("ok", "Ready");
        else live.set("off", "Needs Cloudflare (Online copy tab sets it up)");
      } catch { live.set("off", "Not available here"); }
    })();
    const left = h("div", { class: "stSub", text: "" });
    const pair = row(
      "Pair a device",
      "One code sets up whatever is ready: files, online copy, live editing. Only between your devices.",
      button("Show QR code…", async () => {
        left.textContent = "";
        try {
          const name = String((await api?.syncKitSettingsGet?.())?.displayName || "").trim() || "Laptop";
          const { payload, left: skipped } = await buildPhonePairing(cv, api, name);
          if (skipped.length) left.textContent = `Not in this code yet: ${skipped.join(", ")}.`;
          showCloudPairingModal(payload, (text) =>
            navigator.clipboard.writeText(text).then(
              () => deps.status("Copied."),
              () => deps.status("Couldn't copy. Select it and press Ctrl+C."),
            ));
        } catch (e) {
          deps.status(String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
        }
      }, true),
    );
    const devicesBox = h("div", { class: "stRow", style: "flex-direction:column;align-items:flex-start;gap:.35rem" },
      h("div", { class: "stTitle", text: "Your devices" }),
      h("div", { class: "stSub", text: "Checking…" }),
    );
    const conflictsBox = h("div", { class: "stRow", style: "display:none;flex-direction:column;align-items:flex-start;gap:.25rem" });
    void (async () => {
      try {
        const list = (await api?.devicesList?.()) || [];
        const items = list.length
          ? list.map((d) => {
            const state = d.connected ? "ok" : "off";
            const label = d.self ? `${d.name} (this device)` : d.name;
            const meta = [d.app, d.kind, d.connected ? "connected" : "offline"].filter(Boolean).join(" · ");
            return h("div", { class: "stSub", style: "display:flex;align-items:center" }, dot(state), h("strong", { text: `${label}: ` }), h("span", { text: meta }));
          })
          : [h("div", { class: "stSub", text: "No devices announced yet. Turn on sync or pair a device." })];
        devicesBox.replaceChildren(h("div", { class: "stTitle", text: "Your devices" }), ...items);
      } catch {
        devicesBox.replaceChildren(h("div", { class: "stTitle", text: "Your devices" }), h("div", { class: "stSub", text: "Not available here." }));
      }
      try {
        const conflicts = (await api?.conflictsList?.()) || [];
        if (conflicts.length) {
          conflictsBox.style.display = "flex";
          conflictsBox.replaceChildren(
            h("div", { class: "stTitle", text: `Sync conflicts (${conflicts.length})` }),
            ...conflicts.slice(0, 8).map((c) => h("div", { class: "stSub", text: `${c.originalRel}${c.deviceHint ? ` (from ${c.deviceHint})` : ""}` })),
          );
        }
      } catch {}
    })();
    return [pair, h("div", { class: "stRow", style: "flex-direction:column;align-items:flex-start;gap:.25rem" }, files.el, online.el, live.el, left), devicesBox, conflictsBox, ...fileRows];
  }

  function ensureHistoryPanel() {
    if (historyPanel || !deps.journal?.api) return historyPanel;
    historyPanel = createHistoryPanel({
      api: deps.journal.api,
      getOpenPath: deps.journal.getOpenPath || (() => ""),
      onOpenPath: deps.journal.onOpenPath || (() => {}),
    });
    return historyPanel;
  }

  /** @param {{ group?: string }} [opts] */
  function open(opts = {}) {
    if (opts.group) lastGroup = opts.group;
    if (layer) {
      paint?.();
      return;
    }
    const count = readBrokenLinksCount();
    const countEl = h("div", { class: "stSub", text: linksText(count) });
    const badge = h("span", { class: `stBadge${count && !count.broken ? " isZero" : ""}`, text: count ? String(count.broken) : "–" });
    const desktop = Boolean(api?.vaultBrokenLinks);
    const hotkeyCount = deps.hotkeys?.count?.() ?? 0;
    const autoFix = h("input", {
      type: "checkbox",
      checked: deps.autoFix.get(),
      onchange: (e) => {
        deps.autoFix.set(e.target.checked);
        deps.status(e.target.checked ? "Spelling auto-fix is on." : "Spelling auto-fix is off.");
      },
    });

    const aiAccess = connectionById("ai-access");
    const otherConnections = (deps.connections?.() || []).filter((c) => c.id !== "device-sync" && c.id !== "ai-access" && c.id !== "nook");

    const sharing = sharingAndSyncRows();
    if (otherConnections.length) {
      for (const c of otherConnections) {
        sharing.advanced.push(row(c.label.replace(/…$/, ""), CONNECTION_HINTS[c.id] || "", button("Open…", go(c.onClick))));
      }
    }
    const nookConn = connectionById("nook");
    if (nookConn) {
      const nookRow = row("Nook (e-reader)", "Plug in your Nook and Kula copies new and edited notes. Shows what it did.", button("Open…", go(nookConn.onClick), true));
      const nookSub = nookRow.querySelector(".stSub");
      void api?.nookSyncLog?.().then((log) => {
        const last = log?.[0];
        if (last?.text && nookSub) nookSub.textContent = `Last plug-in ${new Date(last.at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}: ${last.text.replace(/^Nook: /, "")}`;
      }).catch(() => {});
      sharing.files.push(nookRow);
    }
    const hasPhone = Boolean(api?.syncEngineStatus || api?.cloudVault || api?.syncKitSettingsGet);
    const cloudSection = cloudRows();
    const engineText = deps.aiEngineText?.() || "";
    const comfortText = deps.comfortSummary?.() || "Font, size, spacing and page colour for notes.";
    const studyRows = deps.ambient
      ? buildAmbientOptionsRows({
          get: deps.ambient.get,
          set: deps.ambient.set,
          addQuestion: () => {
            close();
            deps.ambient.addQuestion();
          },
          summary: deps.ambient.summary,
          clearHistory: deps.ambient.clearHistory,
          reducedMotion: deps.ambient.reducedMotion,
        })
      : deps.openAmbientOptions
        ? [row("Background motion", "Calm shapes and now and then a term from your notes, drifting over what you read. Off until you turn it on.", button("Options…", go(deps.openAmbientOptions)))]
        : [];

    const sections = [
      ["Appearance", [
        deps.appearance
          ? row(
              "Look",
              "Paper & Ink is warm paper, near-black ink and one red-orange accent. Classic is the look Kula has had until now.",
              appearanceSelect("look", LOOKS, LOOK_LABELS, "Look"),
            )
          : null,
        deps.appearance
          ? row(
              "Colours",
              "Light, dark, or follow this device.",
              appearanceSelect("mode", MODES, MODE_LABELS, "Colours"),
            )
          : null,
        row("Reading comfort", comfortText, deps.openComfort ? button("Open", go(deps.openComfort)) : null),
      ].filter(Boolean)],
      ["Writing", [
        row("Fix spelling automatically", "Confident fixes only, in text you're editing; words from your lecture PDFs and notes count as correct. Undo with Ctrl+Z or the chip.", h("label", { class: "stSwitch" }, autoFix, h("span", { text: "On" }))),
      ]],
      ["Keyboard", [
        row("Keyboard shortcuts", `${hotkeyCount} custom hotkey${hotkeyCount === 1 ? "" : "s"}. Tip: right-click any button to give it one.`, deps.hotkeys ? button("Open", go(deps.hotkeys.openSettings)) : null),
      ]],
      ["Capture", [
        (() => {
          const mins = h("input", { type: "number", class: "stInput", min: "0", max: "60", step: "0.5", value: String(Math.round((getVoiceLimitSec() / 60) * 10) / 10), "aria-label": "Minutes before a spoken capture moves to the Recorder", style: "width:6rem" });
          mins.addEventListener("change", () => { setVoiceLimitSec(Number(mins.value) * 60); deps.status(Number(mins.value) > 0 ? `Spoken captures move to the Recorder after ${mins.value} min.` : "Spoken captures never move to the Recorder."); });
          return row("Long voice notes move to the Recorder", "When a spoken capture runs past this many minutes, Kula stops it, puts what you said into Capture, and starts the Recorder. 0 means never. Change the keys for Capture, Capture by voice, the Recorder and To-do in Keyboard.", mins);
        })(),
      ]],
      studyRows.length ? ["Study", studyRows] : null,
      ["Links", [
        h(
          "div",
          { class: "stRow" },
          h("div", { class: "stText" }, h("div", { class: "stTitle" }, "Broken links ", badge), countEl),
          h(
            "div",
            { class: "stControls" },
            desktop ? button("Check now", () => void checkLinks(countEl, badge)) : null,
            desktop ? button("Open report", go(deps.openBrokenLinks), true) : h("span", { class: "stSub", text: "Desktop app only" }),
          ),
        ),
        h("div", { class: "stSub stNote", text: "Renaming or moving a note in Kula, or outside it (Obsidian, File Explorer, sync), offers to update the links that used its old name or place." }),
      ]],
      deps.keepImport
        ? ["Notes", [row("Bring in notes from Google Keep", "Read a Google Takeout export of Keep and turn each note into a card. It tries 10 notes first and the whole import is one Undo.", button("Bring in notes…", go(deps.keepImport)))]]
        : null,
      deps.setDefaultPdfApp
        ? ["System", [row("Default PDF app", "Open PDFs from File Explorer and Canvas in Kula (Windows asks you to confirm).", button("Set up…", () => void deps.setDefaultPdfApp()))]]
        : null,
      ["AI", [
        row(
          "AI engine",
          engineText ? `Using: ${engineText} (Ollama, built-in model, Online AI, Gemini, OpenAI, Claude)` : "Which AI answers questions and makes study material (Ollama, built-in model, Online AI, Gemini, OpenAI, Claude).",
          button("Open", () => { search.value = ""; lastGroup = "AI"; lastAiTab = "AI engine"; paint(); }),
        ),
        (deps.aiAccess?.() || aiAccess || deps.openAiAccess)
          ? row(
              "AI Access (connect Claude, ChatGPT…)",
              CONNECTION_HINTS["ai-access"],
              button("Open", () => { search.value = ""; lastGroup = "AI"; lastAiTab = "AI Access"; paint(); }),
            )
          : null,
      ].filter(Boolean)],
      hasPhone ? ["Phone & devices", phoneRows(sharing.files)] : null,
      cloudSection.length ? ["Online copy", cloudSection] : null,
      sharing.live.length ? ["Live & sharing", sharing.live] : null,
      sharing.advanced.length ? ["Advanced sync", sharing.advanced] : null,
      deps.journal?.api ? ["History", []] : null,
    ].filter(Boolean);

    // Left menu groups the sections; the right side shows one group at a time. Typing in the search box
    // searches every setting instead.
    const GROUPS = [
      ["General", ["Appearance", "Writing", "Keyboard", "Capture", "Study"]],
      ["Vault", ["Links", "Notes", "System"]],
      ["AI", ["AI"]],
      ["History", ["History"]],
      ["Sync & devices", ["Phone & devices", "Online copy", "Live & sharing", "Advanced sync"]],
    ];
    const byTitle = new Map(sections);
    const groups = GROUPS.map(([name, titles]) => [name, titles.filter((t) => byTitle.has(t))]).filter(([, t]) => t.length);
    if (!groups.some(([n]) => n === lastGroup)) lastGroup = groups[0][0];
    const content = h("div", { class: "stContent" });
    const nav = h("nav", { class: "stNav", "aria-label": "Settings sections" });
    const search = h("input", { type: "search", class: "hkSearch", placeholder: "Search settings", "aria-label": "Search settings", oninput: () => paint() });
    if (!document.getElementById("stAiEmbedStyle")) {
      document.head.append(h("style", {
        id: "stAiEmbedStyle",
        text: `.stEmbeddedAi{border:0!important;padding:0!important;margin:0!important;background:transparent!important}.stEmbeddedAi>summary{display:none}.stAiHost,.stAiAccessHost{padding-top:4px}.stAiAccessIntro{margin-bottom:8px}`,
      }));
    }
    paint = function paint() {
      unmountAi();
      const q = search.value.trim().toLowerCase();
      nav.replaceChildren(...groups.map(([name]) => h("button", { type: "button", class: `stNavItem${!q && name === lastGroup ? " on" : ""}`, text: name, onclick: () => { search.value = ""; lastGroup = name; paint(); } })));
      if (q) {
        const hits = [];
        for (const [title, rows] of sections) {
          if (title === "History") continue;
          const m = rows.filter((r) => r.textContent.toLowerCase().includes(q) || title.toLowerCase().includes(q));
          if (m.length) hits.push(h("div", { class: "hkSection", text: title }), ...m);
        }
        if (deps.journal?.api && /histor|change|approv|undo|journal/.test(q)) {
          hits.push(
            h("div", { class: "hkSection", text: "History" }),
            row("History & changes", "See what changed and undo AI edits.", button("Open", () => { search.value = ""; lastGroup = "History"; paint(); }, true)),
          );
        }
        content.replaceChildren(...(hits.length ? hits : [h("div", { class: "stSub", text: "No settings match that." })]));
        return;
      }
      const [, titles] = groups.find(([n]) => n === lastGroup) || groups[0];
      if (lastGroup === "AI") {
        const engineCtrl = deps.aiEngine?.();
        const accessCtrl = deps.aiAccess?.();
        const aiTabs = [
          engineCtrl?.mountSettings ? "AI engine" : null,
          accessCtrl?.mount ? "AI Access" : null,
        ].filter(Boolean);
        if (aiTabs.length) {
          if (!aiTabs.includes(lastAiTab)) lastAiTab = aiTabs[0];
          const tabs = aiTabs.length > 1
            ? h("div", { class: "stTabs", role: "tablist" }, ...aiTabs.map((t) =>
              h("button", { type: "button", role: "tab", class: `stTab${t === lastAiTab ? " on" : ""}`, "aria-selected": t === lastAiTab ? "true" : "false", text: t, onclick: () => { lastAiTab = t; paint(); } })))
            : null;
          if (lastAiTab === "AI engine" && engineCtrl?.mountSettings) {
            const host = h("div", { class: "stAiHost" });
            content.replaceChildren(...[tabs, host].filter(Boolean));
            engineCtrl.mountSettings(host, {
              onRerunSetup: () => {
                close();
                deps.openAiSetup?.();
              },
            });
            aiMounted = "engine";
            return;
          }
          if (lastAiTab === "AI Access" && accessCtrl?.mount) {
            const host = h("div", { class: "stAiAccessHost" });
            content.replaceChildren(...[tabs, host].filter(Boolean));
            accessCtrl.mount(host);
            aiMounted = "access";
            return;
          }
        }
      }
      if (lastGroup === "History") {
        const panel = ensureHistoryPanel();
        if (!panel) {
          content.replaceChildren(h("div", { class: "stSub", text: "History is available in the desktop app." }));
          return;
        }
        content.replaceChildren(panel.el);
        void panel.refresh?.();
        return;
      }
      if (lastGroup === "Sync & devices") {
        if (!titles.includes(lastSyncTab)) lastSyncTab = titles[0];
        const tabs = h("div", { class: "stTabs", role: "tablist" }, ...titles.map((t) =>
          h("button", { type: "button", role: "tab", class: `stTab${t === lastSyncTab ? " on" : ""}`, "aria-selected": t === lastSyncTab ? "true" : "false", text: t, onclick: () => { lastSyncTab = t; paint(); } })));
        content.replaceChildren(tabs, ...(byTitle.get(lastSyncTab) || []));
        return;
      }
      content.replaceChildren(...titles.flatMap((t) => [titles.length > 1 ? h("div", { class: "hkSection", text: t }) : null, ...(byTitle.get(t) || [])].filter(Boolean)));
    };
    paint();
    const panel = h(
      "div",
      { class: "hkDialog hkSettings stShell", role: "dialog", "aria-modal": "true", "aria-label": "Settings" },
      h("div", { class: "hkHead" }, h("div", { class: "hkTitle", text: "Settings" }), button("Done", close)),
      search,
      h("div", { class: "stBody" }, nav, content),
    );
    layer = h("div", { class: "hkLayer", onmousedown: (e) => e.target === layer && close() }, panel);
    document.body.append(layer);
    document.addEventListener("keydown", onEsc, true);
    if (desktop && (!count || Date.now() - count.at > STALE_MS)) void checkLinks(countEl, badge);
  }

  return { open, close, isOpen: () => Boolean(layer) };
}
