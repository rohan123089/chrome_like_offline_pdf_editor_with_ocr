/**
 * An open card: expands from where it sat on the wall, edit its words, tick items, pick a colour, labels, pin, archive.
 * Changes are saved to the card's file a moment after typing stops (and at once for ticks, colours and labels).
 */
import { COLORS, checklistOf, setItemText, setTitle, titleOf } from "./cardModel.js";
import { flipDelta, prefersReducedMotion, readDuration } from "../ui/motion.js";
import { h } from "./dom.js";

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

export function openCard({ layer, store, id, fromRect, hideSource, onOpenNote, say, onClose }) {
  let entry = store.get(id);
  if (!entry) return;
  let closed = false;
  let timer = 0;
  let pending = null; // body text typed but not saved yet
  let foldOpen = false;

  const scrim = h("div", { class: "kpScrim" });
  const panel = h("div", { class: "kpExpand", role: "dialog", "aria-label": "Card", "data-color": entry.card.color });
  const wrap = h("div", { class: "kpOpenWrap" }, panel);
  const body = h("div", { class: "kpExpBody" });
  const bar = h("div", { class: "kpBar" });
  panel.append(body, bar);
  layer.append(scrim, wrap);

  const editable = !entry.linked && !entry.truncated;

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

  // ---- body ----
  function drawBody() {
    entry = store.get(id) || entry;
    const card = entry.card;
    panel.dataset.color = card.color;
    const keepScroll = body.scrollTop;
    body.replaceChildren();
    const items = checklistOf(card.body);
    if (card.kind === "list" || items.length) drawList(card, items);
    else drawText(card);
    body.scrollTop = keepScroll;
    drawBar();
  }

  function drawText(card) {
    const area = h("textarea", { class: "kpExpText", "aria-label": "Title, then the note", placeholder: "Title, then your note", spellcheck: "true" });
    area.value = card.body.replace(/^\n+/, "");
    if (!editable) {
      area.readOnly = true;
      area.setAttribute("aria-label", "Text of this note (open the note to edit it)");
    }
    area.addEventListener("input", () => later(area.value));
    body.append(area);
    if (!editable) body.append(h("div", { class: "kpMore", text: entry.linked ? "This card shows a note. Open the note to change its words." : "This note is long. Open the note to change its words." }));
    if (!area.readOnly && !area.value) queueMicrotask(() => area.focus());
  }

  function drawList(card, items) {
    const title = h("input", { class: "kpExpTitle", "aria-label": "Title", placeholder: "Title", value: titleOf(card.body) });
    title.readOnly = !editable && true;
    title.addEventListener("input", () => later(setTitle(pending ?? entry.card.body, title.value)));
    body.append(title);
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
      return h("div", { class: "kpItem", "data-done": it.done ? "1" : "0" }, box, text);
    };
    openItems.forEach((it) => wrapItems.append(row(it)));
    body.append(wrapItems);
    if (editable) {
      const add = h("input", { class: "kpItemInput", placeholder: "Add an item", "aria-label": "Add an item" });
      add.addEventListener("keydown", async (ev) => {
        if (ev.key !== "Enter" || !add.value.trim()) return;
        ev.preventDefault();
        await flush();
        const text = add.value;
        add.value = "";
        const res = await store.addCheckItem(id, text);
        if (!res.ok) say(res.error || "Could not add that.");
        else queueMicrotask(() => body.querySelector('input[placeholder="Add an item"]')?.focus());
      });
      body.append(h("div", { class: "kpItem" }, h("span", { class: "kpBox", style: "visibility:hidden" }), add));
    }
    if (doneItems.length) {
      const fold = h("button", { class: "kpFold", type: "button", "aria-expanded": foldOpen ? "true" : "false", text: `${doneItems.length} completed` });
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

  // ---- bar: colour, labels, pin, archive ----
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
    bar.append(swatches);
    for (const l of card.labels) {
      const chip = h("button", { class: "kpChip", type: "button", title: `Remove ${l}`, "aria-label": `Remove label ${l}`, text: `${l} ×` });
      chip.addEventListener("click", async () => {
        const res = await store.patch(id, { labels: card.labels.filter((x) => x !== l) });
        if (!res.ok) say(res.error || "Could not change the labels.");
      });
      bar.append(chip);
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
    bar.append(label, h("span", { class: "kpGrow", style: "flex:1" }));
    const pin = h("button", { class: "kpBtn", type: "button", "aria-pressed": card.pinned ? "true" : "false", text: card.pinned ? "Unpin" : "Pin" });
    pin.addEventListener("click", async () => {
      const res = await store.patch(id, { pinned: !card.pinned });
      if (!res.ok) say(res.error || "Could not pin it.");
    });
    const arch = h("button", { class: "kpBtn", type: "button", text: card.archived ? "Unarchive" : "Archive" });
    arch.addEventListener("click", async () => {
      await flush();
      const res = await store.archive(id, !card.archived);
      if (!res.ok) return say(res.error || "Could not archive it.");
      say(card.archived ? "Back on the wall." : "Archived. Find it under Archive.");
      close();
    });
    bar.append(pin, arch);
    if (entry.linked && onOpenNote) bar.append(h("button", { class: "kpBtn", type: "button", text: "Open note", onClick: () => onOpenNote(entry.path) }));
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
      // keep what is being typed; only the bar (colour, labels, pin) is redrawn
      entry = store.get(id);
      panel.dataset.color = entry.card.color;
      return drawBar();
    }
    drawBody();
  });

  drawBody();
  hideSource(true);
  expand(panel, fromRect).then(() => {
    if (!closed) (body.querySelector("textarea:not([readonly]), .kpItemInput[placeholder]") || panel).focus?.();
  });
  return { close, flush };
}
