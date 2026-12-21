import { registerHomeConnection } from "../home/connections.js";
/**
 * Settings → AI Access: let AI apps (Claude, Cursor, Codex, ChatGPT…) use the editor.
 * - One connection per AI app, each with a Client ID + secret, permission switches, optional
 *   folder limits and an expiry. Secrets can be shown again, regenerated, or revoked.
 * - "Connect an AI" registers Claude Code, Codex, and Cursor from here. Copy-paste stays as a fallback.
 * - A toolbar dot shows when an AI has been active; its menu pauses all access.
 * - Note changes made by an AI show a toast with Undo (restores the backup).
 */

const PERMS = [
  ["read", "Read PDFs and notes"],
  ["write", "Write and edit notes"],
  ["annotate", "Annotate PDFs"],
  ["images", "Add images to notes"],
];

const APPS = [
  { id: "claude-desktop", name: "Claude Desktop", hint: "Adds Claude Code from here" },
  { id: "antigravity", name: "Antigravity", hint: "Writes its config from here" },
  { id: "cursor", name: "Cursor", hint: "Writes its config from here" },
  { id: "claude-code", name: "Claude Code", hint: "Adds it from here" },
  { id: "codex", name: "Codex", hint: "Adds it from here" },
  { id: "chatgpt", name: "ChatGPT", hint: "Through OpenAI's tunnel" },
  { id: "other", name: "Something else", hint: "URL and key" },
];

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "checked") el.checked = Boolean(v);
    else if (k === "value") el.value = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

function ago(ms) {
  if (!ms) return "never";
  const min = Math.round((Date.now() - ms) / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const hours = Math.round(min / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
}

function expiryText(c) {
  if (!c.expiresAt) return "Never expires";
  if (c.expired) return "Expired";
  const days = Math.ceil((c.expiresAt - Date.now()) / 86400000);
  return `Expires in ${days} day${days === 1 ? "" : "s"}`;
}

export function initAiAccess({ status = () => {}, showUndoToast = () => {}, openAiSidebar = null } = {}) {
  const api = window.electronAPI;
  if (!api?.mcpSettings) return null;

  let modal = null;
  let modalCard = null;
  let modalFooter = null;
  let embeddedHost = null;
  let body = null;
  let data = null;
  let error = "";
  const revealed = new Map();
  const tests = new Map();
  const openLogs = new Set();
  const skipOpen = new Set();
  let reach = null;
  let wizard = null;
  let wizardOpen = false;
  let dot = null;
  let dotMenu = null;

  function isShown() {
    return Boolean(embeddedHost) || Boolean(modal && modal.style.display === "flex");
  }

  async function load() {
    const shown = isShown();
    try {
      data = await api.mcpSettings();
      if (shown && api.mcpReach) reach = await api.mcpReach();
      error = "";
    } catch (e) {
      error = e?.message || String(e);
    }
    syncDot();
    if (shown) render();
  }

  async function act(fn) {
    try {
      error = "";
      await fn();
    } catch (e) {
      error = String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
    }
    await load();
  }

  async function copy(text, what = "Copied") {
    await api.mcpCopy(text);
    status(`${what} to the clipboard.`);
  }

  // ---------- toolbar dot ----------

  function syncDot() {
    if (!dot || !data) return;
    dot.hidden = !data.enabled;
    const active = data.active || [];
    dot.classList.toggle("paused", Boolean(data.paused));
    dot.classList.toggle("active", !data.paused && active.length > 0);
    dot.title = data.paused
      ? "AI access is paused"
      : active.length
        ? `AI active in the last few minutes: ${active.map((a) => a.clientName || a.name).join(", ")}`
        : "AI Access is on";
  }

  function hideDotMenu() {
    if (!dotMenu) return;
    dotMenu.hidden = true;
    // Inline display:block (set on open) otherwise beats [hidden] and the menu sticks on screen.
    dotMenu.style.display = "";
  }

  function toggleDotMenu() {
    if (!dotMenu) {
      dotMenu = h("div", { class: "aiDotMenu appMenu", role: "menu", hidden: true });
      document.body.append(dotMenu);
      document.addEventListener("pointerdown", (e) => {
        if (!dotMenu.hidden && !dotMenu.contains(e.target) && e.target !== dot) hideDotMenu();
      });
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && dotMenu && !dotMenu.hidden) hideDotMenu();
      });
    }
    if (!dotMenu.hidden) {
      hideDotMenu();
      return;
    }
    const active = data?.active || [];
    dotMenu.replaceChildren(
      h("div", { class: "aiDotMenuHead" }, data?.paused ? "AI access is paused" : active.length ? "Recently active" : "No AI active right now"),
      ...active.map((a) => h("div", { class: "aiDotMenuItem mini" }, `${a.clientName || a.name} · ${ago(a.lastUsedAt)}`)),
      h(
        "button",
        {
          type: "button",
          class: "menu-row",
          role: "menuitem",
          onclick: () => {
            hideDotMenu();
            act(() => api.mcpSetSettings({ paused: !data?.paused }));
          },
        },
        data?.paused ? "Resume AI access" : "Pause all AI access",
      ),
      openAiSidebar
        ? h(
            "button",
            {
              type: "button",
              class: "menu-row",
              role: "menuitem",
              onclick: () => {
                hideDotMenu();
                openAiSidebar();
              },
            },
            "AI sidebar",
          )
        : null,
    );
    const r = dot.getBoundingClientRect();
    dotMenu.style.position = "fixed";
    dotMenu.style.top = `${r.bottom + 6}px`;
    dotMenu.style.left = `${Math.max(8, Math.min(r.left - 120, window.innerWidth - 260))}px`;
    dotMenu.style.display = "block";
    dotMenu.hidden = false;
  }

  // ---------- panel ----------

  function section(title, ...children) {
    return h("section", { class: "aiSection" }, h("h3", {}, title), ...children);
  }

  function renderMaster() {
    const d = data || {};
    const line = !d.enabled
      ? "Off. AI apps can't reach the editor."
      : d.running
        ? `On · ${d.url}${d.sessions ? ` · ${d.sessions} app${d.sessions === 1 ? "" : "s"} connected` : ""}`
        : `On, but not running${d.error ? `: ${d.error}` : ""}`;
    return section(
      "AI Access",
      h(
        "label",
        { class: "aiRow aiSwitch" },
        h("input", { type: "checkbox", checked: d.enabled, onchange: (e) => act(() => api.mcpSetSettings({ enabled: e.target.checked })) }),
        h("b", {}, "Let AI apps use Kula"),
      ),
      h("p", { class: "mini" }, line),
      d.enabled
        ? h(
            "label",
            { class: "aiRow aiSwitch" },
            h("input", { type: "checkbox", checked: d.paused, onchange: (e) => act(() => api.mcpSetSettings({ paused: e.target.checked })) }),
            "Pause all AI access (every request is refused until you resume)",
          )
        : null,
    );
  }

  function renderFolders() {
    const d = data || {};
    const pinned = d.homeRoots || [];
    const extra = d.extraRoots || [];
    return section(
      "Folders AI can use",
      h("p", { class: "mini" }, "Notes and PDFs inside these folders (and the Obsidian vaults around them). Each connection can be limited further."),
      pinned.length ? h("div", { class: "mini aiMuted" }, "Pinned on Home:") : null,
      ...pinned.map((p) => h("div", { class: "aiPath" }, p)),
      ...extra.map((p) =>
        h(
          "div",
          { class: "aiRow" },
          h("span", { class: "aiPath" }, p),
          h("button", { type: "button", onclick: () => act(() => api.mcpSetSettings({ extraRoots: extra.filter((x) => x !== p) })) }, "Remove"),
        ),
      ),
      !pinned.length && !extra.length ? h("p", { class: "aiWarn" }, "No folders yet: the AI can read the open PDF but no notes. Pin a folder on Home or add one here.") : null,
      h(
        "button",
        {
          type: "button",
          onclick: () =>
            act(async () => {
              const picked = await api.pickFolder();
              const dir = typeof picked === "string" ? picked : picked?.path;
              if (dir) await api.mcpSetSettings({ extraRoots: [...extra, dir] });
            }),
        },
        "Add folder…",
      ),
    );
  }

  const KIND_LABEL = { vault: "Obsidian vault", pinned: "Pinned on Home", added: "Added here" };
  const samePath = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
  const without = (list, p) => (list || []).filter((x) => !samePath(x, p));

  async function pickDir() {
    const picked = await api.pickFolder();
    return typeof picked === "string" ? picked : picked?.path || "";
  }

  /**
   * Top-level folders under each reachable root as checkboxes (ticked = the AI can reach it).
   * `isSkipped(path)` / `setSkipped(path, skip)` decide whose list changes; `lockedSkip` greys out
   * folders already skipped for every AI.
   */
  function folderChecklist({ isSkipped, setSkipped, lockedSkip = () => false }) {
    const roots = reach?.roots || [];
    if (!roots.length) return h("p", { class: "mini aiMuted" }, "No folders yet.");
    return h(
      "div",
      { class: "aiReach" },
      ...roots.map((r) =>
        h(
          "div",
          { class: "aiReachRoot" },
          h("div", { class: "aiRow" }, h("b", { class: "aiPath" }, r.path), h("span", { class: "mini aiMuted" }, KIND_LABEL[r.kind] || "")),
          r.inside?.length ? h("div", { class: "mini aiMuted" }, `Also inside it: ${r.inside.map((i) => i.path.slice(r.path.length + 1)).join(", ")}`) : null,
          r.folders.length
            ? h(
                "div",
                { class: "aiReachList" },
                ...r.folders.map((f) => {
                  const locked = lockedSkip(f.path);
                  return h(
                    "label",
                    { class: `aiCheck${locked ? " aiMuted" : ""}`, title: locked ? "Skipped for every AI (see above)" : f.path },
                    h("input", { type: "checkbox", checked: !locked && !isSkipped(f.path), disabled: locked, onchange: (e) => act(() => setSkipped(f.path, !e.target.checked)) }),
                    f.name,
                  );
                }),
              )
            : h("p", { class: "mini aiMuted" }, "No subfolders."),
        ),
      ),
    );
  }

  function renderReach() {
    const d = data || {};
    const skipped = d.excludedFolders || [];
    const setGlobal = (p, skip) => api.mcpSetSettings({ excludedFolders: skip ? [...without(skipped, p), p] : without(skipped, p) });
    const listed = new Set((reach?.roots || []).flatMap((r) => r.folders.map((f) => f.path.toLowerCase())));
    const others = skipped.filter((p) => !listed.has(p.toLowerCase()));
    return section(
      "What AIs can reach",
      h("p", { class: "mini" }, "Every connected AI can read and write inside these folders, including all their subfolders. Untick a folder to hide it from every AI. Nothing is hidden until you untick it."),
      folderChecklist({ isSkipped: (p) => skipped.some((x) => samePath(x, p)), setSkipped: setGlobal }),
      others.length
        ? h(
            "div",
            { class: "aiRow" },
            h("span", { class: "mini" }, "Also skipped:"),
            ...others.map((p) => h("span", { class: "aiChip" }, p, h("button", { type: "button", class: "aiChipX", title: "Stop skipping", onclick: () => act(() => setGlobal(p, false)) }, "×"))),
          )
        : null,
      h(
        "button",
        {
          type: "button",
          onclick: () =>
            act(async () => {
              const dir = await pickDir();
              if (dir) await setGlobal(dir, true);
            }),
        },
        "Skip a deeper folder…",
      ),
    );
  }

  /** Privacy zones: folder names online AI / MCP must not touch (see js/privacyZones.js). */
  function renderPrivacyZones() {
    const defaults = [
      { name: "Personal Documents", level: "ai-ok-local" },
      { name: "Records", level: "ai-ok-local" },
      { name: "Photos", level: "local-only" },
      { name: "Receipts", level: "local-only" },
    ];
    const zones = Array.isArray(data?.privacyZones) && data.privacyZones.length ? data.privacyZones : defaults;
    const levelLabel = (level) =>
      level === "local-only" ? "No AI" : level === "ai-ok-local" ? "Local AI only (MCP blocked)" : "Open";
    return section(
      "Privacy zones",
      h(
        "p",
        { class: "mini" },
        "Folder names (anywhere in the path) that online AI and MCP cannot read or write. Local-only also stays out of Ask evidence. Separate from “What AIs can reach” skips.",
      ),
      ...zones.map((z, i) =>
        h(
          "div",
          { class: "aiRow", style: "gap:8px;flex-wrap:wrap;align-items:center" },
          h("input", {
            type: "text",
            value: z.name,
            "aria-label": "Zone folder name",
            onchange: (ev) => {
              const next = zones.map((row, j) => (j === i ? { ...row, name: ev.target.value } : row));
              act(() => api.mcpSetSettings({ privacyZones: next }));
            },
          }),
          h(
            "select",
            {
              "aria-label": "Zone level",
              onchange: (ev) => {
                const next = zones.map((row, j) => (j === i ? { ...row, level: ev.target.value } : row));
                act(() => api.mcpSetSettings({ privacyZones: next }));
              },
            },
            ...["ai-ok-local", "local-only", "open"].map((lv) =>
              h("option", { value: lv, selected: z.level === lv }, levelLabel(lv)),
            ),
          ),
          h(
            "button",
            {
              type: "button",
              title: "Remove",
              onclick: () => act(() => api.mcpSetSettings({ privacyZones: zones.filter((_, j) => j !== i) })),
            },
            "Remove",
          ),
        ),
      ),
      h(
        "button",
        {
          type: "button",
          onclick: () => act(() => api.mcpSetSettings({ privacyZones: [...zones, { name: "New folder", level: "local-only" }] })),
        },
        "Add zone…",
      ),
      h(
        "button",
        {
          type: "button",
          class: "linkBtn",
          onclick: () => act(() => api.mcpSetSettings({ privacyZones: defaults })),
        },
        "Reset defaults",
      ),
    );
  }

  function connectionSkips(c) {
    const own = c.excluded || [];
    const global = data?.excludedFolders || [];
    const setOwn = (p, skip) => api.mcpConnection("update", { id: c.id, patch: { excluded: skip ? [...without(own, p), p] : without(own, p) } });
    const isOpen = skipOpen.has(c.id);
    return h(
      "div",
      {},
      h(
        "div",
        { class: "aiRow" },
        h("span", { class: "mini" }, own.length ? "Also skips:" : "Skips: only what's unticked for every AI"),
        ...own.map((p) => h("span", { class: "aiChip" }, p, h("button", { type: "button", class: "aiChipX", title: "Stop skipping", onclick: () => act(() => setOwn(p, false)) }, "×"))),
        h(
          "button",
          {
            type: "button",
            "aria-expanded": isOpen ? "true" : "false",
            onclick: () => {
              if (isOpen) skipOpen.delete(c.id);
              else skipOpen.add(c.id);
              render();
            },
          },
          isOpen ? "Done" : "Skip folders…",
        ),
      ),
      isOpen
        ? h(
            "div",
            { class: "aiSkipBox" },
            h("p", { class: "mini" }, `Untick folders ${c.name} shouldn't see.`),
            folderChecklist({ isSkipped: (p) => own.some((x) => samePath(x, p)), setSkipped: setOwn, lockedSkip: (p) => global.some((x) => samePath(x, p)) }),
            h(
              "button",
              {
                type: "button",
                onclick: () =>
                  act(async () => {
                    const dir = await pickDir();
                    if (dir) await setOwn(dir, true);
                  }),
              },
              "Skip a deeper folder…",
            ),
          )
        : null,
    );
  }

  function secretRow(c) {
    const shown = revealed.get(c.id);
    return h(
      "div",
      { class: "aiRow" },
      h("span", { class: "aiKeyLabel" }, "Secret"),
      h("code", { class: "aiKey" }, shown || "ope_sk_••••••••••••••••"),
      h(
        "button",
        {
          type: "button",
          onclick: () =>
            act(async () => {
              if (revealed.has(c.id)) revealed.delete(c.id);
              else revealed.set(c.id, (await api.mcpConnection("reveal", { id: c.id })).secret);
            }),
        },
        shown ? "Hide" : "Show",
      ),
      h("button", { type: "button", onclick: () => act(async () => copy((await api.mcpConnection("reveal", { id: c.id })).secret, "Secret copied")) }, "Copy"),
      h(
        "button",
        {
          type: "button",
          onclick: () =>
            act(async () => {
              if (!window.confirm(`Make a new secret for “${c.name}”? The old one stops working right away, so you'll paste the new one into ${c.name}.`)) return;
              const res = await api.mcpConnection("regenerate", { id: c.id });
              revealed.set(c.id, res.secret);
            }),
        },
        "Regenerate",
      ),
    );
  }

  function connectionCard(c) {
    const test = tests.get(c.id);
    const logOpen = openLogs.has(c.id);
    return h(
      "div",
      { class: `aiConn${c.expired ? " expired" : ""}` },
      h(
        "div",
        { class: "aiRow aiConnHead" },
        h("b", {}, c.name),
        h("span", { class: "mini aiMuted" }, `Last used ${ago(c.lastUsedAt)}${c.clientName ? ` by ${c.clientName}` : ""} · ${expiryText(c)}`),
      ),
      h(
        "div",
        { class: "aiRow" },
        h("span", { class: "aiKeyLabel" }, "Client ID"),
        h("code", { class: "aiKey" }, c.clientId),
        h("button", { type: "button", onclick: () => copy(c.clientId, "Client ID copied") }, "Copy"),
      ),
      secretRow(c),
      h(
        "div",
        { class: "aiRow aiPerms" },
        ...PERMS.map(([key, label]) =>
          h(
            "label",
            { class: "aiCheck" },
            h("input", {
              type: "checkbox",
              checked: c.permissions[key],
              onchange: (e) => act(() => api.mcpConnection("update", { id: c.id, patch: { permissions: { [key]: e.target.checked } } })),
            }),
            label,
          ),
        ),
      ),
      h(
        "div",
        { class: "aiRow" },
        h("span", { class: "mini" }, c.folders.length ? "Only these folders:" : "Folders: all of the folders above"),
        ...c.folders.map((f) =>
          h(
            "span",
            { class: "aiChip" },
            f,
            h("button", { type: "button", class: "aiChipX", title: "Remove", onclick: () => act(() => api.mcpConnection("update", { id: c.id, patch: { folders: c.folders.filter((x) => x !== f) } })) }, "×"),
          ),
        ),
        h(
          "button",
          {
            type: "button",
            onclick: () =>
              act(async () => {
                const picked = await api.pickFolder();
                const dir = typeof picked === "string" ? picked : picked?.path;
                if (dir) await api.mcpConnection("update", { id: c.id, patch: { folders: [...c.folders, dir] } });
              }),
          },
          "Limit to a folder…",
        ),
      ),
      connectionSkips(c),
      h(
        "div",
        { class: "aiRow" },
        h("label", { class: "mini", for: `aiExp-${c.id}` }, "Expiry"),
        h(
          "select",
          { id: `aiExp-${c.id}`, onchange: (e) => act(() => api.mcpConnection("update", { id: c.id, patch: { expiresInDays: Number(e.target.value) } })) },
          h("option", { value: "", selected: true, disabled: true }, expiryText(c)),
          h("option", { value: "0" }, "Never"),
          h("option", { value: "30" }, "30 days from now"),
          h("option", { value: "7" }, "7 days from now"),
        ),
        h("button", { type: "button", onclick: () => openWizard(c) }, "Setup steps"),
        h(
          "button",
          {
            type: "button",
            onclick: () =>
              act(async () => {
                tests.set(c.id, { running: true });
                render();
                tests.set(c.id, await api.mcpTest(c.id));
              }),
          },
          "Test connection",
        ),
        h(
          "button",
          {
            type: "button",
            onclick: () => {
              if (logOpen) openLogs.delete(c.id);
              else openLogs.add(c.id);
              render();
            },
          },
          logOpen ? "Hide activity" : "Activity",
        ),
        h(
          "button",
          {
            type: "button",
            class: "danger",
            onclick: () =>
              act(async () => {
                if (!window.confirm(`Remove “${c.name}”? It stops working right away. Nothing it already did is changed.`)) return;
                await api.mcpConnection("revoke", { id: c.id });
              }),
          },
          "Revoke",
        ),
      ),
      test ? h("p", { class: test.running ? "mini" : test.ok ? "aiOk" : "aiWarn" }, test.running ? "Testing…" : test.message) : null,
      c.lastFailure && !test ? h("p", { class: "aiWarn mini" }, `Last refused sign-in ${ago(c.lastFailure.at)}.`) : null,
      logOpen ? activityList(c.id) : null,
    );
  }

  function activityList(id) {
    const box = h("div", { class: "aiLog" }, h("p", { class: "mini" }, "Loading…"));
    api.mcpActivity(id).then((rows) => {
      box.replaceChildren(
        ...(rows.length
          ? rows.slice(0, 60).map((r) =>
              h(
                "div",
                { class: `aiLogRow${r.ok ? "" : " fail"}` },
                h("span", { class: "mini aiMuted" }, new Date(r.at).toLocaleTimeString()),
                h("span", {}, `${r.tool}${r.summary ? ` — ${r.summary}` : ""}`),
                r.undo?.kind === "note"
                  ? h(
                      "button",
                      {
                        type: "button",
                        onclick: (e) => {
                          e.target.disabled = true;
                          api
                            .mcpUndoNote(r.undo.backupId)
                            .then(() => status("Undone: the note is back to how it was."))
                            .catch((err) => status(String(err?.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, "")));
                        },
                      },
                      "Undo",
                    )
                  : null,
              ),
            )
          : [h("p", { class: "mini" }, "Nothing yet this session.")]),
      );
    });
    return box;
  }

  function render() {
    if (!body) return;
    const d = data || { connections: [] };
    // replaceChildren(null) becomes the text "null" in Chromium — only pass real nodes.
    body.replaceChildren(
      ...[
        error ? h("p", { class: "aiWarn" }, error) : null,
        wizardOpen ? wizard : null,
        renderMaster(),
        section(
          "Connections",
          h("p", { class: "mini" }, "Each AI app gets its own key. Turn off what it shouldn't do, or revoke it any time."),
          h("button", { type: "button", class: "primary", onclick: () => openWizard(null) }, "Connect an AI…"),
          ...(d.connections || []).map(connectionCard),
        ),
        renderFolders(),
        renderReach(),
        renderPrivacyZones(),
      ].filter((n) => n != null && n !== false),
    );
  }

  // ---------- "Connect an AI" ----------

  function codeBlock(text, label = "Copy") {
    return h(
      "div",
      { class: "aiCode" },
      h("pre", {}, text),
      h("button", { type: "button", onclick: () => copy(text) }, label),
    );
  }

  function step(n, ...children) {
    return h("li", { class: "aiStep", "data-step": n }, ...children);
  }

  /** Runs the registration in the main process and shows its result under the button. */
  function addFromHere(conn, target, label) {
    const out = h("p", { class: "mini" });
    const button = h(
      "button",
      {
        type: "button",
        class: "primary",
        onclick: () =>
          act(async () => {
            button.disabled = true;
            out.textContent = "Adding…";
            out.className = "mini";
            try {
              const res = await api.mcpSetup(conn.id, target);
              out.textContent = res.message || (res.ok ? "Added." : "Couldn't add it.");
              out.className = res.ok ? "aiOk" : "aiWarn";
            } finally {
              button.disabled = false;
            }
          }),
      },
      label,
    );
    return [button, out];
  }

  async function wizardSteps(appId, conn) {
    const info = await api.mcpSetup(conn.id, "info");
    const steps = [];
    if (appId === "claude-desktop" || appId === "claude-code") {
      steps.push(
        step(1, "Click ", h("b", {}, "Add to Claude Code"), ". Kula registers itself for every project on this computer. Claude Code starts Kula when it needs it."),
        ...addFromHere(conn, "claude-cli", "Add to Claude Code"),
        h("p", { class: "mini" }, "Then ask Claude Code what PDF you have open."),
        h("details", {}, h("summary", { class: "mini" }, "Or run the command yourself"), codeBlock(info.claudeCode)),
      );
      if (appId === "claude-desktop") {
        steps.push(
          h(
            "details",
            { open: true },
            h("summary", { class: "mini" }, "Claude Desktop extension"),
            h(
              "p",
              { class: "mini" },
              "Use ",
              h("b", {}, "this same connection"),
              " (Client ID must match). Fully quit Claude Desktop first (tray icon too), then install. After install: paste the secret, enable the extension, open a chat, ask “What PDF do I have open?”, then Test connection here.",
            ),
            h(
              "p",
              { class: "mini aiWarn" },
              "If Claude says “Unable to connect to extension server”: reinstall from this button (runs via Kula.exe / Electron as Node — not Store Node), paste the secret from Show secret on this same connection (not an older Claude Desktop 2 card), enable the extension, keep Kula open once, then fully quit Claude (tray too) and reopen. Ask “What PDF do I have open?” in a chat before Test connection. Revoke stale duplicate connections so Client ID/secret stay matched.",
            ),
            h(
              "button",
              {
                type: "button",
                class: "primary",
                onclick: () =>
                  act(async () => {
                    const res = await api.mcpSetup(conn.id, "mcpb");
                    status(res.opened ? "Opened the installer in Claude Desktop. Paste the secret when it asks." : `Couldn't open it (${res.openError}). Use Claude → Settings → Extensions → Install extension, and pick the file.`);
                  }),
              },
              "Install in Claude Desktop",
            ),
            h("p", { class: "mini" }, "If nothing opens: Claude → Settings → Extensions → Advanced → Install extension, then pick the file shown by ", h("button", { type: "button", class: "linkish", onclick: () => api.mcpSetup(conn.id, "showBundle") }, "Show the file"), "."),
            codeBlock(info.claudeDesktopJson),
          ),
        );
      }
    } else if (appId === "antigravity") {
      steps.push(
        step(1, "Click ", h("b", {}, "Add to Antigravity"), ". Kula writes its entry into ~/.gemini/config/mcp_config.json (keeping your other servers). Refresh MCP Servers in Antigravity or restart it."),
        ...addFromHere(conn, "antigravity-file", "Add to Antigravity"),
        h("p", { class: "mini" }, "Antigravity starts Kula automatically if it is closed."),
        h("details", {}, h("summary", { class: "mini" }, "Or paste into ~/.gemini/config/mcp_config.json"), codeBlock(info.antigravityJson)),
      );
    } else if (appId === "cursor") {
      steps.push(
        step(1, "Click ", h("b", {}, "Add to Cursor"), ". Kula writes its entry into Cursor's config. Quit Cursor completely, then open it again."),
        ...addFromHere(conn, "cursor-file", "Add to Cursor"),
        h(
          "details",
          {},
          h("summary", { class: "mini" }, "Or open Cursor's install screen"),
          h("button", { type: "button", onclick: () => act(() => api.mcpSetup(conn.id, "cursor")) }, "Open in Cursor"),
        ),
        h("details", {}, h("summary", { class: "mini" }, "Or paste into ~/.cursor/mcp.json"), codeBlock(info.cursorJson)),
      );
    } else if (appId === "codex") {
      steps.push(
        step(1, "Click ", h("b", {}, "Add to Codex"), ". Kula registers itself on this computer. Restart Codex afterwards. Codex starts Kula when it needs it."),
        ...addFromHere(conn, "codex-cli", "Add to Codex"),
        h("details", {}, h("summary", { class: "mini" }, "Or paste into ~/.codex/config.toml"), codeBlock(info.codexToml)),
      );
    } else if (appId === "chatgpt") {
      steps.push(
        h("p", { class: "mini" }, "ChatGPT reaches this computer through OpenAI's Secure MCP Tunnel. It needs a ChatGPT plan with developer mode and the tunnel-client program from OpenAI."),
        step(1, "Make a tunnel in OpenAI's Platform settings and note its tunnel id."),
        step(2, "In PowerShell, run these (put your tunnel id in):"),
        codeBlock(info.chatgptTunnel),
        step(3, "In ChatGPT → Settings → Connectors, add a custom connector with Connection: Tunnel and pick that tunnel. Keep tunnel-client running."),
      );
    } else {
      steps.push(
        step(1, "Server URL (MCP, Streamable HTTP):"),
        codeBlock(info.url),
        step(2, "Send the secret as a header: Authorization: Bearer <secret> (or X-OPE-Client-Id + X-OPE-Secret)."),
        h("p", { class: "mini" }, "Apps that start a command instead of a URL can run the editor's bridge:"),
        codeBlock(JSON.stringify(info.stdio, null, 2)),
      );
    }
    steps.push(
      step("test", "Restart the AI app, ask it something like “What PDF do I have open?”, then test:"),
      h(
        "button",
        {
          type: "button",
          onclick: async (e) => {
            const out = e.target.nextElementSibling;
            out.textContent = "Testing…";
            out.className = "mini";
            const res = await api.mcpTest(conn.id);
            out.textContent = res.message;
            out.className = res.ok ? "aiOk" : "aiWarn";
          },
        },
        "Test connection",
      ),
      h("p", { class: "mini" }),
    );
    return steps;
  }

  async function openWizard(conn) {
    wizard ||= h("div", { class: "aiWizard" });
    wizardOpen = true;
    const close = () => {
      wizardOpen = false;
      render();
    };
    if (!conn) {
      wizard.replaceChildren(
        h("h3", {}, "Connect an AI"),
        h("p", { class: "mini" }, "Which app should use Kula?"),
        h(
          "div",
          { class: "aiApps" },
          ...APPS.map((a) =>
            h(
              "button",
              {
                type: "button",
                class: "aiApp",
                onclick: () =>
                  act(async () => {
                    const existing = (data?.connections || []).filter((c) => c.name === a.name || c.name.startsWith(`${a.name} `)).length;
                    const created = await api.mcpConnection("create", { name: existing ? `${a.name} ${existing + 1}` : a.name, app: a.id });
                    revealed.set(created.id, created.secret);
                    await load();
                    showWizardFor(a.id, created, close);
                  }),
              },
              h("b", {}, a.name),
              h("span", { class: "mini" }, a.hint),
            ),
          ),
        ),
        h("button", { type: "button", onclick: close }, "Cancel"),
      );
    } else {
      await showWizardFor(conn.app || "other", conn, close);
    }
    render();
    wizard.scrollIntoView({ block: "nearest" });
  }

  async function showWizardFor(appId, conn, close) {
    const app = APPS.find((a) => a.id === appId) || APPS[APPS.length - 1];
    wizard.replaceChildren(h("h3", {}, `Connect ${app.name}`), h("p", { class: "mini" }, "Loading…"));
    try {
      const steps = await wizardSteps(app.id, conn);
      wizard.replaceChildren(
        h("h3", {}, `Connect ${app.name}`),
        h("p", { class: "mini" }, `Connection “${conn.name}” is ready. You can change what it may do below.`),
        h("ol", { class: "aiSteps" }, ...steps),
        h("button", { type: "button", onclick: close }, "Done"),
      );
    } catch (e) {
      wizard.replaceChildren(h("h3", {}, `Connect ${app.name}`), h("p", { class: "aiWarn" }, String(e?.message || e)), h("button", { type: "button", onclick: close }, "Close"));
    }
  }

  // ---------- shell ----------

  function open() {
    modal.style.display = "flex";
    load();
  }

  function close() {
    modal.style.display = "none";
  }

  function injectStyles() {
    document.head.append(
      h(
        "style",
        {},
        `
.aiCard{width:min(760px,96vw);max-height:90vh;overflow:auto}
.aiSection{border-top:1px solid var(--color-divider);padding:10px 0}
.aiSection h3{margin:4px 0 8px}
.aiRow{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:5px 0}
.aiSwitch{gap:8px}
.aiPath{font-size:12px;word-break:break-all}
.aiMuted{opacity:.7}
.aiWarn{color:#b42318}
.aiOk{color:var(--color-accent-2-600,#15803d)}
.aiConn{border:1px solid var(--color-divider);border-radius:10px;padding:10px 12px;margin:10px 0}
.aiConn.expired{opacity:.7}
.aiConnHead{justify-content:space-between}
.aiKeyLabel{width:64px;font-size:12px;opacity:.75}
.aiKey{font-size:12px;user-select:all;word-break:break-all;flex:1;min-width:200px}
.aiPerms{gap:14px}
.aiCheck{display:inline-flex;gap:4px;align-items:center;font-size:13px}
.aiChip{display:inline-flex;gap:4px;align-items:center;font-size:12px;border:1px solid var(--color-divider);border-radius:999px;padding:1px 4px 1px 8px}
.aiChipX{border:0;background:none;padding:0 4px;cursor:pointer}
.aiReachRoot{margin:6px 0 10px}
.aiReachList{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:2px 12px;margin:4px 0 0 4px}
.aiSkipBox{border:1px dashed var(--color-divider);border-radius:8px;padding:6px 10px;margin:4px 0}
.aiLog{max-height:220px;overflow:auto;border:1px solid var(--color-divider);border-radius:8px;padding:6px 8px;margin-top:6px}
.aiLogRow{display:grid;grid-template-columns:auto 1fr auto;gap:8px;align-items:center;font-size:12px;padding:2px 0}
.aiLogRow.fail span:nth-child(2){color:#b42318}
.aiWizard{border:2px solid var(--color-accent-2-300,#93c5fd);border-radius:12px;padding:12px 14px;margin:8px 0}
.aiApps{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:8px;margin:8px 0 12px}
.aiApp{display:flex;flex-direction:column;align-items:flex-start;gap:2px;padding:10px 12px;text-align:left}
.aiSteps{padding-left:20px}
.aiStep{margin:8px 0}
.aiCode{display:flex;gap:8px;align-items:flex-start;margin:6px 0}
.aiCode pre{flex:1;margin:0;font-size:12px;white-space:pre-wrap;word-break:break-all;background:var(--color-surface-2,rgba(127,127,127,.12));padding:8px;border-radius:6px;max-height:180px;overflow:auto}
.linkish{border:0;background:none;padding:0;color:inherit;text-decoration:underline;cursor:pointer;font:inherit}
#aiAccessDot{width:22px;height:22px;border-radius:50%;border:0;background:transparent;display:inline-grid;place-items:center;cursor:pointer;padding:0}
#aiAccessDot::before{content:"";width:9px;height:9px;border-radius:50%;background:var(--muted,#9ca3af)}
#aiAccessDot.active::before{background:#22c55e;box-shadow:0 0 0 3px rgba(34,197,94,.25)}
#aiAccessDot.paused::before{background:#f59e0b}
.aiDotMenu{min-width:220px;padding:6px;z-index:10000}
.aiDotMenuHead{font-weight:600;font-size:13px;padding:4px 8px}
.aiDotMenuItem{padding:2px 8px}
`,
      ),
    );
  }

  function mount(host) {
    if (!host || !body) return;
    embeddedHost = host;
    const intro = h(
      "div",
      { class: "stAiAccessIntro" },
      h("div", { class: "aiRow" }, h("span", { class: "capabilityTag local" }, "On this computer only")),
      h(
        "p",
        { class: "mini" },
        "Let Claude, Antigravity, ChatGPT, Cursor or another AI app read your PDFs and notes, highlight and comment, and put pictures from PDFs into notes. Every change can be undone; notes are backed up before an AI edits them.",
      ),
    );
    host.replaceChildren(intro, body);
    load();
  }

  function unmount() {
    if (!embeddedHost) return;
    embeddedHost = null;
    if (modalCard && modalFooter && body && body.parentElement !== modalCard) {
      modalCard.insertBefore(body, modalFooter);
    }
  }

  function init() {
    injectStyles();
    body = h("div", { class: "aiBody" });
    modalFooter = h("div", { class: "panelRow", style: "margin-top:12px" }, h("button", { type: "button", onclick: close }, "Close"));
    modalCard = h(
      "div",
      { class: "panelCard aiCard" },
      h("h2", { id: "aiAccessTitle" }, "AI Access ", h("span", { class: "capabilityTag local" }, "On this computer only")),
      h(
        "p",
        { class: "mini" },
        "Let Claude, Antigravity, ChatGPT, Cursor or another AI app read your PDFs and notes, highlight and comment, and put pictures from PDFs into notes. Every change can be undone; notes are backed up before an AI edits them.",
      ),
      body,
      modalFooter,
    );
    modal = h(
      "div",
      { id: "aiAccessModal", class: "panelModal", role: "dialog", "aria-modal": "true", "aria-labelledby": "aiAccessTitle" },
      modalCard,
    );
    modal.addEventListener("click", (e) => e.target === modal && close());
    document.addEventListener("keydown", (e) => e.key === "Escape" && modal.style.display === "flex" && close());
    document.body.append(modal);

    const menuItem = h("button", { type: "button", id: "aiAccessMenuBtn", class: "menu-row", role: "menuitem", onclick: open }, "AI Access (connect Claude, ChatGPT…)");
    document.getElementById("aiBtn")?.after(menuItem);

    dot = h("button", { type: "button", id: "aiAccessDot", hidden: true, "aria-label": "AI Access", onclick: toggleDotMenu });
    const pill = document.getElementById("saveStatusPill");
    if (pill) pill.before(dot);

    registerHomeConnection({ id: "ai-access", label: "AI Access (connect Claude, ChatGPT…)", icon: "sparkle", order: 30, onClick: open });

    api.onMcpEvent?.((event) => {
      if (event?.status && data) {
        data = { ...data, ...event.status };
        syncDot();
      }
      if (event?.type === "note-changed") {
        showUndoToast(`${event.actor || "AI"} ${event.message}`, () => {
          api
            .mcpUndoNote(event.backupId)
            .then(() => status("Undone: the note is back to how it was."))
            .catch((err) => status(String(err?.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, "")));
        });
      }
      if (event?.type === "status" || event?.type === "activity") {
        if (isShown()) load();
      }
    });
    import("../home/folderSources.js").then((m) => m.shareRootsWithAiAccess?.()).catch(() => {});
    load();
    setInterval(() => {
      if (data?.enabled) load();
    }, 60000);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();

  return { open, mount, unmount };
}
