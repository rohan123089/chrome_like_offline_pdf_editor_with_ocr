/**
 * To-do list host: finds unticked checkboxes across the notes Kula can reach, and ticks / re-dates / moves them
 * through the same journaled note editor Claude uses, so every change shows in History and can be undone.
 *
 *   todo-scan        open to-dos, each with its steps (indented checkboxes under it)
 *   todo-edit        one line edit (tick, re-date, list), journaled
 *   todo-lists-load  Todo/_lists.md (text + mtime), or "not there yet"
 *   todo-lists-save  write Todo/_lists.md, and optionally move the open to-dos of one list to another, as one Undo step
 *   todo-stars-load  Todo/_stars.md (Top-3 for today; Satchel writes this)
 *   todo-stars-save  write Todo/_stars.md
 *   todo-add         add a line straight into Todo/To-do.md
 */
const fs = require("node:fs");
const path = require("node:path");

const OPEN = /^\[ \] \S/;
const ANY = /^\[[ xX]\] \S/;
const BOX = /^(\s*)(?:>\s*)*(?:[*\-+]|\d+\.)\s+\[([ xX])\]\s+(.+)$/;
const ANY_ITEM = /^(\s*)(?:>\s*)*(?:[*\-+]|\d+\.)\s+\S/;
const BATCH = 79; // mcpFiles allows 80 edits per batch; one slot is the lists note
const ACTOR = "human";

const indentOf = (s) => s.replace(/\t/g, "    ").length;

/**
 * The checkbox lines of one note with their nesting. Skips code fences.
 * @returns {{ line: number, indent: number, done: boolean, text: string, parentLine: number|null }[]}
 */
function structureOf(text) {
  const lines = String(text || "").split("\n");
  const out = [];
  const stack = []; // open ancestors: { indent, line }
  let fence = false;
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i].replace(/\r$/, "");
    if (/^(```|~~~)/.test(raw)) fence = !fence;
    if (fence || !raw.trim()) continue;
    const box = BOX.exec(raw);
    const item = box || ANY_ITEM.exec(raw);
    const indent = indentOf(item ? item[1] : (/^\s*/.exec(raw) || [""])[0]);
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    if (!item) {
      if (indent === 0) stack.length = 0;
      continue;
    }
    if (box) {
      const parent = stack.length ? stack[stack.length - 1].line : null;
      out.push({ line: i + 1, indent, done: box[2] !== " ", text: box[3].trim().slice(0, 300), parentLine: parent > 0 ? parent : null });
      stack.push({ indent, line: i + 1 });
    } else stack.push({ indent, line: -1 });
  }
  return out;
}

function registerTodo({ ipcMain, getFiles }) {
  const user = { folders: [] }; // the person, not an AI connection: no folder limits
  const need = () => {
    const files = getFiles();
    if (!files) throw new Error("Kula is still starting. Try again in a moment.");
    return files;
  };

  /** Same choice the Add box makes: the root named Organized, else the first. */
  async function vaultRoot(files) {
    const roots = await files.listRoots(user);
    if (!roots.length) throw new Error("Pin your vault folder on Home first.");
    return roots.find((r) => /^organized$/i.test(path.basename(r))) || roots[0];
  }
  const listsPath = (root) => path.join(root, "Todo", "_lists.md");
  const starsPath = (root) => path.join(root, "Todo", "_stars.md");

  const fail = (e) => {
    const msg = String(e?.message || e);
    return { ok: false, error: /stale|changed since|mtime/i.test(msg) ? "That note changed somewhere else. Reopen the list." : /more than once|ambiguous|appears \d+ times/i.test(msg) ? "The same to-do appears twice in that note. Change it in the note." : /no_match|not found|isn't in the note/i.test(msg) ? "That note changed. Reopen the list." : msg };
  };

  ipcMain.handle("todo-scan", async () => {
    try {
      // Same shape as MCP get_open_todos: top-level open lines with steps nested (not listed twice).
      // The folder walk stops at 500, and big folders (Projects, Medical School) used up the cap before
      // Todo/ was reached, so to-dos made from the Inbox never showed. Read the Todo/ folder first.
      const files = need();
      let first = [];
      try {
        const root = await vaultRoot(files);
        first = (await files.getOpenTodos(user, { folder: path.join(root, "Todo"), limit: 500 })).todos || [];
      } catch {
        /* no Todo folder yet: the full scan below still runs */
      }
      const r = await files.getOpenTodos(user, { limit: 500 });
      const seen = new Set(first.map((t) => `${t.path}:${t.line}`));
      const rest = (r.todos || []).filter((t) => !seen.has(`${t.path}:${t.line}`));
      const todos = [...first, ...rest].slice(0, 500);
      return { ok: true, truncated: Boolean(r.truncated) || first.length + rest.length > 500, todos };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  ipcMain.handle("todo-edit", async (_e, { path: p, find, replace } = {}) => {
    try {
      if (typeof p !== "string" || !/\.md$/i.test(p) || !path.isAbsolute(p)) throw new Error("That isn't a note.");
      if (typeof find !== "string" || typeof replace !== "string" || !ANY.test(find) || !ANY.test(replace)) throw new Error("That isn't a to-do.");
      if (find.length > 800 || replace.length > 800 || find.includes("\n") || replace.includes("\n")) throw new Error("That to-do is too long to change here.");
      const r = await need().mdEdit(p, find, replace, user, { actor: ACTOR, reason: "todo: tick or re-date" });
      if (r?.pendingApproval) return { ok: true, pendingApproval: true };
      return { ok: true, changed: Boolean(r?.changed), batchId: r?.batchId || "" };
    } catch (e) {
      return fail(e);
    }
  });

  ipcMain.handle("todo-lists-load", async () => {
    try {
      const files = need();
      const root = await vaultRoot(files);
      const p = listsPath(root);
      try {
        const note = await files.mdRead(p, user);
        return { ok: true, exists: true, path: p, root, text: note.text, mtimeMs: note.mtimeMs };
      } catch (e) {
        if (e?.code === "not_found" || /not found|ENOENT|no such/i.test(String(e?.message))) return { ok: true, exists: false, path: p, root, text: "", mtimeMs: 0 };
        throw e;
      }
    } catch (e) {
      return fail(e);
    }
  });

  /**
   * Save the lists note. `retag` ({ from, to }) also rewrites `[list:: from]` to `[list:: to]` (or removes it) on every
   * open to-do, in the same batch, so one Undo puts everything back. More than 79 lines are done in more batches.
   */
  ipcMain.handle("todo-lists-save", async (_e, { text, expectMtime = null, retag = null } = {}) => {
    try {
      if (typeof text !== "string" || !/^---\r?\n[\s\S]*type:\s*todo-lists/.test(text)) throw new Error("That isn't a lists note.");
      const files = need();
      const root = await vaultRoot(files);
      const p = listsPath(root);
      const edits = [{ op: "write", path: p, content: text, expectMtime: expectMtime || null }];
      let moved = 0;
      if (retag && typeof retag.from === "string" && retag.from) {
        const to = String(retag.to || "");
        if (/[\]\n]/.test(to) || /[\]\n]/.test(retag.from)) throw new Error("That list code isn't valid.");
        const scan = await files.getOpenTodos(user, { limit: 500 });
        const seen = new Set();
        const re = new RegExp(`\\[list::\\s*${retag.from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\]`);
        for (const t of scan.todos) {
          if (!re.test(t.text)) continue;
          const next = t.text.replace(/\s*\[list::[^\]]*\]/g, "") + (to ? ` [list:: ${to}]` : "");
          const k = `${t.path}\n${t.text}`;
          if (seen.has(k)) continue; // the same line twice in a note is replaced in one go (all: true)
          seen.add(k);
          edits.push({ op: "edit", path: t.path, find: `[ ] ${t.text}`, replace: `[ ] ${next}`, all: true });
          moved += 1;
        }
      }
      const reason = retag ? "todo: delete list and move open items" : "todo: save lists";
      const first = await files.mdBatch(edits.slice(0, BATCH + 1), user, { actor: ACTOR, tool: "todo_lists", reason });
      if (first?.pendingApproval) return { ok: true, pendingApproval: true };
      const batches = [first?.batchId].filter(Boolean);
      for (let i = BATCH + 1; i < edits.length; i += BATCH) {
        const more = await files.mdBatch(edits.slice(i, i + BATCH), user, { actor: ACTOR, tool: "todo_lists", reason });
        if (more?.batchId) batches.push(more.batchId);
      }
      return { ok: true, batchIds: batches, moved };
    } catch (e) {
      return fail(e);
    }
  });

  ipcMain.handle("todo-stars-load", async () => {
    try {
      const files = need();
      const root = await vaultRoot(files);
      const p = starsPath(root);
      try {
        const note = await files.mdRead(p, user);
        return { ok: true, exists: true, path: p, root, text: note.text, mtimeMs: note.mtimeMs };
      } catch (e) {
        if (e?.code === "not_found" || /not found|ENOENT|no such/i.test(String(e?.message))) {
          return { ok: true, exists: false, path: p, root, text: "", mtimeMs: 0 };
        }
        throw e;
      }
    } catch (e) {
      return fail(e);
    }
  });

  ipcMain.handle("todo-stars-save", async (_e, { text, expectMtime = null } = {}) => {
    try {
      if (typeof text !== "string" || !/^---\r?\n[\s\S]*type:\s*todo-stars/.test(text)) {
        throw new Error("That isn't a stars note.");
      }
      const files = need();
      const root = await vaultRoot(files);
      const p = starsPath(root);
      const r = await files.mdBatch(
        [{ op: "write", path: p, content: text, expectMtime: expectMtime || null }],
        user,
        { actor: ACTOR, tool: "todo_stars", reason: "todo: save stars" },
      );
      if (r?.pendingApproval) return { ok: true, pendingApproval: true };
      return { ok: true, batchId: r?.batchId || "" };
    } catch (e) {
      return fail(e);
    }
  });

  ipcMain.handle("todo-add", async (_e, { line } = {}) => {
    try {
      if (typeof line !== "string" || !/^- \[ \] \S/.test(line) || line.includes("\n") || line.length > 800) throw new Error("That isn't a to-do.");
      const files = need();
      const root = await vaultRoot(files);
      const p = path.join(root, "Todo", "To-do.md");
      const r = await files.updateNote(
        p,
        (doc) => {
          const body = String(doc || "");
          if (!body.trim()) return `---\ntype: todo\n---\n\n# To-do\n\n${line}\n`;
          return `${body.replace(/\s+$/, "")}\n${line}\n`;
        },
        { create: true, actor: ACTOR, tool: "todo_add", reason: "todo: add line", conn: user },
      );
      if (r?.pendingApproval) return { ok: true, pendingApproval: true };
      return { ok: true, path: p, batchId: r?.batchId || "" };
    } catch (e) {
      return fail(e);
    }
  });
}

module.exports = { registerTodo, structureOf, OPEN };
