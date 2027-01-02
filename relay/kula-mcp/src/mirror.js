/**
 * KulaMirror: the readable-by-Claude part of the cloud vault (notes + PDF text).
 *
 * Everything sensitive is stored sealed: file paths and bodies are AES-GCM ciphertext, the search index
 * holds keyed hashes of words (not words), folders are keyed hashes. Kula seals and hashes before it
 * uploads, so the Worker only holds plaintext in memory while answering a request from Claude.
 * Visible in storage: file count, kinds, sizes, modified times.
 *
 * Changes Claude proposes wait in `pending` (sealed) until Kula applies them.
 */
import { DurableObject } from "cloudflare:workers";
import { b64, open, hmacHex } from "./crypto.js";
import { tokenize, dirPrefixes, normPath, isProtectedPath } from "./tokenize.js";
import { outline, frontmatter, frontmatterFull, hasTag, hasProperty, pageOf, pagesSlice, linkTargets, normTitle, sectionOf, folderCounts } from "./helpers.js";
import { evaluate, record } from "./lockout.js";
import { cleanHashes, splitRecords, proposalBlocked } from "./excluded.js";
import { DAILY_ROWS, PURGE_EXTRA, dayKey, indexPad, recordCost } from "./budget.js";

const GREP_SCAN_MAX = 1500; // notes read per grep; the answer says when this was not the whole vault
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, "0")).join("");

export class KulaMirror extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS files (
        rid INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, kind TEXT NOT NULL,
        mtime INTEGER NOT NULL, size INTEGER NOT NULL, hash TEXT NOT NULL, truncated INTEGER NOT NULL DEFAULT 0,
        enc_path BLOB NOT NULL, enc_body BLOB NOT NULL
      );
      CREATE TABLE IF NOT EXISTS dirkeys (h TEXT NOT NULL, rid INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS dirkeys_h ON dirkeys(h);
      CREATE INDEX IF NOT EXISTS dirkeys_rid ON dirkeys(rid);
      CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5(body_toks, path_toks, tokenize='unicode61');
      CREATE TABLE IF NOT EXISTS pending (
        id INTEGER PRIMARY KEY AUTOINCREMENT, op TEXT NOT NULL, created INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending', result TEXT, enc BLOB NOT NULL
      );
      CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
    `);
    try { this.sql.exec("ALTER TABLE pending ADD COLUMN idem TEXT"); } catch { /* already there */ }
    try { this.sql.exec("ALTER TABLE pending ADD COLUMN grp TEXT"); } catch { /* already there */ }
  }

  // ---- Kula pushes sealed records ---------------------------------------------------------
  /**
   * records: [{id, kind, mtime, size, hash, truncated, encPath(b64), encBody(b64), toks, ptoks, dirs[]}]
   * Stops at the daily write budget; what didn't fit comes back in `deferred` / `deferredRemove` for a later run.
   */
  upsert(records = [], removeIds = [], { partial = false } = {}) {
    let up = 0, same = 0, del = 0;
    const deferred = [], deferredRemove = [];
    const w = this.#writes(), before = w.used, budget = this.#budget();
    // Nothing under a folder the owner keeps off the online copy is ever stored, whatever the sender says.
    const { keep, refused } = splitRecords(records, this.excludedHashes());
    for (const r of keep) {
      const cur = this.sql.exec("SELECT rid, hash FROM files WHERE id = ?", r.id).toArray()[0];
      if (cur && cur.hash === r.hash) { same++; continue; }
      if (w.used + recordCost(r, !cur) > budget) { deferred.push(r.id); continue; }
      const encPath = b64.toBytes(r.encPath), encBody = b64.toBytes(r.encBody);
      const dirs = r.dirs || [], toks = String(r.toks || ""), ptoks = String(r.ptoks || "");
      let rid, newDirs = true, newWords = true;
      if (cur) {
        rid = cur.rid;
        // Same id means same path, so the folder entries are already right; words often are too. Reads are cheap, writes are not.
        newDirs = this.sql.exec("SELECT COUNT(*) n FROM dirkeys WHERE rid = ?", rid).toArray()[0].n !== dirs.length;
        const idx = this.sql.exec("SELECT body_toks, path_toks FROM fts WHERE rowid = ?", rid).toArray()[0];
        newWords = !idx || idx.body_toks !== toks || idx.path_toks !== ptoks;
        if (newWords && idx) this.#write("DELETE FROM fts WHERE rowid = ?", rid);
        if (newDirs) this.#write("DELETE FROM dirkeys WHERE rid = ?", rid);
        this.#write("UPDATE files SET kind=?, mtime=?, size=?, hash=?, truncated=?, enc_path=?, enc_body=? WHERE rid=?",
          r.kind === "pdf" ? "pdf" : "md", Math.round(Number(r.mtime) || 0), Math.round(Number(r.size) || 0), r.hash, r.truncated ? 1 : 0, encPath, encBody, rid);
      } else {
        rid = this.#write(
          "INSERT INTO files(id,kind,mtime,size,hash,truncated,enc_path,enc_body) VALUES(?,?,?,?,?,?,?,?) RETURNING rid",
          r.id, r.kind === "pdf" ? "pdf" : "md", Math.round(Number(r.mtime) || 0), Math.round(Number(r.size) || 0), r.hash, r.truncated ? 1 : 0, encPath, encBody)[0].rid;
      }
      if (newWords) { this.#write("INSERT INTO fts(rowid, body_toks, path_toks) VALUES(?,?,?)", rid, toks, ptoks); w.used += indexPad(r); }
      if (newDirs) for (const h of dirs) this.#write("INSERT INTO dirkeys(h, rid) VALUES(?,?)", h, rid);
      up++;
    }
    for (const id of removeIds) {
      const row = this.sql.exec("SELECT rid FROM files WHERE id = ?", id).toArray()[0];
      if (!row) continue;
      if (w.used >= budget) { deferredRemove.push(id); continue; }
      this.#drop(row.rid);
      del++;
    }
    // A few cards sent on their own say nothing about the rest of the vault, so they don't count as a full push.
    // A bulk upload is hundreds of calls; once a minute is plenty for "last push".
    const last = Number(this.sql.exec("SELECT v FROM meta WHERE k='lastPush'").toArray()[0]?.v) || 0;
    if (!partial && Date.now() - last > 60_000) this.#write("INSERT INTO meta(k,v) VALUES('lastPush', ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", String(Date.now()));
    this.#saveWrites(before);
    return { upserted: up, unchanged: same, removed: del, refused: refused.length, deferred, deferredRemove, writes: { day: w.day, used: w.used, budget } };
  }

  // ---- daily write budget (see budget.js) ----------------------------------------------------
  #w = null;
  #budget() { return Number(this.env.DAILY_ROW_BUDGET) || DAILY_ROWS; }
  /** Today's count, kept in memory and saved once per call so it survives the object being put to sleep. */
  #writes() {
    const day = dayKey();
    if (this.#w?.day === day) return this.#w;
    let v = null;
    try { v = JSON.parse(this.sql.exec("SELECT v FROM meta WHERE k='writes'").toArray()[0]?.v ?? "null"); } catch {}
    return (this.#w = v?.day === day ? { day, used: Number(v.used) || 0 } : { day, used: 0 });
  }
  #write(q, ...args) {
    const cur = this.sql.exec(q, ...args), rows = cur.toArray();
    this.#writes().used += cur.rowsWritten || 0;
    return rows;
  }
  #saveWrites(before) {
    const w = this.#writes();
    if (w.used === before) return;
    w.used++;
    this.sql.exec("INSERT INTO meta(k,v) VALUES('writes', ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", JSON.stringify(w));
  }
  #drop(rid) {
    this.#write("DELETE FROM fts WHERE rowid = ?", rid);
    this.#write("DELETE FROM dirkeys WHERE rid = ?", rid);
    this.#write("DELETE FROM files WHERE rid = ?", rid);
    this.#writes().used += 4;
  }

  // ---- folders kept off the online copy (as keyed hashes; the Worker never sees the names) ----
  excludedHashes() {
    const r = this.sql.exec("SELECT v FROM meta WHERE k='excluded'").toArray()[0];
    try { return r ? cleanHashes(JSON.parse(r.v)) : []; } catch { return []; }
  }

  /** Save the list and drop everything already held under those folders. A huge folder can take more than one day; Kula calls this on every run, so it carries on. */
  setExcluded(hashes) {
    const list = cleanHashes(hashes), json = JSON.stringify(list);
    const w = this.#writes(), before = w.used, budget = this.#budget() + PURGE_EXTRA;
    // Called every 10 minutes, so only write when the list really changed.
    if (JSON.stringify(this.excludedHashes()) !== json) this.#write("INSERT INTO meta(k,v) VALUES('excluded', ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", json);
    let removed = 0, remaining = 0;
    for (const h of list) {
      for (const { rid } of this.sql.exec("SELECT DISTINCT rid FROM dirkeys WHERE h = ?", h).toArray()) {
        if (w.used >= budget) { remaining++; continue; }
        this.#drop(rid);
        removed++;
      }
    }
    this.#saveWrites(before);
    return { excludedFolders: list.length, removed, remaining };
  }

  /** id -> hash of everything held, so Kula sends only what differs. */
  manifest() {
    const out = {};
    for (const r of this.sql.exec("SELECT id, hash FROM files").toArray()) out[r.id] = r.hash;
    return out;
  }

  status() {
    const c = this.sql.exec("SELECT kind, COUNT(*) n, SUM(size) bytes FROM files GROUP BY kind").toArray();
    const get = (k) => c.find((r) => r.kind === k);
    const last = this.sql.exec("SELECT v FROM meta WHERE k='lastPush'").toArray()[0];
    const pend = this.sql.exec("SELECT COUNT(*) n, MIN(created) oldest FROM pending WHERE status='pending'").toArray()[0];
    return {
      notes: get("md")?.n ?? 0, pdfs: get("pdf")?.n ?? 0,
      sourceBytes: (get("md")?.bytes ?? 0) + (get("pdf")?.bytes ?? 0),
      storedBytes: this.ctx.storage.sql.databaseSize,
      lastPush: last ? Number(last.v) : null, pendingChanges: pend.n, oldestPending: pend.n ? pend.oldest : null, excludedFolders: this.excludedHashes().length,
      writesToday: this.#writes().used, writeBudget: this.#budget(),
    };
  }

  // ---- reading (Claude, via the MCP tools) ---------------------------------------------------
  async #rowPath(row) { return open(this.env.CONTENT_KEY, row.enc_path, `p:${row.id}`); }
  async #rowBody(row) { return open(this.env.CONTENT_KEY, row.enc_body, `b:${row.id}`); }
  async #qtoks(text) { return Promise.all(tokenize(text).map((t) => hmacHex(this.env.SEARCH_KEY, "w:" + t))); }

  async list({ folder = "", query = "", kind = "", since = 0, offset = 0, limit = 50 } = {}) {
    const lim = Math.min(Math.max(Number(limit) || 50, 1), 500);
    const off = Math.max(Number(offset) || 0, 0);
    const where = [], args = [];
    let from = "files f";
    if (query) {
      const q = await this.#qtoks(query);
      if (!q.length) return { total: 0, returned: 0, hasMore: false, files: [] };
      from = "fts JOIN files f ON f.rid = fts.rowid";
      where.push("fts MATCH ?"); args.push("path_toks : (" + q.map((h) => `"${h}"`).join(" AND ") + ")");
    }
    if (folder) {
      const h = await hmacHex(this.env.SEARCH_KEY, "d:" + normPath(folder).toLowerCase().replace(/\/+$/, ""));
      where.push("f.rid IN (SELECT rid FROM dirkeys WHERE h = ?)"); args.push(h);
    }
    if (kind) { where.push("f.kind = ?"); args.push(kind); }
    if (Number(since) > 0) { where.push("f.mtime > ?"); args.push(Number(since)); }
    const W = where.length ? "WHERE " + where.join(" AND ") : "";
    const total = this.sql.exec(`SELECT COUNT(*) n FROM ${from} ${W}`, ...args).toArray()[0].n;
    const rows = this.sql.exec(
      `SELECT f.id, f.kind, f.mtime, f.size, f.enc_path FROM ${from} ${W} ORDER BY f.mtime DESC LIMIT ${lim} OFFSET ${off}`, ...args).toArray();
    const files = await Promise.all(rows.map(async (r) => ({ path: await this.#rowPath(r), kind: r.kind, mtime: r.mtime, size: r.size })));
    const out = { total, returned: files.length, hasMore: off + files.length < total, files };
    if (!total && folder) out.hint = `No files under "${folder}". Folder paths are relative to the vault root (e.g. "Medical School/Topics/Microbiology"), written with / or \\, and the folder may be kept off the online copy or newer than the last push (see kula_status).`;
    return out;
  }

  async #byPath(path) {
    const id = await hmacHex(this.env.SEARCH_KEY, "f:" + normPath(path).toLowerCase(), 16);
    return this.sql.exec("SELECT * FROM files WHERE id = ?", id).toArray()[0] || null;
  }

  async read(path, { offset = 0, limit = 60_000, outline: wantOutline = false, pages = "" } = {}) {
    const row = await this.#byPath(path);
    if (!row) return null;
    const body = await this.#rowBody(row);
    if (pages) {
      const sl = pagesSlice(body, pages);
      if (!sl) throw new Error('pages must look like "3", "3-5" or "1-3, 7".');
      return { path: await this.#rowPath(row), kind: row.kind, mtime: row.mtime, size: row.size, mirrorTruncated: !!row.truncated, ...sl };
    }
    if (wantOutline) {
      return { path: await this.#rowPath(row), kind: row.kind, mtime: row.mtime, size: row.size, mirrorTruncated: !!row.truncated, totalChars: body.length,
        frontmatter: frontmatter(body), headings: outline(body) };
    }
    const start = Math.max(0, Number(offset) || 0);
    const end = start + Math.min(Math.max(Number(limit) || 60_000, 1), 200_000);
    return {
      path: await this.#rowPath(row), kind: row.kind, mtime: row.mtime, size: row.size, mirrorTruncated: !!row.truncated,
      totalChars: body.length, offset: start, nextOffset: end < body.length ? end : null, text: body.slice(start, end),
    };
  }

  async search(query, limit = 15) {
    const words = tokenize(query);
    if (!words.length) return [];
    const q = await Promise.all(words.map((t) => hmacHex(this.env.SEARCH_KEY, "w:" + t)));
    const lim = Math.min(Math.max(Number(limit) || 15, 1), 50);
    const run = (joiner) => this.sql.exec(
      `SELECT f.* FROM fts JOIN files f ON f.rid = fts.rowid WHERE fts MATCH ? ORDER BY bm25(fts, 1.0, 4.0) LIMIT ${lim}`,
      q.map((h) => `"${h}"`).join(joiner)).toArray();
    let rows = run(" AND ");
    if (!rows.length && q.length >= 3) rows = run(" OR ");
    const raw = String(query).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
    return Promise.all(rows.map(async (r) => {
      const body = await this.#rowBody(r);
      const low = body.toLowerCase();
      let at = -1;
      for (const w of raw) { const i = low.indexOf(w); if (i >= 0 && (at < 0 || i < at)) at = i; }
      const s = Math.max(0, at < 0 ? 0 : at - 80);
      return { path: await this.#rowPath(r), kind: r.kind, mtime: r.mtime, ...(r.kind === "pdf" ? { page: pageOf(body, at < 0 ? 0 : at) } : {}), snippet: (s ? "…" : "") + body.slice(s, s + 220).replace(/\s+/g, " ") + (s + 220 < body.length ? "…" : "") };
    }));
  }

  async grep(pattern, { folder = "", limit = 30 } = {}) {
    let re;
    try { re = new RegExp(pattern, "i"); } catch { throw new Error("Invalid regular expression."); }
    const lim = Math.min(Math.max(Number(limit) || 30, 1), 100);
    let rows, totalNotes;
    if (folder) {
      const h = await hmacHex(this.env.SEARCH_KEY, "d:" + normPath(folder).toLowerCase().replace(/\/+$/, ""));
      totalNotes = this.sql.exec("SELECT COUNT(*) n FROM files WHERE kind='md' AND rid IN (SELECT rid FROM dirkeys WHERE h = ?)", h).toArray()[0].n;
      rows = this.sql.exec(`SELECT * FROM files WHERE kind='md' AND rid IN (SELECT rid FROM dirkeys WHERE h = ?) ORDER BY mtime DESC LIMIT ${GREP_SCAN_MAX}`, h).toArray();
    } else {
      totalNotes = this.sql.exec("SELECT COUNT(*) n FROM files WHERE kind='md'").toArray()[0].n;
      rows = this.sql.exec(`SELECT * FROM files WHERE kind='md' ORDER BY mtime DESC LIMIT ${GREP_SCAN_MAX}`).toArray();
    }
    const out = []; let scanned = 0, stoppedEarly = false;
    for (const r of rows) {
      scanned++;
      const lines = (await this.#rowBody(r)).split("\n");
      const p = await this.#rowPath(r);
      for (let i = 0; i < lines.length && out.length < lim; i++) if (re.test(lines[i])) out.push({ path: p, line: i + 1, text: lines[i].slice(0, 300).replace(/\r$/, "") });
      if (out.length >= lim) { stoppedEarly = true; break; }
    }
    const fullyScanned = !stoppedEarly && scanned >= totalNotes;
    return {
      matches: out, scannedNotes: scanned, notesInScope: totalNotes, fullyScanned,
      note: stoppedEarly ? `Stopped at the ${lim}-match limit; raise limit or narrow the pattern to see more.`
        : !fullyScanned ? `Only the ${scanned} newest of ${totalNotes} notes were searched; pass folder to narrow, or use kula_search.` : undefined,
    };
  }

  /** Notes that link to `target`. Also finds links through the note's `aliases`; `heading` keeps only links to that heading. */
  async backlinks(target, { heading = "" } = {}) {
    const base = normPath(target).split("/").pop().replace(/\.md$/i, "");
    const names = [base];
    const self = await this.#byPath(normPath(target).replace(/\.md$/i, "") + ".md");
    if (self) names.push(...frontmatterFull(await this.#rowBody(self)).aliases);
    const rows = this.sql.exec("SELECT * FROM files WHERE kind='md' ORDER BY mtime DESC LIMIT " + GREP_SCAN_MAX).toArray();
    const total = this.sql.exec("SELECT COUNT(*) n FROM files WHERE kind='md'").toArray()[0].n;
    const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const alt = names.map(esc).join("|");
    const hd = heading ? esc(String(heading).replace(/^#+\s*/, "").trim()) : "";
    const wiki = new RegExp(`\\[\\[(?:[^\\]|#]*/)?(?:${alt})(?:\\.md)?${hd ? `#${hd}(?:\\||\\]\\])` : `(?:#[^\\]|]*)?(?:\\|[^\\]]*)?\\]\\]`}`, "i");
    const md = new RegExp(`\\]\\([^)]*(?:${alt})(?:\\.md)?${hd ? `#${hd.replace(/\\ /g, "[-_ ]")}` : "[^)]*"}\\)`, "i");
    const out = [];
    for (const r of rows) {
      const p = await this.#rowPath(r);
      if (p.replace(/\.md$/i, "").split("/").pop() === base) continue;
      const body = await this.#rowBody(r);
      if (wiki.test(body) || md.test(body)) out.push({ path: p });
    }
    return { backlinks: out, searchedNotes: rows.length, totalNotes: total, fullySearched: rows.length >= total, matchedNames: names, ...(heading ? { heading } : {}) };
  }

  // ---- finding notes by property / tag, folder overview, orphans, duplicates -----------------
  async #mdRows(folder) {
    if (folder) {
      const h = await hmacHex(this.env.SEARCH_KEY, "d:" + normPath(folder).toLowerCase().replace(/\/+$/, ""));
      return { rows: this.sql.exec(`SELECT * FROM files WHERE kind='md' AND rid IN (SELECT rid FROM dirkeys WHERE h = ?) ORDER BY mtime DESC LIMIT ${GREP_SCAN_MAX}`, h).toArray(),
        total: this.sql.exec("SELECT COUNT(*) n FROM files WHERE kind='md' AND rid IN (SELECT rid FROM dirkeys WHERE h = ?)", h).toArray()[0].n };
    }
    return { rows: this.sql.exec(`SELECT * FROM files WHERE kind='md' ORDER BY mtime DESC LIMIT ${GREP_SCAN_MAX}`).toArray(), total: this.sql.exec("SELECT COUNT(*) n FROM files WHERE kind='md'").toArray()[0].n };
  }

  /** Notes with a tag (frontmatter or inline #tag) and/or a front matter property (optionally with a value). */
  async findNotes({ tag = "", property = "", value = "", folder = "", limit = 50 } = {}) {
    if (!tag && !property) throw new Error("Give a tag (e.g. exam/6) or a property (e.g. status, with an optional value).");
    const lim = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const { rows, total } = await this.#mdRows(folder);
    const out = []; let scanned = 0;
    for (const r of rows) {
      scanned++;
      const body = await this.#rowBody(r);
      if (tag && !hasTag(body, tag)) continue;
      if (property && !hasProperty(body, property, value)) continue;
      out.push({ path: await this.#rowPath(r), mtime: r.mtime });
      if (out.length >= lim) break;
    }
    return { notes: out, scannedNotes: scanned, notesInScope: total, fullyScanned: scanned >= total && out.length < lim };
  }

  /** Counts by sub-folder (and the files directly in it), so what exists can be checked without listing hundreds of paths. */
  async folders({ folder = "" } = {}) {
    const rows = this.sql.exec("SELECT kind, mtime, enc_path, id FROM files").toArray();
    const paths = await Promise.all(rows.map(async (r) => ({ path: await this.#rowPath(r), kind: r.kind, mtime: r.mtime })));
    return folderCounts(paths, folder);
  }

  /** Notes nothing links to: new notes that no hub or Journey picked up. */
  async orphans({ folder = "", limit = 100 } = {}) {
    const lim = Math.min(Math.max(Number(limit) || 100, 1), 500);
    const all = this.sql.exec("SELECT * FROM files WHERE kind='md' ORDER BY mtime DESC LIMIT " + GREP_SCAN_MAX).toArray();
    const total = this.sql.exec("SELECT COUNT(*) n FROM files WHERE kind='md'").toArray()[0].n;
    const targeted = new Set(); const info = [];
    for (const r of all) {
      const body = await this.#rowBody(r);
      for (const t of linkTargets(body)) targeted.add(t);
      info.push({ r, aliases: frontmatterFull(body).aliases });
    }
    const pre = normPath(folder).toLowerCase().replace(/\/+$/, "");
    const out = [];
    for (const { r, aliases } of info) {
      const p = await this.#rowPath(r);
      if (/^(_quarantine|_backups|agent|rules)\//i.test(p)) continue;
      if (pre && !p.toLowerCase().startsWith(pre + "/")) continue;
      const base = p.split("/").pop().replace(/\.md$/i, "").toLowerCase();
      if (targeted.has(base) || aliases.some((a) => targeted.has(a.toLowerCase()))) continue;
      out.push({ path: p, mtime: r.mtime });
      if (out.length >= lim) break;
    }
    return { orphans: out, searchedNotes: all.length, totalNotes: total, fullySearched: all.length >= total, note: "Links are matched by note name, so a note counts as linked if any note links to its name or an alias." };
  }

  /** Notes that share a title once punctuation and case are ignored (the em-dash duplicate, `_duplicates` copies). */
  async duplicates({ limit = 100 } = {}) {
    const rows = this.sql.exec("SELECT kind, mtime, enc_path, id FROM files").toArray();
    const groups = new Map();
    for (const r of rows) {
      const p = await this.#rowPath(r);
      const key = r.kind + ":" + normTitle(p);
      if (!normTitle(p)) continue;
      (groups.get(key) || groups.set(key, []).get(key)).push({ path: p, mtime: r.mtime });
    }
    const dupes = [...groups.entries()].filter(([, v]) => v.length > 1).map(([k, v]) => ({ title: k.slice(k.indexOf(":") + 1), kind: k.slice(0, k.indexOf(":")), paths: v.sort((a, b) => b.mtime - a.mtime) }));
    const inDuplicateFolders = [];
    for (const g of groups.values()) for (const f of g) if (/(^|\/)_?duplicates?(\/|$)/i.test(f.path) && inDuplicateFolders.length < 100) inDuplicateFolders.push(f.path);
    return { groups: dupes.slice(0, Math.min(Math.max(Number(limit) || 100, 1), 500)), totalGroups: dupes.length, inDuplicateFolders };
  }

  /** What a waiting change would do, set against the note as the mirror holds it. */
  async diff(id) {
    const row = this.sql.exec("SELECT id, op, status, enc FROM pending WHERE id = ?", Number(id)).toArray()[0];
    if (!row) return null;
    const it = JSON.parse(await open(this.env.CONTENT_KEY, row.enc, `q:${row.id}`));
    const cur = await this.#byPath(it.path);
    const body = cur ? await this.#rowBody(cur) : null;
    const base = { id: row.id, op: row.op, status: row.status, path: it.path, noteExists: !!cur, note: it.note, mirrorMtime: cur?.mtime ?? null };
    if (row.op === "create") return { ...base, problem: cur ? "a note already exists here, so this would be rejected" : undefined, adds: it.content };
    if (!cur) return { ...base, problem: "the mirror has no note at this path (it may be newer than the last push)" };
    if (row.op === "append") return { ...base, endOfNoteNow: body.slice(-400), adds: it.content };
    if (row.op === "replace_section") {
      const before = sectionOf(body, it.heading);
      return { ...base, heading: it.heading, problem: before === null ? `heading "${it.heading}" not found, so this would be rejected` : undefined, before: before ?? undefined, after: it.content };
    }
    if (row.op === "delete") return { ...base, effect: "moves the note to _Quarantine (not erased)" };
    if (row.op === "move") return { ...base, to: it.to, effect: "moves/renames the note and rewrites [[links]] to it" };
    return base;
  }

  // ---- sign-in attempt limit (one owner, so one counter) -------------------------------------
  _fails() { const r = this.sql.exec("SELECT v FROM meta WHERE k='login_fails'").toArray()[0]; try { return r ? JSON.parse(r.v) : []; } catch { return []; } }
  loginLocked() { return evaluate(this._fails(), Date.now()); }
  loginFailed() { this.sql.exec("INSERT INTO meta(k,v) VALUES('login_fails',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", JSON.stringify(record(this._fails(), Date.now()))); return this.loginLocked(); }
  loginOk() { this.sql.exec("DELETE FROM meta WHERE k='login_fails'"); return true; }

  // ---- changes Claude proposes; Kula applies them -----------------------------------------
  /** Check one proposed change and work out its dedupe key. Throws a plain-words error for anything not allowed. */
  async #prepare({ op, path, content, heading, note, to }) {
    if (!["append", "replace_section", "create", "delete", "move"].includes(op)) throw new Error("op must be append, replace_section, create, delete or move.");
    const p = normPath(path);
    if (!p || p.includes("..") || !/\.md$/i.test(p)) throw new Error("path must be a relative .md path.");
    if (isProtectedPath(p)) throw new Error("that note is part of Kula's own settings, so it can't be changed from here.");
    const top = p.split("/")[0].toLowerCase();
    if (p.includes("/") && proposalBlocked(await hmacHex(this.env.SEARCH_KEY, "d:" + top), this.excludedHashes())) throw new Error("that folder is kept off the online copy, so it can't be changed from here.");
    const noBody = op === "delete" || op === "move";
    let toPath = null;
    if (op === "move") {
      toPath = normPath(to);
      if (!toPath || toPath.includes("..") || !/\.md$/i.test(toPath)) throw new Error("move needs `to`: a relative .md path.");
      if (isProtectedPath(toPath)) throw new Error("the new location is part of Kula's own settings, so it can't be used from here.");
      if (toPath.includes("/") && proposalBlocked(await hmacHex(this.env.SEARCH_KEY, "d:" + toPath.split("/")[0].toLowerCase()), this.excludedHashes())) throw new Error("the new folder is kept off the online copy.");
    }
    if (noBody) content = content ?? "";
    else if (typeof content !== "string" || !content.length || content.length > 200_000) throw new Error("content is required (max 200k chars).");
    if (op === "replace_section" && !heading) throw new Error("replace_section needs a heading.");
    const idem = await hmacHex(this.env.SEARCH_KEY, `i:${op}\u0000${p.toLowerCase()}\u0000${heading ?? ""}\u0000${toPath ?? ""}\u0000${content}`, 16);
    return { op, p, content, heading: heading ?? null, note: note ?? null, toPath, idem };
  }

  async #insert(c, grp = null) {
    const rid = this.sql.exec("INSERT INTO pending(op, created, idem, grp, enc) VALUES(?,?,?,?,x'') RETURNING id", c.op, Date.now(), c.idem, grp).toArray()[0].id;
    const sealed = await seal(this.env.CONTENT_KEY, JSON.stringify({ path: c.p, content: c.content, heading: c.heading, note: c.note, ...(c.toPath ? { to: c.toPath } : {}) }), `q:${rid}`);
    this.sql.exec("UPDATE pending SET enc = ? WHERE id = ?", sealed, rid);
    return rid;
  }

  async propose(args) {
    const c = await this.#prepare(args);
    // Same change sent again (a retry after a dropped connection) returns the first one instead of queuing a twin.
    const dup = this.sql.exec("SELECT id, status FROM pending WHERE idem = ? AND grp IS NULL AND (status='pending' OR created > ?) ORDER BY id DESC LIMIT 1", c.idem, Date.now() - 3600_000).toArray()[0];
    if (dup) return { id: dup.id, status: dup.status, duplicate: true };
    return { id: await this.#insert(c), status: "pending" };
  }

  /**
   * Several changes that belong together (a note, its question set, a hub link). All are checked first: if any is
   * refused, nothing is queued. Kula applies the group all-or-nothing, and Undo reverses it.
   */
  async proposeBatch({ changes, note }) {
    if (!Array.isArray(changes) || changes.length < 1 || changes.length > 15) throw new Error("changes must be a list of 1 to 15 changes.");
    const prepared = [];
    for (let i = 0; i < changes.length; i++) {
      try { prepared.push(await this.#prepare({ note, ...changes[i] })); }
      catch (e) { throw new Error(`change ${i + 1} (${changes[i]?.path ?? "?"}): ${e.message} Nothing was queued.`); }
    }
    const grp = "g" + (await hmacHex(this.env.SEARCH_KEY, "g:" + prepared.map((c) => c.idem).join(","), 8));
    const dup = this.sql.exec("SELECT id, status FROM pending WHERE grp = ? AND (status='pending' OR created > ?) ORDER BY id", grp, Date.now() - 3600_000).toArray();
    if (dup.length) return { group: grp, ids: dup.map((d) => d.id), status: dup[0].status, duplicate: true };
    const ids = [];
    for (const c of prepared) ids.push(await this.#insert(c, grp));
    return { group: grp, ids, status: "pending", count: ids.length };
  }

  async pending() {
    const rows = this.sql.exec("SELECT id, op, created, grp, enc FROM pending WHERE status='pending' ORDER BY id").toArray();
    return Promise.all(rows.map(async (r) => ({ id: r.id, op: r.op, created: r.created, ...(r.grp ? { group: r.grp } : {}), ...JSON.parse(await open(this.env.CONTENT_KEY, r.enc, `q:${r.id}`)) })));
  }

  ack(id, status, result) {
    if (!["applied", "rejected"].includes(status)) throw new Error("bad status");
    this.sql.exec("UPDATE pending SET status=?, result=? WHERE id=?", status, result ? String(result).slice(0, 500) : null, Number(id));
    return { ok: true };
  }

  /** The 30 newest proposals, so a session can see what is waiting without remembering ids. */
  async recentChanges() {
    const rows = this.sql.exec("SELECT id, op, created, status, result, grp, enc FROM pending ORDER BY id DESC LIMIT 30").toArray();
    return Promise.all(rows.map(async (r) => {
      let path = null;
      try { path = JSON.parse(await open(this.env.CONTENT_KEY, r.enc, `q:${r.id}`)).path; } catch {}
      return { id: r.id, op: r.op, path, status: r.status, result: r.result, created: r.created, ...(r.grp ? { group: r.grp } : {}) };
    }));
  }

  changeStatus(id) {
    return this.sql.exec("SELECT id, op, status, result FROM pending WHERE id = ?", Number(id)).toArray()[0] ?? null;
  }
}

/** Worker-side seal, used only for the small proposals Claude writes. Same layout as Kula's seal.cjs. */
async function seal(contentKey, text, aad) {
  const key = await crypto.subtle.importKey("raw", b64.toBytes(contentKey), "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(aad) }, key, new TextEncoder().encode(text)));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
  return out;
}
