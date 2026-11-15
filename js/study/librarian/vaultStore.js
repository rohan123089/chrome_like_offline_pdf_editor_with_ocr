/**
 * Vault index store (SQLite + FTS5). Works in Node via the npm package and in
 * the browser/Electron worker via libs/sqlite-wasm.
 */

import { SCHEMA_SQL, SCHEMA_VERSION } from "./schema.js";
import { idbLoadVaultBytes, idbSaveVaultBytes } from "./idbPersist.js";

function jsonArr(v) {
  if (!v) return "[]";
  return JSON.stringify(Array.isArray(v) ? v : []);
}

function parseArr(s) {
  try {
    const v = JSON.parse(s || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/** Escape a user query into an FTS5 MATCH expression (AND of prefix tokens). */
export function ftsMatchQuery(query) {
  const tokens =
    String(query || "")
      .toLowerCase()
      .match(/[\p{L}\p{N}][\p{L}\p{N}']*/gu) || [];
  if (!tokens.length) return "";
  return tokens
    .map((t) => {
      const safe = t.replace(/"/g, "");
      return safe ? `"${safe}"*` : null;
    })
    .filter(Boolean)
    .join(" AND ");
}

async function loadSqlite() {
  if (typeof process !== "undefined" && process.versions?.node) {
    const mod = await import("@sqlite.org/sqlite-wasm");
    return mod.default({ print() {}, printErr() {} });
  }
  const mod = await import("../../../libs/sqlite-wasm/index.mjs");
  const wasmUrl = new URL("../../../libs/sqlite-wasm/sqlite3.wasm", import.meta.url).href;
  return mod.default({
    print() {},
    printErr() {},
    locateFile: (file) => (file.endsWith(".wasm") ? wasmUrl : file),
  });
}

function importBytes(sqlite3, db, bytes) {
  if (!bytes?.length) return false;
  const p = sqlite3.wasm.allocFromTypedArray(bytes);
  const flags =
    (sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE || 1) |
    (sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE || 2);
  const rc = sqlite3.capi.sqlite3_deserialize(db.pointer, "main", p, bytes.byteLength, bytes.byteLength, flags);
  return rc === 0;
}

function exportBytes(sqlite3, db) {
  try {
    return sqlite3.capi.sqlite3_js_db_export(db.pointer);
  } catch {
    return null;
  }
}

/**
 * Open the vault index.
 * - Node tests: `{ memory: true }`
 * - Browser/Electron: try OPFS (worker), else IndexedDB blob of a memory DB, else memory
 */
export async function openVaultStore({ memory = false } = {}) {
  const sqlite3 = await loadSqlite();
  let db = null;
  let backend = "memory";
  let persistTimer = 0;

  const forceMemory = memory || (typeof process !== "undefined" && process.versions?.node);

  if (!forceMemory && typeof WorkerGlobalScope !== "undefined" && sqlite3.oo1?.OpfsDb) {
    try {
      db = new sqlite3.oo1.OpfsDb("vault_index.sqlite3");
      backend = "opfs";
    } catch {
      db = null;
    }
  }

  if (!db) {
    db = new sqlite3.oo1.DB(":memory:", "c");
    if (!forceMemory && typeof indexedDB !== "undefined") {
      try {
        const bytes = await idbLoadVaultBytes();
        if (bytes?.length && importBytes(sqlite3, db, bytes)) backend = "idb";
        else backend = "idb";
      } catch {
        backend = "memory";
      }
    }
  }

  db.exec(SCHEMA_SQL);
  const ver = db.selectValue("SELECT value FROM meta WHERE key = 'schema_version'");
  if (ver !== SCHEMA_VERSION) {
    db.exec({
      sql: "INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)",
      bind: ["schema_version", SCHEMA_VERSION],
    });
  }

  async function persistNow() {
    if (backend !== "idb") return;
    const bytes = exportBytes(sqlite3, db);
    if (bytes?.length) await idbSaveVaultBytes(bytes);
  }

  function schedulePersist() {
    if (backend !== "idb") return;
    clearTimeout(persistTimer);
    // Full-DB serialize is expensive; coalesce hard so a vault scan doesn't thrash IDB.
    persistTimer = setTimeout(() => {
      persistNow().catch(() => {});
    }, 4000);
  }

  function run(sql, bind = []) {
    db.exec({ sql, bind });
  }

  function all(sql, bind = []) {
    const rows = [];
    db.exec({ sql, bind, rowMode: "object", callback: (r) => rows.push(r) });
    return rows;
  }

  function upsertDocument(doc) {
    run(
      `INSERT INTO documents(path, title, kind, course, domain, privacy, size, mtime, sha, page_count, indexed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(path) DO UPDATE SET
         title=excluded.title, kind=excluded.kind, course=excluded.course, domain=excluded.domain,
         privacy=excluded.privacy, size=excluded.size, mtime=excluded.mtime, sha=excluded.sha,
         page_count=excluded.page_count, indexed_at=excluded.indexed_at`,
      [
        doc.path,
        doc.title || null,
        doc.kind || "pdf",
        doc.course || null,
        doc.domain || null,
        doc.privacy || "open",
        doc.size ?? null,
        doc.mtime ?? null,
        doc.sha || null,
        doc.page_count ?? null,
        doc.indexed_at || Date.now(),
      ],
    );
  }

  function clearPathChunks(path) {
    run("DELETE FROM chunk_links WHERE from_id IN (SELECT id FROM chunks WHERE path = ?) OR to_id IN (SELECT id FROM chunks WHERE path = ?)", [
      path,
      path,
    ]);
    run("DELETE FROM chunks_fts WHERE path = ?", [path]);
    run("DELETE FROM chunks WHERE path = ?", [path]);
  }

  function replaceChunks(path, chunks) {
    clearPathChunks(path);
    for (const c of chunks) {
      run(
        `INSERT INTO chunks(id, path, page, heading, text, source, kind, high_yield, key_terms, objectives)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          c.id,
          path,
          c.page,
          c.heading || null,
          c.text,
          c.source || "text",
          c.kind || null,
          c.high_yield ?? 0.35,
          jsonArr(c.key_terms),
          jsonArr(c.objectives),
        ],
      );
      run("INSERT INTO chunks_fts(text, id, path, page) VALUES (?, ?, ?, ?)", [c.text, c.id, path, c.page]);
      for (const to of c.related || []) {
        run("INSERT OR IGNORE INTO chunk_links(from_id, to_id, rel) VALUES (?, ?, 'related')", [c.id, to]);
      }
      for (const to of c.lookalike || []) {
        run("INSERT OR IGNORE INTO chunk_links(from_id, to_id, rel) VALUES (?, ?, 'lookalike')", [c.id, to]);
      }
    }
  }

  function ingestDocument(doc, chunks, { force = false } = {}) {
    const prev = all("SELECT sha FROM documents WHERE path = ?", [doc.path])[0];
    if (!force && prev && doc.sha && prev.sha === doc.sha) {
      return { path: doc.path, skipped: true, chunks: 0 };
    }
    upsertDocument(doc);
    replaceChunks(doc.path, chunks);
    schedulePersist();
    return { path: doc.path, skipped: false, chunks: chunks.length };
  }

  function removeDocument(path) {
    clearPathChunks(path);
    run("DELETE FROM documents WHERE path = ?", [path]);
    schedulePersist();
  }

  function searchExact(query, { limit = 30, pathPrefix = null, privacy = null, aiFacing = false } = {}) {
    const match = ftsMatchQuery(query);
    if (!match) return [];
    const bind = [match];
    let where = "chunks_fts MATCH ?";
    if (pathPrefix) {
      where += " AND c.path LIKE ?";
      bind.push(`${pathPrefix}%`);
    }
    if (aiFacing) {
      where += " AND d.privacy != 'local-only'";
    } else if (privacy) {
      where += " AND d.privacy = ?";
      bind.push(privacy);
    }
    bind.push(limit);
    return all(
      `SELECT c.id, c.path, c.page, c.heading, c.text, c.source, c.kind, c.high_yield,
              d.title, d.privacy, bm25(chunks_fts) AS rank
       FROM chunks_fts
       JOIN chunks c ON c.id = chunks_fts.id
       JOIN documents d ON d.path = c.path
       WHERE ${where}
       ORDER BY rank
       LIMIT ?`,
      bind,
    ).map((r) => ({
      id: r.id,
      path: r.path,
      page: r.page,
      heading: r.heading,
      text: r.text,
      source: r.source,
      kind: r.kind,
      high_yield: r.high_yield,
      title: r.title,
      privacy: r.privacy,
      score: typeof r.rank === "number" ? -r.rank : 0,
      snippet: snippetAround(r.text, query),
    }));
  }

  function getChunk(id) {
    const rows = all("SELECT * FROM chunks WHERE id = ?", [id]);
    if (!rows.length) return null;
    const r = rows[0];
    return {
      ...r,
      key_terms: parseArr(r.key_terms),
      objectives: parseArr(r.objectives),
    };
  }

  function stats() {
    return {
      documents: Number(db.selectValue("SELECT COUNT(*) FROM documents") || 0),
      chunks: Number(db.selectValue("SELECT COUNT(*) FROM chunks") || 0),
      schemaVersion: SCHEMA_VERSION,
      backend,
    };
  }

  async function close() {
    clearTimeout(persistTimer);
    try {
      await persistNow();
    } catch {
      /* ignore */
    }
    db.close();
  }

  return { ingestDocument, removeDocument, searchExact, getChunk, stats, close, persistNow, backend };
}

function snippetAround(text, query, radius = 70) {
  const raw = String(text || "").replace(/\s+/g, " ");
  const tokens =
    String(query || "")
      .toLowerCase()
      .match(/[\p{L}\p{N}][\p{L}\p{N}']*/gu) || [];
  const lower = raw.toLowerCase();
  let at = 0;
  for (const t of tokens) {
    const i = lower.indexOf(t);
    if (i >= 0) {
      at = i;
      break;
    }
  }
  const start = Math.max(0, at - radius);
  const end = Math.min(raw.length, at + radius);
  let snip = raw.slice(start, end);
  if (start > 0) snip = `…${snip}`;
  if (end < raw.length) snip = `${snip}…`;
  return snip;
}
