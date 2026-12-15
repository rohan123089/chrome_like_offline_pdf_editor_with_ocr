import { approvalKindLabel, approvalTs, coalesceVersions, conflictHelp, groupApprovals, shortDir, splitPath, toolLabel, entryTs, filterBatches, findCollisions, groupBatches, normalizeActor, pendingCount, readLastSeen, sortApprovals, writeLastSeen } from "./journalModel.js";

/**
 * History + Changes panel (J3). Framework-free; no DOM access at import time.
 * api = window.electronAPI?.journal  { changes, history, undoBatch, blob, versionText, restoreVersion, health, lastAiBatch }
 */

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

function ago(ts) {
  if (!ts) return "";
  const min = Math.round((Date.now() - ts) / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const hours = Math.round(min / 60);
  if (hours < 48) return `${hours} h ago`;
  return new Date(ts).toLocaleDateString();
}

const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const HASHY = /^[0-9a-f]{40}$|^[0-9a-f]{64}$/i;

export function createHistoryPanel({ api, getOpenPath = () => "", onOpenPath = () => {}, storage } = {}) {
  let store = storage;
  if (store === undefined) {
    try { store = globalThis.localStorage; } catch { store = null; }
  }
  const state = {
    tab: "note", entries: [], truncated: false, health: null, status: "", conflict: null,
    approvals: [], pending: 0, failOpen: false, apprShown: {}, apprNotes: {}, apprProgress: "", showResolved: false, policy: "", apprBusy: "", filter: "all", client: "", taskId: "", text: "", lastSeen: readLastSeen(store), notePath: "", busy: false, expanded: new Set(),
    /** id → { loading, text, diff, error, hash } for Docs-style snapshot panes */
    snapshots: {},
  };
  const el = h("div", { class: "kula-journal" });
  let destroyed = false;

  const setStatus = (msg) => { state.status = msg; render(); };

  async function load() {
    if (!api) return;
    try {
      state.health = (await api.health?.()) || null;
    } catch { state.health = null; }
    try {
      if (state.tab === "approvals") {
        await loadApprovals();
      } else if (state.tab === "note") {
        state.notePath = state.pathOverride || getOpenPath() || "";
        const r = state.notePath ? await api.history({ path: state.notePath }) : { entries: [] };
        state.entries = r?.entries || [];
        // history() answers with the vault-relative path the entries use; match rows on that.
        state.noteRel = r?.path && r.path !== state.notePath ? r.path : state.notePath;
      } else {
        const r = await api.changes({ limit: 500 });
        state.entries = r?.entries || [];
        state.truncated = Boolean(r?.truncated);
      }
      state.error = "";
    } catch (err) {
      state.error = err?.message || "Could not read history";
      state.entries = [];
    }
    if (!destroyed) render();
  }

  async function loadApprovals() {
    if (!api?.approvals) { state.approvals = []; return; }
    const r = await api.approvals({ state: state.showResolved ? "all" : "pending" });
    state.approvals = Array.isArray(r?.items) ? r.items : [];
    state.pending = pendingCount(state.approvals);
    if (api.getPolicy && !state.policy) {
      try { state.policy = (await api.getPolicy()) || ""; } catch { state.policy = ""; }
    }
  }

  async function refreshPendingCount() {
    if (!api?.approvals) return;
    try {
      const r = await api.approvals({ state: "pending" });
      state.pending = pendingCount(r?.items);
      if (!destroyed) render();
    } catch { /* badge is best-effort */ }
  }

  /** Apply or reject one item. Returns the result; the list is updated in place (no full reload). */
  async function applyOne(item, decision, force = false) {
    const r = await api.resolveApproval({ id: item.id, vaultRoot: item.vaultRoot, state: decision, force });
    if (r?.ok === false && r.error !== "already_resolved") {
      if (r.conflicts?.length) state.apprNotes[item.id] = conflictHelp(r, item);
      else state.apprNotes[item.id] = { text: `Could not ${decision === "approved" ? "approve" : "reject"}: ${r.error || "unknown error"}`, fix: "" };
      return r;
    }
    delete state.apprNotes[item.id];
    if (state.showResolved) item.state = decision;
    else state.approvals = state.approvals.filter((x) => x.id !== item.id);
    state.pending = Math.max(0, state.pending - 1);
    return r;
  }

  async function resolveItem(item, decision, force = false) {
    if (state.apprBusy || !api.resolveApproval) return;
    state.apprBusy = item.id;
    render();
    try {
      const r = await applyOne(item, decision, force);
      if (r?.ok !== false) {
        state.status = decision === "rejected" ? "Rejected — nothing was changed." : r.alreadyDone ? "Already done — cleared." : `Approved — applied ${plural(r?.applied?.length || 0, "file")}.`;
      } else state.status = "";
    } catch (err) {
      state.apprNotes[item.id] = { text: `Failed: ${err?.message || err}`, fix: "" };
    }
    state.apprBusy = "";
    render();
  }

  /** Approve or reject a whole group, one at a time so a failure only stops that item. */
  async function resolveGroup(group, decision) {
    if (state.apprBusy || !api.resolveApproval) return;
    const todo = group.items.filter((it) => (it.state || "pending") === "pending");
    state.apprBusy = "group";
    let ok = 0;
    let failed = 0;
    for (let i = 0; i < todo.length; i += 1) {
      state.apprProgress = `${decision === "approved" ? "Approving" : "Rejecting"} ${i + 1} of ${todo.length}…`;
      render();
      try {
        const r = await applyOne(todo[i], decision);
        if (r?.ok === false) failed += 1; else ok += 1;
      } catch (err) {
        failed += 1;
        state.apprNotes[todo[i].id] = { text: `Failed: ${err?.message || err}`, fix: "" };
      }
      await new Promise((res) => setTimeout(res, 0)); // let the UI breathe
    }
    state.apprProgress = "";
    state.apprBusy = "";
    state.status = `${decision === "approved" ? "Approved" : "Rejected"} ${ok}${failed ? `, ${failed} need a look (see the notes below)` : ""}.`;
    render();
  }

  async function changePolicy(p) {
    if (!api?.setPolicy || p === state.policy) return;
    const prev = state.policy;
    state.policy = p;
    render();
    try {
      await api.setPolicy(p);
      state.status = p === "edits" ? "Now asking for every AI edit to an existing note." : "Now asking only for risky changes.";
    } catch (err) { state.policy = prev; state.status = `Could not change setting: ${err?.message || err}`; }
    render();
  }

  async function undo(batchId, resolve) {
    if (state.busy) return;
    state.busy = true;
    state.status = "Restoring…";
    render();
    try {
      const r = await api.undoBatch(resolve ? { batchId, resolve } : { batchId });
      if (r?.conflicts?.length && !resolve) {
        state.conflict = { batchId, conflicts: await resolveConflictText(r.conflicts) };
        state.status = "";
      } else if (r?.ok === false && !r?.restored?.length) {
        state.status = "Nothing was restored.";
      } else {
        state.conflict = null;
        const n = r?.restored?.length || 0;
        const skipped = r?.skipped?.length ? `, ${r.skipped.length} skipped` : "";
        state.status = `Restored ${plural(n, "file")}${skipped}`;
      }
    } catch (err) {
      state.status = `Undo failed: ${err?.message || err}`;
    }
    state.busy = false;
    await load();
  }

  async function resolveConflictText(conflicts) {
    const out = [];
    for (const c of conflicts) {
      const row = { path: c.path };
      for (const k of ["current", "before"]) {
        let v = c[k];
        if (typeof v === "string" && HASHY.test(v) && api.blob) {
          try { v = await api.blob({ hash: v }); } catch { v = null; }
        }
        row[k] = v == null ? "(not available)" : String(v);
      }
      out.push(row);
    }
    return out;
  }

  async function undoLastAi() {
    try {
      const r = await api.lastAiBatch();
      const id = r?.batchId || r?.batch_id || r?.id;
      if (!id) return setStatus("No AI changes to undo.");
      await undo(id);
    } catch (err) {
      setStatus(`Undo failed: ${err?.message || err}`);
    }
  }

  function markSeen() {
    const newest = state.entries.reduce((m, e) => Math.max(m, entryTs(e)), 0);
    if (newest) writeLastSeen(store, newest);
  }

  /* ---------- rendering ---------- */
  function actorChip(actor) {
    return h("span", { class: `kj-chip kj-${actor.kind}` }, actor.label);
  }

  async function loadSnapshot(row) {
    const id = row.id;
    if (!api?.versionText && !api?.blob) {
      state.snapshots[id] = { loading: false, text: "", diff: "", error: "Snapshot text isn't available in this build.", hash: "" };
      render();
      return;
    }
    state.snapshots[id] = { ...(state.snapshots[id] || {}), loading: true, error: "" };
    render();
    try {
      let text = "";
      let hash = row.hash || "";
      let before = "";
      if (api.versionText) {
        const after = await api.versionText({
          path: state.notePath,
          hash: row.hash || undefined,
          batchId: row.hash ? undefined : row.batchId,
          which: "after",
        });
        if (after?.error && !after?.text) throw new Error(after.error === "not_found" ? "That snapshot is missing." : after.error);
        text = after?.text ?? "";
        hash = after?.hash || hash;
        if (row.baseHash || row.batchId) {
          const b = await api.versionText({
            path: state.notePath,
            hash: row.baseHash || undefined,
            batchId: row.baseHash ? undefined : row.batchId,
            which: "before",
          });
          before = b?.text ?? "";
        }
      } else {
        text = (row.hash && await api.blob({ path: state.notePath, hash: row.hash })) || "";
        before = (row.baseHash && await api.blob({ path: state.notePath, hash: row.baseHash })) || "";
      }
      let diff = "";
      if (before || text) {
        // Lightweight unified-ish preview (full LCS lives in main); enough to scan a version.
        const a = String(before).split("\n");
        const b = String(text).split("\n");
        const lines = [];
        const max = Math.max(a.length, b.length);
        for (let i = 0; i < max && lines.length < 400; i += 1) {
          if (a[i] === b[i]) continue;
          if (a[i] != null && b[i] == null) lines.push(`-${a[i]}`);
          else if (a[i] == null && b[i] != null) lines.push(`+${b[i]}`);
          else if (a[i] !== b[i]) { lines.push(`-${a[i]}`); lines.push(`+${b[i]}`); }
        }
        diff = lines.join("\n");
      }
      state.snapshots[id] = { loading: false, text, diff, error: "", hash };
    } catch (err) {
      state.snapshots[id] = { loading: false, text: "", diff: "", error: err?.message || "Could not load snapshot", hash: row.hash || "" };
    }
    if (!destroyed) render();
  }

  async function restoreRow(row) {
    if (state.busy || !api?.restoreVersion) return;
    state.busy = true;
    state.status = "Restoring…";
    render();
    try {
      const snap = state.snapshots[row.id];
      const r = await api.restoreVersion({
        path: state.notePath,
        hash: snap?.hash || row.hash || undefined,
        batchId: (snap?.hash || row.hash) ? undefined : row.batchId,
        which: "after",
      });
      if (r?.unchanged) state.status = "Already at this version.";
      else if (r?.ok === false) state.status = r?.error ? `Could not restore: ${r.error}` : "Could not restore.";
      else state.status = "Restored — you can undo from Changes.";
    } catch (err) {
      state.status = `Restore failed: ${err?.message || err}`;
    }
    state.busy = false;
    await load();
  }

  function renderNote() {
    if (!state.notePath) return h("p", { class: "kj-empty" }, "Open a note to see its history.");
    const rows = coalesceVersions(state.entries, state.noteRel || state.notePath);
    if (!rows.length) return h("p", { class: "kj-empty" }, "No recorded versions for this note yet.");
    return h("ul", { class: "kj-list" }, rows.map((r) => {
      const open = state.expanded.has(r.id);
      const snap = state.snapshots[r.id];
      const label = r.coalesced && r.count > 1 ? "Editing" : toolLabel(r.op === "restore" ? "restore" : (r.tool || r.op), { created: r.created });
      const reason = r.coalesced && r.count > 1 ? `${r.count} saves` : (r.reason && !/^md_|^file_/.test(r.reason) ? r.reason : "");
      return h("li", { class: "kj-row" },
        h("button", {
          type: "button", class: "kj-rowhead", "aria-expanded": String(open),
          onclick: () => {
            if (open) state.expanded.delete(r.id);
            else {
              state.expanded.add(r.id);
              if (!state.snapshots[r.id]) void loadSnapshot(r);
            }
            render();
          },
        }, actorChip(r.actor), h("span", { class: "kj-op" }, label), h("span", { class: "kj-reason" }, reason), h("time", { class: "kj-time", title: new Date(r.ts).toLocaleString() }, ago(r.ts))),
        open ? h("div", { class: "kj-snap" },
          snap?.loading ? h("p", { class: "kj-meta" }, "Loading snapshot…") : null,
          snap?.error ? h("p", { class: "kj-empty" }, snap.error) : null,
          snap && !snap.loading && !snap.error ? h("div", {},
            h("div", { class: "kj-plabel" }, "Version text"),
            h("pre", { class: "kj-pane kj-snaptext" }, snap.text || "(empty)"),
            snap.diff ? h("div", {}, h("div", { class: "kj-plabel" }, "Changes in this version"), h("pre", { class: "kj-diff" }, snap.diff)) : h("p", { class: "kj-meta" }, "No line changes vs the previous version."),
            r.restorable && api?.restoreVersion ? h("div", { class: "kj-actions" },
              h("button", { type: "button", class: "kj-btn kj-primary", disabled: state.busy, onclick: () => restoreRow(r) }, "Restore this version")) : null,
          ) : null,
        ) : null);
    }));
  }

  function renderChanges() {
    const all = groupBatches(state.entries);
    const clients = [...new Set(all.filter((b) => b.actor.kind !== "human").map((b) => b.client).filter(Boolean))];
    const opts = { text: state.text };
    if (state.filter === "ai") opts.actorKind = "ai";
    if (state.filter === "client") opts.client = state.client;
    if (state.filter === "task") opts.taskId = state.taskId.trim();
    const batches = filterBatches(all, opts);
    const collisions = findCollisions(state.entries);
    const frag = h("div", { class: "kj-changes" });

    if (collisions.length) {
      frag.append(h("div", { class: "kj-banner kj-warn", role: "status" },
        h("strong", {}, "Possible edit collision. "),
        collisions.slice(0, 3).map((c) => h("span", { class: "kj-coll" }, `${c.path} was changed by ${c.actors.join(" and ")} within an hour. `)),
        collisions.length > 3 ? `+${collisions.length - 3} more` : null));
    }

    const filters = h("div", { class: "kj-filters", role: "group", "aria-label": "Filter changes" });
    for (const [id, label] of [["all", "All"], ["ai", "AI only"], ["client", "By client"], ["task", "By task"]]) {
      filters.append(h("button", { type: "button", class: "kj-pill", "aria-pressed": String(state.filter === id), onclick: () => { state.filter = id; if (id === "client" && !state.client) state.client = clients[0] || ""; render(); } }, label));
    }
    frag.append(filters);
    if (state.filter === "client") {
      frag.append(h("select", { class: "kj-input", "aria-label": "Client", onchange: (e) => { state.client = e.target.value; render(); } },
        clients.map((c) => h("option", { value: c, selected: c === state.client ? "" : null }, c))));
    }
    if (state.filter === "task") {
      frag.append(h("input", { class: "kj-input", type: "text", placeholder: "Task id", "aria-label": "Task id", value: state.taskId, oninput: (e) => { state.taskId = e.target.value; scheduleRender(e.target); } }));
    }
    frag.append(h("input", { class: "kj-input", type: "search", placeholder: "Search changes", "aria-label": "Search changes", value: state.text, oninput: (e) => { state.text = e.target.value; scheduleRender(e.target); } }));

    if (!batches.length) {
      frag.append(h("p", { class: "kj-empty" }, state.entries.length ? "No changes match these filters." : "No changes recorded yet."));
      return frag;
    }
    const list = h("ul", { class: "kj-list" });
    let dividerDone = !state.lastSeen;
    batches.forEach((b, i) => {
      if (!dividerDone && b.ts <= state.lastSeen) {
        dividerDone = true;
        if (i > 0) list.append(h("li", { class: "kj-divider", role: "separator" }, h("span", {}, "Last looked here")));
      }
      list.append(h("li", { class: `kj-row${b.ts > state.lastSeen && state.lastSeen ? " kj-new" : ""}` },
        h("div", { class: "kj-rowhead kj-static" },
          actorChip(b.actor),
          h("span", { class: "kj-op" }, plural(b.paths.length, "file")),
          b.ts > state.lastSeen && state.lastSeen ? h("span", { class: "kj-newtag" }, "new") : null,
          b.undone ? h("span", { class: "kj-undone" }, "undone") : null,
          h("time", { class: "kj-time", title: new Date(b.ts).toLocaleString() }, ago(b.ts)),
          b.undoable ? h("button", { type: "button", class: "kj-btn", disabled: state.busy, onclick: () => undo(b.batchId) }, "Undo") : null),
        h("div", { class: "kj-paths" }, b.paths.slice(0, 6).map((p) => h("button", { type: "button", class: "kj-path", onclick: () => onOpenPath(p) }, p)), b.paths.length > 6 ? h("span", { class: "kj-more" }, `+${b.paths.length - 6} more`) : null),
        b.taskId ? h("div", { class: "kj-meta" }, `Task ${b.taskId}`) : null));
    });
    frag.append(list);
    if (state.truncated) frag.append(h("p", { class: "kj-meta" }, "Showing the most recent changes only."));
    return frag;
  }

  const PAGE = 25;
  const pathLink = (p) => h("button", { type: "button", class: "kj-path", title: p, onclick: () => onOpenPath(p) }, splitPath(p).name || p);

  function apprRow(it) {
    const open = state.expanded.has(it.id);
    const pending = (it.state || "pending") === "pending";
    const ts = approvalTs(it);
    const diffs = Array.isArray(it.diffs) ? it.diffs : [];
    const paths = Array.isArray(it.paths) ? it.paths : [];
    const note = state.apprNotes[it.id];
    const busy = Boolean(state.apprBusy);
    const hasMore = diffs.length > 0 || Boolean(it.body);
    let what;
    if (it.kind === "vault_op" && it.from) {
      const f = splitPath(it.from);
      const t = it.to ? splitPath(it.to) : null;
      what = h("div", { class: "kj-mv" },
        h("span", { class: "kj-mvname", title: it.from }, f.name),
        t ? h("span", { class: "kj-arrow", "aria-hidden": "true" }, "→") : null,
        t ? h("span", { class: "kj-mvname", title: it.to }, t.name === f.name && t.dir !== f.dir ? `${shortDir(t.dir, 2) || "(vault root)"}/` : t.name) : null,
        h("span", { class: "kj-mvdir", title: it.from }, f.dir ? `from ${shortDir(f.dir, 2)}` : "from the vault root"),
        it.opStatus === "missing" ? h("span", { class: "kj-tag kj-tag-warn" }, "file gone") : null,
        it.opStatus === "done" ? h("span", { class: "kj-tag" }, "already done") : null,
        it.opStatus === "blocked" ? h("span", { class: "kj-tag kj-tag-warn" }, "name taken") : null);
    } else {
      what = h("div", { class: "kj-mv" },
        h("span", { class: "kj-mvname" }, it.title || approvalKindLabel(it)),
        paths.length ? h("span", { class: "kj-mvdir" }, paths.slice(0, 2).map(pathLink), paths.length > 2 ? ` +${paths.length - 2} more` : null) : null);
    }
    return h("li", { class: `kj-row kj-appr${pending ? "" : " kj-resolved"}` },
      h("div", { class: "kj-line" },
        what,
        pending && api.resolveApproval ? h("div", { class: "kj-rowact" },
          h("button", { type: "button", class: "kj-btn kj-sm kj-danger", disabled: busy, onclick: () => resolveItem(it, "rejected") }, "Reject"),
          h("button", { type: "button", class: "kj-btn kj-sm kj-primary", disabled: busy, onclick: () => resolveItem(it, "approved") }, "Approve")) : h("span", { class: "kj-undone" }, it.state),
        ),
      h("div", { class: "kj-sub" },
        actorChip(normalizeActor(it.actor)),
        ts ? h("time", { class: "kj-time", title: new Date(ts).toLocaleString() }, ago(ts)) : null,
        it.reason && !/needs per-item approval/i.test(it.reason) ? h("span", { class: "kj-why", title: it.reason }, it.reason) : null,
        hasMore ? h("button", { type: "button", class: "kj-link", "aria-expanded": String(open), onclick: () => { open ? state.expanded.delete(it.id) : state.expanded.add(it.id); render(); } }, open ? "Hide" : (it.kind === "rule" ? "Show rule" : "Show changes")) : null),
      note ? h("div", { class: "kj-note", role: "status" },
        h("span", {}, note.text),
        note.fix === "force" ? h("button", { type: "button", class: "kj-btn kj-sm", disabled: busy, title: "Writes the AI's version over the current note. Undo is still available in Changes.", onclick: () => resolveItem(it, "approved", true) }, "Apply anyway") : null,
        note.fix ? h("button", { type: "button", class: "kj-btn kj-sm kj-danger", disabled: busy, onclick: () => resolveItem(it, "rejected") }, "Dismiss") : null) : null,
      open && it.body ? h("pre", { class: "kj-diff" }, it.body) : null,
      open ? diffs.map((d) => h("div", {}, h("div", { class: "kj-cpath" }, d.path), h("pre", { class: "kj-diff" }, d.diff || ""))) : null);
  }

  function renderApprovals() {
    const wrap = h("div", { class: "kj-approvals" });
    const items = sortApprovals(state.approvals);
    if (!items.length) {
      wrap.append(h("p", { class: "kj-empty" }, "Nothing waiting. AI note edits apply right away — you can undo any of them in Changes. Only rule changes, renames and moves wait here."));
    } else {
      const pendingItems = items.filter((i) => (i.state || "pending") === "pending");
      const resolvedItems = items.filter((i) => (i.state || "pending") !== "pending");
      const groups = groupApprovals(pendingItems);
      if (resolvedItems.length) groups.push({ key: "resolved", title: "Resolved", items: resolvedItems, resolved: true });
      if (state.apprProgress) wrap.append(h("div", { class: "kj-banner", role: "status" }, state.apprProgress));
      for (const g of groups) {
        const shown = state.apprShown[g.key] || PAGE;
        const canBulk = !g.resolved && api.resolveApproval && g.items.length > 1;
        wrap.append(h("section", { class: "kj-group" },
          h("div", { class: "kj-ghead" },
            h("h3", { class: "kj-gtitle" }, g.title, h("span", { class: "kj-gcount" }, String(g.items.length))),
            canBulk ? h("div", { class: "kj-rowact" },
              h("button", { type: "button", class: "kj-btn kj-sm kj-danger", disabled: Boolean(state.apprBusy), onclick: () => resolveGroup(g, "rejected") }, "Reject all"),
              h("button", { type: "button", class: "kj-btn kj-sm kj-primary", disabled: Boolean(state.apprBusy), onclick: () => resolveGroup(g, "approved") }, "Approve all")) : null),
          h("ul", { class: "kj-list" }, g.items.slice(0, shown).map(apprRow)),
          g.items.length > shown ? h("button", { type: "button", class: "kj-link", onclick: () => { state.apprShown[g.key] = shown + PAGE; render(); } }, `Show ${Math.min(PAGE, g.items.length - shown)} more (${g.items.length - shown} hidden)`) : null));
      }
    }
    wrap.append(h("label", { class: "kj-toggle" },
      h("input", { type: "checkbox", checked: state.showResolved ? "" : null, "aria-label": "Show resolved", onchange: (e) => { state.showResolved = e.target.checked; load(); } }),
      " Show resolved"));
    if (api.getPolicy && api.setPolicy && state.policy) {
      const group = h("div", { class: "kj-policy", role: "radiogroup", "aria-label": "Ask me for" }, h("span", { class: "kj-plabel" }, "Ask me for"));
      for (const [val, label] of [["risky", "Risky changes only (recommended)"], ["edits", "Every AI edit to an existing note"]]) {
        group.append(h("label", { class: "kj-radio" },
          h("input", { type: "radio", name: "kj-policy", value: val, checked: state.policy === val ? "" : null, onchange: () => changePolicy(val) }),
          ` ${label}`));
      }
      wrap.append(group);
    }
    return wrap;
  }

  function renderConflict() {
    const c = state.conflict;
    return h("section", { class: "kj-conflict", "aria-label": "Undo conflict" },
      h("p", { class: "kj-banner kj-warn" }, `${plural(c.conflicts.length, "file")} changed since this batch. Restoring will overwrite the newer edits.`),
      c.conflicts.map((x) => h("div", { class: "kj-cfile" },
        h("div", { class: "kj-cpath" }, x.path),
        h("div", { class: "kj-panes" },
          h("div", {}, h("div", { class: "kj-plabel" }, "Current"), h("pre", { class: "kj-pane" }, x.current)),
          h("div", {}, h("div", { class: "kj-plabel" }, "Before the change"), h("pre", { class: "kj-pane" }, x.before))))),
      h("div", { class: "kj-actions" },
        h("button", { type: "button", class: "kj-btn", onclick: () => { state.conflict = null; state.status = "Kept current versions."; render(); } }, "Keep current"),
        h("button", { type: "button", class: "kj-btn kj-danger", disabled: state.busy, onclick: () => undo(c.batchId, "restore") }, "Restore anyway")));
  }

  let timer = 0;
  function scheduleRender(focusEl) {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const pos = focusEl?.selectionStart;
      const label = focusEl?.getAttribute("aria-label");
      render();
      const again = label && el.querySelector(`[aria-label="${label}"]`);
      if (again) { again.focus(); try { again.setSelectionRange(pos, pos); } catch { /* ignore */ } }
    }, 150);
  }

  function setTab(tab) {
    if (state.tab === tab) return;
    if (state.tab === "changes") markSeen();
    state.tab = tab; state.pathOverride = ""; state.status = "";
    state.conflict = null;
    load();
  }

  function render() {
    if (destroyed) return;
    const active = document.activeElement;
    const keepFocus = active && el.contains(active) ? active.getAttribute("aria-label") || active.textContent : null;
    el.replaceChildren();
    if (!api) {
      el.append(h("p", { class: "kj-empty" }, "History is available in the desktop app. Nothing to show in the browser."));
      return;
    }
    const failures = Number(state.health?.failures) || 0;
    const tabs = h("div", { class: "kj-tabs", role: "tablist" });
    const tabList = [["note", "This note"], ["changes", "Changes"]];
    if (api.approvals) tabList.push(["approvals", "Approvals"]);
    for (const [id, label] of tabList) {
      tabs.append(h("button", {
        type: "button", role: "tab", id: `kj-tab-${id}`, "aria-selected": String(state.tab === id), "aria-controls": "kj-body", tabindex: state.tab === id ? "0" : "-1", class: "kj-tab",
        onclick: () => setTab(id),
        onkeydown: (e) => {
          if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
          e.preventDefault();
          const i = tabList.findIndex((t) => t[0] === id);
          const next = tabList[(i + (e.key === "ArrowRight" ? 1 : tabList.length - 1)) % tabList.length][0];
          setTab(next);
          setTimeout(() => el.querySelector(`#kj-tab-${next}`)?.focus(), 0);
        },
      }, label, id === "approvals" && state.pending > 0 ? h("span", { class: "kj-badge", "aria-label": `${state.pending} pending` }, String(state.pending)) : null));
    }
    tabs.append(h("button", { type: "button", class: "kj-btn kj-sm kj-ghost kj-undo", title: "Undo everything the AI changed in its most recent batch", disabled: state.busy, onclick: undoLastAi }, "Undo last AI batch"));
    el.append(tabs);
    if (failures > 0 && !state.failDismissed) {
      const err = state.health?.lastError || "";
      el.append(h("div", { class: "kj-banner kj-warn kj-fail", role: "status" },
        h("button", { type: "button", class: "kj-failhead", "aria-expanded": String(state.failOpen), onclick: () => { state.failOpen = !state.failOpen; render(); } },
          `⚠ ${plural(failures, "history write")} failed`, h("span", { class: "kj-failtoggle" }, state.failOpen ? "Hide" : "Details")),
        h("button", { type: "button", class: "kj-x", "aria-label": "Dismiss", title: "Dismiss", onclick: () => { state.failDismissed = true; render(); } }, "×"),
        state.failOpen ? h("div", { class: "kj-failbody" }, err ? `Latest: ${err}` : "No details were recorded.") : null));
    }
    if (state.status) el.append(h("div", { class: "kj-status", role: "status", "aria-live": "polite" }, state.status));
    const body = h("div", { id: "kj-body", class: "kj-body", role: "tabpanel", "aria-labelledby": `kj-tab-${state.tab}` });
    if (state.error) body.append(h("p", { class: "kj-empty" }, state.error));
    else if (state.conflict) body.append(renderConflict());
    else body.append(state.tab === "note" ? renderNote() : state.tab === "approvals" ? renderApprovals() : renderChanges());
    el.append(body);
    if (keepFocus) {
      const target = [...el.querySelectorAll("button,input,select")].find((n) => (n.getAttribute("aria-label") || n.textContent) === keepFocus);
      if (target && target !== document.activeElement && !(target instanceof HTMLInputElement)) target.focus();
    }
  }

  render();
  load().then(() => { if (state.tab !== "approvals") refreshPendingCount(); });

  return {
    el,
    refresh: load,
    showHistory(path) { state.tab = "note"; state.conflict = null; if (path) state.pathOverride = path; return load(); },
    showApprovals() { state.tab = "approvals"; state.conflict = null; return load(); },
    showChanges() { state.tab = "changes"; state.conflict = null; return load(); },
    destroy() { destroyed = true; clearTimeout(timer); if (state.tab === "changes") markSeen(); el.remove(); },
  };
}

export function openHistoryOverlay(opts = {}) {
  const prevFocus = document.activeElement;
  const panel = createHistoryPanel(opts);
  const overlay = h("div", { class: "kula-journal-overlay" });
  const drawer = h("div", { class: "kula-journal-drawer", role: "dialog", "aria-modal": "true", "aria-label": "History" });
  const close = () => {
    document.removeEventListener("keydown", onKey, true);
    panel.destroy();
    overlay.remove();
    try { prevFocus?.focus?.(); } catch { /* ignore */ }
  };
  const onKey = (e) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key !== "Tab") return;
    const f = [...drawer.querySelectorAll("button:not([disabled]),input,select,[tabindex='0']")];
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (!drawer.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  drawer.append(
    h("div", { class: "kj-head" }, h("h2", { class: "kj-title" }, "History"), h("button", { type: "button", class: "kj-btn", "aria-label": "Close history", onclick: close }, "Close")),
    panel.el);
  overlay.append(drawer);
  overlay.addEventListener("mousedown", (e) => { if (e.target === overlay) close(); });
  document.addEventListener("keydown", onKey, true);
  document.body.append(overlay);
  drawer.querySelector("button")?.focus();
  return { panel, close };
}
