/**
 * Requests from the AI Access server (main process) to this window. Each module registers the
 * methods it answers; unknown methods are refused right away so main never waits on a timeout.
 */

const handlers = new Map();
let installed = false;

export class McpUserError extends Error {}

function install() {
  if (installed) return;
  const api = typeof window !== "undefined" ? window.electronAPI : null;
  if (!api?.mcpHandle) return;
  installed = true;
  api.mcpHandle(async (method, params) => {
    const fn = handlers.get(method);
    if (!fn) {
      const error = new Error(`This window can't do "${method}".`);
      error.code = "no-handler";
      throw error;
    }
    return fn(params || {});
  });
}

/** @param {string} method @param {(params: any) => any} fn */
export function handleMcp(method, fn) {
  handlers.set(method, fn);
  install();
  return () => {
    if (handlers.get(method) === fn) handlers.delete(method);
  };
}

/** Live notes: views with unsaved edits, so AI writes go through the editor, not around it. */
const liveViews = new Set();

export function registerLiveNoteView(view) {
  liveViews.add(view);
  install();
  return () => liveViews.delete(view);
}

function samePath(a, b) {
  return Boolean(a && b) && String(a).replace(/\//g, "\\").toLowerCase() === String(b).replace(/\//g, "\\").toLowerCase();
}

function viewFor(path) {
  for (const v of liveViews) if (samePath(v.path, path)) return v;
  return null;
}

handleMcp("note.getLive", ({ path }) => {
  const v = viewFor(path);
  return v?.dirty ? v.liveText() : null;
});

handleMcp("note.setLive", async ({ path, text }) => {
  const v = viewFor(path);
  if (!v) throw new McpUserError("The note isn't open any more.");
  return v.applyExternalText(String(text ?? ""));
});
