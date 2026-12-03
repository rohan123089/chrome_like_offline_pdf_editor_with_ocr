/**
 * To-do list host: finds unticked checkboxes across the notes Kula can reach, and ticks / re-dates them
 * through the same journaled note editor Claude uses, so every change shows in History and can be undone.
 */
const path = require("node:path");

const OPEN = /^\[ \] \S/;
const ANY = /^\[[ xX]\] \S/;

function registerTodo({ ipcMain, getFiles }) {
  const user = { folders: [] }; // the person, not an AI connection: no folder limits
  const need = () => {
    const files = getFiles();
    if (!files) throw new Error("Kula is still starting. Try again in a moment.");
    return files;
  };

  ipcMain.handle("todo-scan", async () => {
    try {
      const r = await need().getOpenTodos(user, { limit: 500 });
      return { ok: true, truncated: Boolean(r.truncated), todos: r.todos.map((t) => ({ path: t.path, line: t.line, text: t.text })) };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  ipcMain.handle("todo-edit", async (_e, { path: p, find, replace } = {}) => {
    try {
      if (typeof p !== "string" || !/\.md$/i.test(p) || !path.isAbsolute(p)) throw new Error("That isn't a note.");
      if (typeof find !== "string" || typeof replace !== "string" || !ANY.test(find) || !ANY.test(replace)) throw new Error("That isn't a to-do.");
      if (find.length > 800 || replace.length > 800 || find.includes("\n") || replace.includes("\n")) throw new Error("That to-do is too long to change here.");
      const r = await need().mdEdit(p, find, replace, user, { actor: "you" });
      if (r?.pendingApproval) return { ok: true, pendingApproval: true };
      return { ok: true, changed: Boolean(r?.changed) };
    } catch (e) {
      const msg = String(e?.message || e);
      return { ok: false, error: /more than once|ambiguous|appears \d+ times/i.test(msg) ? "The same to-do appears twice in that note. Change it in the note." : /no_match|not found/i.test(msg) ? "That note changed. Reopen the list." : msg };
    }
  });
}

module.exports = { registerTodo, OPEN };
