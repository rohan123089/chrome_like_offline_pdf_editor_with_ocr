/**
 * Inbox list: everything in the vault's `Inbox/` with Open, File away and Delete.
 * Fed by the Home controller (root + scanned files); changes go through the same
 * journaled move/trash calls Home uses, so nothing here can overwrite a note.
 */
import {
  canChangeFiles,
  canOpenInObsidian,
  canOpenWithDefaultApp,
  deleteRootEntries,
  moveRootEntries,
  openExternalUrl,
  openInObsidian,
  openWithDefaultApp,
  readRootText,
} from "../home/folderSources.js";
import { inboxItemsFrom, parseCaptureItem } from "./captureFormat.js";

const MAX_ITEMS = 200;
let layer = null;
let seq = 0;

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "text") el.textContent = v;
    else if (k === "class") el.className = v;
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

function ensureStyle() {
  if (document.getElementById("inboxPanelStyle")) return;
  document.head.append(
    h(
      "style",
      { id: "inboxPanelStyle" },
      `
.ibLayer{position:fixed;inset:0;z-index:10040;display:flex;align-items:center;justify-content:center;padding:24px;background:color-mix(in srgb,var(--ink) 28%,transparent)}
.ibLayer[hidden]{display:none!important}
.ibCard{width:min(640px,96vw);max-height:86vh;display:flex;flex-direction:column;background:var(--color-surface);color:inherit;border-radius:var(--radius-md);box-shadow:var(--shadow-lg);border:1px solid var(--color-divider)}
.ibHead{display:flex;align-items:center;gap:8px;padding:14px 16px;border-bottom:1px solid var(--color-divider)}
.ibHead h2{margin:0;font-size:15px;font-weight:650;flex:1}
.ibList{overflow:auto;padding:6px 8px 10px;display:grid;gap:2px}
.ibEmpty{padding:28px 16px;text-align:center;opacity:.7}
.ibRow{padding:10px 8px;border-radius:10px;display:grid;gap:6px}
.ibRow:hover{background:color-mix(in srgb,var(--muted) 12%,transparent)}
.ibTitle{font-weight:600;overflow-wrap:anywhere}
.ibMeta{font-size:12px;opacity:.7;overflow-wrap:anywhere}
.ibActions{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.ibBtn{font:inherit;font-size:13px;padding:5px 10px;border-radius:var(--radius-sm);border:1px solid var(--color-divider);background:transparent;color:inherit;cursor:pointer}
.ibBtn.danger{color:var(--danger)}
.ibBtn.primary{background:var(--color-accent-2-600);border-color:transparent;color:var(--color-white)}
.ibBtn:disabled{opacity:.5;cursor:default}
.ibSelect{font:inherit;font-size:13px;padding:4px 6px;border-radius:var(--radius-sm);border:1px solid var(--color-divider);background:transparent;color:inherit;max-width:220px}
.ibMsg{font-size:12px;padding:6px 16px;opacity:.8;min-height:1.2em}
`,
    ),
  );
}

function whenText(item, info) {
  const t = info.created ? Date.parse(info.created) : NaN;
  const d = Number.isFinite(t) ? new Date(t) : item.mtime ? new Date(item.mtime) : null;
  return d ? d.toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "";
}

function hostOf(url) {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/**
 * @param {{
 *   root: object,
 *   files: { rel: string, name?: string, mtime?: number }[],
 *   folders: string[],              // vault folders a capture can be filed into
 *   status?: (msg: string) => void,
 *   onChanged?: () => void,         // items were moved or deleted → refresh Home
 * }} opts
 */
export function openInboxPanel(opts) {
  ensureStyle();
  const { root, status, onChanged } = opts;
  const folders = (opts.folders || []).filter((f) => f && !/^inbox(\/|$)/i.test(f));
  const token = ++seq;
  let items = inboxItemsFrom(opts.files).slice(0, MAX_ITEMS);
  const infos = new Map();

  layer?.remove();
  const msg = h("div", { class: "ibMsg", role: "status" });
  const list = h("div", { class: "ibList" });
  layer = h(
    "div",
    { class: "ibLayer", role: "dialog", "aria-modal": "true", "aria-label": "Inbox" },
    h(
      "div",
      { class: "ibCard" },
      h("div", { class: "ibHead" }, h("h2", { text: "Inbox" }), h("button", { type: "button", class: "ibBtn", onclick: () => close() }, "Close")),
      msg,
      list,
    ),
  );
  layer.addEventListener("mousedown", (e) => {
    if (e.target === layer) close();
  });
  layer.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      close();
    }
  });
  document.body.append(layer);

  const say = (text) => {
    msg.textContent = text || "";
    if (text) status?.(text);
  };

  function removeItem(rel) {
    items = items.filter((i) => i.rel !== rel);
    infos.delete(rel);
    render();
    onChanged?.();
  }

  async function openItem(item) {
    const info = infos.get(item.rel) || {};
    try {
      if (info.url) {
        await openExternalUrl(info.url);
        return;
      }
      if (canOpenInObsidian(root)) await openInObsidian(root, item.rel);
      else if (canOpenWithDefaultApp(root)) await openWithDefaultApp(root, item.rel);
      else say("Can't open notes from here.");
    } catch (error) {
      say(error?.message || "Couldn't open it.");
    }
  }

  async function fileAway(item, destRel, row) {
    if (destRel == null || destRel === "__none") {
      say("Pick a folder to file it in.");
      return;
    }
    row.classList.add("busy");
    try {
      const results = await moveRootEntries(root, [{ rel: item.rel, companions: item.companions }], root, destRel, { onConflict: "rename" });
      const r = results?.[0];
      if (!r?.ok) throw new Error(r?.error || "Couldn't move it.");
      say(`Filed in ${destRel || "the vault root"}.`);
      removeItem(item.rel);
    } catch (error) {
      row.classList.remove("busy");
      say(error?.message || "Couldn't move it.");
    }
  }

  async function deleteItem(item, row) {
    row.classList.add("busy");
    try {
      const results = await deleteRootEntries(root, [item.rel, ...item.companions]);
      const bad = (results || []).find((r) => !r.ok);
      if (bad) throw new Error(bad.error || "Couldn't delete it.");
      say(root.kind === "electron" ? "Moved to the Recycle Bin." : "Deleted.");
      removeItem(item.rel);
    } catch (error) {
      row.classList.remove("busy");
      say(error?.message || "Couldn't delete it.");
    }
  }

  function rowFor(item) {
    const info = infos.get(item.rel);
    const row = h("div", { class: "ibRow", "data-rel": item.rel });
    const meta = [info?.url ? hostOf(info.url) : info?.kind === "file" ? "file" : "", whenText(item, info || {})].filter(Boolean).join(" · ");
    const picker = h(
      "select",
      { class: "ibSelect", "aria-label": "File away into" },
      h("option", { value: "__none", text: "File away into…" }),
      ...folders.map((f) => h("option", { value: f, text: f })),
    );
    const canFile = canChangeFiles(root);
    const delBtn = h("button", { type: "button", class: "ibBtn danger", disabled: canFile ? null : "" }, "Delete");
    let armed = false;
    delBtn.addEventListener("click", () => {
      if (!armed) {
        armed = true;
        delBtn.textContent = root.kind === "electron" ? "Confirm: to Recycle Bin" : "Confirm: delete for good";
        setTimeout(() => {
          armed = false;
          delBtn.textContent = "Delete";
        }, 4000);
        return;
      }
      void deleteItem(item, row);
    });
    row.append(
      h("div", { class: "ibTitle", text: info?.title || item.name || item.rel }),
      info?.preview && !info.url ? h("div", { class: "ibMeta", text: info.preview }) : null,
      info?.url ? h("div", { class: "ibMeta", text: info.url }) : null,
      h("div", { class: "ibMeta", text: meta }),
      h(
        "div",
        { class: "ibActions" },
        h("button", { type: "button", class: "ibBtn primary", onclick: () => void openItem(item) }, info?.url ? "Open link" : "Open"),
        info?.url && (canOpenInObsidian(root) || canOpenWithDefaultApp(root))
          ? h("button", { type: "button", class: "ibBtn", onclick: () => void openNote(item) }, "Open note")
          : null,
        canFile ? picker : null,
        canFile ? h("button", { type: "button", class: "ibBtn", onclick: () => void fileAway(item, picker.value, row) }, "File away") : null,
        delBtn,
      ),
    );
    return row;
  }

  async function openNote(item) {
    try {
      if (canOpenInObsidian(root)) await openInObsidian(root, item.rel);
      else await openWithDefaultApp(root, item.rel);
    } catch (error) {
      say(error?.message || "Couldn't open it.");
    }
  }

  function render() {
    list.replaceChildren();
    if (!items.length) {
      list.append(h("div", { class: "ibEmpty", text: "Inbox is empty." }));
      return;
    }
    for (const item of items) list.append(rowFor(item));
  }

  // Show rows straight away from the file names, then fill in titles as the notes load.
  render();
  void (async () => {
    await Promise.all(
      items.map(async (item) => {
        try {
          const { text } = await readRootText(root, item.rel, { maxBytes: 16 * 1024 });
          infos.set(item.rel, parseCaptureItem(text, item.rel));
        } catch {
          /* leave the row with its file name */
        }
      }),
    );
    if (token === seq && layer?.isConnected) render();
  })();

  function close() {
    layer?.remove();
    layer = null;
  }
  return { close };
}

export function closeInboxPanel() {
  layer?.remove();
  layer = null;
}
