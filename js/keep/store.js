/**
 * The wall's data: cards held in memory, changes written to the files through the host.
 * The files are the truth; this only keeps a copy so the wall is quick. Nothing here touches the DOM.
 * `bridge` is window.electronAPI.keep (see wiring) or a fake in tests.
 */
import { parseCard, setProps, setBody, toggleItem, addItem, newCardText } from "./cardModel.js";
import { parsePage, pageText, pageIdOfPath, pageSlug, pageRel, DEFAULT_STYLE, DEFAULT_PAGE_NAME } from "./wallStyle.js";
import { localCreatedIso, captureSlug, captureStamp } from "../capture/captureFormat.js";

export function createStore({ bridge, root, now = () => new Date(), quarantine = null }) {
  /** @type {Map<string, import("./wallModel.js").Entry & { text: string, mtimeMs: number, truncated?: boolean }>} */
  const entries = new Map();
  const listeners = new Set();
  const emit = (why = "") => listeners.forEach((fn) => fn(why));
  /** The wall's pages: "" is the first page (Keep/_wall.md), the others are Keep/_page-<id>.md. */
  const pageNotes = new Map(); // id -> { page, text, mtime }
  const pageNote = (id) => pageNotes.get(id);
  let busy = Promise.resolve();
  const serial = (fn) => {
    const run = busy.then(fn, fn);
    busy = run.catch(() => {});
    return run;
  };

  function put(raw) {
    const card = parseCard(raw.text);
    const prev = entries.get(raw.path);
    entries.set(raw.path, {
      id: raw.path,
      path: raw.path,
      rel: raw.rel ?? prev?.rel ?? "",
      linked: Boolean(raw.linked),
      truncated: Boolean(raw.truncated),
      mtimeMs: raw.mtimeMs,
      size: raw.size,
      text: raw.text,
      card,
    });
  }

  async function load() {
    const known = {};
    for (const e of entries.values()) known[e.path] = e.mtimeMs;
    const res = await bridge.scan({ root, known });
    if (!res?.ok) throw new Error(res?.error || "Could not read the Keep cards.");
    const keep = new Set();
    const seenPages = new Set([""]);
    for (const raw of res.entries) {
      const pid = pageIdOfPath(raw.path);
      if (pid !== null) {
        // a page's own note is not a card: it holds the page's name, colour and style
        seenPages.add(pid);
        if (!raw.unchanged) pageNotes.set(pid, { page: parsePage(raw.text, pid), text: raw.text, mtime: raw.mtimeMs || 0 });
        continue;
      }
      keep.add(raw.path);
      if (!raw.unchanged) put(raw);
    }
    for (const id of [...entries.keys()]) if (!keep.has(id)) entries.delete(id);
    for (const id of [...pageNotes.keys()]) if (!seenPages.has(id)) pageNotes.delete(id);
    emit("load");
    return { count: entries.size, truncated: Boolean(res.truncated) };
  }

  /** Writes [{ id, text }] as one batch. Updates the copy only when the write went through. */
  function writeMany(items, { create = false } = {}) {
    return serial(async () => {
      const payload = items.map((i) => {
        const e = entries.get(i.id);
        return { path: i.id, text: i.text, expectMtime: create ? null : e?.mtimeMs ?? null, create };
      });
      const res = await bridge.write({ root, writes: payload });
      if (!res?.ok) {
        if (res?.conflict) await load().catch(() => {});
        return { ok: false, conflict: Boolean(res?.conflict), error: res?.error || "Could not save." };
      }
      for (const i of items) {
        const prev = entries.get(i.id);
        put({ path: i.id, rel: prev?.rel, linked: prev?.linked ?? false, mtimeMs: res.mtimes?.[i.id] ?? Date.now(), size: i.text.length, text: i.text });
      }
      emit("write");
      return { ok: true, batchId: res.batchId || "", pending: Boolean(res.pendingApproval) };
    });
  }

  const get = (id) => entries.get(id);

  /** Change frontmatter on one card: color, pinned, labels, ... */
  const patch = (id, changes) => {
    const e = entries.get(id);
    if (!e) return Promise.resolve({ ok: false, error: "That card is gone." });
    return writeMany([{ id, text: setProps(e.text, changes) }]);
  };

  /** Moves: [{ id, rank, pinned? }] from planMove(), one batch, only those files change. */
  function applyMoves(writes) {
    const items = [];
    for (const w of writes) {
      const e = entries.get(w.id);
      if (!e) continue;
      const changes = { rank: w.rank };
      if (w.pinned !== undefined) changes.pinned = w.pinned;
      items.push({ id: w.id, text: setProps(e.text, changes) });
    }
    return items.length ? writeMany(items) : Promise.resolve({ ok: true });
  }

  function setText(id, body) {
    const e = entries.get(id);
    if (!e || e.truncated) return Promise.resolve({ ok: false, error: "Edit this one in its note." });
    return writeMany([{ id, text: setBody(e.text, body) }]);
  }

  function tick(id, line, done) {
    const e = entries.get(id);
    if (!e || e.truncated) return Promise.resolve({ ok: false, error: "Tick this one in its note." });
    const nextBody = toggleItem(e.card.body, line, done, now());
    if (nextBody == null) return Promise.resolve({ ok: false, error: "That line changed. Reopen the card." });
    return writeMany([{ id, text: setBody(e.text, nextBody) }]);
  }

  function addCheckItem(id, text) {
    const e = entries.get(id);
    if (!e || e.truncated) return Promise.resolve({ ok: false });
    return writeMany([{ id, text: setBody(e.text, addItem(e.card.body, text)) }]);
  }

  /** Archive on or off: the file says so, and a Keep/ card moves between Keep/ and Keep/_archive/. */
  async function archive(id, flag) {
    const e = entries.get(id);
    if (!e) return { ok: false, error: "That card is gone." };
    const r1 = await patch(id, { archived: Boolean(flag) });
    if (!r1.ok) return r1;
    const moved = await bridge.archive({ root, path: id, archived: Boolean(flag) });
    if (!moved?.ok) return { ok: false, error: moved?.error || "Could not move the card." };
    if (moved.moved) {
      const was = entries.get(id);
      entries.delete(id);
      if (was) {
        const to = moved.path;
        entries.set(to, { ...was, id: to, path: to });
      }
    }
    emit("archive");
    return { ok: true, id: moved.path || id };
  }

  /** Trash on or off. The card stays where it is, marked `trashed: true`; nothing is deleted. */
  const trash = (id, flag) => patch(id, { trashed: flag ? true : undefined });

  const relOf = (e) => (e.rel || e.path.slice(root.replace(/[\\/]+$/, "").length + 1)).split("\\").join("/");
  /** Can this card be deleted from the vault? Only cards in the Keep folder, not notes that join the wall. */
  const canDestroy = (id) => {
    const e = entries.get(id);
    return Boolean(e && !e.linked && /^Keep\//i.test(relOf(e)) && quarantine);
  };

  /** Delete forever = move the file into _Quarantine/ (kept 30 days, journaled, can be undone). */
  async function destroy(id) {
    const e = entries.get(id);
    if (!e) return { ok: false, error: "That card is gone." };
    if (!canDestroy(id)) return { ok: false, error: "This one is a note. Delete it from its note." };
    const rel = relOf(e);
    const dir = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
    const res = await quarantine({ rootPath: root, items: [{ rel, companions: [] }], destDirRel: `_Quarantine/${dir}`.replace(/\/$/, ""), quarantine: true, reason: "Keep: deleted card" });
    const r = res?.results?.[0];
    if (res?.ok === false || !r?.ok) return { ok: false, error: r?.error || res?.error || "Could not delete it." };
    entries.delete(id);
    emit("destroy");
    return { ok: true };
  }

  const rootDir = () => root.replace(/[\\/]+$/, "");
  const sep = () => (root.includes("\\") ? "\\" : "/");
  const pagePath = (id) => `${rootDir()}${sep()}${pageRel(id).split("/").join(sep())}`;

  /** The page's current look and name. A page with no note yet reads as the defaults. */
  const getPage = (id = "") => pageNotes.get(id)?.page || { id, name: id ? id : DEFAULT_PAGE_NAME, color: "", created: "", ...DEFAULT_STYLE };
  const getStyle = (id = "") => {
    const p = getPage(id);
    return { background: p.background, size: p.size };
  };
  /** The first page, then the others in the order they were made. */
  const pages = () => {
    const rest = [...pageNotes.values()].map((n) => n.page).filter((p) => p.id !== "").sort((a, b) => (a.created || "").localeCompare(b.created || "") || a.name.localeCompare(b.name));
    return [getPage(""), ...rest];
  };
  /** The page a card is on: its own, if that page still exists, otherwise the first. */
  const pageOfCard = (e) => (e.card.page && pageNotes.has(e.card.page) ? e.card.page : "");

  /** Writes a page's note (name, colour, background, size). The wall is told at once. */
  async function writePage(id, changes) {
    const prev = pageNotes.get(id);
    const text = pageText(prev?.text || "", changes);
    pageNotes.set(id, { page: parsePage(text, id), text, mtime: prev?.mtime || 0 });
    emit("style");
    const path = pagePath(id);
    const res = await bridge.write({ root, writes: [{ path, text, expectMtime: prev?.mtime || null, create: !prev?.mtime }] });
    if (!res?.ok) return { ok: false, error: res?.error || "Could not save the page." };
    const cur = pageNotes.get(id);
    if (cur) cur.mtime = res.mtimes?.[path] || Date.now();
    return { ok: true };
  }

  /** Changes how a page looks and saves it. */
  const setStyle = (changes, id = "") => writePage(id, changes);

  /** A new page with a name (and optionally a dot colour). Returns its id. */
  async function createPage(name, color = "") {
    const clean = String(name || "").replace(/\s+/g, " ").trim().slice(0, 60);
    if (!clean) return { ok: false, error: "Give the page a name." };
    if (pages().some((p) => p.name.toLowerCase() === clean.toLowerCase())) return { ok: false, error: "There is already a page with that name." };
    const base = pageSlug(clean);
    let id = base;
    for (let n = 2; pageNotes.has(id) || id === ""; n++) id = `${base}-${n}`;
    const res = await writePage(id, { name: clean, color, created: localCreatedIso(now()) });
    return res.ok ? { ok: true, id } : res;
  }

  async function renamePage(id, name) {
    const clean = String(name || "").replace(/\s+/g, " ").trim().slice(0, 60);
    if (!id || !pageNotes.has(id)) return { ok: false, error: "That page is gone." };
    if (!clean) return { ok: false, error: "Give the page a name." };
    if (pages().some((p) => p.id !== id && p.name.toLowerCase() === clean.toLowerCase())) return { ok: false, error: "There is already a page with that name." };
    return writePage(id, { name: clean });
  }

  const setPageColor = (id, color) => (id && pageNotes.has(id) ? writePage(id, { color }) : Promise.resolve({ ok: false, error: "That page is gone." }));

  /** Deleting a page moves only its note to _Quarantine (kept 30 days). Its cards are not touched: they show on the first page. */
  async function deletePage(id) {
    if (!id || !pageNotes.has(id)) return { ok: false, error: "That page is gone." };
    if (!quarantine) return { ok: false, error: "Deleting a page works in the desktop app." };
    const rel = pageRel(id);
    const res = await quarantine({ rootPath: root, items: [{ rel, companions: [] }], destDirRel: "_Quarantine/Keep", quarantine: true, reason: "Keep: deleted page" });
    const r = res?.results?.[0];
    if (res?.ok === false || !r?.ok) return { ok: false, error: r?.error || res?.error || "Could not delete the page." };
    pageNotes.delete(id);
    emit("pages");
    return { ok: true };
  }

  /** Puts a card on a page (the first page = no `page:` line). */
  const setCardPage = (cardId, pageId) => patch(cardId, { page: pageId || undefined });

  /** A brand-new card at the top of the wall. `kind`: note | list. Returns its id. */
  async function create({ kind = "note", color = "plain", labels = [], body = "", extra = {}, page = "" } = {}) {
    const d = now();
    const first = body.split("\n").find((l) => l.trim()) || kind;
    const base = `${captureStamp(d)}-${captureSlug(first, 24)}`;
    let name = base;
    for (let n = 2; [...entries.keys()].some((k) => k.toLowerCase().endsWith(`/keep/${name}.md`) || k.toLowerCase().endsWith(`\\keep\\${name}.md`)); n++) name = `${base}-${n}`;
    const id = `${root.replace(/[\\/]+$/, "")}${root.includes("\\") ? "\\" : "/"}Keep${root.includes("\\") ? "\\" : "/"}${name}.md`;
    const text = newCardText({ kind, color, labels, created: localCreatedIso(d), source: "desktop", body, extra: page && pageNotes.has(page) ? { ...extra, page } : extra });
    const res = await writeMany([{ id, text }], { create: true });
    if (!res.ok) return res;
    const e = entries.get(id);
    if (e) e.rel = `Keep/${name}.md`;
    return { ok: true, id };
  }

  return { entries, load, get, patch, applyMoves, setText, tick, addCheckItem, archive, trash, destroy, canDestroy, getStyle, setStyle, getPage, pages, pageOfCard, createPage, renamePage, setPageColor, deletePage, setCardPage, create, writeMany, subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)) };
}
