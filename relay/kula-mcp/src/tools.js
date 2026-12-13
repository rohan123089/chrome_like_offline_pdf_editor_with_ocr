/** MCP tool definitions + handlers. Read tools hit the mirror; write tools only queue proposals. */

import { staleWarning, statusExtras, agoText, nowInfo } from "./helpers.js";

const READ = { readOnlyHint: true, openWorldHint: false };

export const TOOLS = [
  {
    name: "kula_now",
    description: "The current date and time (UTC unless you pass a timezone like America/Chicago). Use it whenever how long ago something happened matters. File lists show 'ago' relative to it.",
    inputSchema: { type: "object", properties: { timezone: { type: "string" } } },
    annotations: READ,
  },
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
    description: "Read a note or a PDF's extracted text by path (as returned by kula_list/kula_search). Long files come in pages: pass offset=nextOffset to continue. PDF pages are separated by a form-feed character. Pass outline=true to get only the headings (with line numbers and offsets) and frontmatter, without the text. For a PDF, pass pages (e.g. \"3-5, 9\") to get just those pages with their numbers.",
    inputSchema: { type: "object", properties: { path: { type: "string" }, offset: { type: "integer", minimum: 0 }, limit: { type: "integer", minimum: 1, maximum: 200000 }, outline: { type: "boolean" }, pages: { type: "string" } }, required: ["path"] },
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
    description: "Notes that link to a given note ([[wiki links]] or markdown links), including links through the note's front matter aliases. Pass heading to keep only links to that heading ([[Note#Heading]]), e.g. before renaming it. Says how many notes were searched.",
    inputSchema: { type: "object", properties: { path: { type: "string" }, heading: { type: "string" } }, required: ["path"] },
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
    name: "kula_propose_batch",
    description: "Propose 1 to 15 changes that belong together (for example a note, its question set, its hub link and a Journey link). Each change has the same fields as kula_propose_change. Every change is checked first: if any is refused, nothing is queued. Kula applies the whole group all-or-nothing (if one fails, the ones already applied are undone), shows it as one row to accept, and one Undo reverses it. Sending the same group twice returns the first.",
    inputSchema: {
      type: "object",
      properties: {
        changes: { type: "array", minItems: 1, maxItems: 15, items: { type: "object", properties: {
          op: { type: "string", enum: ["append", "create", "replace_section", "delete", "move"] },
          path: { type: "string" }, content: { type: "string" }, heading: { type: "string" }, to: { type: "string" },
        }, required: ["op", "path"] } },
        note: { type: "string", description: "Why, shown to the user when they review." },
      },
      required: ["changes"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: "kula_diff",
    description: "What a waiting change would do, set against the note as the mirror holds it: the new text for an append or create, the old and new section for replace_section, and any reason it would be rejected (note missing, heading not found, note already exists). Give the change id from kula_propose_change or kula_change_status.",
    inputSchema: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] },
    annotations: READ,
  },
  {
    name: "kula_find_notes",
    description: "Find notes by tag (front matter or inline, e.g. exam/6 also matches exam/6/x) and/or front matter property (e.g. property status, value active). Use instead of grepping for tags. Says whether every note in scope was checked.",
    inputSchema: { type: "object", properties: { tag: { type: "string" }, property: { type: "string" }, value: { type: "string" }, folder: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 200 } } },
    annotations: READ,
  },
  {
    name: "kula_folders",
    description: "Count notes and PDFs by sub-folder (and files directly inside) for a folder, or the vault root. A quick way to check what exists without listing hundreds of paths.",
    inputSchema: { type: "object", properties: { folder: { type: "string" } } },
    annotations: READ,
  },
  {
    name: "kula_orphans",
    description: "Notes that no other note links to (by name or alias), newest first, so new notes that no hub or Journey picked up are found at once. Narrow with folder.",
    inputSchema: { type: "object", properties: { folder: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 500 } } },
    annotations: READ,
  },
  {
    name: "kula_duplicates",
    description: "Notes or PDFs that share a title once case, punctuation and dashes are ignored, plus anything inside _duplicates folders. Catches the em-dash twin folder and copied PDFs.",
    inputSchema: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 500 } } },
    annotations: READ,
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

const READ_TOOLS = new Set(["kula_search", "kula_list", "kula_read", "kula_read_many", "kula_grep", "kula_backlinks", "kula_find_notes", "kula_folders", "kula_orphans", "kula_duplicates", "kula_diff"]);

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
        return text({ ...s, ...statusExtras(s), now: nowInfo().iso });
      }
      case "kula_now": return text(nowInfo(a.timezone));
      case "kula_search": return text(await mirror.search(a.query, a.limit));
      case "kula_list": {
        const r = await mirror.list(a);
        const now = Date.now();
        if (Array.isArray(r?.files)) r.files = r.files.map((f) => ({ ...f, ago: agoText(f.mtime, now) }));
        return text(r);
      }
      case "kula_read": {
        const r = await mirror.read(a.path, a);
        return r ? text(r.mtime ? { ...r, modifiedAgo: agoText(r.mtime) } : r) : fail(`No file at "${a.path}". Use kula_list or kula_search to find the path.`);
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
      case "kula_backlinks": return text(await mirror.backlinks(a.path, a));
      case "kula_propose_batch": return text(await mirror.proposeBatch(a));
      case "kula_diff": { const r = await mirror.diff(a.id); return r ? text(r) : fail("No such change."); }
      case "kula_find_notes": return text(await mirror.findNotes(a));
      case "kula_folders": return text(await mirror.folders(a));
      case "kula_orphans": return text(await mirror.orphans(a));
      case "kula_duplicates": return text(await mirror.duplicates(a));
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
