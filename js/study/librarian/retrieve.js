/**
 * Shared retrieve API (S5 / RAG plan). Exact mode first; evidence + structured follow.
 */

import { chunksFromMarkdown, chunksFromPdfPages } from "./chunkText.js";
import { labelChunks } from "./labelChunks.js";

/**
 * @param {Awaited<ReturnType<import('./vaultStore.js').openVaultStore>>} store
 * @param {string} query
 * @param {{ mode?: 'exact'|'evidence'|'structured', limit?: number, folder?: string, aiFacing?: boolean }} opts
 */
export function retrieve(store, query, opts = {}) {
  const mode = opts.mode || "exact";
  if (mode === "exact") {
    return {
      mode: "exact",
      hits: store.searchExact(query, {
        limit: opts.limit ?? 30,
        pathPrefix: opts.folder || null,
        aiFacing: Boolean(opts.aiFacing),
      }),
    };
  }
  if (mode === "evidence") {
    const hits = store.searchExact(query, {
      limit: opts.limit ?? 8,
      pathPrefix: opts.folder || null,
      aiFacing: true,
    });
    const blocks = hits.slice(0, 8).map((h, i) => ({
      role: i === 0 ? "answer" : i < 3 ? "context" : "lookalike",
      id: h.id,
      path: h.path,
      page: h.page,
      heading: h.heading,
      text: h.text,
      kind: h.kind,
      score: h.score,
    }));
    return { mode: "evidence", blocks };
  }
  if (mode === "structured") {
    return { mode: "structured", error: "structured mode waits on frontmatter/link tables", rows: [] };
  }
  throw new Error(`Unknown retrieve mode: ${mode}`);
}

/** Recorder-facing thin search. */
export function searchStudyDb(store, term, ctx = {}) {
  const hits = store.searchExact(term, {
    limit: ctx.limit ?? 8,
    pathPrefix: ctx.folder || null,
    aiFacing: Boolean(ctx.aiFacing),
  });
  return hits.map((h) => ({
    kind: h.kind || "chunk",
    target: h.id,
    page: h.page,
    title: h.title || h.heading || h.path,
    snippet: h.snippet,
    score: h.score,
  }));
}

/**
 * Build labeled chunks from textIndex-style pages and ingest.
 * `pages` = string[]; `ocr` = { [page]: text }.
 */
export function ingestPages(store, doc, { pages = [], ocr = null, markdown = null, force = false } = {}) {
  let raw;
  if (markdown != null) raw = chunksFromMarkdown(doc.path, markdown);
  else raw = chunksFromPdfPages(doc.path, pages, { ocr });
  const labeled = labelChunks(raw);
  return store.ingestDocument(
    {
      path: doc.path,
      title: doc.title || doc.path.split(/[/\\]/).pop() || doc.path,
      kind: doc.kind || (markdown != null ? "md" : "pdf"),
      course: doc.course || null,
      domain: doc.domain || null,
      privacy: doc.privacy || "open",
      size: doc.size ?? null,
      mtime: doc.mtime ?? null,
      sha: doc.sha || null,
      page_count: doc.page_count ?? (markdown != null ? labeled.length : pages.length),
      indexed_at: Date.now(),
    },
    labeled,
    { force },
  );
}
