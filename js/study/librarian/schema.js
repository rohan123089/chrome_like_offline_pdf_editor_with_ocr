/** SQL bootstrap for the vault index (S5). */

export const SCHEMA_SQL = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS documents (
  path TEXT PRIMARY KEY,
  title TEXT,
  kind TEXT NOT NULL DEFAULT 'pdf',
  course TEXT,
  domain TEXT,
  privacy TEXT NOT NULL DEFAULT 'open',
  size INTEGER,
  mtime INTEGER,
  sha TEXT,
  page_count INTEGER,
  indexed_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS chunks (
  id TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  page INTEGER NOT NULL,
  heading TEXT,
  text TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'text',
  kind TEXT,
  high_yield REAL NOT NULL DEFAULT 0.35,
  key_terms TEXT,
  objectives TEXT,
  FOREIGN KEY (path) REFERENCES documents(path) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS chunks_path_page ON chunks(path, page);

CREATE TABLE IF NOT EXISTS chunk_links (
  from_id TEXT NOT NULL,
  to_id TEXT NOT NULL,
  rel TEXT NOT NULL,
  PRIMARY KEY (from_id, to_id, rel)
);

CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
  text,
  id UNINDEXED,
  path UNINDEXED,
  page UNINDEXED
);
`;

export const SCHEMA_VERSION = "1";
