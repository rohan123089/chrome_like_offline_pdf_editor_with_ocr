/** MCP tool definitions + handlers. Read tools hit the mirror; write tools only queue proposals. */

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
    description: "List files, newest first. Filter by folder prefix, part of the name, or kind ('md' notes or 'pdf').",
    inputSchema: { type: "object", properties: { folder: { type: "string" }, query: { type: "string" }, kind: { type: "string", enum: ["md", "pdf"] }, limit: { type: "integer", minimum: 1, maximum: 500 } } },
    annotations: READ,
  },
  {
    name: "kula_read",
    description: "Read a note or a PDF's extracted text by path (as returned by kula_list/kula_search). Long files come in pages: pass offset=nextOffset to continue. PDF pages are separated by a form-feed character.",
    inputSchema: { type: "object", properties: { path: { type: "string" }, offset: { type: "integer", minimum: 0 }, limit: { type: "integer", minimum: 1, maximum: 200000 } }, required: ["path"] },
    annotations: READ,
  },
  {
    name: "kula_grep",
    description: "Regex search over note lines (case-insensitive). Use when you need exact strings, tags like #exam, or TODO lines rather than ranked search.",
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
    description: "Propose an edit to a note. Nothing changes immediately: the change is queued and Kula applies it (with undo and history) the next time a device running Kula is online. op: 'append' adds to the end, 'create' makes a new note, 'replace_section' swaps the body under a heading. Check kula_change_status afterwards.",
    inputSchema: {
      type: "object",
      properties: {
        op: { type: "string", enum: ["append", "create", "replace_section"] },
        path: { type: "string", description: "Relative .md path inside the vault." },
        content: { type: "string" },
        heading: { type: "string", description: "Required for replace_section." },
        note: { type: "string", description: "Why, shown to the user when they review." },
      },
      required: ["op", "path", "content"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: "kula_change_status",
    description: "Whether a proposed change has been applied by Kula yet.",
    inputSchema: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] },
    annotations: READ,
  },
];

const text = (obj) => ({ content: [{ type: "text", text: typeof obj === "string" ? obj : JSON.stringify(obj, null, 1) }] });
const fail = (msg) => ({ isError: true, content: [{ type: "text", text: msg }] });

export async function callTool(name, a, mirror) {
  a = a || {};
  try {
    switch (name) {
      case "kula_status": {
        const s = await mirror.status();
        return text({ ...s, lastPushAgo: s.lastPush ? `${Math.round((Date.now() - s.lastPush) / 60000)} min` : "never" });
      }
      case "kula_search": return text(await mirror.search(a.query, a.limit));
      case "kula_list": return text(await mirror.list(a));
      case "kula_read": {
        const r = await mirror.read(a.path, a);
        return r ? text(r) : fail(`No file at "${a.path}". Use kula_list or kula_search to find the path.`);
      }
      case "kula_grep": return text(await mirror.grep(a.pattern, a));
      case "kula_backlinks": return text(await mirror.backlinks(a.path));
      case "kula_propose_change": return text(await mirror.propose(a));
      case "kula_change_status": {
        const r = await mirror.changeStatus(a.id);
        return r ? text(r) : fail("No such change.");
      }
      default: return fail(`Unknown tool ${name}.`);
    }
  } catch (e) {
    return fail(String(e?.message || e));
  }
}
