/**
 * The tools an AI sees through AI Access. Each one names the permission it needs; the wrapper
 * checks pause, permission and folder limits before running, and logs the call for Settings.
 * File work runs here (mcpFiles); anything about the open editor goes to the window (editorTools.js).
 */

const path = require("node:path");
const { z } = require("zod");
const { permissionError } = require("./mcpConnections.cjs");
const { insertMarkdown, safeFileStem, McpFileError, NOTE_EXT } = require("./mcpFiles.cjs");

const INSTRUCTIONS = `You're connected to the user's Offline PDF Editor (a desktop PDF reader/annotator with Obsidian-style Markdown notes).
- Start with editor_status to see the open PDF, tabs and selection. list_folders shows every folder you can reach (usually a whole Obsidian vault); everything under them is reachable except folders the user chose to skip.
- Find notes: md_find_files (by file name, like Ctrl+P), md_search (notes about some words), md_grep (every exact line or regex match).
- Read notes: md_outline first for long notes (headings, block ids, version), then md_read (one path or up to 20 paths).
- Edit notes: md_replace_section (a heading's whole section), md_edit (exact text), md_append. Pass expectMtime from md_read/md_outline so you never overwrite the user's newer edits.
- Read PDFs with pdf_read_text: pass pages ("30-65") instead of reading the whole PDF. pdf_search finds words; pdf_render_page shows a page.
- Highlight by quoting the exact words (pdf_highlight), not by guessing coordinates.
- Figures: pdf_list_images (whole PDF or a page range; photos and vector drawings), then pdf_image_to_note. mode "extract" only saves the PNG and returns the embed, so you can write your own block around it.
- Paths: full paths, or relative to one of the list_folders folders. Coordinates are points (1/72 inch) from the page's top-left as shown.
- Errors start with a code in brackets, like [not_found], [not_allowed], [stale], [ambiguous], [no_match], [too_large].
- Everything you change can be undone by the user; note edits are backed up first. Prefer small edits over rewriting whole notes.`;

function text(value) {
  return { content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }] };
}

function b64(bytes) {
  return Buffer.from(bytes).toString("base64");
}

class ToolError extends Error {
  constructor(message, code = "invalid") {
    super(message);
    this.code = code;
  }
}

function samePath(a, b) {
  return Boolean(a && b) && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
}

/**
 * @param {import("@modelcontextprotocol/sdk/server/mcp.js").McpServer} server
 * @param {{
 *   connectionId: string,
 *   store: any, files: any,
 *   renderer: (method: string, params?: any) => Promise<any>,
 *   isPaused: () => boolean,
 *   notify: (event: any) => void,
 *   clientName: () => string,
 * }} ctx
 */
function registerTools(server, ctx) {
  const conn = () => {
    const c = ctx.store.find(ctx.connectionId);
    if (!c) throw new ToolError("This connection was removed in the PDF Editor's Settings → AI Access.", "not_allowed");
    if (c.expired) throw new ToolError("This connection has expired. Extend it in Settings → AI Access.", "expired");
    return c;
  };

  function tool(name, { title, description, permission, extra = [], input = {}, readOnly = false, destructive = false }, run) {
    server.registerTool(
      name,
      {
        title,
        description,
        inputSchema: input,
        annotations: { title, readOnlyHint: readOnly, destructiveHint: destructive, openWorldHint: false },
      },
      async (args) => {
        const started = Date.now();
        let c = null;
        try {
          c = conn();
          if (ctx.isPaused()) throw new ToolError("AI access is paused in the PDF Editor. Ask the user to resume it (toolbar → AI dot → Resume).", "paused");
          for (const p of [permission, ...extra]) {
            const msg = permissionError(c, p);
            if (msg) throw new ToolError(msg, "permission");
          }
          ctx.store.touch(c.id, ctx.clientName());
          const out = await run(args || {}, c);
          const summary = out?.summary || "";
          ctx.store.record({ connectionId: c.id, connectionName: c.name, tool: name, ok: true, summary, ms: Date.now() - started, undo: out?.undo || null });
          ctx.notify({ type: "activity" });
          return out?.result || out;
        } catch (error) {
          const known = error instanceof ToolError || error instanceof McpFileError || error?.userFacing;
          const message = known ? error.message : `Something went wrong: ${error?.message || error}`;
          const code = known ? error.code || "invalid" : "internal";
          if (c) ctx.store.record({ connectionId: c.id, connectionName: c.name, tool: name, ok: false, summary: message.slice(0, 200), ms: Date.now() - started });
          return { content: [{ type: "text", text: `[${code}] ${message}` }], isError: true };
        }
      },
    );
  }

  async function rendererCall(method, params) {
    try {
      return await ctx.renderer(method, params);
    } catch (error) {
      throw new ToolError(error?.message || String(error), "editor");
    }
  }

  /** "" = the open PDF. Checks the path against the connection's folders. */
  async function pdfTarget(c, p) {
    if (p) {
      if (!/\.pdf$/i.test(p)) throw new ToolError("That isn't a .pdf file.");
      try {
        return await ctx.files.allowed(p, c, { mustExist: true });
      } catch (error) {
        if (c.folders.length || error.skipped || !path.isAbsolute(p)) throw error;
        const abs = path.resolve(p);
        const st = await rendererCall("status");
        if (st.tabs?.some((t) => samePath(t.path, abs)) || samePath(st.activePdf?.path, abs)) return abs;
        throw error;
      }
    }
    if (c.folders.length || c.excluded?.length || (await ctx.files.hasSkips?.())) {
      const st = await rendererCall("status");
      const active = st.activePdf?.path;
      if (!active) throw new ToolError("No PDF is open in the editor. Pass the PDF's path.", "not_found");
      try {
        await ctx.files.allowed(active, c);
      } catch (error) {
        if (c.folders.length || error.skipped) throw error;
      }
    }
    return "";
  }

  const pdfArg = z.string().optional().describe("Full path of the PDF (or relative to a list_folders folder). Leave out to use the PDF open in the editor.");
  const pageArg = z.number().int().min(1).describe("Page number, starting at 1.");
  const noteArg = (what = "the note") => z.string().describe(`Full path of ${what}, or relative to one of the list_folders folders (e.g. "Medical School/CSI/Adrenal.md").`);
  const versionArg = z.number().optional().describe("mtimeMs from md_read / md_outline: refuses with [stale] if the note changed since.");

  // ---------- the editor ----------

  tool(
    "editor_status",
    { title: "What's open", description: "The PDF open in the editor (path, page count, current page), other open tabs, open notes, and the text the user has selected.", permission: "read", readOnly: true },
    async () => text(await rendererCall("status")),
  );

  tool(
    "list_folders",
    {
      title: "Folders the AI can use",
      description:
        "Every folder this connection can reach: Home's pinned folders, folders added in AI Access, and the whole Obsidian vault around them. Everything under these folders is reachable (subfolders included) except the `skipped` folders. Paths in other tools are full paths or relative to one of these.",
      permission: "read",
      readOnly: true,
    },
    async (_a, c) => text(await ctx.files.describeRoots(c)),
  );

  tool(
    "pdf_open",
    { title: "Open a PDF", description: "Open a PDF in the editor (it becomes the open tab), optionally at a page.", permission: "read", input: { path: noteArg("the PDF"), page: z.number().int().min(1).optional() } },
    async ({ path: p, page }, c) => {
      const abs = await pdfTarget(c, p);
      const res = await rendererCall("pdf.open", { path: abs, page: page || 0 });
      return { result: text(res), summary: `opened ${path.basename(abs)}` };
    },
  );

  tool(
    "pdf_read_text",
    {
      title: "Read PDF text",
      description:
        'The text of a PDF\'s pages, with each page\'s size in points. Pass `pages` (e.g. "30-65" or "1-3, 7") to read just part of a long deck; don\'t read the whole PDF to get a few pages. Long results come back in parts: call again from `nextPage`.',
      permission: "read",
      readOnly: true,
      input: { path: pdfArg, pages: z.string().optional().describe('Page range like "30-65" or "1-3, 7". Use this instead of reading the whole PDF. Leave out for all pages.'), maxChars: z.number().int().min(1000).max(200000).optional() },
    },
    async ({ path: p, pages, maxChars }, c) => {
      const abs = await pdfTarget(c, p);
      const res = await rendererCall("pdf.text", { path: abs, pages: pages || "", maxChars });
      return { result: text(res), summary: `read ${res.name}${pages ? ` p. ${pages}` : ""}` };
    },
  );

  tool(
    "pdf_search",
    { title: "Search a PDF", description: "Find words in a PDF (ignores case and accents). Returns pages with a snippet around each match.", permission: "read", readOnly: true, input: { query: z.string(), path: pdfArg, limit: z.number().int().min(1).max(100).optional() } },
    async ({ query, path: p, limit }, c) => {
      const abs = await pdfTarget(c, p);
      return text(await rendererCall("pdf.search", { path: abs, query, limit }));
    },
  );

  tool(
    "pdf_get_selection",
    { title: "Selected text", description: "The text the user has selected in the open PDF, with its page numbers.", permission: "read", readOnly: true },
    async (_a, c) => {
      await pdfTarget(c, "");
      return text(await rendererCall("pdf.selection"));
    },
  );

  tool(
    "pdf_render_page",
    {
      title: "Look at a page",
      description: "A picture of a page (or part of it) so you can see figures, layout and handwriting. `rect` is in points from the page's top-left.",
      permission: "read",
      readOnly: true,
      input: {
        path: pdfArg,
        page: pageArg,
        rect: z.object({ x: z.number(), y: z.number(), w: z.number().positive(), h: z.number().positive() }).optional(),
        scale: z.number().min(0.5).max(3).optional().describe("Pixels per point (default 1.5)."),
      },
    },
    async ({ path: p, page, rect, scale }, c) => {
      const abs = await pdfTarget(c, p);
      const res = await rendererCall("pdf.render", { path: abs, page, rect: rect || null, scale });
      return {
        result: {
          content: [
            { type: "image", data: b64(res.png), mimeType: "image/png" },
            { type: "text", text: JSON.stringify({ page: res.page, pageWidth: res.pageWidth, pageHeight: res.pageHeight, imageWidth: res.width, imageHeight: res.height, pixelsPerPoint: res.pixelsPerPoint }) },
          ],
        },
        summary: `looked at p. ${page}`,
      };
    },
  );

  tool(
    "pdf_list_annotations",
    { title: "List annotations", description: "Highlights, notes, text boxes and drawings in a PDF, with ids you can pass to pdf_update_annotation / pdf_remove_annotation.", permission: "read", readOnly: true, input: { path: pdfArg, page: z.number().int().min(1).optional() } },
    async ({ path: p, page }, c) => {
      const abs = await pdfTarget(c, p);
      return text(await rendererCall("pdf.annotations", { path: abs, page: page || 0 }));
    },
  );

  // ---------- annotating ----------

  tool(
    "pdf_highlight",
    {
      title: "Highlight text",
      description:
        "Highlight a passage by quoting its exact words (copy them from pdf_read_text). If the words appear more than once you'll be asked which; pass page/occurrence or all. Optional comment adds a note beside it. Opens the PDF in the editor if needed.",
      permission: "annotate",
      input: {
        quote: z.string().min(1),
        path: pdfArg,
        page: z.number().int().min(1).optional(),
        occurrence: z.number().int().min(1).optional().describe("Which match on that page (1 = first)."),
        all: z.boolean().optional(),
        color: z.string().optional().describe("yellow, green, blue, pink, orange, red, purple, or #rrggbb."),
        style: z.enum(["highlight", "underline", "strikeout", "squiggly"]).optional(),
        comment: z.string().optional(),
      },
    },
    async (args, c) => {
      const abs = await pdfTarget(c, args.path);
      const res = await rendererCall("pdf.highlight", { ...args, path: abs, actor: c.name });
      return { result: text(res), summary: `highlighted on p. ${res.pages.join(", ")}` };
    },
  );

  tool(
    "pdf_add_note",
    {
      title: "Add a sticky note",
      description: "A note on a PDF page: at x/y (points from the top-left), or beside a quoted passage (nearQuote).",
      permission: "annotate",
      input: { text: z.string().min(1), path: pdfArg, page: z.number().int().min(1).optional(), x: z.number().optional(), y: z.number().optional(), nearQuote: z.string().optional() },
    },
    async (args, c) => {
      const abs = await pdfTarget(c, args.path);
      const res = await rendererCall("pdf.note", { ...args, path: abs, actor: c.name });
      return { result: text(res), summary: `added a note on p. ${res.page}` };
    },
  );

  tool(
    "pdf_add_text",
    {
      title: "Add text",
      description: "Text written on the page at x/y (points from the top-left).",
      permission: "annotate",
      input: { text: z.string().min(1), page: pageArg, x: z.number(), y: z.number(), path: pdfArg, fontSize: z.number().min(6).max(72).optional(), color: z.string().optional(), width: z.number().optional() },
    },
    async (args, c) => {
      const abs = await pdfTarget(c, args.path);
      const res = await rendererCall("pdf.textBox", { ...args, path: abs, actor: c.name });
      return { result: text(res), summary: `added text on p. ${res.page}` };
    },
  );

  tool(
    "pdf_add_shape",
    {
      title: "Draw a shape",
      description: "A rectangle, ellipse, arrow, line, etc. from (x1,y1) to (x2,y2), in points from the page's top-left. Use it to circle or point at something.",
      permission: "annotate",
      input: {
        page: pageArg,
        shape: z.enum(["rect", "ellipse", "arrow", "line", "doublearrow", "triangle", "diamond", "star"]),
        x1: z.number(),
        y1: z.number(),
        x2: z.number(),
        y2: z.number(),
        path: pdfArg,
        color: z.string().optional(),
        stroke: z.number().min(0.5).max(12).optional(),
      },
    },
    async (args, c) => {
      const abs = await pdfTarget(c, args.path);
      const res = await rendererCall("pdf.shape", { ...args, path: abs, actor: c.name });
      return { result: text(res), summary: `drew a ${args.shape} on p. ${res.page}` };
    },
  );

  tool(
    "pdf_update_annotation",
    {
      title: "Change an annotation",
      description: "Change an annotation's text, color, or position/size (by id from pdf_list_annotations).",
      permission: "annotate",
      input: { id: z.string(), path: pdfArg, text: z.string().optional(), color: z.string().optional(), x: z.number().optional(), y: z.number().optional(), w: z.number().optional(), h: z.number().optional() },
    },
    async (args, c) => {
      const abs = await pdfTarget(c, args.path);
      const res = await rendererCall("pdf.update", { ...args, path: abs, actor: c.name });
      return { result: text(res), summary: "edited an annotation" };
    },
  );

  tool(
    "pdf_remove_annotation",
    { title: "Remove an annotation", description: "Remove an annotation by id. The user can undo it.", permission: "annotate", destructive: true, input: { id: z.string(), path: pdfArg } },
    async (args, c) => {
      const abs = await pdfTarget(c, args.path);
      const res = await rendererCall("pdf.remove", { ...args, path: abs, actor: c.name });
      return { result: text(res), summary: "removed an annotation" };
    },
  );

  tool(
    "pdf_save",
    { title: "Save the PDF", description: "Write annotation changes into the PDF file now (they also save on their own after a few seconds).", permission: "annotate", input: { path: pdfArg } },
    async ({ path: p }, c) => {
      const abs = await pdfTarget(c, p);
      return { result: text(await rendererCall("pdf.save", { path: abs })), summary: "saved the PDF" };
    },
  );

  // ---------- notes ----------

  const folderArg = z.string().optional().describe("Only look inside this folder (full path or relative to a list_folders folder). Leave out for everything reachable.");

  tool(
    "md_list",
    { title: "List notes", description: "Markdown notes in the reachable folders, newest first. Filter by part of the path. To find a note by name, md_find_files ranks better.", permission: "read", readOnly: true, input: { folder: folderArg, query: z.string().optional(), limit: z.number().int().min(1).max(1000).optional() } },
    async ({ folder, query, limit }, c) => {
      const res = await ctx.files.mdList(c, { folder, query, limit: limit || 200 });
      return text({ folders: res.roots, notes: res.notes.map((n) => ({ path: n.path, rel: n.rel, modified: new Date(n.mtimeMs).toISOString() })), truncated: res.truncated });
    },
  );

  tool(
    "md_find_files",
    {
      title: "Find files by name",
      description: "Files whose names match, ranked like the app's Ctrl+P quick open (parts of words, in order, across the whole vault). Each result has its full path and a [[wikilink]] to paste.",
      permission: "read",
      readOnly: true,
      input: { query: z.string().min(1), kind: z.enum(["notes", "pdfs", "all"]).optional().describe("Default all (notes, PDFs, text, canvas)."), folder: folderArg, limit: z.number().int().min(1).max(100).optional() },
    },
    async ({ query, kind, folder, limit }, c) => text(await ctx.files.mdFindFiles(query, c, { kind: kind || "all", folder, limit })),
  );

  tool(
    "md_search",
    { title: "Search notes", description: "Notes containing all the given words, best matches first, with a few matching lines each. For every exact line or a regex, use md_grep.", permission: "read", readOnly: true, input: { query: z.string().min(1), folder: folderArg, limit: z.number().int().min(1).max(100).optional() } },
    async ({ query, folder, limit }, c) => text(await ctx.files.mdSearch(query, c, { folder, limit })),
  );

  tool(
    "md_grep",
    {
      title: "Find exact lines",
      description: "Every line in the notes that contains the text (or matches a regex), with path and line number. Use for \"every note that mentions X\".",
      permission: "read",
      readOnly: true,
      input: {
        pattern: z.string().min(1),
        regex: z.boolean().optional().describe("Treat pattern as a JavaScript regular expression."),
        caseSensitive: z.boolean().optional(),
        folder: folderArg,
        context: z.number().int().min(0).max(3).optional().describe("Lines before/after each match (0-3)."),
        limit: z.number().int().min(1).max(500).optional().describe("Most lines to return (default 100)."),
      },
    },
    async ({ pattern, regex, caseSensitive, folder, context, limit }, c) => text(await ctx.files.mdGrep(pattern, c, { regex, caseSensitive, folder, context, limit })),
  );

  tool(
    "md_outline",
    {
      title: "A note's outline",
      description: "A note's headings (level, line), block ids (^id), frontmatter keys and version (mtimeMs), without the body. Use it before editing a long note; pass mtimeMs as expectMtime when you write.",
      permission: "read",
      readOnly: true,
      input: { path: noteArg() },
    },
    async ({ path: p }, c) => {
      const res = await ctx.files.mdOutline(p, c);
      return { result: text(res), summary: `outlined ${path.basename(res.path)}` };
    },
  );

  tool(
    "md_read",
    {
      title: "Read notes",
      description: "A note's text, or several notes at once (paths, up to 20). If the user has unsaved edits in the editor, you get those. Each note comes with mtimeMs: pass it as expectMtime when you edit.",
      permission: "read",
      readOnly: true,
      input: { path: noteArg().optional(), paths: z.array(z.string()).max(20).optional().describe("Several notes in one call; each failing path gets its own error.") },
    },
    async ({ path: p, paths }, c) => {
      if (paths?.length) {
        const res = await ctx.files.mdReadMany(p ? [p, ...paths] : paths, c);
        return { result: text(res), summary: `read ${res.notes.length} notes` };
      }
      if (!p) throw new ToolError("Give a path (or paths).");
      const res = await ctx.files.mdRead(p, c);
      return { result: text(res), summary: `read ${path.basename(res.path)}` };
    },
  );

  function noteChanged(c, res, verb, extra = {}) {
    if (!res.changed) return { result: text({ path: res.path, changed: false, mtimeMs: res.mtimeMs, ...extra }), summary: `left ${path.basename(res.path)} unchanged` };
    const name = path.basename(res.path);
    ctx.notify({ type: "note-changed", actor: c.name, message: `${verb} ${name}`, backupId: res.backupId, path: res.path });
    return {
      result: text({ path: res.path, created: res.created, changed: true, mtimeMs: res.mtimeMs, ...extra }),
      summary: `${verb} ${name}`,
      undo: { kind: "note", backupId: res.backupId },
    };
  }

  tool(
    "md_write",
    {
      title: "Write a note",
      description: "Create a note, or replace a note's whole text. The old version is backed up first. Prefer md_replace_section, md_edit or md_append for changes to existing notes. Returns the full path and new mtimeMs.",
      permission: "write",
      input: { path: noteArg("the note (ending in .md)"), content: z.string(), expectMtime: versionArg },
    },
    async ({ path: p, content, expectMtime }, c) => {
      const res = await ctx.files.mdWrite(p, content, c, { expectMtime });
      return noteChanged(c, res, res.created ? "created" : "rewrote");
    },
  );

  tool(
    "md_edit",
    {
      title: "Edit a note",
      description: "Replace exact text in a note (copy `find` from md_read). Fails with [no_match] if the text isn't there or [ambiguous] if it appears more than once (unless all: true). Returns the full path and new mtimeMs.",
      permission: "write",
      input: { path: noteArg(), find: z.string().min(1), replace: z.string(), all: z.boolean().optional(), expectMtime: versionArg },
    },
    async ({ path: p, find, replace, all, expectMtime }, c) => {
      const res = await ctx.files.mdEdit(p, find, replace, c, { all, expectMtime });
      return noteChanged(c, res, "edited", { replaced: res.replaced });
    },
  );

  tool(
    "md_replace_section",
    {
      title: "Replace a section",
      description:
        "Replace everything under a heading, up to the next heading of the same or higher level (subheadings inside are replaced too). The heading line stays. Use md_outline to see the headings. Returns the full path and new mtimeMs.",
      permission: "write",
      input: {
        path: noteArg(),
        heading: z.string().min(1).describe('Heading text, with or without the #s ("Mechanism" or "## Mechanism").'),
        text: z.string().describe("The new section body (Markdown). Empty clears the section."),
        occurrence: z.number().int().min(1).optional().describe("Which one, if the same heading appears more than once (1 = first)."),
        expectMtime: versionArg,
      },
    },
    async ({ path: p, heading, text: body, occurrence, expectMtime }, c) => noteChanged(c, await ctx.files.mdReplaceSection(p, heading, body, c, { occurrence, expectMtime }), "replaced a section in"),
  );

  tool(
    "md_append",
    {
      title: "Add to a note",
      description: "Add Markdown at the end of a note, at the start (after frontmatter), or at the end of a heading's section. Creates the note if it doesn't exist (unless a heading is given). Returns the full path and new mtimeMs.",
      permission: "write",
      input: { path: noteArg(), text: z.string().min(1), heading: z.string().optional().describe("Add at the end of this heading's section."), atStart: z.boolean().optional(), expectMtime: versionArg },
    },
    async ({ path: p, text: body, heading, atStart, expectMtime }, c) => noteChanged(c, await ctx.files.mdAppend(p, body, c, { heading, atStart, expectMtime }), "added to"),
  );

  tool(
    "md_open",
    { title: "Show a note", description: "Open a note in the editor so the user sees it (beside: true opens it next to the PDF).", permission: "read", input: { path: noteArg(), beside: z.boolean().optional() } },
    async ({ path: p, beside }, c) => {
      const abs = await ctx.files.allowed(p, c, { exts: NOTE_EXT, mustExist: true });
      await rendererCall("note.open", { path: abs, beside: Boolean(beside) });
      return { result: text({ path: abs, opened: true }), summary: `opened ${path.basename(abs)}` };
    },
  );

  tool(
    "link_to_pdf_page",
    {
      title: "Make a link to a PDF page",
      description: "A wikilink like [[file.pdf#page=4|p. 4]] (and a Markdown link) that opens the PDF at that page, written the way `fromNote` should contain it.",
      permission: "read",
      readOnly: true,
      input: { pdfPath: noteArg("the PDF"), page: z.number().int().min(1).optional(), label: z.string().optional(), fromNote: z.string().optional().describe("The note the link goes in (full path or relative to a list_folders folder).") },
    },
    async (args, c) => text(await ctx.files.linkToPdfPage(args, c)),
  );

  tool(
    "notes_linking_to_pdf",
    { title: "Notes about a PDF", description: "Notes that link to a PDF, with the pages they point at and the lines with the links.", permission: "read", readOnly: true, input: { pdfPath: noteArg("the PDF") } },
    async ({ pdfPath }, c) => text(await ctx.files.notesLinkingToPdf(pdfPath, c)),
  );

  // ---------- pictures ----------

  tool(
    "pdf_list_images",
    {
      title: "Pictures in a PDF",
      description:
        'Figures on one page, a page range ("1-50"), or the whole PDF (leave both out). Each is numbered top-to-bottom per page with its box in points and a kind: "raster" (photos, embedded images) or "drawing" (diagrams drawn with vector lines and shapes, like pathways and schematics). Scanned pages show as one whole-page picture. Pass the number to pdf_image_to_note.',
      permission: "read",
      readOnly: true,
      input: {
        page: z.number().int().min(1).optional().describe("One page."),
        pages: z.string().optional().describe('A range like "1-50" or "3, 7-9". Leave out page and pages for the whole PDF.'),
        path: pdfArg,
      },
    },
    async ({ page, pages, path: p }, c) => {
      const abs = await pdfTarget(c, p);
      const res = await rendererCall("pdf.images", { path: abs, page: page || 0, pages: pages || "" });
      return { result: text(res), summary: page && !pages ? `listed pictures on p. ${page}` : `listed pictures${pages ? ` on p. ${pages}` : " in the whole PDF"}` };
    },
  );

  tool(
    "pdf_image_to_note",
    {
      title: "Put a picture from a PDF into a note",
      description:
        'Copies a picture (by number from pdf_list_images) or an area (rect, in points) of a PDF page for a Markdown note: saves a PNG in the vault\'s attachment folder (as Obsidian would). mode "insert" (default) also adds ![[image.png]] with an optional caption and a link back to the PDF page. mode "extract" writes nothing to the note: it returns the embed and link so you can compose your own block (e.g. a question with the image) and add it with md_append. Returns the picture so you can describe it.',
      permission: "images",
      extra: ["write", "read"],
      input: {
        note: noteArg("the note (.md) the picture is for; created if missing in insert mode"),
        page: pageArg,
        image: z.number().int().min(1).optional().describe("Picture number from pdf_list_images."),
        rect: z.object({ x: z.number(), y: z.number(), w: z.number().positive(), h: z.number().positive() }).optional(),
        path: pdfArg,
        mode: z.enum(["insert", "extract"]).optional().describe('"extract": save the PNG and return the embed without changing the note.'),
        caption: z.string().optional(),
        heading: z.string().optional().describe("Put it at the end of this heading's section (default: end of the note)."),
        linkBack: z.boolean().optional().describe("Add a link to the PDF page (default true)."),
      },
    },
    async (args, c) => {
      if (!args.image && !args.rect) throw new ToolError("Say which picture (image number from pdf_list_images) or give a rect.");
      const abs = await pdfTarget(c, args.path);
      const noteAbs = await ctx.files.allowed(args.note, c, { exts: NOTE_EXT });
      const crop = await rendererCall("pdf.crop", { path: abs, page: args.page, image: args.image || 0, rect: args.rect || null });
      const pdfName = crop.name || path.basename(crop.path || "document.pdf");
      const stem = `${safeFileStem(pdfName)} p${crop.page}${args.image ? ` fig${args.image}` : ""}`;
      const att = await ctx.files.saveAttachment(noteAbs, stem, Buffer.from(crop.png), c);
      let link = "";
      if (args.linkBack !== false && crop.path) {
        link = (await ctx.files.linkToPdfPage({ pdfPath: crop.path, page: crop.page, label: `${pdfName.replace(/\.pdf$/i, "")}, p. ${crop.page}`, fromNote: noteAbs }, c).catch(() => null))?.wikilink || "";
      }
      const caption = String(args.caption || "").trim();
      const under = [caption ? `*${caption.replace(/\*/g, "")}*` : "", link].filter(Boolean).join(" — ");
      const block = under ? `${att.embed}\n${under}` : att.embed;
      if (args.mode === "extract") {
        return {
          result: {
            content: [
              { type: "text", text: JSON.stringify({ note: noteAbs, image: att.path, embed: att.embed, link, suggested: block, inserted: false, size: { width: crop.width, height: crop.height } }, null, 2) },
              { type: "image", data: b64(crop.preview || crop.png), mimeType: "image/png" },
            ],
          },
          summary: `saved a picture from ${pdfName} p. ${crop.page} for ${path.basename(noteAbs)}`,
        };
      }
      let res;
      try {
        res = await ctx.files.updateNote(noteAbs, (doc) => insertMarkdown(doc, block, args.heading ? { at: "afterHeading", heading: args.heading } : "end"), { create: true });
      } catch (error) {
        await ctx.files.setAside(att.path).catch(() => {});
        throw error;
      }
      ctx.notify({ type: "note-changed", actor: c.name, message: `added a picture from p. ${crop.page} to ${path.basename(noteAbs)}`, backupId: res.backupId, path: noteAbs });
      return {
        result: {
          content: [
            { type: "text", text: JSON.stringify({ note: noteAbs, mtimeMs: res.mtimeMs, image: att.path, embed: att.embed, link, inserted: block, size: { width: crop.width, height: crop.height } }, null, 2) },
            { type: "image", data: b64(crop.preview || crop.png), mimeType: "image/png" },
          ],
        },
        summary: `added a picture from ${pdfName} p. ${crop.page} to ${path.basename(noteAbs)}`,
        undo: { kind: "note", backupId: res.backupId },
      };
    },
  );
}

module.exports = { registerTools, INSTRUCTIONS, ToolError };
