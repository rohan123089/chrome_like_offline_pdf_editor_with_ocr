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
import { outline, frontmatter } from "./helpers.js";
import { evaluate, record } from "./lockout.js";
import { cleanHashes, splitRecords, proposalBlocked } from "./excluded.js";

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
  }

  // ---- Kula pushes sealed records ---------------------------------------------------------
  /** records: [{id, kind, mtime, size, hash, truncated, encPath(b64), encBody(b64), toks, ptoks, dirs[]}] */
  upsert(records = [], removeIds = []) {
    let up = 0, same = 0, del = 0;
    // Nothing under a folder the owner keeps off the online copy is ever stored, whatever the sender says.
    const { keep, refused } = splitRecords(records, this.excludedHashes());
    for (const r of keep) {
      const cur = this.sql.exec("SELECT rid, hash FROM files WHERE id = ?", r.id).toArray()[0];
      if (cur && cur.hash === r.hash) { same++; continue; }
      const encPath = b64.toBytes(r.encPath), encBody = b64.toBytes(r.encBody);
      let rid;
      if (cur) {
        rid = cur.rid;
        this.sql.exec("DELETE FROM fts WHERE rowid = ?", rid);
        this.sql.exec("DELETE FROM dirkeys WHERE rid = ?", rid);
        this.sql.exec("UPDATE files SET kind=?, mtime=?, size=?, hash=?, truncated=?, enc_path=?, enc_body=? WHERE rid=?",
          r.kind === "pdf" ? "pdf" : "md", Math.round(Number(r.mtime) || 0), Math.round(Number(r.size) || 0), r.hash, r.truncated ? 1 : 0, encPath, encBody, rid);
      } else {
        rid = this.sql.exec(
          "INSERT INTO files(id,kind,mtime,size,hash,truncated,enc_path,enc_body) VALUES(?,?,?,?,?,?,?,?) RETURNING rid",
          r.id, r.kind === "pdf" ? "pdf" : "md", Math.round(Number(r.mtime) || 0), Math.round(Number(r.size) || 0), r.hash, r.truncated ? 1 : 0, encPath, encBody).toArray()[0].rid;
      }
      this.sql.exec("INSERT INTO fts(rowid, body_toks, path_toks) VALUES(?,?,?)", rid, String(r.toks || ""), String(r.ptoks || ""));
      for (const h of r.dirs || []) this.sql.exec("INSERT INTO dirkeys(h, rid) VALUES(?,?)", h, rid);
      up++;
    }
    for (const id of removeIds) {
      const row = this.sql.exec("SELECT rid FROM files WHERE id = ?", id).toArray()[0];
      if (!row) continue;
      this.sql.exec("DELETE FROM fts WHERE rowid = ?", row.rid);
      this.sql.exec("DELETE FROM dirkeys WHERE rid = ?", row.rid);
      this.sql.exec("DELETE FROM files WHERE rid = ?", row.rid);
      del++;
    }
    this.sql.exec("INSERT INTO meta(k,v) VALUES('lastPush', ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", String(Date.now()));
    return { upserted: up, unchanged: same, removed: del, refused: refused.length };
  }

  // ---- folders kept off the online copy (as keyed hashes; the Worker never sees the names) ----
  excludedHashes() {
    const r = this.sql.exec("SELECT v FROM meta WHERE k='excluded'").toArray()[0];
    try { return r ? cleanHashes(JSON.parse(r.v)) : []; } catch { return []; }
  }

  /** Save the list and drop everything already held under those folders. */
  setExcluded(hashes) {
    const list = cleanHashes(hashes);
    this.sql.exec("INSERT INTO meta(k,v) VALUES('excluded', ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", JSON.stringify(list));
    let removed = 0;
    for (const h of list) {
      for (const { rid } of this.sql.exec("SELECT DISTINCT rid FROM dirkeys WHERE h = ?", h).toArray()) {
        this.sql.exec("DELETE FROM fts WHERE rowid = ?", rid);
        this.sql.exec("DELETE FROM dirkeys WHERE rid = ?", rid);
        this.sql.exec("DELETE FROM files WHERE rid = ?", rid);
        removed++;
      }
    }
    return { excludedFolders: list.length, removed };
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

  async read(path, { offset = 0, limit = 60_000, outline: wantOutline = false } = {}) {
    const row = await this.#byPath(path);
    if (!row) return null;
    const body = await this.#rowBody(row);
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
      return { path: await this.#rowPath(r), kind: r.kind, mtime: r.mtime, snippet: (s ? "…" : "") + body.slice(s, s + 220).replace(/\s+/g, " ") + (s + 220 < body.length ? "…" : "") };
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

  async backlinks(target) {
    const base = normPath(target).split("/").pop().replace(/\.md$/i, "");
    const q = await this.#qtoks(base);
    if (!q.length) return [];
    const rows = this.sql.exec(
      "SELECT f.* FROM fts JOIN files f ON f.rid = fts.rowid WHERE fts MATCH ? AND f.kind='md' LIMIT 200", q.map((h) => `"${h}"`).join(" AND ")).toArray();
    const esc = base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`\\[\\[${esc}(\\|[^\\]]*)?(#[^\\]]*)?\\]\\]|\\]\\([^)]*${esc}(\\.md)?[^)]*\\)`, "i");
    const out = [];
    for (const r of rows) {
      const p = await this.#rowPath(r);
      if (p.replace(/\.md$/i, "").split("/").pop() === base) continue;
      if (re.test(await this.#rowBody(r))) out.push({ path: p });
    }
    return out;
  }

  // ---- sign-in attempt limit (one owner, so one counter) -------------------------------------
  _fails() { const r = this.sql.exec("SELECT v FROM meta WHERE k='login_fails'").toArray()[0]; try { return r ? JSON.parse(r.v) : []; } catch { return []; } }
  loginLocked() { return evaluate(this._fails(), Date.now()); }
  loginFailed() { this.sql.exec("INSERT INTO meta(k,v) VALUES('login_fails',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", JSON.stringify(record(this._fails(), Date.now()))); return this.loginLocked(); }
  loginOk() { this.sql.exec("DELETE FROM meta WHERE k='login_fails'"); return true; }

  // ---- changes Claude proposes; Kula applies them -----------------------------------------
  async propose({ op, path, content, heading, note, to }) {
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
    // Same change sent again (a retry after a dropped connection) returns the first one instead of queuing a twin.
    const idem = await hmacHex(this.env.SEARCH_KEY, `i:${op}\u0000${p.toLowerCase()}\u0000${heading ?? ""}\u0000${toPath ?? ""}\u0000${content}`, 16);
    const dup = this.sql.exec("SELECT id, status FROM pending WHERE idem = ? AND (status='pending' OR created > ?) ORDER BY id DESC LIMIT 1", idem, Date.now() - 3600_000).toArray()[0];
    if (dup) return { id: dup.id, status: dup.status, duplicate: true };
    const rid = this.sql.exec("INSERT INTO pending(op, created, idem, enc) VALUES(?,?,?,x'') RETURNING id", op, Date.now(), idem).toArray()[0].id;
    const sealed = await seal(this.env.CONTENT_KEY, JSON.stringify({ path: p, content, heading: heading ?? null, note: note ?? null, ...(toPath ? { to: toPath } : {}) }), `q:${rid}`);
    this.sql.exec("UPDATE pending SET enc = ? WHERE id = ?", sealed, rid);
    return { id: rid, status: "pending" };
  }

  async pending() {
    const rows = this.sql.exec("SELECT id, op, created, enc FROM pending WHERE status='pending' ORDER BY id").toArray();
    return Promise.all(rows.map(async (r) => ({ id: r.id, op: r.op, created: r.created, ...JSON.parse(await open(this.env.CONTENT_KEY, r.enc, `q:${r.id}`)) })));
  }

  ack(id, status, result) {
    if (!["applied", "rejected"].includes(status)) throw new Error("bad status");
    this.sql.exec("UPDATE pending SET status=?, result=? WHERE id=?", status, result ? String(result).slice(0, 500) : null, Number(id));
    return { ok: true };
  }

  /** The 30 newest proposals, so a session can see what is waiting without remembering ids. */
  async recentChanges() {
    const rows = this.sql.exec("SELECT id, op, created, status, result, enc FROM pending ORDER BY id DESC LIMIT 30").toArray();
    return Promise.all(rows.map(async (r) => {
      let path = null;
      try { path = JSON.parse(await open(this.env.CONTENT_KEY, r.enc, `q:${r.id}`)).path; } catch {}
      return { id: r.id, op: r.op, path, status: r.status, result: r.result, created: r.created };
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
