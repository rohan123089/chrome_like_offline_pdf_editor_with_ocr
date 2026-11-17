/**
 * Broken links report: every [[link]] in the pinned folders that points at no file, grouped by
 * what it points at, with the closest real names. Fix all links to one name at once (asks first),
 * or open each note at the link's line. Desktop only (the scan runs in the main process).
 */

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

import { saveBrokenLinksCount } from "./settingsPage.js";

const baseName = (p) => String(p || "").replace(/\\/g, "/").split("/").pop().replace(/\.md$/i, "");

/** Group broken links by target, biggest groups first. */
export function groupBrokenLinks(broken) {
  const groups = new Map();
  for (const b of broken || []) {
    let g = groups.get(b.target);
    if (!g) groups.set(b.target, (g = { target: b.target, links: [], notes: new Set(), suggestions: b.suggestions || [] }));
    g.links.push(b);
    g.notes.add(b.note);
  }
  return [...groups.values()].sort((a, b) => b.links.length - a.links.length || a.target.localeCompare(b.target));
}

/**
 * @param {{
 *   rootPaths: () => string[],
 *   openNoteAt: (path: string, line: number) => void | Promise<void>,
 *   status: (msg: string) => void,
 * }} deps
 */
export function createBrokenLinksPanel({ rootPaths, openNoteAt, status }) {
  const api = globalThis.electronAPI;
  let layer = null;

  function close() {
    layer?.remove();
    layer = null;
    document.removeEventListener("keydown", onEsc, true);
  }
  function onEsc(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  }

  async function scan(list, summary) {
    list.replaceChildren(h("p", { class: "hkSub", text: "Checking every note in your folders…" }));
    const res = await api.vaultBrokenLinks({ rootPaths: rootPaths() });
    if (res?.ok === false) {
      list.replaceChildren(h("p", { class: "hkSub", text: res.error || "Couldn't check the links." }));
      return;
    }
    saveBrokenLinksCount(res); // Settings shows this count
    const groups = groupBrokenLinks(res.broken);
    summary.textContent = groups.length
      ? `${res.broken.length} broken link${res.broken.length === 1 ? "" : "s"} to ${groups.length} name${groups.length === 1 ? "" : "s"}, in ${res.notesScanned} notes checked.${res.truncated ? " (Stopped early: very large vault.)" : ""}`
      : `No broken links in ${res.notesScanned} notes.`;
    list.replaceChildren(...groups.map((g) => groupRow(g, () => scan(list, summary))));
  }

  function groupRow(g, rescan) {
    const details = h("details", { class: "blGroup" });
    const fixButtons = g.suggestions.map((s) =>
      h("button", {
        type: "button",
        class: "hkBtn",
        title: s.path,
        text: `→ ${s.name}`,
        onclick: async (e) => {
          e.preventDefault();
          const n = g.links.length;
          const ok = window.confirm(
            `Point ${n} link${n === 1 ? "" : "s"} to “${g.target}” in ${g.notes.size} note${g.notes.size === 1 ? "" : "s"} at “${s.name}”?\n\nEach note's change can be undone from its history.`,
          );
          if (!ok) return;
          const res = await api.vaultFixAllBrokenLinks({ rootPaths: rootPaths(), target: g.target, newName: s.name });
          if (res?.ok === false) return status(res.error || "Couldn't fix the links.");
          status(`Fixed ${res.fixed} link${res.fixed === 1 ? "" : "s"} in ${res.notes} note${res.notes === 1 ? "" : "s"}.${res.failed?.length ? ` ${res.failed.length} couldn't be changed.` : ""}`);
          rescan();
        },
      }),
    );
    details.append(
      h(
        "summary",
        { class: "blHead" },
        h("span", { class: "blTarget", text: `[[${g.target}]]` }),
        h("span", { class: "hkWhere", text: `${g.links.length} link${g.links.length === 1 ? "" : "s"} · ${g.notes.size} note${g.notes.size === 1 ? "" : "s"}` }),
        h("span", { class: "blFixes" }, ...(fixButtons.length ? fixButtons : [h("span", { class: "hkWhere", text: "No close match" })])),
      ),
      h(
        "ul",
        { class: "blLinks" },
        ...g.links.slice(0, 200).map((b) =>
          h(
            "li",
            {},
            h("button", {
              type: "button",
              class: "blOpen",
              title: b.note,
              text: `${baseName(b.note)} · line ${b.line}`,
              onclick: () => {
                close();
                void openNoteAt(b.note, b.line);
              },
            }),
            h("code", { class: "blRaw", text: b.raw.length > 80 ? `${b.raw.slice(0, 79)}…` : b.raw }),
          ),
        ),
        g.links.length > 200 ? h("li", { class: "hkWhere", text: `…and ${g.links.length - 200} more` }) : null,
      ),
    );
    return details;
  }

  function open() {
    if (!api?.vaultBrokenLinks) {
      status("The broken-links report needs the desktop app.");
      return;
    }
    if (layer) return;
    const summary = h("p", { class: "hkSub" });
    const list = h("div", { class: "hkList blList" });
    const refresh = h("button", { type: "button", class: "hkBtn", text: "Check again", onclick: () => scan(list, summary) });
    layer = h(
      "div",
      { class: "hkLayer", onmousedown: (e) => e.target === layer && close() },
      h(
        "div",
        { class: "hkDialog hkSettings", role: "dialog", "aria-modal": "true", "aria-label": "Broken links" },
        h("div", { class: "hkHead" }, h("div", { class: "hkTitle", text: "Broken links" }), h("div", { class: "hkRow" }, refresh, h("button", { type: "button", class: "hkBtn", text: "Done", onclick: close }))),
        h("p", { class: "hkSub", text: "Links that point at no file in your vault. Pick a suggestion to fix every link to that name, or open a note at the link." }),
        summary,
        list,
      ),
    );
    document.body.append(layer);
    document.addEventListener("keydown", onEsc, true);
    void scan(list, summary);
  }

  return { open, close };
}
