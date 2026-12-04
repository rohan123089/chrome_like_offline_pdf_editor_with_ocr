/**
 * The wall's data: cards held in memory, changes written to the files through the host.
 * The files are the truth; this only keeps a copy so the wall is quick. Nothing here touches the DOM.
 * `bridge` is window.electronAPI.keep (see wiring) or a fake in tests.
 */
import { parseCard, setProps, setBody, toggleItem, addItem, newCardText } from "./cardModel.js";
import { localCreatedIso, captureSlug, captureStamp } from "../capture/captureFormat.js";

export function createStore({ bridge, root, now = () => new Date() }) {
  /** @type {Map<string, import("./wallModel.js").Entry & { text: string, mtimeMs: number, truncated?: boolean }>} */
  const entries = new Map();
  const listeners = new Set();
  const emit = (why = "") => listeners.forEach((fn) => fn(why));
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
    for (const raw of res.entries) {
      keep.add(raw.path);
      if (!raw.unchanged) put(raw);
    }
    for (const id of [...entries.keys()]) if (!keep.has(id)) entries.delete(id);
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

  /** A brand-new card at the top of the wall. `kind`: note | list. Returns its id. */
  async function create({ kind = "note", color = "plain", labels = [], body = "" } = {}) {
    const d = now();
    const first = body.split("\n").find((l) => l.trim()) || kind;
    const base = `${captureStamp(d)}-${captureSlug(first, 24)}`;
    let name = base;
    for (let n = 2; [...entries.keys()].some((k) => k.toLowerCase().endsWith(`/keep/${name}.md`) || k.toLowerCase().endsWith(`\\keep\\${name}.md`)); n++) name = `${base}-${n}`;
    const id = `${root.replace(/[\\/]+$/, "")}${root.includes("\\") ? "\\" : "/"}Keep${root.includes("\\") ? "\\" : "/"}${name}.md`;
    const text = newCardText({ kind, color, labels, created: localCreatedIso(d), source: "desktop", body });
    const res = await writeMany([{ id, text }], { create: true });
    if (!res.ok) return res;
    const e = entries.get(id);
    if (e) e.rel = `Keep/${name}.md`;
    return { ok: true, id };
  }

  return { entries, load, get, patch, applyMoves, setText, tick, addCheckItem, archive, create, writeMany, subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)) };
}
