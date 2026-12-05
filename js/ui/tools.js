/**
 * Inbox, To-do and Keep are pages inside Home, not windows over it. This file is the one place that knows
 * which tool is showing, so opening one closes the other, the Home rail can mark the active one, and a tool
 * can open another (Keep's To-do button) without stacking layers.
 *   registerTool(name, { open, close })   each tool registers once
 *   openTool(name)                        close the current tool, open this one as a page
 *   toolClosed(name)                      a tool calls this when it has closed itself
 *   placePage(layer) / releasePage(layer) fit a tool's layer over Home's main area (the rail stays visible)
 */
const tools = new Map();
const subs = new Set();
let active = "";

const CSS = `
.isPage{position:fixed!important;inset:auto!important;z-index:900!important;padding:0!important;background:var(--bg)!important;opacity:1!important;transition:none!important}
.isPage[hidden]{display:none!important}
.isPage:not(.kpLayer){display:flex}
.isPage .tdShade{width:100%;max-width:none;max-height:none;height:100%;border:0;border-radius:0;box-shadow:none;transform:none!important;opacity:1}
.isPage .ixCard{width:100%;max-width:none;height:100%;border:0;border-radius:0;box-shadow:none}
`;

function css() {
  if (document.getElementById("toolPageCss")) return;
  const s = document.createElement("style");
  s.id = "toolPageCss";
  s.textContent = CSS;
  document.head.append(s);
}

const emit = () => subs.forEach((fn) => { try { fn(active); } catch { /* a listener must not stop the others */ } });

export function registerTool(name, tool) {
  tools.set(name, tool);
}

export function activeTool() {
  return active;
}

export function onToolChange(fn) {
  subs.add(fn);
  return () => subs.delete(fn);
}

export function openTool(name) {
  const tool = tools.get(name);
  if (!tool) return;
  const prev = active;
  if (prev && prev !== name) tools.get(prev)?.close?.();
  tool.open({ page: true });
}

export function closeActiveTool() {
  if (active) tools.get(active)?.close?.();
}

/** A tool calls this once it is showing. */
export function toolOpened(name) {
  if (active === name) return;
  active = name;
  emit();
}

export function toolClosed(name) {
  if (active !== name) return;
  active = "";
  emit();
}

/** Fit the layer over Home's main area. False when Home isn't showing; the tool then stays a plain overlay. */
export function placePage(layer) {
  const main = document.getElementById("homeMain");
  const r = main?.getBoundingClientRect();
  if (!layer || !r || r.width < 240 || r.height < 200) return false;
  css();
  const fit = () => {
    const b = main.getBoundingClientRect();
    Object.assign(layer.style, { top: `${b.top}px`, left: `${b.left}px`, width: `${b.width}px`, height: `${b.height}px` });
  };
  releasePage(layer);
  layer.classList.add("isPage");
  fit();
  window.addEventListener("resize", fit);
  layer._pageOff = () => window.removeEventListener("resize", fit);
  return true;
}

export function releasePage(layer) {
  if (!layer) return;
  layer._pageOff?.();
  layer._pageOff = null;
  layer.classList.remove("isPage");
  for (const k of ["top", "left", "width", "height"]) layer.style[k] = "";
}
