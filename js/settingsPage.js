/**
 * Settings: one place for Kula's settings. Sharing / cloud relay / device sync live together
 * under Sharing & sync; AI Access sits with AI; system defaults stay separate.
 */

const COUNT_KEY = "chromeLikePdf.brokenLinks.count.v1";

const CONNECTION_HINTS = {
  "device-sync": "Pair a tablet or another of your computers (Syncthing). Not for classmates.",
  "ai-access": "Let Claude, Cursor or ChatGPT read and edit your notes and PDFs, and choose which folders they see.",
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
 *   openAccount?: () => void,
 *   dark?: { get: () => boolean, toggle: () => void } | null,
 *   connections?: () => { id: string, label: string, onClick: () => void }[],
 *   setDefaultPdfApp?: (() => void) | null,
 * }} deps
 */
export function createSettingsPage(deps) {
  const api = globalThis.electronAPI;
  let layer = null;
  let checking = null;

  function close() {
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

  /** One Sharing & sync block: name, cloud/LAN relay, your devices, Drive. */
  function sharingAndSyncRows() {
    const rows = [];
    const hasSyncKit = Boolean(api?.syncKitSettingsGet);

    if (hasSyncKit) {
      const nameInput = h("input", {
        type: "text",
        class: "stInput",
        placeholder: "Name on shared notes and ink",
        maxlength: "80",
        style: "min-width:12rem;max-width:18rem",
      });
      const statusEl = h("div", { class: "stSub", text: "Loading…" });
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
      const customPanel = h(
        "div",
        { class: "stRelayPanel", hidden: true },
        urlInput,
        bearerInput,
      );
      const lanPanel = h(
        "div",
        { class: "stRelayPanel stSub", hidden: true, text: "Share… uses this PC on the same Wi‑Fi. Classmates off campus need Cloudflare or another cloud URL." },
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
        if (url) {
          statusEl.textContent = `Active cloud relay: ${url}`;
          if (!modeCloud.checked && !modeCustom.checked) setMode("custom");
        } else if (s?.defaultRelayUrl) {
          statusEl.textContent = `Bundled default: ${s.defaultRelayUrl} (override below if you want)`;
        } else {
          statusEl.textContent = "Active: LAN on this PC (fine for same Wi‑Fi only).";
          if (!modeCloud.checked && !modeCustom.checked) setMode("lan");
        }
      }

      void api.syncKitSettingsGet().then((s) => {
        if (!layer) return;
        nameInput.value = s?.displayName || "";
        urlInput.value = s?.relayUrl || "";
        bearerInput.value = s?.relayToken || "";
        if (s?.relayUrl) setMode("custom");
        else setMode("lan");
        refreshStatus(s);
      });

      modeCloud.onchange = () => setMode("cloudflare");
      modeCustom.onchange = () => setMode("custom");
      modeLan.onchange = () => setMode("lan");

      const saveName = async () => {
        try {
          await api.syncKitSettingsSet({ displayName: nameInput.value.trim() });
          deps.status("Share name saved.");
        } catch (err) {
          deps.status(String(err?.message || err));
        }
      };

      const applyMode = async () => {
        try {
          if (modeLan.checked) {
            await api.syncKitSettingsSet({ relayUrl: "", relayToken: "" });
            urlInput.value = "";
            bearerInput.value = "";
            refreshStatus({ relayUrl: "" });
            deps.status("Shares will use LAN on this PC.");
            return;
          }
          if (modeCustom.checked) {
            const relayUrl = urlInput.value.trim();
            if (!relayUrl) {
              deps.status("Paste a relay URL, or pick LAN / Cloudflare.");
              return;
            }
            await api.syncKitSettingsSet({
              relayUrl,
              relayToken: bearerInput.value.trim(),
            });
            refreshStatus({ relayUrl });
            deps.status("Cloud relay saved. New Share… invites use it.");
            return;
          }
          // cloudflare mode → deploy button
          deps.status("Paste a Cloudflare API token, then Deploy.");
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
          progress.textContent = "Deployed. New Share… invites use this relay.";
          deps.status(`Cloudflare relay live at ${res.relayUrl}`);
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
          if (res?.ok) deps.status(`Relay OK${res.local ? " (LAN)" : ""}: ${res.relayUrl || ""}`);
          else deps.status(res?.error || "Relay not reachable.");
        } catch (err) {
          deps.status(String(err?.message || err));
        }
      };

      rows.push(
        row(
          "Name on shared docs",
          "Shown as the author on live notes and ink when classmates co-edit.",
          nameInput,
          button("Save", () => void saveName()),
        ),
        h(
          "div",
          { class: "stRow", style: "flex-direction:column;align-items:stretch;gap:8px" },
          h(
            "div",
            { class: "stText" },
            h("div", { class: "stTitle", text: "How Share… reaches people" }),
            statusEl,
            h(
              "div",
              { class: "stSub", text: "Cloudflare is the easy off-campus path. Any host that speaks Sync Kit works the same — paste its HTTPS URL. LAN is only same Wi‑Fi." },
            ),
          ),
          h(
            "div",
            { class: "stRelayModes", style: "display:flex;flex-wrap:wrap;gap:12px 16px" },
            h("label", { class: "stSub", style: "display:flex;gap:6px;align-items:center;cursor:pointer" }, modeCloud, h("span", { text: "Cloudflare" })),
            h("label", { class: "stSub", style: "display:flex;gap:6px;align-items:center;cursor:pointer" }, modeCustom, h("span", { text: "Other cloud URL" })),
            h("label", { class: "stSub", style: "display:flex;gap:6px;align-items:center;cursor:pointer" }, modeLan, h("span", { text: "LAN only" })),
          ),
          cloudPanel,
          customPanel,
          lanPanel,
          progress,
          h(
            "div",
            { class: "stControls", style: "justify-content:flex-start;flex-wrap:wrap;gap:0.4rem" },
            button("Deploy Cloudflare", () => void deployCf(), true),
            button("Save choice", () => void applyMode()),
            button("Test relay", () => void probe()),
          ),
          h(
            "div",
            { class: "stSub", text: "Cloudflare token: dash.cloudflare.com → My Profile → API Tokens → Create Token → “Edit Cloudflare Workers”." },
          ),
        ),
      );
    }

    const deviceSync = connectionById("device-sync");
    if (deviceSync) {
      rows.push(
        row(
          "Your devices (tablet / second PC)",
          CONNECTION_HINTS["device-sync"],
          button("Open…", go(deviceSync.onClick)),
        ),
      );
    }

    if (deps.openAccount) {
      rows.push(
        row(
          "Account & Google Drive",
          "Sign-in and Drive. Situational Share option only — live co-edit uses Sync Kit above, not Drive.",
          button("Open…", go(deps.openAccount)),
        ),
      );
    }

    return rows;
  }

  function open() {
    if (layer) return;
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
    const otherConnections = (deps.connections?.() || []).filter((c) => c.id !== "device-sync" && c.id !== "ai-access");

    const sharingRows = sharingAndSyncRows();
    const sections = [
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
        row("Renames and moves", "Renaming or moving a note in Kula, or outside it (Obsidian, File Explorer, sync), offers to update the links that used its old name or place."),
      ]],
      ["Writing", [
        row("Fix spelling automatically", "Confident fixes only, in text you're editing; words from your lecture PDFs and notes count as correct. Undo with Ctrl+Z or the chip.", h("label", { class: "stSwitch" }, autoFix, h("span", { text: "On" }))),
      ]],
      ["Keyboard", [
        row("Keyboard shortcuts", `${hotkeyCount} custom hotkey${hotkeyCount === 1 ? "" : "s"}. Tip: right-click any button to give it one.`, deps.hotkeys ? button("Open", go(deps.hotkeys.openSettings)) : null),
      ]],
      ["Appearance", [
        deps.dark
          ? row(
              "Dark mode",
              "The whole app in dark colours.",
              h("label", { class: "stSwitch" }, h("input", { type: "checkbox", checked: deps.dark.get(), onchange: () => deps.dark.toggle() }), h("span", { text: "On" })),
            )
          : null,
        row("Reading comfort", "Font, size, spacing and page colour for notes.", deps.openComfort ? button("Open", go(deps.openComfort)) : null),
      ].filter(Boolean)],
      ["AI", [
        row("AI engine", "Which AI answers questions and makes study material.", deps.openAiSettings ? button("Open", go(deps.openAiSettings)) : null),
        aiAccess
          ? row(aiAccess.label.replace(/…$/, ""), CONNECTION_HINTS["ai-access"], button("Open…", go(aiAccess.onClick)))
          : deps.openAiAccess
            ? row("AI Access", CONNECTION_HINTS["ai-access"], button("Open…", go(deps.openAiAccess)))
            : null,
      ].filter(Boolean)],
      sharingRows.length
        ? ["Sharing & sync", sharingRows]
        : null,
      otherConnections.length
        ? ["More connections", otherConnections.map((c) => row(c.label.replace(/…$/, ""), CONNECTION_HINTS[c.id] || "", button("Open…", go(c.onClick))))]
        : null,
      deps.setDefaultPdfApp
        ? ["System", [row("Default PDF app", "Open PDFs from File Explorer and Canvas in Kula (Windows asks you to confirm).", button("Set up…", go(deps.setDefaultPdfApp)))]]
        : null,
    ].filter(Boolean);

    const panel = h(
      "div",
      { class: "hkDialog hkSettings stPage", role: "dialog", "aria-modal": "true", "aria-label": "Settings" },
      h("div", { class: "hkHead" }, h("div", { class: "hkTitle", text: "Settings" }), button("Done", close)),
      h("div", { class: "hkList" }, ...sections.flatMap(([title, rows]) => [h("div", { class: "hkSection", text: title }), ...rows])),
    );
    layer = h("div", { class: "hkLayer", onmousedown: (e) => e.target === layer && close() }, panel);
    document.body.append(layer);
    document.addEventListener("keydown", onEsc, true);
    if (desktop && (!count || Date.now() - count.at > STALE_MS)) void checkLinks(countEl, badge);
  }

  return { open, close, isOpen: () => Boolean(layer) };
}
