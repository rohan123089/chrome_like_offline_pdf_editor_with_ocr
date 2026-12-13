/**
 * The tools an AI sees through AI Access. Each one names the permission it needs; the wrapper
 * checks pause, permission and folder limits before running, and logs the call for Settings.
 * File work runs here (mcpFiles); anything about the open editor goes to the window (editorTools.js).
 */

const fs = require("node:fs");
const path = require("node:path");
const { z } = require("zod");
const { permissionError } = require("./mcpConnections.cjs");
const { insertMarkdown, safeFileStem, McpFileError, NOTE_EXT } = require("./mcpFiles.cjs");
const { listScripts } = require("./mcpScripts.cjs");
const { findVaultRoot } = require("./studyFiles.cjs");
const brokenLinks = require("./brokenLinks.cjs");
const { getTempImages } = require("./mcpTempImages.cjs");
const { auditVault } = require("./imageAudit.cjs");

const INSTRUCTIONS = `You're connected to **Kula** (MCP server name: kula — not the old "pdf-editor" name). Desktop PDF reader/annotator + Obsidian-style Markdown notes on this computer.
- Start with editor_status (open PDF, selection, latestSnip). list_folders shows reachable roots; respect skips.
- **Bulk work (important):** For rewriting many notes (≈10+), do NOT call md_edit/md_write once per note. Use md_write_many (full bodies) or md_batch (up to 80 edits) with dryRun → md_apply. Pull PDF text once with pdf_read_text (page range), then rewrite notes from that. For huge mechanical transforms, list_scripts and tell the user a vault/repo script is faster — MCP does not run arbitrary shell.
- Find notes: md_find_files, md_search, md_grep, list_tags, md_notes_by_tag, get_open_todos. Read: md_outline then md_read (optional heading or ^block slice; one path or many). Tags/frontmatter: md_get_frontmatter, md_set_property (tags via addTags/removeTags). Attachments: md_read_attachment. Daily: append_daily_note. Other files: file_read / json_get / file_write / json_set (not .md).
- Vault ops: md_rename / md_move (optional link rewrite; Tier 3 — waits for approval under the default policy), quarantine (moves to _Quarantine/, never hard-deletes). dryRun first.
- Small edits: md_replace_section, md_edit, md_append. Always pass expectMtime when you have it. dryRun: true → batchId; md_apply writes.
- PDFs: pdf_read_text (ocr auto uses the shared OCR cache when a page's text layer is thin; ocr force prefers cache text; ocr off is the text layer only; format markdown|plain|blocks — use blocks when you need heading/bold/underline/color), pdf_search (one file, same ocr modes), search_pdfs (folder search, OCR cache included by default), pdf_render_page, pdf_coverage (pages with no highlight/note link), pdf_highlight (optional meaning: know|skip|tension|confusable).
- Vault: vault_check (broken links + orphans), md_links / md_backlinks / md_broken_links. vault_broken_links = how many broken links, grouped by name, where they are, with suggested targets; vault_fix_broken_links { name, linkTo } fixes every link using that name at once (dryRun first). **Atlas (where to look):** call \`where\` before vault-wide grep — short path list. \`related\` for neighbors of a path. **Evidence (what to cite):** find_evidence (ranked paragraph blocks — not a map).
- **Note history (already kept):** every vault note write is snapshotted into \`.journal\` + blobs. Use journal_history(path) for the timeline (metadata + batch_id), journal_version to read a past version's full text, journal_undo(batchId) to revert a batch, journal_list / changes_since for recent activity. Do NOT create side backup notes, copy files, or a parallel backup folder — history is already there.
- Undo and rules: journal_undo; rules_list / rules_propose (proposals wait for the user in approvals_list).
- **Time:** you do not know today's date by yourself. The date is in these instructions (when this connection started) and current_time gives the live clock and time zone. Lists show how old notes are ("age"). Use them when judging what is recent, overdue or stale.
- **Goal-guided tasks:** start a task by calling begin_task with the user's goal. It returns the rules that apply and the matching guide (a short checklist and the tools to use). For tier small or medium it also returns one prepared step: do only that step, send your raw reply with task_step, and Kula checks it and gives the next step. Finish with end_task.
- Approvals: most writes apply at once (undoable). Writes into Rules/ (and, if the user chose it, edits to existing notes) return pendingApproval: true with an inboxId: nothing was written; the user decides in Kula.
- Snips: user Copy image stages a PNG — snip_list / snip_get / snip_to_clipboard.
- Figures: pdf_list_images then pdf_image_to_note (mode insert saves a lasting PNG in the vault; mode extract is temporary unless keep: true). pdf_render_page pictures are temporary too (tempId/tempPath, deleted after about a day): look at them, and only if one belongs in a note, paste it with md_paste_image (that is when a lasting file is saved). images_audit lists leftover AI pictures (read-only).
- Paths: full or relative to list_folders. Coordinates: points from page top-left. Errors: [not_found], [not_allowed], [stale], [ambiguous], [no_match], [too_large].
- Prefer small patches; use write_many only when the whole note should change.`;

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
    if (!c) throw new ToolError("This connection was removed in Kula's Settings → AI Access.", "not_allowed");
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
          if (ctx.isPaused()) throw new ToolError("AI access is paused in Kula. Ask the user to resume it (toolbar → AI dot → Resume).", "paused");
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

  /** Journal line for an annotation change (no file is written; PDFs get no .md). */
  const journalPdf = (c, tool, abs, res, summary, detail) => ctx.files.journalPdf?.(res?.path || abs, { actor: actorOf(c), tool, summary, detail }).catch(() => null);

  const pdfArg = z.string().optional().describe("Full path of the PDF (or relative to a list_folders folder). Leave out to use the PDF open in the editor.");
  const pageArg = z.number().int().min(1).describe("Page number, starting at 1.");
  const noteArg = (what = "the note") => z.string().describe(`Full path of ${what}, or relative to one of the list_folders folders (e.g. "Medical School/CSI/Adrenal.md").`);
  const fileArg = (what = "the file") => z.string().describe(`Full path of ${what}, or relative to one of the list_folders folders.`);
  const versionArg = z.number().optional().describe("mtimeMs from md_read / md_outline: refuses with [stale] if the note changed since.");
  const folderArg = z.string().optional().describe("Only look inside this folder (full path or relative to a list_folders folder). Leave out for everything reachable.");

  // ---------- the editor ----------

  tool(
    "editor_status",
    { title: "What's open", description: "The PDF open in the editor (path, page count, current page), other open tabs, open notes, the text the user has selected, and the latest staged snip (if any).", permission: "read", readOnly: true },
    async () => {
      const status = await rendererCall("status");
      const latest = ctx.snipStage?.latest?.() || null;
      return text({
        ...status,
        latestSnip: latest
          ? { id: latest.id, name: latest.name, page: latest.page, pdfName: latest.pdfName, at: latest.at, bytes: latest.bytes }
          : null,
      });
    },
  );

  function needSnips() {
    if (!ctx.snipStage) throw new ToolError("Snip staging isn't available in this build.", "internal");
    return ctx.snipStage;
  }

  tool(
    "snip_list",
    {
      title: "Staged snips",
      description:
        "Recent page snips the user copied in Kula (temporary PNGs for AI). Use snip_get with an id to see the image. Snips expire after a day.",
      permission: "read",
      readOnly: true,
      input: { limit: z.number().int().min(1).max(40).optional() },
    },
    async ({ limit }) => text(needSnips().list({ limit })),
  );

  tool(
    "snip_get",
    {
      title: "Look at a staged snip",
      description: "Returns the PNG for a staged snip (id from snip_list or editor_status.latestSnip). Leave id empty for the most recent.",
      permission: "read",
      readOnly: true,
      input: { id: z.string().optional().describe("Snip id; omit for the latest.") },
    },
    async ({ id }) => {
      const stage = needSnips();
      const item = id ? stage.get(id) : (() => {
        const latest = stage.latest();
        if (!latest) throw new ToolError("No staged snip yet. Ask the user to snip a region and choose Copy image.", "not_found");
        return stage.get(latest.id);
      })();
      return {
        result: {
          content: [
            { type: "image", data: b64(item.data), mimeType: "image/png" },
            {
              type: "text",
              text: JSON.stringify(
                { id: item.id, name: item.name, page: item.page, pdfName: item.pdfName, pdfPath: item.pdfPath, at: item.at, bytes: item.bytes },
                null,
                2,
              ),
            },
          ],
        },
        summary: `snip ${item.id}${item.page ? ` p. ${item.page}` : ""}`,
      };
    },
  );

  tool(
    "snip_to_clipboard",
    {
      title: "Copy snip to clipboard",
      description: "Puts a staged snip PNG on the system clipboard so the user (or another app) can paste it. Omit id for the latest snip.",
      permission: "read",
      readOnly: true,
      input: { id: z.string().optional() },
    },
    async ({ id }) => {
      const { clipboard, nativeImage } = require("electron");
      const stage = needSnips();
      const item = id ? stage.get(id) : (() => {
        const latest = stage.latest();
        if (!latest) throw new ToolError("No staged snip yet.", "not_found");
        return stage.get(latest.id);
      })();
      const image = nativeImage.createFromBuffer(item.data);
      if (image.isEmpty()) throw new ToolError("That snip couldn't be read as an image.", "invalid");
      clipboard.writeImage(image);
      return { result: text({ ok: true, id: item.id, name: item.name }), summary: `copied snip ${item.id} to clipboard` };
    },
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
    "list_scripts",
    {
      title: "Allow-listed Kula scripts",
      description:
        "Inventory of safe Kula repo scripts: files under scripts/ and selected package.json npm scripts, with a suggested run command. Read-only discovery — MCP does not execute these (run_script is not available). Use when the user asks how to test, sync vendored libs, or rebuild the app.",
      permission: "read",
      readOnly: true,
      input: {
        query: z.string().optional().describe("Filter by id, name, or description (case-insensitive substring)."),
        kind: z.enum(["all", "npm", "node"]).optional().describe("Default all: npm = package.json allow-list only; node = scripts/ files only."),
      },
    },
    async ({ query, kind }) => {
      if (!ctx.appRoot) throw new ToolError("Script inventory is not configured for this server.", "internal");
      return text(listScripts({ appRoot: ctx.appRoot, query, kind: kind || "all" }));
    },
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
        'The text of a PDF\'s pages, with each page\'s size in points. Pass `pages` (e.g. "30-65" or "1-3, 7") to read just part of a long deck; don\'t read the whole PDF to get a few pages. Long results come back in parts: call again from `nextPage`. `ocr` defaults to auto: a page with almost no text layer is filled from the shared OCR cache, and a miss is sent to the background hub. force prefers cache text; off is the text layer only. `format` defaults to markdown (`#` headings, `**bold**`, `<u>underline</u>`, and `<span color="#rrggbb">` when ink colour is known). Use `format: "blocks"` when you need structured heading/bold/underline/color fields; `plain` strips marks.',
      permission: "read",
      readOnly: true,
      input: {
        path: pdfArg,
        pages: z.string().optional().describe('Page range like "30-65" or "1-3, 7". Use this instead of reading the whole PDF. Leave out for all pages.'),
        maxChars: z.number().int().min(1000).max(200000).optional(),
        ocr: z.enum(["auto", "force", "off"]).optional().describe('auto (default): cache text when the text layer is thin. force: prefer cache text. off: text layer only.'),
        format: z.enum(["markdown", "plain", "blocks"]).optional().describe('markdown (default) keeps heading/bold/underline/color marks in text. blocks returns structured {type,text,bold?,underline?,color?} per paragraph and samples coloured ink from OCR word boxes. plain strips marks.'),
      },
    },
    async ({ path: p, pages, maxChars, ocr, format }, c) => {
      const abs = await pdfTarget(c, p);
      const res = await rendererCall("pdf.text", {
        path: abs,
        pages: pages || "",
        maxChars,
        ocr: ocr || "auto",
        format: format || "markdown",
      });
      return { result: text(res), summary: `read ${res.name}${pages ? ` p. ${pages}` : ""}${format === "blocks" ? " (blocks)" : ""}` };
    },
  );

  tool(
    "pdf_search",
    {
      title: "Search a PDF",
      description: "Find words in a PDF (ignores case and accents), including shared-cache OCR when a page's own text is thin. Returns pages with a snippet around each match. `ocr: off` searches the text layer only.",
      permission: "read",
      readOnly: true,
      input: {
        query: z.string(),
        path: pdfArg,
        limit: z.number().int().min(1).max(100).optional(),
        ocr: z.enum(["auto", "force", "off"]).optional().describe("auto (default) includes cache OCR on thin pages. off searches the text layer only."),
      },
    },
    async ({ query, path: p, limit, ocr }, c) => {
      const abs = await pdfTarget(c, p);
      return text(await rendererCall("pdf.search", { path: abs, query, limit, ocr: ocr || "auto" }));
    },
  );

  tool(
    "search_pdfs",
    {
      title: "Search PDFs",
      description:
        "Find words in every reachable PDF. Thin text layers are filled from the shared OCR cache (ocr auto). Returns path, deck folder, page and a snippet per match. Use pdf_search for one file; use this across a folder or vault. Kula must be running.",
      permission: "read",
      readOnly: true,
      input: {
        query: z.string().min(1),
        folder: folderArg,
        limit: z.number().int().min(1).max(50).optional().describe("Most matches total (default 30)."),
        perPdf: z.number().int().min(1).max(20).optional().describe("Matches kept per PDF (default 5)."),
        ocr: z.enum(["auto", "force", "off"]).optional().describe("auto (default) includes cache OCR on thin pages. off searches text layers only."),
      },
    },
    async ({ query, folder, limit, perPdf, ocr }, c) =>
      text(
        await ctx.files.searchPdfs(query, c, {
          folder,
          limit,
          perPdf,
          searchPdf: (abs, q, lim) => rendererCall("pdf.search", { path: abs, query: q, limit: lim, ocr: ocr || "auto" }),
        }),
      ),
  );

  tool(
    "find_evidence",
    {
      title: "Find evidence blocks",
      description:
        "Ranked paragraph evidence from Kula's vault index (S5 FTS). Returns block ids, path, page, role, and exact text — not a composed answer. Use after `where` when you need quotes. Same chunk ids as in-app retrieve. Omits local-only privacy zones. Kula must be running with Home folders indexed.",
      permission: "read",
      readOnly: true,
      input: {
        query: z.string().min(1),
        folder: folderArg,
        limit: z.number().int().min(1).max(20).optional().describe("Most blocks (default 8)."),
        mode: z.enum(["evidence", "exact"]).optional().describe("evidence (default) labels roles; exact is raw FTS hits."),
      },
    },
    async ({ query, folder, limit, mode }, c) => {
      try {
        return text(await rendererCall("vault.findEvidence", { query, folder: folder || "", limit: limit || 8, mode: mode || "evidence" }));
      } catch (error) {
        if (error?.code === "no-handler" || /can't do/i.test(String(error?.message || ""))) {
          throw new ToolError("Vault index isn't available in this window yet. Open Home so folders can index, then retry.", "editor");
        }
        throw error;
      }
    },
  );

  tool(
    "where",
    {
      title: "Atlas: where to look",
      description:
        "Short ranked list of vault note paths for a topic (titles, tags, folders, summaries). Use before broad grep or md_search. Returns path, title, why — not paragraph quotes (use find_evidence for citations). Omits privacy zones blocked for online AI.",
      permission: "read",
      readOnly: true,
      input: {
        query: z.string().min(1),
        folder: folderArg,
        limit: z.number().int().min(1).max(30).optional().describe("Most paths (default 12)."),
        around: z.string().optional().describe("Absolute or vault-relative path used to pick which vault to scan."),
      },
    },
    async ({ query, folder, limit, around }, c) => {
      try {
        return text(
          await rendererCall("vault.atlasWhere", {
            query,
            folder: folder || "",
            limit: limit || 12,
            around: around || "",
          }),
        );
      } catch (error) {
        if (error?.code === "no-handler" || /can't do/i.test(String(error?.message || ""))) {
          throw new ToolError("Atlas isn't available in this window yet. Open Home or a vault note, then retry.", "editor");
        }
        throw error;
      }
    },
  );

  tool(
    "related",
    {
      title: "Atlas: related notes",
      description:
        "Neighbors of one note: outbound wikilinks, inbound links, same-folder mates, shared tags. Path list only — not evidence quotes.",
      permission: "read",
      readOnly: true,
      input: {
        path: z.string().min(1).describe("Note path (absolute or vault-relative)."),
        limit: z.number().int().min(1).max(40).optional().describe("Most neighbors (default 20)."),
      },
    },
    async ({ path: notePath, limit }, c) => {
      try {
        return text(await rendererCall("vault.atlasRelated", { path: notePath, limit: limit || 20 }));
      } catch (error) {
        if (error?.code === "no-handler" || /can't do/i.test(String(error?.message || ""))) {
          throw new ToolError("Atlas isn't available in this window yet. Open Home or a vault note, then retry.", "editor");
        }
        throw error;
      }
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
      description: "A picture of a page (or part of it) so you can see figures, layout and handwriting. `rect` is in points from the page's top-left. The picture is TEMPORARY: it comes back inline and as `tempPath` (a file outside the vault you can copy or attach), and is deleted after about a day. Nothing is saved in the vault. To keep a figure for a note, use pdf_image_to_note.",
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
      let tempPath = null;
      try { tempPath = getTempImages().save(Buffer.from(res.png), `${safeFileStem(path.basename(abs, ".pdf"))} p${res.page}`).path; } catch { /* inline picture still works */ }
      return {
        result: {
          content: [
            { type: "image", data: b64(res.png), mimeType: "image/png" },
            { type: "text", text: JSON.stringify({ page: res.page, pageWidth: res.pageWidth, pageHeight: res.pageHeight, imageWidth: res.width, imageHeight: res.height, pixelsPerPoint: res.pixelsPerPoint, ...(tempPath ? { tempPath, tempId: path.basename(tempPath), temporary: "deleted after about a day; not in the vault. To put it in a note, call md_paste_image with tempId." } : {}) }) },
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

  const MEANING_COLORS = { know: "#22c55e", skip: "#9ca3af", tension: "#f59e0b", confusable: "#a855f7" };

  tool(
    "pdf_highlight",
    {
      title: "Highlight text",
      description:
        "Highlight a passage by quoting its exact words (copy them from pdf_read_text). Optional meaning (know|skip|tension|confusable) sets a study color and is stored on the mark. Optional comment adds a sticky note. Opens the PDF if needed.",
      permission: "annotate",
      input: {
        quote: z.string().min(1),
        path: pdfArg,
        page: z.number().int().min(1).optional(),
        occurrence: z.number().int().min(1).optional().describe("Which match on that page (1 = first)."),
        all: z.boolean().optional(),
        color: z.string().optional().describe("yellow, green, blue, pink, orange, red, purple, or #rrggbb. Overridden by meaning when set."),
        meaning: z.enum(["know", "skip", "tension", "confusable"]).optional().describe("Study tag; picks a color if color is omitted."),
        style: z.enum(["highlight", "underline", "strikeout", "squiggly"]).optional(),
        comment: z.string().optional(),
      },
    },
    async (args, c) => {
      const abs = await pdfTarget(c, args.path);
      const meaning = args.meaning && MEANING_COLORS[args.meaning] ? args.meaning : "";
      const color = args.color || (meaning ? MEANING_COLORS[meaning] : "");
      const res = await rendererCall("pdf.highlight", { ...args, path: abs, color, meaning, actor: c.name });
      await journalPdf(c, "pdf_highlight", abs, res, `highlighted on p. ${res.pages.join(", ")}`, { ids: res.ids, pages: res.pages, meaning: meaning || undefined });
      return { result: text(res), summary: `highlighted on p. ${res.pages.join(", ")}` };
    },
  );

  tool(
    "pdf_coverage",
    {
      title: "PDF coverage gaps",
      description:
        "Pages in a PDF that have no highlight/markup and no note wikilink to that page — the lost-information list. Use after studying a deck.",
      permission: "read",
      readOnly: true,
      input: { path: pdfArg },
    },
    async ({ path: p }, c) => {
      const abs = await pdfTarget(c, p);
      const [ann, meta] = await Promise.all([
        rendererCall("pdf.annotations", { path: abs, page: 0 }),
        rendererCall("pdf.text", { path: abs, pages: "1", maxChars: 8 }),
      ]);
      const pages = Number(meta?.pageCount) || 0;
      const marked = new Set();
      for (const a of ann.annotations || []) {
        const pg = Number(a.page) || 0;
        if (pg) marked.add(pg);
      }
      const links = await ctx.files.notesLinkingToPdf(abs, c, { limit: 200 });
      const linkedNotes = links.notes || [];
      const linked = new Set();
      for (const n of linkedNotes) for (const pg of n.pages || []) if (pg) linked.add(Number(pg));
      const uncovered = [];
      let highlightedPages = 0;
      let linkedPages = 0;
      for (let i = 1; i <= pages; i += 1) {
        const hasMark = marked.has(i);
        const hasNote = linked.has(i);
        if (hasMark) highlightedPages += 1;
        if (hasNote) linkedPages += 1;
        if (!hasMark && !hasNote) uncovered.push(i);
      }
      return text({
        path: abs,
        pageCount: pages,
        highlightedPages,
        linkedPages,
        uncoveredCount: uncovered.length,
        uncovered,
        truncated: linkedNotes.length >= 200,
      });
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
      await journalPdf(c, "pdf_add_note", abs, res, `added a note on p. ${res.page}`, { id: res.id, page: res.page });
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
      await journalPdf(c, "pdf_add_text", abs, res, `added text on p. ${res.page}`, { id: res.id, page: res.page });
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
      await journalPdf(c, "pdf_add_shape", abs, res, `drew a ${args.shape} on p. ${res.page}`, { id: res.id, page: res.page });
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
      await journalPdf(c, "pdf_update_annotation", abs, res, `edited an annotation`, { id: args.id });
      return { result: text(res), summary: "edited an annotation" };
    },
  );

  tool(
    "pdf_remove_annotation",
    { title: "Remove an annotation", description: "Remove an annotation by id. The user can undo it.", permission: "annotate", destructive: true, input: { id: z.string(), path: pdfArg } },
    async (args, c) => {
      const abs = await pdfTarget(c, args.path);
      const res = await rendererCall("pdf.remove", { ...args, path: abs, actor: c.name });
      await journalPdf(c, "pdf_remove_annotation", abs, res, `removed an annotation`, { id: args.id });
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

  tool(
    "md_list",
    { title: "List notes", description: "Markdown notes in the reachable folders, newest first. Filter by part of the path. To find a note by name, md_find_files ranks better.", permission: "read", readOnly: true, input: { folder: folderArg, query: z.string().optional(), limit: z.number().int().min(1).max(1000).optional() } },
    async ({ folder, query, limit }, c) => {
      const res = await ctx.files.mdList(c, { folder, query, limit: limit || 200 });
      return text({ folders: res.roots, notes: res.notes.map((n) => ({ path: n.path, rel: n.rel, modified: new Date(n.mtimeMs).toISOString(), age: require("./clock.cjs").agoText(n.mtimeMs) })), truncated: res.truncated });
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
      title: "Find lines (regex)",
      description:
        "Search notes with a JavaScript regular expression by default (so (CSI|Micro) works). Pass literal: true for an exact string. mode: lines (default) | files | count. Use pathScope (or folder) to limit to a folder.",
      permission: "read",
      readOnly: true,
      input: {
        pattern: z.string().min(1),
        literal: z.boolean().optional().describe("true: treat pattern as an exact string (not a regex)."),
        regex: z.boolean().optional().describe("Deprecated: false means literal (same as literal: true). Default is real regex."),
        caseSensitive: z.boolean().optional(),
        folder: folderArg,
        pathScope: folderArg.describe("Alias of folder: restrict search to this folder."),
        context: z.number().int().min(0).max(3).optional().describe("Lines before/after each match (0-3)."),
        limit: z.number().int().min(1).max(500).optional().describe("Most results to return (default 100)."),
        offset: z.number().int().min(0).optional().describe("Skip this many hits (pagination)."),
        mode: z.enum(["lines", "files", "count"]).optional().describe("lines (default), files with match counts, or count only."),
      },
    },
    async ({ pattern, regex, literal, caseSensitive, folder, pathScope, context, limit, offset, mode }, c) =>
      text(await ctx.files.mdGrep(pattern, c, { regex, literal, caseSensitive, folder, pathScope, context, limit, offset, mode })),
  );

  tool(
    "vault_check",
    {
      title: "Check vault links",
      description:
        "Scan reachable notes for broken wikilinks and bad heading or block-id targets (missing file, missing heading, missing ^id). Returns counts and a list of problems. Orphans and ledger checks are not included yet.",
      permission: "read",
      readOnly: true,
      input: { folder: folderArg, limit: z.number().int().min(1).max(200).optional().describe("Most broken links to return (default 100).") },
    },
    async ({ folder, limit }, c) => text(await ctx.files.vaultCheck(c, { folder, limit })),
  );

  tool(
    "md_links",
    {
      title: "Links in a note",
      description: "Every wikilink and Markdown link in one note, with whether it resolves (file, heading, block id, or external URL).",
      permission: "read",
      readOnly: true,
      input: { path: noteArg() },
    },
    async ({ path: p }, c) => text(await ctx.files.mdLinks(p, c)),
  );

  tool(
    "md_backlinks",
    {
      title: "Backlinks",
      description: "Notes that link to a note or PDF (by path or by file name like \"Cortisol\").",
      permission: "read",
      readOnly: true,
      input: { target: z.string().min(1).describe("Full path or note/PDF file name (without .md)."), folder: folderArg, limit: z.number().int().min(1).max(200).optional() },
    },
    async ({ target, folder, limit }, c) => text(await ctx.files.mdBacklinks(target, c, { folder, limit })),
  );

  tool(
    "md_broken_links",
    {
      title: "Broken links",
      description: "Unreachable wikilinks and bad heading/block targets across reachable notes (same checks as vault_check, without the summary).",
      permission: "read",
      readOnly: true,
      input: { folder: folderArg, limit: z.number().int().min(1).max(200).optional() },
    },
    async ({ folder, limit }, c) => text(await ctx.files.mdBrokenLinks(c, { folder, limit })),
  );

  tool(
    "md_validate",
    {
      title: "Check notes before handing them over",
      description:
        "Reads notes (paths, up to 30, or a folder, newest 60) and reports what would break when you open them: ```mermaid blocks that look broken (unknown diagram type, unclosed subgraph, unbalanced brackets or quotes; a fast structural scan, not Mermaid's own parser), question sets Study mode would parse badly (no answer key, answers and questions out of step, letters outside A-F, one letter overused), missing front matter, headings you require (requireHeadings), notes over maxChars, and (advice only) notes that name no source. Use it after writing notes instead of asking the person to open them. Links: use md_broken_links.",
      permission: "read",
      readOnly: true,
      input: { paths: z.array(z.string()).max(30).optional(), folder: folderArg, requireHeadings: z.array(z.string()).max(10).optional().describe("Headings every note must have, e.g. [\"Picture it\"]."), maxChars: z.number().int().min(1000).optional().describe("Flag notes longer than this many characters.") },
    },
    async ({ paths, folder, requireHeadings, maxChars }, c) => {
      const { validateNote } = require("./noteValidate.cjs");
      let list = (paths || []).slice(0, 30);
      let truncated = false;
      if (!list.length) {
        const l = await ctx.files.mdList(c, { folder, limit: 60 });
        list = l.notes.map((n) => n.path); truncated = Boolean(l.truncated);
      }
      const results = [];
      for (const p of list) {
        try { const n = await ctx.files.mdRead(p, c); const v = validateNote(n.text, { requireHeadings, maxChars }); results.push({ path: n.path || p, ...v }); }
        catch (e) { results.push({ path: p, error: String(e?.message || e) }); }
      }
      const bad = results.filter((r) => r.error || r.problems || (r.advice && r.advice.length));
      return { result: text({ checked: results.length, withProblems: bad.length, truncated, results: bad.length ? bad : undefined, note: bad.length ? undefined : "No problems found." }), summary: `validated ${results.length} note${results.length === 1 ? "" : "s"}` };
    },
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
      description:
        "A note's text, or several notes at once (paths, up to 20). Optional heading or block (^id) returns only that section with lineStart/lineEnd (single path only). If the user has unsaved edits in the editor, you get those. Each note comes with mtimeMs: pass it as expectMtime when you edit.",
      permission: "read",
      readOnly: true,
      input: {
        path: noteArg().optional(),
        paths: z.array(z.string()).max(20).optional().describe("Several notes in one call; each failing path gets its own error."),
        heading: z.string().optional().describe("Return only this heading's section (with or without #s)."),
        block: z.string().optional().describe("Return only the line with this ^block id."),
        occurrence: z.number().int().min(1).optional().describe("Which duplicate heading (1 = first)."),
      },
    },
    async ({ path: p, paths, heading, block, occurrence }, c) => {
      if (paths?.length) {
        if (heading || block) throw new ToolError("heading and block work only with a single path, not paths.");
        const res = await ctx.files.mdReadMany(p ? [p, ...paths] : paths, c);
        return { result: text(res), summary: `read ${res.notes.length} notes` };
      }
      if (!p) throw new ToolError("Give a path (or paths).");
      const res = await ctx.files.mdRead(p, c, { heading, block, occurrence });
      const bit = heading ? ` § ${heading}` : block ? ` ^${String(block).replace(/^\^/, "")}` : "";
      return { result: text(res), summary: `read ${path.basename(res.path)}${bit}` };
    },
  );

  tool(
    "md_get_frontmatter",
    {
      title: "Note frontmatter",
      description: "Parsed YAML-ish frontmatter as JSON plus all tags on the note (frontmatter tags: and inline #tags).",
      permission: "read",
      readOnly: true,
      input: { path: noteArg() },
    },
    async ({ path: p }, c) => {
      const res = await ctx.files.mdGetFrontmatter(p, c);
      return { result: text(res), summary: `frontmatter ${path.basename(res.path)}` };
    },
  );

  tool(
    "list_tags",
    {
      title: "Vault tags",
      description: "Tag counts from frontmatter tags: and inline #tags across reachable notes (code fences skipped).",
      permission: "read",
      readOnly: true,
      input: { folder: folderArg },
    },
    async ({ folder }, c) => text(await ctx.files.listTags(c, { folder })),
  );

  tool(
    "md_notes_by_tag",
    {
      title: "Notes by tag",
      description: "Notes that carry a tag (frontmatter or inline). Tag may be with or without #; subtags match prefix.",
      permission: "read",
      readOnly: true,
      input: {
        tag: z.string().min(1).describe("Tag name, e.g. pharmacology or type/topic."),
        folder: folderArg,
        limit: z.number().int().min(1).max(200).optional(),
      },
    },
    async ({ tag, folder, limit }, c) => text(await ctx.files.mdNotesByTag(tag, c, { folder, limit })),
  );

  tool(
    "md_read_attachment",
    {
      title: "Read an image attachment",
      description:
        "Returns a png/jpeg/webp/gif as an MCP image (cap 8 MB). Give path, or fromNote + name (wikilink/embed file name). Resolves Obsidian attachment folders.",
      permission: "read",
      readOnly: true,
      input: {
        path: z.string().optional().describe("Full or vault-relative path to the image."),
        fromNote: noteArg("the note the image belongs to").optional(),
        name: z.string().optional().describe('File or wikilink name, e.g. "fig.png" or "![[fig.png]]".'),
      },
    },
    async ({ path: filePath, fromNote, name }, c) => {
      const res = await ctx.files.mdReadAttachment(c, { path: filePath, fromNote, name });
      return {
        result: {
          content: [
            { type: "image", data: b64(res.data), mimeType: res.mime },
            { type: "text", text: JSON.stringify({ path: res.path, mime: res.mime, bytes: res.bytes }, null, 2) },
          ],
        },
        summary: `read image ${path.basename(res.path)}`,
      };
    },
  );

  tool(
    "get_open_todos",
    {
      title: "Open tasks",
      description:
        "Open to-dos as the Kula to-do shade shows them: top-level unchecked lines (- [ ] / * [ ]) in reachable notes, with path, line, text, optional [list::] id, and indented checkbox children nested as steps (done or not). Default limit 500 (same as the UI); set limit lower if you need a shorter list. Steps are not returned as separate top-level items.",
      permission: "read",
      readOnly: true,
      input: { folder: folderArg, limit: z.number().int().min(1).max(500).optional().describe("Max top-level to-dos to return. Default 500.") },
    },
    async ({ folder, limit }, c) => text(await ctx.files.getOpenTodos(c, { folder, limit })),
  );

  tool(
    "append_daily_note",
    {
      title: "Append to today's daily note",
      description:
        "Find or create today's daily note using .obsidian/daily-notes.json when present (format + folder), else Daily notes/YYYY-MM-DD.md under the vault. Appends Markdown; journaled like md_append.",
      permission: "write",
      input: { text: z.string().min(1), folder: folderArg },
    },
    async ({ text: body, folder }, c) => noteChanged(c, await ctx.files.appendDailyNote(body, c, { folder }), "appended to daily"),
  );

  tool(
    "file_read",
    {
      title: "Read a text file",
      description:
        "Read a non-Markdown text file under the allowed folders: .json, .yaml, .yml, .toml, .csv, .txt, .canvas, .xml, and similar. Binary files and .md notes are refused (use md_read for notes). Cap 2 MB.",
      permission: "read",
      readOnly: true,
      input: { path: fileArg("the file") },
    },
    async ({ path: p }, c) => {
      const res = await ctx.files.fileRead(p, c);
      return { result: text(res), summary: `read ${path.basename(res.path)}` };
    },
  );

  tool(
    "json_get",
    {
      title: "Read part of a JSON file",
      description:
        'Read one value from a .json file without returning the whole document. `query` is a dot path (e.g. "settings.theme") or JSON Pointer (e.g. "/items/0/name"). Empty query returns the root. Large values come back truncated in `text` with `truncated: true`.',
      permission: "read",
      readOnly: true,
      input: {
        path: fileArg("the .json file"),
        query: z.string().optional().describe('Dot path or JSON Pointer. Leave out for the root object.'),
        maxChars: z.number().int().min(500).max(200000).optional().describe("Max characters in the returned text (default 32000)."),
      },
    },
    async ({ path: p, query, maxChars }, c) => {
      const res = await ctx.files.jsonGet(p, c, { path: query, maxChars });
      return { result: text(res), summary: `json ${path.basename(res.path)} ${res.query}` };
    },
  );

  /** Who made a change, for the journal: the connection's name and id. */
  const actorOf = (c) => c.engine || (c.id ? `${c.name || "agent"} (${c.id})` : c.name || "agent");

  const dryRunArg = z.boolean().optional().describe("true: change nothing, return a diff and a pending batchId; apply it with md_apply.");

  const APPROVAL_NEXT = "Waiting for the user's approval in Kula (History & changes \u2192 Approvals). Nothing was written.";

  /** A write the approvals policy held for the user (nothing on disk yet). */
  function heldForApproval(c, res, names) {
    const label = names.length === 1 ? names[0] : `${names.length} notes`;
    ctx.notify({ type: "approval-pending", actor: c.name, message: `asked to change ${label} (waiting for approval)`, inboxId: res.inboxId, path: res.path || res.notes?.[0]?.path || "" });
    return {
      result: text({
        ...(res.path ? { path: res.path } : {}),
        ...(res.notes ? { notes: res.notes.map((n) => ({ path: n.path, created: n.created, pendingApproval: Boolean(n.pendingApproval) })) } : {}),
        changed: false,
        pendingApproval: true,
        inboxId: res.inboxId,
        batchId: res.batchId,
        tier: res.tier,
        reason: res.reason || undefined,
        next: APPROVAL_NEXT,
      }),
      summary: `asked approval to change ${label}`,
    };
  }

  function noteChanged(c, res, verb, extra = {}) {
    const name = path.basename(res.path);
    if (res.dryRun) {
      return {
        result: text({ path: res.path, dryRun: true, changed: res.changed, created: res.created, batchId: res.batchId, diff: res.diff, mtimeMs: res.mtimeMs, ...extra, next: res.changed ? "Nothing was written. Call md_apply with this batchId to apply it." : "No change." }),
        summary: res.changed ? `previewed ${verb} ${name}` : `left ${name} unchanged`,
      };
    }
    if (res.pendingApproval) return heldForApproval(c, res, [name]);
    if (!res.changed) return { result: text({ path: res.path, changed: false, mtimeMs: res.mtimeMs, ...extra }), summary: `left ${name} unchanged` };
    ctx.notify({ type: "note-changed", actor: c.name, message: `${verb} ${name}`, backupId: res.backupId, path: res.path });
    return {
      result: text({ path: res.path, created: res.created, changed: true, mtimeMs: res.mtimeMs, batchId: res.batchId, ...extra }),
      summary: `${verb} ${name}`,
      undo: { kind: "note", backupId: res.backupId },
    };
  }

  /** Result of a batch (md_batch, or md_apply of a pending one): one toast and one Undo for all of it. */
  function batchChanged(c, res, verb) {
    const names = res.notes.filter((n) => n.changed).map((n) => path.basename(n.path));
    if (res.dryRun) {
      const notes = res.notes.map((n) => ({ path: n.path, created: n.created, changed: n.changed, diff: n.diff }));
      return {
        result: text({ dryRun: true, changed: res.changed, batchId: res.batchId, notes, next: res.changed ? "Nothing was written. Call md_apply with this batchId to apply it." : "No change." }),
        summary: res.changed ? `previewed ${verb} ${names.length} note(s)` : "left notes unchanged",
      };
    }
    if (res.pendingApproval) return heldForApproval(c, res, res.notes.filter((n) => n.pendingApproval).map((n) => path.basename(n.path)));
    if (!res.changed) return { result: text({ batchId: res.batchId, changed: false }), summary: "left notes unchanged" };
    const message = `${verb} ${names.length === 1 ? names[0] : `${names.length} notes`}`;
    ctx.notify({ type: "note-changed", actor: c.name, message, backupId: res.backupId, path: res.notes.find((n) => n.changed)?.path || "" });
    return {
      result: text({ batchId: res.batchId, changed: true, notes: res.notes.map((n) => ({ path: n.path, created: n.created, changed: n.changed, mtimeMs: n.mtimeMs })), ...(res.edits ? { edits: res.edits } : {}) }),
      summary: message,
      undo: { kind: "note", backupId: res.backupId },
    };
  }

  tool(
    "md_write",
    {
      title: "Write a note",
      description: "Create a note, or replace a note's whole text. The previous text is snapshotted into the note's journal history (use journal_history / journal_version — do not create a side backup file). Prefer md_replace_section, md_edit or md_append for changes to existing notes. Returns the full path and new mtimeMs.",
      permission: "write",
      input: { path: noteArg("the note (ending in .md)"), content: z.string(), expectMtime: versionArg, dryRun: dryRunArg },
    },
    async ({ path: p, content, expectMtime, dryRun }, c) => {
      const res = await ctx.files.mdWrite(p, content, c, { expectMtime, dryRun, actor: actorOf(c) });
      return noteChanged(c, res, res.created ? "created" : "rewrote");
    },
  );

  tool(
    "md_edit",
    {
      title: "Edit a note",
      description: "Replace exact text in a note (copy `find` from md_read). Fails with [no_match] if the text isn't there or [ambiguous] if it appears more than once (unless all: true). Returns the full path and new mtimeMs.",
      permission: "write",
      input: { path: noteArg(), find: z.string().min(1), replace: z.string(), all: z.boolean().optional(), expectMtime: versionArg, dryRun: dryRunArg },
    },
    async ({ path: p, find, replace, all, expectMtime, dryRun }, c) => {
      const res = await ctx.files.mdEdit(p, find, replace, c, { all, expectMtime, dryRun, actor: actorOf(c) });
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
        dryRun: dryRunArg,
      },
    },
    async ({ path: p, heading, text: body, occurrence, expectMtime, dryRun }, c) => noteChanged(c, await ctx.files.mdReplaceSection(p, heading, body, c, { occurrence, expectMtime, dryRun, actor: actorOf(c) }), "replaced a section in"),
  );

  tool(
    "md_append",
    {
      title: "Add to a note",
      description: "Add Markdown at the end of a note, at the start (after frontmatter), or at the end of a heading's section. Creates the note if it doesn't exist (unless a heading is given). Returns the full path and new mtimeMs.",
      permission: "write",
      input: { path: noteArg(), text: z.string().min(1), heading: z.string().optional().describe("Add at the end of this heading's section."), atStart: z.boolean().optional(), expectMtime: versionArg, dryRun: dryRunArg },
    },
    async ({ path: p, text: body, heading, atStart, expectMtime, dryRun }, c) => noteChanged(c, await ctx.files.mdAppend(p, body, c, { heading, atStart, expectMtime, dryRun, actor: actorOf(c) }), "added to"),
  );

  tool(
    "file_write",
    {
      title: "Write a text/config file",
      description:
        "Create or overwrite a non-Markdown text file (.json, .yaml, .yml, .toml, .csv, .txt, .canvas, .xml, …). Cap 2 MB. Journaled and undoable. Use md_write for notes. dryRun previews the diff.",
      permission: "write",
      input: {
        path: fileArg("the file"),
        text: z.string().describe("Full new file contents."),
        create: z.boolean().optional().describe("true: only create if missing (refuses overwrite). Default false = create or overwrite."),
        expectMtime: z.number().optional().describe("Refuse if the file's mtimeMs changed since you read it."),
        dryRun: dryRunArg,
      },
    },
    async ({ path: p, text: body, create, expectMtime, dryRun }, c) =>
      noteChanged(c, await ctx.files.fileWrite(p, body, c, { create: Boolean(create), expectMtime, dryRun, actor: actorOf(c), tool: "file_write" }), create ? "created" : "wrote"),
  );

  tool(
    "json_set",
    {
      title: "Set part of a JSON file",
      description:
        'Set one value in a .json file by dot path or JSON Pointer (e.g. "app.theme" or "/tags/0"), then write the file back (pretty-printed). Journaled. dryRun previews the diff.',
      permission: "write",
      input: {
        path: fileArg("the .json file"),
        query: z.string().describe('Dot path or JSON Pointer to set. Empty / "/" replaces the whole document.'),
        value: z.any().describe("JSON value to write at that path."),
        expectMtime: z.number().optional(),
        dryRun: dryRunArg,
      },
    },
    async ({ path: p, query, value, expectMtime, dryRun }, c) =>
      noteChanged(c, await ctx.files.jsonSet(p, query ?? "", value, c, { expectMtime, dryRun, actor: actorOf(c), tool: "json_set" }), "updated"),
  );

  tool(
    "md_set_property",
    {
      title: "Set note frontmatter",
      description:
        "Set or clear YAML frontmatter keys on a note (journaled). Pass properties as a JSON object (null clears a key). For tags, prefer addTags / removeTags so existing tags are kept.",
      permission: "write",
      input: {
        path: noteArg(),
        properties: z.record(z.any()).optional().describe("Frontmatter keys to set; null clears."),
        addTags: z.array(z.string()).optional().describe("Tags to add to frontmatter tags:."),
        removeTags: z.array(z.string()).optional().describe("Tags to remove from frontmatter tags:."),
        expectMtime: versionArg,
        dryRun: dryRunArg,
      },
    },
    async ({ path: p, properties, addTags, removeTags, expectMtime, dryRun }, c) =>
      noteChanged(
        c,
        await ctx.files.mdSetProperty(p, properties || {}, c, { addTags, removeTags, expectMtime, dryRun, actor: actorOf(c), tool: "md_set_property" }),
        "updated frontmatter",
      ),
  );

  tool(
    "md_rename",
    {
      title: "Rename a note or file",
      description:
        "Rename a file in place (extension kept). Rewrites incoming [[wikilinks]] / Markdown links when relink is true (default). Tier 3: under the default approval policy this waits for the user (dryRun to preview).",
      permission: "write",
      input: {
        path: fileArg("the file"),
        newName: z.string().min(1).describe("New base name (with or without extension)."),
        relink: z.boolean().optional().describe("Update links that pointed at the old name (default true)."),
        expectMtime: z.number().optional(),
        dryRun: dryRunArg,
      },
    },
    async ({ path: p, newName, relink, expectMtime, dryRun }, c) => {
      const res = await ctx.files.mdRename(p, newName, c, {
        relink: relink !== false,
        expectMtime,
        dryRun,
        actor: actorOf(c),
        tool: "md_rename",
      });
      if (res.pendingApproval) return heldForApproval(c, res, [path.basename(res.path || p)]);
      if (res.dryRun) {
        return {
          result: text({ ...res, next: res.next || "Nothing was written." }),
          summary: `previewed rename ${path.basename(res.path || p)}`,
        };
      }
      if (!res.changed) return { result: text(res), summary: `left ${path.basename(res.path || p)} unchanged` };
      ctx.notify({ type: "note-changed", actor: c.name, message: `renamed ${path.basename(res.path)} → ${path.basename(res.toPath || "")}`, path: res.toPath || res.path });
      return { result: text(res), summary: `renamed ${path.basename(res.path)}` };
    },
  );

  tool(
    "md_move",
    {
      title: "Move a note or file",
      description:
        "Move a file into another folder (same vault). Rewrites path links when relink is true (default). Tier 3: waits for approval under the default policy (dryRun to preview).",
      permission: "write",
      input: {
        path: fileArg("the file"),
        destDir: fileArg("destination folder"),
        relink: z.boolean().optional().describe("Update path links (default true)."),
        expectMtime: z.number().optional(),
        dryRun: dryRunArg,
      },
    },
    async ({ path: p, destDir, relink, expectMtime, dryRun }, c) => {
      const res = await ctx.files.mdMove(p, destDir, c, {
        relink: relink !== false,
        expectMtime,
        dryRun,
        actor: actorOf(c),
        tool: "md_move",
      });
      if (res.pendingApproval) return heldForApproval(c, res, [path.basename(res.path || p)]);
      if (res.dryRun) {
        return {
          result: text({ ...res, next: res.next || "Nothing was written." }),
          summary: `previewed move ${path.basename(res.path || p)}`,
        };
      }
      if (!res.changed) return { result: text(res), summary: `left ${path.basename(res.path || p)} unchanged` };
      ctx.notify({ type: "note-changed", actor: c.name, message: `moved ${path.basename(res.path)}`, path: res.toPath || res.path });
      return { result: text(res), summary: `moved ${path.basename(res.path)}` };
    },
  );

  tool(
    "quarantine",
    {
      title: "Quarantine a file",
      description:
        "Move a vault file to _Quarantine/ (keeps folder shape). Never hard-deletes. Tier 3: waits for approval under the default policy. dryRun to preview the destination.",
      permission: "write",
      input: {
        path: fileArg("the file"),
        expectMtime: z.number().optional(),
        dryRun: dryRunArg,
      },
    },
    async ({ path: p, expectMtime, dryRun }, c) => {
      const res = await ctx.files.quarantine(p, c, { expectMtime, dryRun, actor: actorOf(c), tool: "quarantine" });
      if (res.pendingApproval) return heldForApproval(c, res, [path.basename(res.path || p)]);
      if (res.dryRun) {
        return { result: text(res), summary: `previewed quarantine ${path.basename(res.path || p)}` };
      }
      ctx.notify({ type: "note-changed", actor: c.name, message: `quarantined ${path.basename(res.path)}`, path: res.toPath || res.path });
      return { result: text(res), summary: `quarantined ${path.basename(res.path)}` };
    },
  );

  const batchEdit = z.object({
    op: z.enum(["write", "edit", "append", "replace_section"]),
    path: noteArg(),
    content: z.string().optional().describe("write: the whole note."),
    find: z.string().optional().describe("edit: exact text to replace."),
    replace: z.string().optional().describe("edit: the new text."),
    all: z.boolean().optional().describe("edit: replace every match."),
    text: z.string().optional().describe("append / replace_section: the Markdown to add, or the new section body."),
    heading: z.string().optional().describe("append: add at the end of this section. replace_section: which section."),
    atStart: z.boolean().optional().describe("append: at the start, after frontmatter."),
    occurrence: z.number().int().min(1).optional(),
    expectMtime: versionArg,
  });

  tool(
    "md_batch",
    {
      title: "Several note edits at once",
      description:
        "Several note edits (write / edit / append / replace_section, in one or more notes) as one change with one batchId: all or nothing, one Undo. Up to 80 edits. For rewriting many whole notes prefer md_write_many. dryRun: true → diffs + batchId; md_apply writes.",
      permission: "write",
      input: { edits: z.array(batchEdit).min(1).max(80), dryRun: dryRunArg },
    },
    async ({ edits, dryRun }, c) => batchChanged(c, await ctx.files.mdBatch(edits, c, { dryRun, actor: actorOf(c) }), "changed"),
  );

  // ---------- broken links (report + fix every link to one name) ----------

  const BASELINE_DIR = "broken-baselines";

  function brokenKey(b) {
    return `${b.note}\u0000${b.line}\u0000${b.raw}`;
  }

  async function vaultRootForBroken(c, folder) {
    if (folder) {
      const abs = await ctx.files.allowed(folder, c);
      return (await findVaultRoot(abs).catch(() => null)) || path.dirname(abs);
    }
    const view = await ctx.files.describeRoots(c);
    for (const r of view.roots) {
      const v = await findVaultRoot(path.join(r.path, "_")).catch(() => null);
      if (v) return v;
    }
    return view.roots[0]?.path || "";
  }

  async function saveBrokenBaseline(vaultRoot, report) {
    const id = `bl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const dir = path.join(vaultRoot, ".journal", BASELINE_DIR);
    await fs.promises.mkdir(dir, { recursive: true });
    const keys = report.broken.map(brokenKey);
    await fs.promises.writeFile(path.join(dir, `${id}.json`), JSON.stringify({ id, at: new Date().toISOString(), keys, count: keys.length }), "utf8");
    return id;
  }

  async function loadBrokenBaseline(vaultRoot, id) {
    const file = path.join(vaultRoot, ".journal", BASELINE_DIR, `${String(id)}.json`);
    const text = await fs.promises.readFile(file, "utf8").catch(() => null);
    if (!text) throw new McpFileError(`No broken-link baseline “${id}”.`, "not_found");
    return JSON.parse(text);
  }

  /** The report over this connection's folders; its skipped folders are never shown or suggested. */
  async function brokenLinksFor(c, folder, { ignore = [] } = {}) {
    const view = await ctx.files.describeRoots(c);
    const rootPaths = folder ? [await ctx.files.allowed(folder, c)] : view.roots.map((r) => r.path);
    const extra = [];
    for (const ig of ignore || []) {
      try {
        extra.push(await ctx.files.allowed(ig, c));
      } catch {
        if (path.isAbsolute(ig)) extra.push(ig);
      }
    }
    const exclude = [...(view.skippedEverywhere || []), ...extra];
    return { rootPaths, exclude, report: await brokenLinks.findBrokenLinks({ rootPaths, exclude }, { requireRoot: false }) };
  }

  tool(
    "vault_broken_links",
    {
      title: "Broken links report",
      description:
        "How many [[links]] / Markdown file links point at no file, grouped by name, with suggestions and optional movedFrom hints. pathScope/folder limits the scan; ignore adds skip folders; saveBaseline/since for deltas; summary: true for counts by folder.",
      permission: "read",
      readOnly: true,
      input: {
        folder: folderArg,
        pathScope: folderArg.describe("Alias of folder."),
        ignore: z.array(z.string()).optional().describe("Extra folders to skip for this call."),
        limit: z.number().int().min(1).max(200).optional().describe("Most names to list (default 40, biggest first)."),
        perName: z.number().int().min(0).max(50).optional().describe("Locations to list per name (default 5)."),
        summary: z.boolean().optional().describe("true: counts by folder instead of every link group."),
        saveBaseline: z.boolean().optional().describe("true: store this report as a baseline and return its id."),
        since: z.string().optional().describe("Baseline id: only list links broken since that baseline."),
      },
    },
    async ({ folder, pathScope, ignore, limit = 40, perName = 5, summary = false, saveBaseline = false, since }, c) => {
      const scope = pathScope || folder;
      const { report } = await brokenLinksFor(c, scope, { ignore });
      let broken = report.broken;
      let baselineId = null;
      const vaultRoot = await vaultRootForBroken(c, scope);

      if (saveBaseline && vaultRoot) {
        baselineId = await saveBrokenBaseline(vaultRoot, report);
      }
      if (since && vaultRoot) {
        const base = await loadBrokenBaseline(vaultRoot, since);
        const prior = new Set(base.keys || []);
        broken = broken.filter((b) => !prior.has(brokenKey(b)));
      }

      if (summary) {
        const byFolder = new Map();
        for (const b of broken) {
          const folderRel = path.dirname(b.note);
          let g = byFolder.get(folderRel);
          if (!g) byFolder.set(folderRel, (g = { folder: folderRel, links: 0, notes: new Set() }));
          g.links += 1;
          g.notes.add(b.note);
        }
        const folders = [...byFolder.values()]
          .map((g) => ({ folder: g.folder, links: g.links, notes: g.notes.size }))
          .sort((a, b) => b.links - a.links || a.folder.localeCompare(b.folder));
        const out = {
          summary: true,
          brokenLinks: broken.length,
          notesScanned: report.notesScanned,
          truncated: report.truncated,
          folders: folders.slice(0, limit),
          ...(baselineId ? { baselineId } : {}),
          ...(since ? { since, newlyBroken: broken.length } : {}),
        };
        return { result: text(out), summary: `${out.brokenLinks} broken link(s) across ${folders.length} folder(s)` };
      }

      const groups = new Map();
      for (const b of broken) {
        let g = groups.get(b.target);
        if (!g) {
          groups.set(b.target, (g = { name: b.target, links: 0, notes: new Set(), suggestions: b.suggestions, movedFrom: b.movedFrom, where: [] }));
        }
        g.links += 1;
        g.notes.add(b.note);
        if (b.movedFrom && !g.movedFrom) g.movedFrom = b.movedFrom;
        if (g.where.length < perName) g.where.push({ path: b.note, line: b.line, link: b.raw });
      }
      const sorted = [...groups.values()].sort((a, b) => b.links - a.links || a.name.localeCompare(b.name));
      const out = {
        brokenLinks: broken.length,
        names: sorted.length,
        notesScanned: report.notesScanned,
        truncated: report.truncated,
        groups: sorted.slice(0, limit).map((g) => ({
          name: g.name,
          links: g.links,
          notes: g.notes.size,
          suggestions: (g.suggestions || []).map((s) => ({ linkTo: s.name, path: s.path })),
          ...(g.movedFrom ? { movedFrom: g.movedFrom } : {}),
          where: g.where,
        })),
        ...(baselineId ? { baselineId } : {}),
        ...(since ? { since, newlyBroken: broken.length } : {}),
        next: sorted.length ? "To fix every link to a name: vault_fix_broken_links { name, linkTo } (dryRun first to preview)." : "No broken links.",
      };
      return { result: text(out), summary: `${out.brokenLinks} broken link(s) to ${out.names} name(s)` };
    },
  );

  tool(
    "vault_fix_broken_links",
    {
      title: "Fix every broken link to one name",
      description:
        "Point every broken link that uses `name` (as vault_broken_links reports it) at `linkTo` (a note name, file name or partial path like CSI/README that exists). Keeps #headings and |aliases; with keepText (default) a bare [[Old]] becomes [[New|Old]] so notes read the same. dryRun: true → preview + batchId for md_apply (up to 80 notes per batch).",
      permission: "write",
      input: {
        name: z.string().min(1).describe("The broken link name, exactly as vault_broken_links lists it."),
        linkTo: z.string().min(1).describe("What those links should point at: note name (no .md), file name, or partial path."),
        keepText: z.boolean().optional().describe("Bare [[Old]] → [[New|Old]] so the visible text stays (default true)."),
        folder: folderArg,
        dryRun: dryRunArg,
      },
    },
    async ({ name, linkTo, keepText = true, folder, dryRun = false }, c) => {
      const { rootPaths, exclude, report } = await brokenLinksFor(c, folder);
      const mine = report.broken.filter((b) => b.target === name);
      if (!mine.length) throw new McpFileError(`No broken links use “${name}”. Run vault_broken_links for the current names.`, "no_match");
      const targets = await brokenLinks.filesForLinkName({ rootPaths, exclude, name: linkTo });
      if (!targets.length) throw new McpFileError(`“${linkTo}” isn't a file the links could reach. Use one of the suggestions or an existing note name.`, "not_found");
      const edits = [];
      const seen = new Set();
      for (const b of mine) {
        const key = `${b.note}\u0000${b.raw}`;
        if (seen.has(key)) continue;
        seen.add(key);
        edits.push({ op: "edit", path: b.note, find: b.raw, replace: brokenLinks.fixedLinkText(b.raw, linkTo, { keepText }), all: true });
      }
      const notes = new Set(mine.map((b) => b.note));
      const chunk = edits.slice(0, 80);
      if (dryRun) {
        const res = await ctx.files.mdBatch(chunk, c, { dryRun: true, actor: actorOf(c) });
        return {
          result: text({
            dryRun: true,
            name,
            linkTo,
            resolvesTo: targets.slice(0, 3),
            filesScanned: report.notesScanned,
            filesChanged: notes.size,
            links: mine.length,
            notes: notes.size,
            truncated: edits.length > 80,
            preview: chunk.slice(0, 8).map((e) => ({ path: e.path, from: e.find, to: e.replace })),
            batchId: res.batchId,
            next: res.batchId
              ? "Nothing was written. Call md_apply with this batchId to apply (or call again without dryRun)."
              : "No change.",
          }),
          summary: `previewed fixing ${mine.length} link(s) to ${name}`,
        };
      }
      const batches = [];
      let undo = null;
      for (let i = 0; i < edits.length; i += 80) {
        const res = await ctx.files.mdBatch(edits.slice(i, i + 80), c, { dryRun: false, actor: actorOf(c) });
        batches.push(res.batchId);
        if (res.backupId && !undo) undo = { kind: "note", backupId: res.backupId };
      }
      ctx.notify({ type: "note-changed", actor: c.name, message: `fixed ${mine.length} link(s) to ${name}`, path: [...notes][0] || "" });
      return {
        result: text({ fixed: mine.length, notes: notes.size, linkTo, batches, batchId: batches[0] || "", undo: "journal_undo with a batchId reverses that batch." }),
        summary: `fixed ${mine.length} link(s) to ${name} in ${notes.size} note(s)`,
        ...(undo ? { undo } : {}),
      };
    },
  );

  tool(
    "md_write_many",
    {
      title: "Rewrite many notes at once",
      description:
        "Replace the full text of many notes in one batch (up to 80). Use for study rewrites when you already have the content — much faster than N× md_write. dryRun: true first when unsure; then md_apply. Prefer md_batch for small patches.",
      permission: "write",
      input: {
        notes: z
          .array(
            z.object({
              path: noteArg(),
              content: z.string().describe("Full new Markdown body."),
              expectMtime: versionArg,
            }),
          )
          .min(1)
          .max(80),
        dryRun: dryRunArg,
      },
    },
    async ({ notes, dryRun }, c) => batchChanged(c, await ctx.files.mdWriteMany(notes, c, { dryRun, actor: actorOf(c) }), "rewrote"),
  );

  tool(
    "journal_list",
    {
      title: "AI change journal",
      description: "Recent lines from the vault .journal (MCP/Agent applies on this device). Filter with since (ISO time) or pathContains.",
      permission: "read",
      readOnly: true,
      input: {
        folder: folderArg,
        since: z.string().optional().describe("ISO timestamp; only entries at or after this time."),
        pathContains: z.string().optional(),
        limit: z.number().int().min(1).max(500).optional(),
      },
    },
    async ({ folder, since, pathContains, limit }, c) => text(await ctx.files.journalList(c, { folder, since, pathContains, limit })),
  );

  tool(
    "changes_since",
    {
      title: "Changes since a time",
      description: "Same as journal_list with since required — what MCP/Agent changed after that moment.",
      permission: "read",
      readOnly: true,
      input: {
        since: z.string().min(1).describe("ISO timestamp."),
        folder: folderArg,
        pathContains: z.string().optional(),
        limit: z.number().int().min(1).max(500).optional(),
      },
    },
    async ({ since, folder, pathContains, limit }, c) => text(await ctx.files.journalList(c, { folder, since, pathContains, limit })),
  );

  /** The vault that holds `abs`, or (no path) the first reachable vault. A root's own folder counts: looked up from root/_. */
  async function vaultFor(c, abs = "") {
    if (abs) return (await findVaultRoot(abs).catch(() => null)) || null;
    const { roots } = await ctx.files.describeRoots(c);
    for (const r of roots) {
      const v = await findVaultRoot(path.join(r.path, "_")).catch(() => null);
      if (v) return v;
    }
    return null;
  }

  const relInVault = (vault, abs) => path.relative(vault, abs).split(path.sep).join("/");
  const noVaultError = () => new ToolError("No Obsidian vault (a folder with .obsidian) is reachable for this connection.", "not_found");

  tool(
    "journal_history",
    {
      title: "A note's change history",
      description:
        "Every recorded change to one note, oldest first: when, who, tool, batch_id (for journal_undo / journal_version), and new_hash. Metadata only — call journal_version with a batch_id to read that version's full text. Capped at the newest 200 entries.",
      permission: "read",
      readOnly: true,
      input: { path: noteArg() },
    },
    async ({ path: p }, c) => {
      const abs = await ctx.files.allowed(p, c, { exts: NOTE_EXT });
      const vault = await vaultFor(c, abs);
      if (!vault) throw noVaultError();
      const rel = relInVault(vault, abs);
      const { historyFor } = require("./journalUndo.cjs");
      const entries = await historyFor(vault, rel);
      const kept = entries.slice(-200);
      const trim = (e) => ({
        ts: e.ts,
        device: e.device,
        actor: e.actor,
        op: e.op,
        tool: e.tool,
        path: e.path,
        batch_id: e.batch_id,
        new_hash: e.new_hash || undefined,
        base_hash: e.base_hash || undefined,
        reason: e.reason || e.summary || undefined,
        undo_of: e.undo_of || undefined,
      });
      return {
        result: text({ path: rel, total: entries.length, truncated: entries.length > kept.length, entries: kept.map(trim), next: "Use journal_version with batchId (and optional which) to read a past version's text." }),
        summary: `history of ${path.basename(abs)}`,
      };
    },
  );

  tool(
    "journal_version",
    {
      title: "Read a past note version",
      description:
        "Full text of a historical snapshot for a vault note (Docs-style). Pass path plus batchId from journal_history (which: 'after' = note as it was after that write, default; 'before' = prior text). Or pass hash (new_hash / base_hash). Do not invent backup files — use this.",
      permission: "read",
      readOnly: true,
      input: {
        path: noteArg(),
        batchId: z.string().optional().describe("batch_id from journal_history."),
        hash: z.string().optional().describe("Blob sha256 (new_hash or base_hash) from journal_history."),
        which: z.enum(["after", "before"]).optional().describe("Which side of the batch when using batchId. Default after."),
      },
    },
    async ({ path: p, batchId, hash, which }, c) => {
      const abs = await ctx.files.allowed(p, c, { exts: NOTE_EXT });
      const vault = await vaultFor(c, abs);
      if (!vault) throw noVaultError();
      const rel = relInVault(vault, abs);
      const { versionText } = require("./journalUndo.cjs");
      const snap = await versionText(vault, { hash: hash || "", batchId: batchId || "", path: rel, which: which || "after" });
      if (snap.text == null) throw new ToolError(snap.error === "not_found" ? "That version wasn't found in the journal history." : snap.error || "Could not load that version.", snap.error === "not_found" ? "not_found" : "invalid");
      const max = 200_000;
      const body = snap.text.length > max ? `${snap.text.slice(0, max)}\n… (truncated)` : snap.text;
      return {
        result: text({ path: rel, batchId: snap.batchId, hash: snap.hash, which: snap.which, chars: snap.text.length, truncated: snap.text.length > max, text: body }),
        summary: `version of ${path.basename(abs)}`,
      };
    },
  );

  tool(
    "journal_undo",
    {
      title: "Undo a change batch",
      description:
        "Put back the notes a batch changed (batch_id from md_write, md_batch, or journal_history). Nothing is deleted: a created note moves to _Quarantine. A note changed since the batch is a conflict and is left alone unless resolve is 'restore' (ask the user first).",
      permission: "write",
      input: {
        batchId: z.string().min(1),
        resolve: z.literal("restore").optional().describe("Only after the user agrees: restore notes even if they changed since the batch."),
      },
    },
    async ({ batchId, resolve }, c) => {
      // Both paths go through the file layer so a note open in the app is changed in the editor (liveNote).
      const res = await ctx.files.undo(batchId, resolve === "restore" ? { resolve, actor: actorOf(c) } : {});
      const notes = res.notes || (res.path ? [{ path: res.path, restored: res.restored, movedTo: res.movedTo }] : []);
      const skipped = res.skipped;
      const restored = notes.filter((n) => n.restored).map((n) => n.path);
      const conflicts = notes.filter((n) => n.conflict).map((n) => n.path);
      const out = {
        batchId,
        restored,
        moved: notes.filter((n) => n.movedTo).map((n) => ({ path: n.path, movedTo: n.movedTo })),
        conflicts,
        skipped: (skipped || []).map((s) => ({ path: s.path, reason: s.reason })),
      };
      if (conflicts.length && resolve !== "restore") {
        out.next = "Some notes changed since; nothing was restored for those. Ask the user before calling again with resolve: 'restore'.";
      }
      if (restored.length) ctx.notify({ type: "note-changed", actor: c.name, message: `undid a change to ${restored.length} note(s)`, path: restored[0] });
      return { result: text(out), summary: `undid batch ${String(batchId).slice(0, 8)}` };
    },
  );

  tool(
    "rules_list",
    {
      title: "Rules that apply",
      description:
        "Approved rules that apply to a note (give path, noteType or tags), or all approved rules when none are given. Returns rulesVersion, each rule's metadata and its text (about 8k characters in total). Proposed rules are only counted: they don't apply until the user approves them in Kula.",
      permission: "read",
      readOnly: true,
      input: {
        path: z.string().optional().describe("Note the rules are for (full path or relative to a list_folders folder)."),
        noteType: z.string().optional(),
        tags: z.array(z.string()).optional(),
      },
    },
    async ({ path: p, noteType, tags }, c) => {
      const rs = require("./rulesStore.cjs");
      let vault = null;
      let ctxPath = "";
      if (p) {
        const abs = await ctx.files.allowed(p, c);
        vault = await vaultFor(c, abs);
        ctxPath = vault ? relInVault(vault, abs) : p;
      }
      if (!vault) vault = await vaultFor(c);
      const starterDir = path.join(__dirname, "..", "agent", "rules-starter");
      const rules = await rs.loadRules(vault, { starterDir });
      const filtered = Boolean(ctxPath || noteType || (tags && tags.length));
      const matched = filtered
        ? rs.matchRules(rules, { path: ctxPath, noteType: noteType || "", tags: tags || [] })
        : rules.filter((r) => r.status === "approved" && (!r.kind || r.kind === "rule"));
      let budget = 8000;
      const rows = matched.map((r) => {
        const row = { id: r.id, title: r.title, scope: r.scope, applies_to: r.applies_to, status: r.status, source: r.source, path: r.path };
        if (budget > 0) {
          const body = r.body.slice(0, budget);
          budget -= body.length;
          row.body = body.length < r.body.length ? `${body}\n[truncated]` : body;
        } else row.body_omitted = true;
        return row;
      });
      const proposed = rules.filter((r) => r.status === "proposed").length;
      return {
        result: text({ rulesVersion: rs.rulesVersion(matched), rules: rows, proposed }),
        summary: `listed ${rows.length} rule(s)`,
      };
    },
  );

  tool(
    "rules_propose",
    {
      title: "Propose a rule",
      description:
        "Propose a vault rule for the user to review. Writes Rules/<slug>.md with status proposed and adds an item to the approvals inbox (approvals_list). Proposed rules do not apply until the user approves them in Kula. A taken slug gets a -v2 suffix; nothing is overwritten.",
      permission: "write",
      input: {
        slug: z.string().min(1).max(81).describe("File name for the rule: lowercase letters, digits, - or _."),
        title: z.string().min(1),
        body: z.string().min(1).describe("The rule text (Markdown)."),
        scope: z.string().optional().describe('Default "global".'),
        applies_to: z.array(z.string()).optional().describe("Note paths, folders (ending /), note types (type/x) or tags (#x)."),
        reason: z.string().min(1).describe("Why this rule is proposed (shown to the user)."),
      },
    },
    async ({ slug, title, body, scope, applies_to, reason }, c) => {
      const rs = require("./rulesStore.cjs");
      const vault = await vaultFor(c);
      if (!vault) throw noVaultError();
      let res;
      try {
        res = await rs.proposeRule(vault, { slug, title, body, scope, applies_to, reason, actor: actorOf(c) });
      } catch (error) {
        if (/invalid rule slug/.test(String(error?.message))) throw new ToolError("The slug must be lowercase letters, digits, - or _ (up to 81 characters).", "invalid");
        throw error;
      }
      const next = "Proposed rules do not apply until the user approves them in Kula.";
      return {
        result: text({ slug: res.slug, path: res.path, renamed: res.renamed, inboxId: res.inboxId, next }),
        summary: `proposed rule ${res.slug}`,
      };
    },
  );

  /** Evidence search for the guide controller, same index as find_evidence. */
  const guideDeps = () => ({
    search: async (query) => {
      const res = await rendererCall("vault.findEvidence", { query, folder: "", limit: 8, mode: "evidence" });
      return res?.blocks || [];
    },
  });

  tool(
    "current_time",
    {
      title: "Current date and time",
      description: "The computer's current date, time and time zone. Use it whenever how long ago something happened matters (study schedules, due dates, 'what did I change recently'). Note ages in lists are relative to this.",
      permission: "read",
      readOnly: true,
    },
    async () => text(require("./clock.cjs").nowInfo()),
  );

  tool(
    "begin_task",
    {
      title: "Begin a task from a goal",
      description:
        "Call this first when the user gives you a goal (for example 'answer this from my notes'). Returns the approved rules that apply, the best-matching guide (steps and tools), and a task_id. With tier small or medium, Kula runs the steps itself: you get one prepared step to do, then send your reply with task_step. With tier large (default) you follow the guide's checklist yourself. Tier: small = 7B-class local model, medium = mid-size, large = Claude or another big model.",
      permission: "read",
      input: {
        goal: z.string().min(1).describe("What the user wants, in their words."),
        question: z.string().optional().describe("The exact question to answer, if the goal is a question."),
        tier: z.enum(["small", "medium", "large"]).optional().describe("Your model size. Default large."),
      },
    },
    async ({ goal, question, tier }, c) => {
      const guides = require("./guideHost.cjs");
      const vault = await vaultFor(c);
      const out = await guides.beginTask({ vault: vault || "", goal, question, tier }, guideDeps());
      out.now = require("./clock.cjs").nowInfo();
      return { result: text(out), summary: `began task: ${out.guide?.id || out.guide?.title || "no matching guide"}` };
    },
  );

  tool(
    "task_step",
    {
      title: "Send a step's reply",
      description: "Send your raw reply to the step begin_task (or the last task_step) gave you. Kula checks it in code and returns the next step, a fix to make, or the final result.",
      permission: "read",
      input: {
        task_id: z.string().min(1),
        output: z.string().describe("Your reply to the step prompt, exactly as asked (usually JSON)."),
      },
    },
    async ({ task_id, output }) => {
      const guides = require("./guideHost.cjs");
      const out = await guides.taskStep({ taskId: task_id, output }, guideDeps());
      if (out.error) throw new ToolError(out.message, "not_found");
      return { result: text(out), summary: `task step: ${out.step?.status}` };
    },
  );

  tool(
    "end_task",
    {
      title: "End a task",
      description: "Close a task started with begin_task and record a short summary of what was done.",
      permission: "read",
      input: { task_id: z.string().min(1), summary: z.string().optional() },
    },
    async ({ task_id, summary }) => {
      const guides = require("./guideHost.cjs");
      const out = await guides.endTask({ taskId: task_id, summary });
      return { result: text(out), summary: `ended task (${out.status})` };
    },
  );

  tool(
    "approvals_list",
    {
      title: "Approvals inbox",
      description:
        "Items in Kula's approvals inbox (proposed rules and changes that need the user's yes), newest first. Defaults to pending. Payloads are left out; cap 100.",
      permission: "read",
      readOnly: true,
      input: { state: z.enum(["pending", "approved", "rejected", "all"]).optional().describe("Default pending.") },
    },
    async ({ state }, c) => {
      const inbox = require("./approvalInbox.cjs");
      const vault = await vaultFor(c);
      if (!vault) throw noVaultError();
      const wanted = state || "pending";
      const items = inbox.listItems(vault, { state: wanted });
      const rows = items.slice(0, 100).map(({ payload, ...rest }) => rest);
      return {
        result: text({ state: wanted, total: items.length, truncated: items.length > rows.length, items: rows }),
        summary: `listed ${rows.length} approval item(s)`,
      };
    },
  );

  tool(
    "md_apply",
    {
      title: "Apply a previewed change",
      description: "Write a change you previewed with dryRun: true (pass its batchId). Refuses with [stale] if a note changed since the preview, and [not_found] if the preview expired (after 15 minutes) or was already applied.",
      permission: "write",
      input: { batchId: z.string().min(1) },
    },
    async ({ batchId }, c) => batchChanged(c, await ctx.files.applyPending(batchId, c, { actor: actorOf(c) }), "applied a change to"),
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
    "md_paste_image",
    {
      title: "Paste a temporary picture into a note",
      description:
        "Puts a picture from the temporary picture folder into a Markdown note: pass the tempId (or tempPath) that pdf_render_page or pdf_image_to_note returned. This is the paste step: only now is a lasting PNG saved in the note's attachment folder and ![[image.png]] added, with an optional caption. Temporary pictures that are never pasted just expire after about a day. Does not use the system clipboard.",
      permission: "images",
      extra: ["write", "read"],
      input: {
        note: noteArg("the note (.md) to paste into; created if missing"),
        temp: z.string().min(1).describe("tempId or tempPath from pdf_render_page / pdf_image_to_note."),
        caption: z.string().optional(),
        heading: z.string().optional().describe("Put it at the end of this heading's section (default: end of the note)."),
        name: z.string().optional().describe("A short name for the saved file (default: the temp file's name)."),
      },
    },
    async (args, c) => {
      const src = getTempImages().resolve(args.temp);
      if (!src) throw new ToolError("That temporary picture is gone (they are deleted after about a day) or isn't one of Kula's temporary pictures. Make it again with pdf_render_page or pdf_image_to_note.", "not_found");
      const noteAbs = await ctx.files.allowed(args.note, c, { exts: NOTE_EXT });
      const stem = args.name ? safeFileStem(args.name) : safeFileStem(path.basename(src, ".png").replace(/ [0-9a-f]{6}$/, ""));
      const att = await ctx.files.saveAttachment(noteAbs, stem, await fs.promises.readFile(src), c);
      const caption = String(args.caption || "").trim();
      const block = caption ? `${att.embed}\n*${caption.replace(/\*/g, "")}*` : att.embed;
      let res;
      try {
        res = await ctx.files.updateNote(noteAbs, (doc) => insertMarkdown(doc, block, args.heading ? { at: "afterHeading", heading: args.heading } : "end"), { create: true, actor: actorOf(c), tool: "md_paste_image", conn: c });
      } catch (error) {
        await ctx.files.setAside(att.path).catch(() => {});
        throw error;
      }
      ctx.notify({ type: "note-changed", actor: c.name, message: `pasted a picture into ${path.basename(noteAbs)}`, backupId: res.backupId, path: noteAbs });
      return {
        result: text({ note: noteAbs, mtimeMs: res.mtimeMs, image: att.path, embed: att.embed, inserted: block }),
        summary: `pasted a picture into ${path.basename(noteAbs)}`,
        undo: { kind: "note", backupId: res.backupId },
      };
    },
  );

  tool(
    "images_audit",
    {
      title: "Find leftover AI screenshots",
      description: "Lists PNGs in the reachable folders that are named the way pdf_image_to_note names them (\"<pdf> p12 fig3.png\"), with their size and whether any note still embeds them. Read-only: it never deletes or moves anything. Unused ones are the likely leftovers from older versions that saved every extracted picture in the vault.",
      permission: "read",
      readOnly: true,
      input: { folder: folderArg, limit: z.number().int().min(1).max(1000).optional() },
    },
    async ({ folder, limit }, c) => {
      const all = (await ctx.files.describeRoots(c)).roots.map((r) => r.path);
      let roots = all;
      if (folder) {
        const f = path.resolve(String(folder));
        if (!path.isAbsolute(String(folder)) || !all.some((r) => { const rel = path.relative(path.resolve(r), f); return !rel.startsWith("..") && !path.isAbsolute(rel); })) throw new ToolError("Give a full path to a folder inside one of the folders from list_folders.", "invalid");
        roots = [f];
      }
      return { result: text(auditVault(roots, { limit: limit || 300 })), summary: "audited AI-made pictures" };
    },
  );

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
        'Copies a picture (by number from pdf_list_images) or an area (rect, in points) of a PDF page for a Markdown note: mode "insert" (default) saves a PNG in the vault\'s attachment folder (as Obsidian would) and adds ![[image.png]] with an optional caption and a link back to the PDF page: a lasting file, use it when the picture belongs in the note. mode "extract" is TEMPORARY by default: it returns the picture inline plus `tempPath` (outside the vault, deleted after about a day) and the link, and saves nothing in the vault. Pass keep: true with mode "extract" only when you need a lasting file to compose your own block (e.g. a question with the image): it then saves the PNG in the attachment folder and returns the embed to add with md_append.',
      permission: "images",
      extra: ["write", "read"],
      input: {
        note: noteArg("the note (.md) the picture is for; created if missing in insert mode"),
        page: pageArg,
        image: z.number().int().min(1).optional().describe("Picture number from pdf_list_images."),
        rect: z.object({ x: z.number(), y: z.number(), w: z.number().positive(), h: z.number().positive() }).optional(),
        path: pdfArg,
        mode: z.enum(["insert", "extract"]).optional().describe('"extract": return the picture without changing the note. Temporary unless keep is true.'),
        keep: z.boolean().optional().describe("Only with mode extract: save the PNG in the vault's attachment folder (default false: temporary file outside the vault)."),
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
      const temporary = args.mode === "extract" && !args.keep;
      const att = temporary ? { ...getTempImages().save(Buffer.from(crop.png), stem), embed: "" } : await ctx.files.saveAttachment(noteAbs, stem, Buffer.from(crop.png), c);
      let link = "";
      if (args.linkBack !== false && crop.path) {
        link = (await ctx.files.linkToPdfPage({ pdfPath: crop.path, page: crop.page, label: `${pdfName.replace(/\.pdf$/i, "")}, p. ${crop.page}`, fromNote: noteAbs }, c).catch(() => null))?.wikilink || "";
      }
      const caption = String(args.caption || "").trim();
      const under = [caption ? `*${caption.replace(/\*/g, "")}*` : "", link].filter(Boolean).join(" — ");
      const block = under ? `${att.embed}\n${under}` : att.embed;
      if (temporary) {
        return {
          result: {
            content: [
              { type: "text", text: JSON.stringify({ note: noteAbs, tempPath: att.path, tempId: att.id, temporary: "deleted after about a day; not in the vault. To put it in the note, call md_paste_image with tempId (or call again with keep: true).", link, caption: caption || undefined, inserted: false, size: { width: crop.width, height: crop.height } }, null, 2) },
              { type: "image", data: b64(crop.preview || crop.png), mimeType: "image/png" },
            ],
          },
          summary: `looked at a picture from ${pdfName} p. ${crop.page} (temporary)`,
        };
      }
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
        res = await ctx.files.updateNote(noteAbs, (doc) => insertMarkdown(doc, block, args.heading ? { at: "afterHeading", heading: args.heading } : "end"), { create: true, actor: actorOf(c), tool: "pdf_image_to_note", conn: c });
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
