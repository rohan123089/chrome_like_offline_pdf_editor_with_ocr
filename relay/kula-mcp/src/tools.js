/** MCP tool definitions + handlers. Read tools hit the mirror; write tools only queue proposals. */

import { staleWarning, statusExtras } from "./helpers.js";

const READ = { readOnlyHint: true, openWorldHint: false };

export const TOOLS = [
  {
    name: "kula_status",
    description: "How fresh the mirror of Kula is: note and PDF counts, when the laptop/phone last pushed, and how many proposed changes are waiting to be applied. Call this first if results look stale.",
    inputSchema: { type: "object", properties: {} },
    annotations: READ,
  },
  {
    name: "kula_search",
    description: "Full-text search across all notes and PDF text in Kula (stemmed, prefix-matches the last word). Returns paths with a highlighted snippet. Use for 'where did I write about X'.",
    inputSchema: { type: "object", properties: { query: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 50 } }, required: ["query"] },
    annotations: READ,
  },
  {
    name: "kula_list",
    description: "List files, newest first. Filter by folder prefix, part of the name, kind ('md' notes or 'pdf'), or since (epoch ms: only files changed after that). Returns {total, returned, hasMore, files}; page with offset. Folder paths may use / or \\ and are relative to the vault root.",
    inputSchema: { type: "object", properties: { folder: { type: "string" }, query: { type: "string" }, kind: { type: "string", enum: ["md", "pdf"] }, since: { type: "integer", minimum: 0 }, offset: { type: "integer", minimum: 0 }, limit: { type: "integer", minimum: 1, maximum: 500 } } },
    annotations: READ,
  },
  {
    name: "kula_read",
    description: "Read a note or a PDF's extracted text by path (as returned by kula_list/kula_search). Long files come in pages: pass offset=nextOffset to continue. PDF pages are separated by a form-feed character. Pass outline=true to get only the headings (with line numbers and offsets) and frontmatter, without the text.",
    inputSchema: { type: "object", properties: { path: { type: "string" }, offset: { type: "integer", minimum: 0 }, limit: { type: "integer", minimum: 1, maximum: 200000 }, outline: { type: "boolean" } }, required: ["path"] },
    annotations: READ,
  },
  {
    name: "kula_read_many",
    description: "Read up to 20 notes or PDFs in one call. Each file is cut at limit characters (default 20000); a file that is missing comes back with an error entry instead of failing the whole call.",
    inputSchema: { type: "object", properties: { paths: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 20 }, limit: { type: "integer", minimum: 1, maximum: 100000 } }, required: ["paths"] },
    annotations: READ,
  },
  {
    name: "kula_grep",
    description: "Regex search over note lines (case-insensitive). Use when you need exact strings, tags like #exam, or TODO lines rather than ranked search. The result says how many notes were searched out of how many exist (fullyScanned); narrow with folder if it is not full.",
    inputSchema: { type: "object", properties: { pattern: { type: "string" }, folder: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 100 } }, required: ["pattern"] },
    annotations: READ,
  },
  {
    name: "kula_backlinks",
    description: "Notes that link to a given note ([[wiki links]] or markdown links).",
    inputSchema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
    annotations: READ,
  },
  {
    name: "kula_propose_change",
    description: "Propose an edit to a note. Nothing changes immediately: the change is queued, and Kula applies it (with undo and history) once its owner accepts it in the suggestions list in Kula on a device that is online. Sending the same change twice returns the first one (duplicate: true) instead of queuing it again. op: 'append' adds to the end, 'create' makes a new note, 'replace_section' swaps the body under a heading, 'delete' moves a note to _Quarantine (never erased, Undo brings it back), 'move' renames or moves a note to `to` and fixes [[links]] to it. Check kula_change_status afterwards.",
    inputSchema: {
      type: "object",
      properties: {
        op: { type: "string", enum: ["append", "create", "replace_section", "delete", "move"] },
        path: { type: "string", description: "Relative .md path inside the vault." },
        content: { type: "string", description: "The text. Not needed for delete or move." },
        to: { type: "string", description: "New relative .md path. Required for move." },
        heading: { type: "string", description: "Required for replace_section." },
        note: { type: "string", description: "Why, shown to the user when they review." },
      },
      required: ["op", "path"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: "kula_change_status",
    description: "Whether a proposed change has been applied by Kula yet. Give an id for one change, or no id to list the 30 most recent changes (newest first) with their status.",
    inputSchema: { type: "object", properties: { id: { type: "integer" } } },
    annotations: READ,
  },
];

const text = (obj) => ({ content: [{ type: "text", text: typeof obj === "string" ? obj : JSON.stringify(obj, null, 1) }] });
const fail = (msg) => ({ isError: true, content: [{ type: "text", text: msg }] });

const READ_TOOLS = new Set(["kula_search", "kula_list", "kula_read", "kula_read_many", "kula_grep", "kula_backlinks"]);

/** Read results carry a warning line when the mirror is old, so an old copy is never mistaken for the live vault. */
export async function callTool(name, a, mirror) {
  const res = await run(name, a, mirror);
  if (!READ_TOOLS.has(name)) return res;
  try {
    const warn = staleWarning((await mirror.status()).lastPush);
    if (warn) res.content = [{ type: "text", text: warn }, ...res.content];
  } catch {}
  return res;
}

async function run(name, a, mirror) {
  a = a || {};
  try {
    switch (name) {
      case "kula_status": {
        const s = await mirror.status();
        return text({ ...s, ...statusExtras(s) });
      }
      case "kula_search": return text(await mirror.search(a.query, a.limit));
      case "kula_list": return text(await mirror.list(a));
      case "kula_read": {
        const r = await mirror.read(a.path, a);
        return r ? text(r) : fail(`No file at "${a.path}". Use kula_list or kula_search to find the path.`);
      }
      case "kula_read_many": {
        const paths = Array.isArray(a.paths) ? a.paths.slice(0, 20) : [];
        if (!paths.length) return fail("paths must be a list of 1 to 20 paths.");
        const files = [];
        for (const p of paths) {
          const r = await mirror.read(p, { limit: a.limit || 20_000 });
          files.push(r ? r : { path: p, error: "not found" });
        }
        return text({ files });
      }
      case "kula_grep": return text(await mirror.grep(a.pattern, a));
      case "kula_backlinks": return text(await mirror.backlinks(a.path));
      case "kula_propose_change": return text(await mirror.propose(a));
      case "kula_change_status": {
        if (a.id === undefined || a.id === null) return text(await mirror.recentChanges());
        const r = await mirror.changeStatus(a.id);
        return r ? text(r) : fail("No such change.");
      }
      default: return fail(`Unknown tool ${name}.`);
    }
  } catch (e) {
    return fail(String(e?.message || e));
  }
}
