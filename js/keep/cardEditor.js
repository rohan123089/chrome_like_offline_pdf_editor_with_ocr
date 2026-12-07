/**
 * An open card: expands from where it sat on the wall. Title, words or checklist, what the card points at (link, file,
 * photo, voice), its labels and reminder, and a tray with colour, pin, archive and Done.
 * Changes are saved to the card's file a moment after typing stops (and at once for ticks, colours and labels).
 */
import { COLORS, checklistOf, setItemText, setTitle, titleOf, restOf, setRest } from "./cardModel.js";
import { flipDelta, prefersReducedMotion, readDuration } from "../ui/motion.js";
import { h, icon } from "./dom.js";

const SAVE_DELAY = 500;

/** Expands `el` from `fromRect` to where it is now (or the reverse), using only transform and opacity. */
function expand(el, fromRect, { reverse = false } = {}) {
  if (!el.animate) return Promise.resolve();
  const dur = readDuration(el, "--dur-open");
  if (prefersReducedMotion()) {
    const a = el.animate(reverse ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 0 }, { opacity: 1 }], { duration: readDuration(el, "--dur-lift"), fill: "forwards" });
    return a.finished.catch(() => {});
  }
  const d = flipDelta(fromRect, el.getBoundingClientRect());
  if (!d) return Promise.resolve();
  const from = { transform: `translate(${d.dx}px, ${d.dy}px) scale(${d.sx}, ${d.sy})`, opacity: 0.6 };
  const to = { transform: "none", opacity: 1 };
  const easing = getComputedStyle(el).getPropertyValue("--ease-out").trim() || "ease-out";
  const a = el.animate(reverse ? [to, from] : [from, to], { duration: dur, easing, fill: "forwards" });
  return a.finished.catch(() => {});
}

const hostOf = (u) => {
  try {
    return new URL(String(u)).host.replace(/^www\./, "");
  } catch {
    return "";
  }
};
const nameOf = (p) => String(p || "").split(/[\\/]/).pop();

/** "Edited today 9:41", "Edited Dec 3, 4:02 PM". */
export function editedText(mtimeMs, now = new Date()) {
  if (!mtimeMs) return "";
  const d = new Date(mtimeMs);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === now.toDateString()) return `Edited today ${time}`;
  return `Edited ${d.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`;
}

export function openCard({ layer, store, id, fromRect, hideSource, onOpenNote, say, onClose, previewUrl }) {
  let entry = store.get(id);
  if (!entry) return;
  let closed = false;
  let timer = 0;
  let pending = null; // body text typed but not saved yet
  let foldOpen = false;
  let confirmDelete = false; // Delete forever asks once more

  const scrim = h("div", { class: "kpScrim" });
  const panel = h("div", { class: "kpExpand", role: "dialog", "aria-label": "Card", "data-color": entry.card.color });
  const wrap = h("div", { class: "kpOpenWrap" }, panel);
  const head = h("div", { class: "kpExpHead" });
  const body = h("div", { class: "kpExpBody" });
  const meta = h("div", { class: "kpExpMeta" });
  const bar = h("div", { class: "kpBar" });
  panel.append(head, body, meta, bar);
  layer.append(scrim, wrap);

  const editable = !entry.linked && !entry.truncated;
  const currentBody = () => pending ?? entry.card.body;

  // ---- saving ----
  const flush = async () => {
    clearTimeout(timer);
    if (pending == null) return;
    const text = pending;
    pending = null;
    const res = await store.setText(id, text);
    if (!res.ok) say(res.error || "Could not save this card.");
  };
  const later = (text) => {
    pending = text;
    clearTimeout(timer);
    timer = setTimeout(flush, SAVE_DELAY);
  };

  // ---- top row: pin, open note ----
  function drawHead() {
    const card = entry.card;
    head.replaceChildren();
    const pin = h("button", { class: "kpIconBtn", type: "button", "aria-pressed": card.pinned ? "true" : "false", "aria-label": card.pinned ? "Unpin" : "Pin", title: card.pinned ? "Unpin" : "Pin to the top" }, icon("pin"));
    pin.addEventListener("click", async () => {
      const res = await store.patch(id, { pinned: !card.pinned });
      if (!res.ok) say(res.error || "Could not pin it.");
    });
    head.append(h("span", { class: "kpExpKind", text: card.pinned ? "Pinned" : "" }), h("span", { class: "kpGrow", style: "flex:1" }));
    if (entry.linked && onOpenNote) head.append(h("button", { class: "kpBtn", type: "button", text: "Open note", onClick: () => onOpenNote(entry.path) }));
    head.append(pin);
  }

  // ---- body ----
  function drawBody() {
    entry = store.get(id) || entry;
    const card = entry.card;
    panel.dataset.color = card.color;
    const keepScroll = body.scrollTop;
    body.replaceChildren();
    drawHead();
    const title = h("input", { class: "kpExpTitle", "aria-label": "Title", placeholder: "Title", value: titleOf(currentBody()) });
    title.readOnly = !editable;
    title.addEventListener("input", () => later(setTitle(currentBody(), title.value)));
    body.append(title);
    const items = checklistOf(card.body);
    if (card.kind === "list" || items.length) drawList(card, items);
    else drawText(card);
    drawAttachment(card);
    body.scrollTop = keepScroll;
    drawMeta();
    drawBar();
  }

  function drawText(card) {
    const area = h("textarea", { class: "kpExpText", "aria-label": "Note", placeholder: "Take a note…", spellcheck: "true", rows: "6" });
    area.value = restOf(card.body);
    if (!editable) {
      area.readOnly = true;
      area.setAttribute("aria-label", "Text of this note (open the note to edit it)");
    }
    const grow = () => {
      area.style.height = "auto";
      area.style.height = `${Math.max(220, area.scrollHeight)}px`;
    };
    area.addEventListener("input", () => {
      grow();
      later(setRest(currentBody(), area.value));
    });
    body.append(area);
    queueMicrotask(grow);
    if (!editable) body.append(h("div", { class: "kpMore", text: entry.linked ? "This card shows a note. Open the note to change its words." : "This note is long. Open the note to change its words." }));
    if (!area.readOnly && !area.value && !titleOf(card.body)) queueMicrotask(() => body.querySelector(".kpExpTitle")?.focus());
    else if (!area.readOnly && !area.value) queueMicrotask(() => area.focus());
  }

  function drawList(card, items) {
    const openItems = items.filter((i) => !i.done);
    const doneItems = items.filter((i) => i.done);
    const wrapItems = h("div", { class: "kpExpItems" });
    const row = (it) => {
      const box = h("button", { class: "kpBox", type: "button", "data-done": it.done ? "1" : "0", "aria-pressed": it.done ? "true" : "false", "aria-label": `${it.done ? "Untick" : "Tick"} ${it.text}` });
      box.addEventListener("click", async () => {
        await flush();
        const res = await store.tick(id, it.line, !it.done);
        if (!res.ok) say(res.error || "Could not tick that.");
      });
      const text = h("input", { class: "kpItemInput t", value: it.text.replace(/\s*[✅📅⏳]\s*\d{4}-\d\d-\d\d/gu, ""), "aria-label": "Item" });
      text.readOnly = !editable;
      text.addEventListener("change", async () => {
        await flush();
        const e = store.get(id);
        const next = setItemText(e.card.body, it.line, text.value);
        if (next == null) return say("An item can't be empty. Untick and clear it in the note instead.");
        const res = await store.setText(id, next);
        if (!res.ok) say(res.error || "Could not save this card.");
      });
      return h("div", { class: "kpItem", "data-done": it.done ? "1" : "0", style: it.indent >= 2 ? `margin-left:${Math.min(3, Math.floor(it.indent / 2)) * 24}px` : null }, box, text);
    };
    openItems.forEach((it) => wrapItems.append(row(it)));
    body.append(wrapItems);
    if (editable) {
      const add = h("input", { class: "kpItemInput", placeholder: "Add item", "aria-label": "Add an item" });
      add.addEventListener("keydown", async (ev) => {
        if (ev.key !== "Enter" || !add.value.trim()) return;
        ev.preventDefault();
        await flush();
        const text = add.value;
        add.value = "";
        const res = await store.addCheckItem(id, text);
        if (!res.ok) say(res.error || "Could not add that.");
        else queueMicrotask(() => body.querySelector('input[aria-label="Add an item"]')?.focus());
      });
      body.append(h("div", { class: "kpItem kpAddItem" }, h("span", { class: "kpPlus", "aria-hidden": "true", text: "+" }), add));
    }
    if (doneItems.length) {
      const fold = h("button", { class: "kpFold", type: "button", "aria-expanded": foldOpen ? "true" : "false", text: `${foldOpen ? "Hide" : "Show"} ${doneItems.length} done` });
      fold.addEventListener("click", () => {
        foldOpen = !foldOpen;
        drawBody();
      });
      body.append(fold);
      if (foldOpen) {
        const doneWrap = h("div", { class: "kpExpItems" });
        doneItems.forEach((it) => doneWrap.append(row(it)));
        body.append(doneWrap);
      }
    }
  }

  // ---- what the card points at ----
  function drawAttachment(card) {
    const p = card.props;
    const url = previewUrl?.();
    let name = "";
    let sub = "";
    let kind = "";
    if (card.kind === "link") {
      kind = "Link";
      name = String(p.title || p.site || hostOf(p.url) || "Link");
      sub = hostOf(p.url);
    } else if (card.kind === "file") {
      kind = "File";
      name = nameOf(p.file) || "File";
      sub = String(p.mime || "");
    } else if (card.kind === "voice") {
      kind = "Voice";
      name = nameOf(p.audio) || "Voice note";
      sub = p.duration ? String(p.duration) : "";
    } else if (card.kind === "photo" || p.image) {
      kind = p.sketch === true ? "Sketch" : "Photo";
      name = p.sketch === true ? "Sketch" : nameOf(p.image) || "Photo";
    } else return;
    const box = h("div", { class: "kpAttach" }, h("div", { class: "kpAttachHead", text: "Attached" }));
    const row = h("div", { class: "kpAttachRow" });
    if (url) row.append(h("img", { src: url, alt: "" }));
    row.append(h("div", { class: "s" }, h("b", { text: name }), sub ? h("span", { text: sub }) : null, h("span", { class: "k", text: kind })));
    box.append(row);
    body.append(box);
  }

  // ---- labels, reminder, edited ----
  function drawMeta() {
    const card = entry.card;
    meta.replaceChildren();
    const chips = h("div", { class: "kpExpChips" });
    if (card.props.remind) chips.append(h("span", { class: "kpChip", text: `Reminder ${String(card.props.remind)}` }));
    for (const l of card.labels) {
      const chip = h("button", { class: "kpChip", type: "button", title: `Remove ${l}`, "aria-label": `Remove label ${l}`, text: `${l} ×` });
      chip.addEventListener("click", async () => {
        const res = await store.patch(id, { labels: card.labels.filter((x) => x !== l) });
        if (!res.ok) say(res.error || "Could not change the labels.");
      });
      chips.append(chip);
    }
    const label = h("input", { class: "kpLabelIn", placeholder: "Add label", "aria-label": "Add label" });
    label.addEventListener("keydown", async (ev) => {
      if (ev.key !== "Enter" || !label.value.trim()) return;
      ev.preventDefault();
      const v = label.value.trim();
      if (card.labels.includes(v)) return (label.value = "");
      const res = await store.patch(id, { labels: [...card.labels, v] });
      if (!res.ok) say(res.error || "Could not change the labels.");
    });
    chips.append(label);
    const where = entry.rel ? `Saved in ${entry.rel}` : "";
    meta.append(chips, h("div", { class: "kpExpEdited", text: [editedText(entry.mtimeMs), where].filter(Boolean).join(" · ") }));
  }

  // ---- tray: colour, archive, done ----
  function drawBar() {
    const card = entry.card;
    bar.replaceChildren();
    const swatches = h("div", { class: "kpSwatches", role: "group", "aria-label": "Colour" });
    for (const c of COLORS) {
      const b = h("button", { class: "kpSwatch", type: "button", "data-c": c, "aria-label": c, "aria-pressed": card.color === c ? "true" : "false", title: c });
      b.addEventListener("click", async () => {
        const res = await store.patch(id, { color: c });
        if (!res.ok) say(res.error || "Could not change the colour.");
      });
      swatches.append(b);
    }
    bar.append(h("span", { class: "kpBarLabel", text: "Colour" }), swatches, h("span", { class: "kpGrow", style: "flex:1" }));
    const act = (label, run, { danger = false } = {}) => {
      const b = h("button", { class: danger ? "kpBtn kpDanger" : "kpBtn", type: "button", text: label });
      b.addEventListener("click", () => run(b));
      return b;
    };
    if (card.trashed) {
      bar.append(
        act("Restore", async () => {
          await flush();
          const res = await store.trash(id, false);
          if (!res.ok) return say(res.error || "Could not restore it.");
          say("Back on the wall.");
          close();
        }),
      );
      if (store.canDestroy(id)) {
        bar.append(
          act(
            confirmDelete ? "Really delete? Kept 30 days" : "Delete forever",
            async () => {
              if (!confirmDelete) {
                confirmDelete = true;
                return drawBar();
              }
              await flush();
              const res = await store.destroy(id);
              if (!res.ok) return say(res.error || "Could not delete it.");
              say("Deleted. It stays in _Quarantine for 30 days.");
              close();
            },
            { danger: true },
          ),
        );
      }
    } else {
      bar.append(
        act(card.archived ? "Unarchive" : "Archive", async () => {
          await flush();
          const res = await store.archive(id, !card.archived);
          if (!res.ok) return say(res.error || "Could not archive it.");
          say(card.archived ? "Back on the wall." : "Archived. Find it under Archive.");
          close();
        }),
        act("Trash", async () => {
          await flush();
          const res = await store.trash(id, true);
          if (!res.ok) return say(res.error || "Could not move it to Trash.");
          say("Moved to Trash. Find it under Trash.");
          close();
        }),
      );
    }
    bar.append(h("button", { class: "kpBtn primary", type: "button", text: "Done", onClick: () => close() }));
  }

  // ---- close ----
  async function close() {
    if (closed) return;
    closed = true;
    await flush();
    document.removeEventListener("keydown", onKey, true);
    unsub();
    scrim.animate?.([{ opacity: 0.35 }, { opacity: 0 }], { duration: readDuration(panel, "--dur-open"), fill: "forwards" });
    await expand(panel, fromRect, { reverse: true });
    scrim.remove();
    wrap.remove();
    hideSource(false);
    onClose?.();
  }
  const onKey = (ev) => {
    if (ev.key === "Escape") {
      ev.stopPropagation();
      ev.preventDefault();
      close();
    }
  };
  document.addEventListener("keydown", onKey, true);
  scrim.addEventListener("click", () => close());

  // another change (Claude, sync, a tick) while the card is open: redraw, unless the person is mid-sentence
  const unsub = store.subscribe(() => {
    if (closed) return;
    if (!store.get(id)) return close();
    if (pending != null) return;
    const active = document.activeElement;
    if (active && body.contains(active) && (active.tagName === "TEXTAREA" || (active.tagName === "INPUT" && active.value !== active.defaultValue))) {
      // keep what is being typed; only the top row, labels and tray are redrawn
      entry = store.get(id);
      panel.dataset.color = entry.card.color;
      drawHead();
      drawMeta();
      return drawBar();
    }
    drawBody();
  });

  drawBody();
  hideSource(true);
  expand(panel, fromRect).then(() => {
    if (!closed) (body.querySelector("textarea:not([readonly]), .kpExpTitle:not([readonly])") || panel).focus?.();
  });
  return { close, flush };
}
