/**
 * Bring in notes from Google Keep (Takeout). Steps: pick the folder, see what is in it, answer for each of your
 * to-do lists, try 10 notes (nothing is written), then import everything as one step you can undo.
 * The export folder is only read; it is never changed.
 */
import { h } from "../dom.js";
import { planImport } from "./takeout.js";
import { parseTodoLists } from "./todoLists.js";
import { ensureKeepCss } from "../keepCss.js";

const DRY_RUN = 10;

/**
 * @param {{ bridge: any, store: any, root: string, readText?: (path: string) => Promise<{ text: string } | null>,
 *           status?: (m: string) => void, onDone?: () => void }} deps
 */
export function openImport({ bridge, store, root, readText, status, onDone }) {
  ensureKeepCss();
  const card = h("div", { class: "kpImportCard", role: "dialog", "aria-label": "Bring in notes from Google Keep" });
  const layer = h("div", { class: "kpImport" }, card);
  document.body.append(layer);
  const close = () => {
    document.removeEventListener("keydown", onKey, true);
    layer.remove();
  };
  const onKey = (ev) => {
    if (ev.key === "Escape") {
      ev.stopPropagation();
      close();
    }
  };
  document.addEventListener("keydown", onKey, true);

  const state = { sources: [], lists: {}, dry: null, todoLists: [], busy: false };

  const existing = () => {
    const from = new Set();
    const slugs = new Set();
    let rankAfter = "";
    for (const e of store.entries.values()) {
      if (e.card.props.imported_from) from.add(String(e.card.props.imported_from));
      const m = /[\\/]Keep[\\/](?:_archive[\\/])?([^\\/]+)\.md$/i.exec(e.path);
      if (m) slugs.add(m[1].toLowerCase());
      if (e.card.rank && e.card.rank > rankAfter) rankAfter = e.card.rank;
    }
    return { existingFrom: from, existingSlugs: slugs, rankAfter };
  };

  const plan = (limit = 0) => planImport(state.sources, { ...existing(), lists: state.lists, limit });

  function head(title, ...rest) {
    card.replaceChildren(h("h2", { text: title }), ...rest);
  }

  function stepPick(message = "") {
    head(
      "Bring in your Google Keep notes",
      h("p", { text: "In Google Takeout, export only Keep, then unzip it. Pick that folder here. Kula only reads it and never changes it." }),
      message ? h("p", { class: "kpWarn", text: message }) : null,
      h("div", { class: "kpRow" }, h("button", { class: "kpBtn primary", type: "button", text: "Pick the folder", onClick: pick }), h("button", { class: "kpBtn", type: "button", text: "Cancel", onClick: close })),
    );
  }

  async function pick() {
    const res = await bridge.importPick();
    if (!res?.ok) return res?.canceled ? undefined : stepPick(res?.error || "Could not open that folder.");
    head("Reading the export…", h("p", { text: "This can take a moment for a big Keep." }));
    const read = await bridge.importRead();
    if (!read?.ok) return stepPick(read?.error || "Could not read that folder.");
    state.sources = read.sources;
    if (!state.sources.length) return stepPick("No Keep notes were found in that folder. It should contain files ending in .json, one per note.");
    const t = readText ? await readText(`${root.replace(/[\\/]+$/, "")}/Todo/_lists.md`).catch(() => null) : null;
    state.todoLists = t?.text ? parseTodoLists(t.text) : [];
    stepSummary();
  }

  function stepSummary() {
    const p = plan();
    const s = p.summary;
    const rows = [
      ["Notes in the export", s.total],
      ["In the trash (left behind)", s.trashed],
      ["Already imported (skipped)", s.duplicates],
      ["Empty (skipped)", s.empty],
      ["Will become cards", p.cards.length],
      ["Pictures and files to copy", s.attachments],
    ];
    const listRows = s.todoLists.map((l) => {
      const sel = h("select", { "aria-label": `What to do with ${l.title}` }, h("option", { value: "", text: "Keep as a card" }), ...state.todoLists.map((t) => h("option", { value: t.id, text: `Make it the to-do list "${t.name}"` })));
      sel.value = state.lists[l.from]?.listId || "";
      sel.addEventListener("change", () => {
        state.lists[l.from] = sel.value ? { keep: true, listId: sel.value } : { keep: false };
        state.dry = null;
        stepSummary();
      });
      return h("tr", {}, h("td", { text: l.title || "(no title)" }), h("td", { text: `${l.items} items` }), h("td", {}, sel));
    });
    head(
      "What is in your export",
      h("table", {}, h("tbody", {}, rows.map(([k, v]) => h("tr", {}, h("td", { text: k }), h("td", { text: String(v) }))))),
      listRows.length
        ? h("div", {}, h("p", { text: "These look like your to-do lists. Say what each should be:" }), h("table", {}, h("tbody", {}, listRows)), state.todoLists.length ? null : h("p", { class: "kpMore", text: "To-do lists are not set up yet, so these stay cards. You can mark them later." }))
        : null,
      s.reminders.length ? h("p", { class: "kpWarn", text: `${s.reminders.length} notes seem to have a reminder (${s.reminders.slice(0, 5).join(", ")}${s.reminders.length > 5 ? ", …" : ""}). Reminders are not carried over; add the days again.` }) : null,
      h(
        "div",
        { class: "kpRow" },
        h("button", { class: "kpBtn primary", type: "button", text: `Try ${Math.min(DRY_RUN, p.cards.length)} notes first`, disabled: !p.cards.length, onClick: stepDry }),
        h("button", { class: "kpBtn", type: "button", text: "Cancel", onClick: close }),
      ),
    );
  }

  function stepDry() {
    const p = plan(DRY_RUN);
    state.dry = p;
    const full = plan();
    head(
      `Trial of ${p.cards.length} notes (nothing was written)`,
      h(
        "table",
        {},
        h("thead", {}, h("tr", {}, h("th", { text: "Becomes" }), h("th", { text: "Kind" }), h("th", { text: "Colour" }), h("th", { text: "Labels" }))),
        h(
          "tbody",
          {},
          p.cards.map((c) => {
            const fm = /^color: (\w+)$/m.exec(c.text)?.[1] || "";
            const lab = /^labels: \[(.*)\]$/m.exec(c.text)?.[1] || "";
            return h("tr", {}, h("td", { text: c.relPath }), h("td", { text: c.kind }), h("td", { text: fm }), h("td", { text: lab }));
          }),
        ),
      ),
      h("p", { text: "If these look right, bring in all of them. It is one step, and Undo import puts everything back." }),
      h(
        "div",
        { class: "kpRow" },
        h("button", { class: "kpBtn primary", type: "button", text: `Bring in all ${full.cards.length}`, onClick: () => run(full) }),
        h("button", { class: "kpBtn", type: "button", text: "Back", onClick: stepSummary }),
      ),
    );
  }

  async function run(p) {
    if (state.busy) return;
    state.busy = true;
    head(`Bringing in ${p.cards.length} notes…`, h("p", { text: "Please wait. Nothing in your export is changed." }));
    const res = await bridge.importApply({ root, cards: p.cards.map((c) => ({ relPath: c.relPath, text: c.text, attachments: c.attachments })) });
    state.busy = false;
    if (!res?.ok) return stepPick(res?.error || "The import stopped. Nothing is half done that Undo cannot put back.");
    await store.load().catch(() => {});
    onDone?.();
    status?.(`Brought in ${res.written.length} notes.`);
    head(
      `Brought in ${res.written.length} notes`,
      res.skipped.length ? h("p", { text: `${res.skipped.length} were skipped (already there).` }) : null,
      res.warnings.length ? h("p", { class: "kpWarn", text: `${res.warnings.length} pictures or files could not be copied: ${res.warnings.slice(0, 3).join("; ")}` }) : null,
      h(
        "div",
        { class: "kpRow" },
        h("button", { class: "kpBtn", type: "button", text: "Undo import", onClick: () => undo(res.batchId) }),
        h("button", { class: "kpBtn primary", type: "button", text: "Done", onClick: close }),
      ),
    );
  }

  async function undo(batchId) {
    const r = await globalThis.electronAPI?.journal?.undoBatch?.({ batchId });
    await store.load().catch(() => {});
    onDone?.();
    if (r?.ok) {
      status?.("Import undone. The cards are in _Quarantine, nothing is deleted.");
      close();
    } else head("Could not undo", h("p", { class: "kpWarn", text: r?.error || "Some cards changed since the import, so they were left alone." }), h("button", { class: "kpBtn", type: "button", text: "Close", onClick: close }));
  }

  stepPick();
  return { close };
}
