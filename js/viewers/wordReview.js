/**
 * The margin beside a Word document: comments and suggested changes, in the order they appear on the page.
 * Everything here goes through the editor's own commands, so Undo, saving and Word itself all agree with it.
 */
const CSS = `
.wrRow{position:absolute;inset:0;display:flex;min-height:0}
.wrDoc{flex:1;min-width:0;position:relative}
.wrPane{flex:0 0 330px;display:flex;flex-direction:column;min-height:0;background:var(--k-bg);border-left:1px solid var(--k-line);transition:margin-right .24s cubic-bezier(.3,.7,.2,1);z-index:2}
.wrRow.shut .wrPane{margin-right:-330px;visibility:hidden;transition:margin-right .24s cubic-bezier(.3,.7,.2,1),visibility 0s .24s}
.wrTabs{display:flex;gap:2px;padding:10px 12px 0;border-bottom:1px solid var(--k-line)}
.wrTabs button{border:0;border-radius:0;background:none;font:inherit;font-size:.88rem;color:var(--k-muted);padding:7px 10px 9px;cursor:pointer;border-bottom:2px solid transparent;margin-bottom:-1px}
.wrTabs button[aria-selected=true]{color:var(--k-ink);border-bottom-color:var(--k-accent)}
.wrTabs i{font-style:normal;font-size:.78rem;opacity:.7;margin-left:4px}
.wrTools{display:flex;flex-wrap:wrap;gap:6px;padding:10px 12px 4px}
.wrBtn{border:1px solid var(--k-line);border-radius:999px;background:transparent;color:var(--k-ink);font:inherit;font-size:.8rem;padding:4px 11px;cursor:pointer;transition:background .15s ease}
.wrBtn:hover:not(:disabled){background:color-mix(in srgb,var(--k-ink) 7%,transparent)}
.wrBtn.main,.wrBtn.main:hover:not(:disabled),.wrBtn.main:focus{background:var(--k-accent);border-color:var(--k-accent);color:var(--k-on)}
.wrBtn.main:hover:not(:disabled){filter:brightness(.94)}
.wrBtn:disabled{opacity:.42;cursor:default}
.wrList{flex:1;overflow:auto;padding:8px 12px 84px;display:flex;flex-direction:column;gap:10px}
.wrSlip{--pen:var(--k-accent);position:relative;background:var(--k-surface);border-radius:2px 12px 12px 2px;padding:10px 12px 9px 15px;font-size:.87rem;line-height:1.45;cursor:pointer;box-shadow:0 1px 2px color-mix(in srgb,var(--k-ink) 13%,transparent);transition:box-shadow .18s ease,transform .18s ease}
.wrSlip::before{content:"";position:absolute;left:0;top:0;bottom:0;width:4px;border-radius:2px 0 0 2px;background:var(--pen)}
.wrSlip.on{transform:translateX(-7px);box-shadow:0 4px 14px color-mix(in srgb,var(--k-ink) 20%,transparent)}
.wrSlip.done{opacity:.62}
.wrSlip:focus-visible{outline:2px solid var(--k-accent);outline-offset:2px}
.wrWho{display:flex;gap:7px;align-items:baseline;font-size:.78rem;color:var(--k-muted)}
.wrWho b{color:var(--pen);font-weight:650}
.wrText{white-space:pre-wrap;overflow-wrap:anywhere;margin-top:2px}
.wrReply{margin-top:8px;padding-top:7px;border-top:1px dashed var(--k-line)}
.wrText ins{text-decoration:none;background:color-mix(in srgb,#2f8f5b 20%,transparent);border-radius:2px;padding:0 2px}
.wrText del{color:var(--k-muted);text-decoration-thickness:1.5px}
.wrActs{display:flex;flex-wrap:wrap;gap:5px;margin-top:9px}
.wrActs .wrBtn{font-size:.76rem;padding:3px 9px}
.wrSlip textarea{width:100%;box-sizing:border-box;min-height:62px;margin-top:7px;padding:7px 9px;border:1px solid var(--k-line);border-radius:7px;background:var(--k-bg);color:var(--k-ink);font:inherit;resize:vertical}
.wrNone{color:var(--k-muted);font-size:.87rem;line-height:1.5;padding:26px 8px;text-align:center}
.wrFoot{padding:8px 14px;border-top:1px solid var(--k-line);font-size:.78rem;color:var(--k-muted);display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.wrFoot button{border:0;background:none;color:var(--k-ink);font:inherit;text-decoration:underline;cursor:pointer;padding:0}
.wrFoot input{flex:1;min-width:120px;padding:5px 8px;border:1px solid var(--k-line);border-radius:7px;background:var(--k-surface);color:var(--k-ink);font:inherit}
@media (prefers-reduced-motion:reduce){.wrPane,.wrSlip{transition:none!important}}
`;
// One ink per person, readable on both papers.
const PENS = ["#b4532a", "#2f6f8f", "#5d7a2e", "#8a4a86", "#a0762b", "#3f6b5c", "#a33f52", "#5a5fa8"];

const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "text") el.textContent = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  el.append(...kids.flat().filter(Boolean));
  return el;
};
const btn = (text, onclick, cls = "", attrs = {}) => h("button", { type: "button", class: `wrBtn ${cls}`, text, onclick: (e) => { e.stopPropagation(); onclick(e); }, ...attrs });
const when = (iso) => {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(+d)) return "";
  const today = d.toDateString() === new Date().toDateString();
  return d.toLocaleString(undefined, today ? { hour: "numeric", minute: "2-digit" } : { month: "short", day: "numeric", ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
};
const clip = (s, n = 220) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** What a change does, in everyday words, with the words it touches. */
export function describeChange(r) {
  const words = clip(r.text || ""), gone = clip(r.replacedText || "");
  switch (r.revisionKind) {
    case "insert": return ["Added", [["ins", words]]];
    case "delete": return ["Removed", [["del", words]]];
    case "replace": return ["Replaced", [["del", gone], ["", " "], ["ins", words]]];
    case "moveFrom": return ["Moved from here", [["del", words]]];
    case "moveTo": return ["Moved to here", [["ins", words]]];
    case "paragraphMark": return [/^(delete|moveFrom)$/.test(r.item?.markDirection) ? "Joined two paragraphs" : "Started a new paragraph", []];
    case "format": {
      const names = { bold: "bold", italic: "italic", underline: "underline", strike: "strikethrough", fontFamily: "font", fontSize: "size", color: "color", highlight: "highlight", alignment: "alignment", leftIndent: "indent", rightIndent: "indent", firstLineIndent: "indent", hangingIndent: "indent", spaceBefore: "spacing", spaceAfter: "spacing", direction: "direction" };
      const what = [...new Set((r.item?.formattingChanges || []).map((c) => names[c.property] || "style"))];
      return [`Changed the ${what.length ? what.join(", ") : "formatting"}`, []];
    }
    default: {
      const names = { rowInsert: "Added a table row", rowDelete: "Removed a table row", cellInsert: "Added a table cell", cellDelete: "Removed a table cell", cellMerge: "Merged table cells", numberingInsert: "Changed the list numbering" };
      return [names[r.item?.structuralChanges?.[0]] || "Changed the layout", words ? [["", words]] : []];
    }
  }
}

/** Comments and changes as threads, in page order. Pure, for tests. */
export function threadsOf(items) {
  const comments = items.filter((i) => i.kind === "comment"), changes = items.filter((i) => i.kind === "revision");
  const byId = new Map(comments.map((c) => [c.id, c]));
  const top = (c) => { const seen = new Set(); while (c.parentId && byId.has(c.parentId) && !seen.has(c.id)) { seen.add(c.id); c = byId.get(c.parentId); } return c; };
  const replies = (test) => comments.filter(test).sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")));
  return {
    comments: comments.filter((c) => top(c) === c && !c.parentRevisionId).map((c) => ({ ...c, replies: replies((r) => r !== c && top(r) === c) })),
    changes: changes.map((c) => ({ ...c, replies: replies((r) => { const t = top(r); return t.parentRevisionId && (t.parentRevisionId === c.id || c.replyIds.includes(t.id)); }) })),
  };
}

/**
 * @param {{ host: HTMLElement, getEditor: () => any, author: string, readOnly: boolean, onAuthor: (name: string) => void, onState: (s: {comments:number, changes:number, open:boolean}) => void }} o
 */
export function createWordReview({ host, getEditor, author, readOnly, onAuthor, onState }) {
  if (!document.getElementById("wordReviewCss")) document.head.append(h("style", { id: "wordReviewCss", text: CSS }));
  const doc = h("div", { class: "wrDoc" }), tabs = h("div", { class: "wrTabs", role: "tablist" }), tools = h("div", { class: "wrTools" }), list = h("div", { class: "wrList" }), foot = h("div", { class: "wrFoot" });
  const pane = h("aside", { class: "wrPane", "aria-label": "Comments and changes" }, tabs, tools, list, foot);
  const row = h("div", { class: "wrRow shut" }, doc, pane);
  host.replaceChildren(row);

  let editor = null, offs = [], timer = 0, seen = "", tab = "comments", open = false, first = true, naming = false, gone = false;
  let draft = null; // { kind: "new"|"reply"|"edit", key, text, pin, was }
  let doomed = ""; // key of the comment whose Delete was pressed once
  let note = "", showDone = false;
  const pens = new Map();
  const penOf = (name) => { if (!pens.has(name)) pens.set(name, PENS[pens.size % PENS.length]); return pens.get(name); };

  function act(run, { quiet = false } = {}) {
    let r;
    try { r = run(); } catch (error) { r = { ok: false, reason: error?.message }; }
    note = r?.ok === false && !quiet ? "That couldn't be done here. The document may be protected, or that part changed." : "";
    if (r?.ok === false) console.warn("[word review]", r.code || "", r.reason || "");
    refresh(true);
    return r?.ok !== false;
  }

  function endDraft() {
    if (draft?.pin) editor?.releaseSelection(draft.pin);
    draft = null;
  }
  function startComment() {
    if (readOnly || !editor) return;
    if (!author) { naming = true; setOpen(true); refresh(true); return; }
    if (editor.snapshot().selectionCollapsed) { // nothing to pin the comment to
      endDraft(); tab = "comments"; setOpen(true); note = "Select the words you want to comment on first."; refresh(true); return;
    }
    note = ""; endDraft();
    draft = { kind: "new", text: "", pin: editor.retainSelection() };
    tab = "comments";
    setOpen(true);
    refresh(true);
  }
  function commitDraft() {
    const d = draft, text = d.text.trim();
    if (!text) return;
    const ok = act(() => {
      if (d.kind === "new") { const done = editor.addComment(text); if (done?.ok !== false && d.pin) { editor.releaseSelection(d.pin); d.pin = null; } return done; }
      if (d.kind === "reply") return editor.replyToReviewItem(d.key, text);
      return editor.setCommentText(d.key, text, { expectedText: d.was });
    });
    if (ok) { draft = null; refresh(true); editor.focus?.(); }
  }
  function draftBox(label) {
    const box = h("textarea", { "aria-label": label, placeholder: label });
    box.value = draft.text;
    const ok = btn(draft.kind === "edit" ? "Save" : draft.kind === "reply" ? "Reply" : "Comment", commitDraft, "main", { disabled: !draft.text.trim() });
    box.addEventListener("input", () => { draft.text = box.value; ok.disabled = !box.value.trim(); });
    box.addEventListener("click", (e) => e.stopPropagation());
    box.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); commitDraft(); }
      if (e.key === "Escape") { e.preventDefault(); endDraft(); refresh(true); editor.focus?.(); }
    });
    queueMicrotask(() => { if (box.isConnected && document.activeElement !== box) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); } });
    return [box, h("div", { class: "wrActs" }, ok, btn("Cancel", () => { endDraft(); refresh(true); }))];
  }

  const whoLine = (i, extra) => h("div", { class: "wrWho" }, h("b", { text: i.author || "Unknown" }), h("span", { text: [when(i.date), extra].filter(Boolean).join(" · ") }));
  function commentBody(c) {
    if (draft?.kind === "edit" && draft.key === c.key) return draftBox("Edit your comment");
    return [h("div", { class: "wrText", text: c.text })];
  }
  function commentActs(c, { top = false } = {}) {
    if (readOnly) return null;
    const mine = c.author === author;
    return h("div", { class: "wrActs" },
      top && !c.resolved && btn("Reply", () => begin("reply", c)),
      top && btn(c.resolved ? "Reopen" : "Mark done", () => act(() => editor.setCommentResolved(c.key, !c.resolved))),
      mine && btn("Edit", () => begin("edit", c)),
      btn(doomed === c.key ? (top && c.replies?.length ? "Delete with replies?" : "Delete for good?") : "Delete", () => {
        if (doomed !== c.key) { doomed = c.key; refresh(true); return; }
        doomed = ""; act(() => editor.deleteReviewItem(c.key));
      }));
  }
  function begin(kind, c) {
    if (!author) { naming = true; refresh(true); return; }
    endDraft();
    draft = { kind, key: c.key, text: kind === "edit" ? c.text : "", was: kind === "edit" ? c.text : undefined };
    refresh(true);
  }
  function slip(i, cls, ...kids) {
    const el = h("article", { class: `wrSlip ${i.isActive ? "on" : ""} ${cls}`, style: `--pen:${penOf(i.author || "")}`, tabindex: "0", "data-key": i.key,
      onclick: () => { if (!i.isActive && !String(getSelection())) act(() => editor.setActiveReviewItem(i.key), { quiet: true }); },
      onkeydown: (e) => { if (e.key === "Enter" && e.target === el) act(() => editor.setActiveReviewItem(i.key), { quiet: true }); } }, ...kids);
    return el;
  }
  const replyBlocks = (i) => i.replies.map((r) => h("div", { class: "wrReply", style: `--pen:${penOf(r.author || "")}` }, whoLine(r), commentBody(r), draft?.key === r.key ? null : commentActs(r)));
  const replyDraft = (i) => (draft?.kind === "reply" && draft.key === i.key ? h("div", { class: "wrReply" }, draftBox("Write a reply")) : null);

  function drawComments(threads) {
    const openOnes = threads.comments.filter((c) => !c.resolved), done = threads.comments.filter((c) => c.resolved);
    const one = (c) => slip(c, c.resolved ? "done" : "", whoLine(c, c.resolved ? "Done" : ""), commentBody(c), draft?.key === c.key ? null : commentActs(c, { top: true }), replyBlocks(c), replyDraft(c));
    tools.replaceChildren(...(readOnly ? [] : [btn("Comment on selected text", startComment, "main")]), ...(done.length ? [btn(showDone ? "Hide done" : `Show done (${done.length})`, () => { showDone = !showDone; refresh(true); })] : []));
    const slips = [draft?.kind === "new" ? h("article", { class: "wrSlip on", style: `--pen:${penOf(author)}` }, h("div", { class: "wrWho" }, h("b", { text: author })), draftBox("Write a comment")) : null, ...(showDone ? threads.comments : openOnes).map(one)].filter(Boolean);
    list.append(...(slips.length ? slips : [h("div", { class: "wrNone", text: readOnly ? "No comments in this document." : "No comments yet. Select some words, then press Comment on selected text." })]));
  }
  function drawChanges(threads) {
    const suggesting = editor?.getEditingMode?.() === "suggesting", any = threads.changes.some((c) => !c.readOnly);
    const all = (action) => act(() => editor.exec({ type: "resolveAllReviewChanges", action, scope: "document" }));
    tools.replaceChildren(...(readOnly ? [] : [
      btn(suggesting ? "Suggesting: on" : "Suggest changes", () => { if (!author) { naming = true; refresh(true); return; } act(() => editor.setEditingMode(suggesting ? "editing" : "suggesting")); }, suggesting ? "main" : "", { "aria-pressed": String(suggesting) }),
      btn("Accept all", () => all("accept"), "", { disabled: !any }), btn("Reject all", () => all("reject"), "", { disabled: !any })]));
    const slips = threads.changes.map((c) => {
      const [what, parts] = describeChange(c);
      return slip(c, "", whoLine(c, what), parts.length ? h("div", { class: "wrText" }, parts.map(([tag, t]) => (tag ? h(tag, { text: t }) : t))) : null,
        readOnly ? null : c.readOnly ? h("div", { class: "wrWho", text: "Kula can't accept or reject this kind of change. Use Word for this one." })
          : h("div", { class: "wrActs" }, btn("Accept", () => act(() => editor.acceptReviewItem(c.key))), btn("Reject", () => act(() => editor.rejectReviewItem(c.key))), btn("Reply", () => begin("reply", c))),
        replyBlocks(c), replyDraft(c));
    });
    list.append(...(slips.length ? slips : [h("div", { class: "wrNone", text: suggesting ? "Your edits will show up here as suggestions." : "No suggested changes. Turn on Suggest changes to have your edits marked instead of made." })]));
  }
  function drawFoot() {
    if (naming) {
      const input = h("input", { type: "text", maxlength: 60, placeholder: "Your name", "aria-label": "Your name on comments" });
      input.value = author;
      const save = () => { const name = input.value.trim(); if (!name) return; author = name; naming = false; onAuthor(name); refresh(true); };
      input.addEventListener("keydown", (e) => { if (e.key === "Enter") save(); if (e.key === "Escape") { naming = false; refresh(true); } });
      foot.replaceChildren(input, btn("Save", save, "main"));
      queueMicrotask(() => input.isConnected && input.focus());
    } else foot.replaceChildren(...(note ? [h("span", { role: "status", text: note })] : readOnly ? [h("span", { text: "View only" })] : [h("span", { text: author ? `Writing as ${author}.` : "Add your name to comment." }), h("button", { type: "button", text: author ? "Change" : "Add name", onclick: () => { naming = true; refresh(true); } })]));
  }

  function refresh(force = false) {
    clearTimeout(timer); timer = 0;
    if (gone || !editor) return;
    let items = [];
    try { items = editor.getReviewItems(); } catch (error) { console.warn("[word review] list", error); }
    const mode = editor.getEditingMode?.();
    const now = JSON.stringify([mode, items.map((i) => [i.key, i.author, i.text, i.replacedText, i.resolved, i.isActive, i.replyIds, i.parentId])]);
    if (!force && now === seen) return;
    const typing = draft && pane.contains(document.activeElement) && document.activeElement.tagName === "TEXTAREA";
    if (!force && typing) { seen = ""; timer = setTimeout(refresh, 600); return; } // never redraw under someone's typing
    const jumped = !force && now !== seen;
    seen = now;
    const threads = threadsOf(items), counts = { comments: threads.comments.filter((c) => !c.resolved).length, changes: threads.changes.length };
    if (first) { first = false; if (counts.comments || counts.changes) { tab = counts.comments ? "comments" : "changes"; setOpen(true); } }
    const active = items.find((i) => i.isActive);
    if (jumped && active && !draft) tab = active.kind === "revision" || (active.parentRevisionId && !threads.comments.some((c) => c.key === active.key)) ? "changes" : "comments";
    tabs.replaceChildren(...[["comments", "Comments"], ["changes", "Changes"]].map(([id, label]) => h("button", { type: "button", role: "tab", "aria-selected": String(tab === id), onclick: () => { tab = id; doomed = ""; refresh(true); } }, label, h("i", { text: counts[id] || "" }))));
    const at = list.scrollTop;
    list.replaceChildren();
    (tab === "comments" ? drawComments : drawChanges)(threads);
    list.scrollTop = at;
    drawFoot();
    if (jumped) list.querySelector(".wrSlip.on")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    onState({ ...counts, open });
  }
  const soon = () => { if (!timer) timer = setTimeout(refresh, 120); };

  function setOpen(on) { open = on; row.classList.toggle("shut", !on); }
  pane.addEventListener("keydown", (e) => { if (e.key !== "Escape") e.stopPropagation(); });

  // The document loads a moment after the editor appears.
  const boot = setInterval(() => {
    const e = getEditor();
    if (!e || gone) return;
    clearInterval(boot);
    editor = e;
    for (const ev of ["change", "selectionChange", "reviewItemReveal", "reviewDecision"]) { const off = e.on(ev, soon); if (typeof off === "function") offs.push(off); }
    if (!readOnly) { const off = e.setCommentDraftChrome?.({ onRequest: startComment }); if (typeof off === "function") offs.push(off); }
    refresh(true); first = true; soon();
  }, 60);

  return {
    doc,
    toggle() { setOpen(!open); refresh(true); },
    get open() { return open; },
    destroy() { gone = true; clearInterval(boot); clearTimeout(timer); for (const off of offs) off(); },
  };
}
