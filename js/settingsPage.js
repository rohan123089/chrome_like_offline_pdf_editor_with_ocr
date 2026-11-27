/**
 * Settings: one place for Kula's settings, which otherwise live in menus and panels. Shows the
 * broken-link count (checked in the background when stale), the spelling auto-fix switch,
 * custom hotkeys, and opens comfort, AI, AI Access and account panels.
 */

const COUNT_KEY = "chromeLikePdf.brokenLinks.count.v1";

/** One line for each known Connections entry; unknown ones just show their label. */
const CONNECTION_HINTS = {
  "device-sync": "Pair a tablet or another computer and keep folders in sync (Syncthing).",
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
  // Opening another panel closes Settings first, so the two don't stack.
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

  function syncKitRelayRows() {
    const urlInput = h("input", {
      type: "url",
      class: "stInput",
      placeholder: "https://… (Cloudflare, Fly, home server, …)",
      style: "min-width:16rem;max-width:24rem",
    });
    const tokenInput = h("input", {
      type: "password",
      class: "stInput",
      placeholder: "Relay bearer token (optional)",
      style: "min-width:10rem;max-width:14rem",
    });
    const cfTokenInput = h("input", {
      type: "password",
      class: "stInput",
      placeholder: "Cloudflare API token",
      style: "min-width:16rem;max-width:24rem",
    });
    const progress = h("div", { class: "stSub", text: "" });
    const hint = h("div", { class: "stSub", text: "Loading…" });
    let unsubProgress = null;

    void api.syncKitSettingsGet().then((s) => {
      if (!layer) return;
      urlInput.value = s?.relayUrl || "";
      tokenInput.value = s?.relayToken || "";
      const where = s?.relayUrl
        ? `Using cloud: ${s.relayUrl}`
        : s?.defaultRelayUrl
          ? `Bundled default: ${s.defaultRelayUrl}`
          : "Using LAN on this PC until you set up a cloud relay.";
      hint.textContent = `${where} Classmates off your Wi‑Fi need a cloud URL.`;
    });

    const save = async () => {
      try {
        await api.syncKitSettingsSet({
          relayUrl: urlInput.value.trim(),
          relayToken: tokenInput.value.trim(),
        });
        deps.status("Sync Kit relay saved. New shares use this URL.");
        hint.textContent = urlInput.value.trim()
          ? `Using cloud: ${urlInput.value.trim()}`
          : "Using LAN on this PC until you set up a cloud relay.";
      } catch (err) {
        deps.status(String(err?.message || err));
      }
    };

    const deployCf = async () => {
      const apiToken = cfTokenInput.value.trim();
      if (!apiToken) {
        deps.status("Paste a Cloudflare API token (Workers Edit) first.");
        return;
      }
      const can = await api.syncKitCanDeployCloudflare?.();
      if (!can) {
        deps.status("Cloudflare relay files aren't in this install.");
        return;
      }
      progress.textContent = "Starting deploy…";
      unsubProgress?.();
      unsubProgress = api.onSyncKitDeployProgress?.((line) => {
        progress.textContent = String(line || "").slice(0, 160);
      });
      try {
        const res = await api.syncKitDeployCloudflare({ apiToken });
        urlInput.value = res.relayUrl || "";
        tokenInput.value = res.relayToken || "";
        hint.textContent = `Using cloud: ${res.relayUrl}`;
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

    return [
      h(
        "div",
        { class: "stRow", style: "flex-wrap:wrap;align-items:flex-start" },
        h(
          "div",
          { class: "stText" },
          h("div", { class: "stTitle", text: "Set up Cloudflare (recommended)" }),
          h(
            "div",
            { class: "stSub", text: "Free Cloudflare account → My Profile → API Tokens → Create Token → template “Edit Cloudflare Workers”. Paste the token; Kula deploys the relay and saves the URL." },
          ),
          progress,
        ),
        h(
          "div",
          { class: "stControls", style: "flex-wrap:wrap;gap:0.4rem" },
          cfTokenInput,
          button("Deploy cloud relay", () => void deployCf(), true),
        ),
      ),
      h(
        "div",
        { class: "stRow", style: "flex-wrap:wrap;align-items:flex-start" },
        h(
          "div",
          { class: "stText" },
          h("div", { class: "stTitle", text: "Or paste any cloud relay URL" }),
          hint,
        ),
        h(
          "div",
          { class: "stControls", style: "flex-wrap:wrap;gap:0.4rem" },
          urlInput,
          tokenInput,
          button("Save", () => void save(), true),
          button("Clear (use LAN)", () => {
            urlInput.value = "";
            tokenInput.value = "";
            void save();
          }),
        ),
      ),
    ];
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
      ["AI", [row("AI engine", "Which AI answers questions and makes study material.", deps.openAiSettings ? button("Open", go(deps.openAiSettings)) : null)]],
      ["Connections", [
        row("Account & Drive sync", "Sign-in and Google Drive. (Drive sync is being redesigned along with workspaces and sharing.)", deps.openAccount ? button("Open", go(deps.openAccount)) : null),
        // Everything Home's Connections menu offers (device sync, AI Access, …) registers itself there.
        ...(deps.connections?.() || []).map((c) => row(c.label.replace(/…$/, ""), CONNECTION_HINTS[c.id] || "", button("Open", go(c.onClick)))),
      ]],
      api?.syncKitSettingsGet
        ? ["Sync Kit", syncKitRelayRows()]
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
    // A stale or missing count is refreshed in the background.
    if (desktop && (!count || Date.now() - count.at > STALE_MS)) void checkLinks(countEl, badge);
  }

  return { open, close, isOpen: () => Boolean(layer) };
}
