/**
 * An open card: expands from where it sat on the wall. Title, words or checklist, what the card points at (link, file,
 * photo, voice), its labels and reminder, and a tray with colour, pin, archive and trash.
 * Changes are saved to the card's file a moment after typing stops (and at once for ticks, colours and labels).
 * Click the scrim (or press Esc) to close — there is no Done button.
 */
import { COLORS, checklistOf, setItemText, setTitle, titleOf, restOf, setRest, listFromText } from "./cardModel.js";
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

export function openCard({ layer, store, id, fromRect, hideSource, onOpenNote, say, onClose, previewUrl, insert }) {
  let entry = store.get(id);
  if (!entry) return;
  let closed = false;
  let timer = 0;
  let pending = null; // body text typed but not saved yet
  let foldOpen = false;
  let confirmDelete = false; // Delete forever asks once more
  let colorsOpen = false;
  let plusOpen = false;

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

  // ---- labels, reminder, edited (no filepath — the wall already knows where it lives) ----
  let labelOpen = false;
  function drawMeta() {
    const card = entry.card;
    meta.replaceChildren();
    const chips = h("div", { class: "kpExpChips" });
    if (card.props.remind) chips.append(h("span", { class: "kpChip", text: `Reminder ${String(card.props.remind)}` }));
    for (const l of card.labels) {
      const chip = h("button", { class: "kpChip", type: "button", title: `Remove ${l}`, "aria-label": `Remove label ${l}` }, h("span", { text: l }), h("span", { class: "kpChipX", "aria-hidden": "true", text: "×" }));
      chip.addEventListener("click", async () => {
        const res = await store.patch(id, { labels: card.labels.filter((x) => x !== l) });
        if (!res.ok) say(res.error || "Could not change the labels.");
      });
      chips.append(chip);
    }
    if (labelOpen) {
      const label = h("input", { class: "kpLabelIn", placeholder: "Label name", "aria-label": "Add label" });
      const finish = async (commit) => {
        const v = label.value.trim();
        labelOpen = false;
        if (commit && v && !card.labels.includes(v)) {
          const res = await store.patch(id, { labels: [...card.labels, v] });
          if (!res.ok) say(res.error || "Could not change the labels.");
          return;
        }
        drawMeta();
      };
      label.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          finish(true);
        } else if (ev.key === "Escape") {
          ev.preventDefault();
          ev.stopPropagation();
          finish(false);
        }
      });
      label.addEventListener("blur", () => finish(Boolean(label.value.trim())));
      chips.append(label);
      queueMicrotask(() => label.focus());
    } else {
      const add = h("button", { class: "kpLabelAdd", type: "button", "aria-label": "Add label", title: "Add label", text: "+ Label" });
      add.addEventListener("click", () => {
        labelOpen = true;
        drawMeta();
      });
      chips.append(add);
    }
    const when = editedText(entry.mtimeMs);
    if (when) meta.append(chips, h("div", { class: "kpExpEdited", text: when }));
    else meta.append(chips);
  }

  async function makeChecklist() {
    await flush();
    entry = store.get(id) || entry;
    if (!editable) return say("Open the note to turn it into a checklist.");
    const body = currentBody();
    if (entry.card.kind === "list" || checklistOf(body).length) {
      say("Already a checklist — add items below.");
      return drawBody();
    }
    const title = titleOf(body);
    const rest = restOf(body);
    const items = listFromText(rest);
    const next = title ? (items ? `${title}\n\n${items}` : `${title}\n`) : items || "";
    pending = null;
    const textRes = await store.setText(id, next.endsWith("\n") ? next : `${next}\n`);
    if (!textRes.ok) return say(textRes.error || "Could not make a checklist.");
    const kindRes = await store.patch(id, { kind: "list" });
    if (!kindRes.ok) return say(kindRes.error || "Could not make a checklist.");
    say("Checklist ready.");
  }

  async function appendVoice(text) {
    await flush();
    const body = currentBody();
    const next = body && !/\s$/.test(body) ? `${body.replace(/\s+$/, "")} ${text}` : `${body || ""}${text}`;
    pending = null;
    const res = await store.setText(id, next.endsWith("\n") ? next : `${next}\n`);
    if (!res.ok) say(res.error || "Could not add what you said.");
  }

  // ---- tray: +, colour circle, archive, trash (click away / Esc closes) ----
  function drawBar() {
    const card = entry.card;
    bar.replaceChildren();
    if (editable && insert) {
      const plusWrap = h("div", { class: "kpPlusWrap" });
      const plusBtn = h("button", { class: "kpIconBtn", type: "button", "aria-label": "Add to this note", title: "Add to this note", "aria-haspopup": "menu", "aria-expanded": plusOpen ? "true" : "false" }, icon("plus"));
      const plusMenu = h("div", { class: "kpPlusMenu", role: "menu", "aria-label": "Add to this note", hidden: !plusOpen });
      const row = (label, ico, run) => {
        const b = h("button", { class: "kpPlusItem", type: "button", role: "menuitem" }, icon(ico), h("span", { text: label }));
        b.addEventListener("click", async () => {
          plusOpen = false;
          drawBar();
          await flush();
          await run();
        });
        return b;
      };
      const items = [
        row("Checklist", "check", makeChecklist),
        row("Link", "link", () => insert.link()),
        row("Photos", "photo", () => insert.photo()),
        row("Files", "file", () => insert.file()),
        row("Sketch", "pen", () => insert.sketch()),
      ];
      if (insert.voiceSupported) {
        items.push(
          row("Voice", "mic", async () => {
            const r = await insert.voice();
            if (r?.ok && r.text) await appendVoice(r.text);
          }),
        );
      }
      plusMenu.replaceChildren(...items);
      plusBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        plusOpen = !plusOpen;
        colorsOpen = false;
        drawBar();
      });
      plusWrap.append(plusBtn, plusMenu);
      bar.append(plusWrap);
    }
    const pick = h("div", { class: "kpColorPick", "data-open": colorsOpen ? "1" : "0" });
    const now = h("button", {
      class: "kpSwatch kpColorNow",
      type: "button",
      "data-c": card.color || "plain",
      "aria-label": "Colour",
      "aria-expanded": colorsOpen ? "true" : "false",
      title: "Colour",
    });
    now.addEventListener("click", (ev) => {
      ev.stopPropagation();
      colorsOpen = !colorsOpen;
      plusOpen = false;
      pick.dataset.open = colorsOpen ? "1" : "0";
      now.setAttribute("aria-expanded", colorsOpen ? "true" : "false");
      const menu = bar.querySelector(".kpPlusMenu");
      if (menu) menu.hidden = true;
      const pb = bar.querySelector(".kpPlusWrap .kpIconBtn");
      pb?.setAttribute("aria-expanded", "false");
    });
    const tray = h("div", { class: "kpColorTray", role: "group", "aria-label": "Pick a colour" });
    for (const c of COLORS) {
      if (c === (card.color || "plain")) continue;
      const b = h("button", { class: "kpSwatch", type: "button", "data-c": c, "aria-label": c, title: c, tabindex: colorsOpen ? "0" : "-1" });
      b.addEventListener("click", async (ev) => {
        ev.stopPropagation();
        colorsOpen = false;
        const res = await store.patch(id, { color: c });
        if (!res.ok) say(res.error || "Could not change the colour.");
      });
      tray.append(b);
    }
    pick.append(now, tray);
    bar.append(pick, h("span", { class: "kpGrow", style: "flex:1" }));
    const iconAct = (label, ico, run) => {
      const b = h("button", { class: "kpIconBtn", type: "button", "aria-label": label, title: label }, icon(ico));
      b.addEventListener("click", () => run(b));
      return b;
    };
    if (card.trashed) {
      bar.append(
        iconAct("Restore", "restore", async () => {
          await flush();
          const res = await store.trash(id, false);
          if (!res.ok) return say(res.error || "Could not restore it.");
          say("Back on the wall.");
          close();
        }),
      );
      if (store.canDestroy(id)) {
        const del = h("button", { class: confirmDelete ? "kpBtn kpDanger" : "kpIconBtn", type: "button", "aria-label": confirmDelete ? "Really delete? Kept 30 days" : "Delete forever", title: confirmDelete ? "Really delete? Kept 30 days" : "Delete forever" });
        if (confirmDelete) del.textContent = "Delete forever";
        else del.append(icon("trash"));
        del.addEventListener("click", async () => {
          if (!confirmDelete) {
            confirmDelete = true;
            return drawBar();
          }
          await flush();
          const res = await store.destroy(id);
          if (!res.ok) return say(res.error || "Could not delete it.");
          say("Deleted. It stays in _Quarantine for 30 days.");
          close();
        });
        bar.append(del);
      }
    } else {
      bar.append(
        iconAct(card.archived ? "Unarchive" : "Archive", "archive", async () => {
          await flush();
          const res = await store.archive(id, !card.archived);
          if (!res.ok) return say(res.error || "Could not archive it.");
          say(card.archived ? "Back on the wall." : "Archived. Find it under Archive.");
          close();
        }),
        iconAct("Trash", "trash", async () => {
          await flush();
          const res = await store.trash(id, true);
          if (!res.ok) return say(res.error || "Could not move it to Trash.");
          say("Moved to Trash. Find it under Trash.");
          close();
        }),
      );
    }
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
  panel.addEventListener("pointerdown", (ev) => {
    if (plusOpen && !ev.target.closest?.(".kpPlusWrap")) {
      plusOpen = false;
      const menu = bar.querySelector(".kpPlusMenu");
      if (menu) menu.hidden = true;
      bar.querySelector(".kpPlusWrap .kpIconBtn")?.setAttribute("aria-expanded", "false");
    }
    if (!colorsOpen) return;
    if (ev.target.closest?.(".kpColorPick")) return;
    colorsOpen = false;
    const pick = bar.querySelector(".kpColorPick");
    const now = bar.querySelector(".kpColorNow");
    if (pick) pick.dataset.open = "0";
    now?.setAttribute("aria-expanded", "false");
  });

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
