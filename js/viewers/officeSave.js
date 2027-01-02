/**
 * Saving for the Word and Excel editors: by itself shortly after you stop typing, one save at a time, and never over
 * a version of the file Kula hasn't seen (that goes to a copy next to it instead).
 *
 * @param {{ path: string, info: {mtimeMs:number, readOnly:boolean}, getBytes: () => Promise<Uint8Array>|Uint8Array,
 *   onState: (s: {state: "saved"|"editing"|"saving"|"error"|"copy", path: string, message?: string}) => void, wait?: number, api?: any }} o
 */
export function createOfficeSaver({ path, info, getBytes, onState, wait = 2000, api = window.electronAPI }) {
  let timer = 0, edits = 0, saved = 0, running = null, mtime = info.mtimeMs, stopped = false;
  let kept = false; // the first save of a sitting goes in Kula's history with the version before it
  let unrecorded = false;

  async function run({ last = false } = {}) {
    clearTimeout(timer);
    if (running) await running.catch(() => {});
    if (edits === saved && !(last && unrecorded)) return true;
    const mine = edits;
    running = (async () => {
      onState({ state: "saving", path });
      const buffer = await getBytes();
      const history = !kept || last;
      const r = await api.saveOfficeBinary({ sourcePath: path, buffer, replace: true, expectMtime: mtime, history });
      kept = true; unrecorded = !history;
      saved = mine; mtime = r.mtimeMs;
      const copied = r.copied;
      path = r.path;
      onState({ state: copied ? "copy" : edits === saved ? "saved" : "editing", path });
    })();
    try { await running; return true; } catch (error) {
      onState({ state: "error", path, message: error?.message?.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") || String(error) });
      return false;
    } finally { running = null; if (!stopped && edits !== saved) later(edits === mine ? 15000 : wait); }
  }
  const later = (ms) => { clearTimeout(timer); timer = setTimeout(() => void run(), ms); };
  return {
    changed() { edits += 1; onState({ state: "editing", path }); later(wait); },
    flush: () => run(),
    /** Last save when the editor closes. False: it couldn't be saved, keep the editor open. */
    async finish() { if (stopped) return true; const ok = await run({ last: true }); if (ok) { stopped = true; clearTimeout(timer); } return ok; },
    discard() { stopped = true; clearTimeout(timer); saved = edits; },
    /** Has the file on disk moved on without us? "mine": and you have edited it in this sitting. */
    async newer() {
      if (running || stopped || edits !== saved) return "";
      const now = await api.officeInfo(path).catch(() => null);
      if (!now || running || stopped || edits !== saved || Math.abs(now.mtimeMs - mtime) <= 1) return "";
      return kept ? "mine" : "newer";
    },
    /** Put your version in a file of its own next to the changed one. */
    keepBoth() { edits += 1; return run(); },
    get dirty() { return edits !== saved; },
    get path() { return path; },
  };
}

/** The strip above the page: what's happening with saving, plus any buttons. */
export function officeBar() {
  if (!document.getElementById("officeCss")) {
    const style = document.createElement("style");
    style.id = "officeCss";
    style.textContent = `
.officeEdit{display:flex;flex-direction:column;position:absolute;inset:0;min-height:0;background:var(--bg);color:var(--ink)}
.officeBar{display:flex;align-items:center;gap:10px;flex:0 0 auto;padding:6px 14px;font-size:.84rem;color:var(--muted);border-bottom:1px solid var(--line);flex-wrap:wrap}
.officeBar .officeDot{width:8px;height:8px;border-radius:50%;background:color-mix(in srgb,var(--ink) 22%,transparent);transition:background .25s ease}
.officeBar[data-state=editing] .officeDot,.officeBar[data-state=saving] .officeDot{background:var(--accent)}
.officeBar[data-state=error]{color:var(--ink);background:color-mix(in srgb,#b3261e 13%,var(--bg))}
.officeBar[data-state=hold]{color:var(--ink);background:color-mix(in srgb,var(--accent) 14%,var(--bg))}
.officeBar[data-state=error] .officeDot{background:#b3261e}
.officeBar span:nth-child(2){flex:1;min-width:180px}
.officeBar button{border:1px solid var(--line);border-radius:999px;background:transparent;color:var(--ink);font:inherit;padding:4px 12px;cursor:pointer}
.officeBar button[aria-pressed=true]{background:color-mix(in srgb,var(--accent) 18%,transparent);border-color:transparent}
.officeBar button:hover{background:color-mix(in srgb,var(--ink) 7%,transparent)}
.officePage{flex:1;min-height:0;position:relative;overflow:hidden}
.officeEdit{--k-bg:var(--bg);--k-surface:var(--surface);--k-ink:var(--ink);--k-muted:var(--muted);--k-line:var(--line);--k-accent:var(--accent);--k-on:var(--accent-ink)}
.officePage .docx-editor{--doc-surface:var(--k-bg);--doc-bg:color-mix(in srgb,var(--k-ink) 5%,var(--k-bg));--doc-bg-subtle:color-mix(in srgb,var(--k-ink) 6%,var(--k-bg));--doc-bg-input:var(--k-surface);--doc-bg-hover:color-mix(in srgb,var(--k-ink) 8%,var(--k-bg));--doc-text:var(--k-ink);--doc-text-muted:var(--k-muted);--doc-border:var(--k-line);--doc-border-light:var(--k-line);--doc-primary:var(--k-accent);--doc-primary-hover:var(--k-accent);--doc-primary-light:color-mix(in srgb,var(--k-accent) 16%,var(--k-bg));--doc-on-primary:var(--k-on);--doc-toggle-active-bg:color-mix(in srgb,var(--k-accent) 22%,var(--k-bg));--doc-toggle-active-fg:var(--k-ink)}
.officePage .docx-editor-shell__title,.officePage .docx-editor-shell__title-input{display:none}
.officePage .docx-toolbar{background:color-mix(in srgb,var(--k-ink) 5%,var(--k-bg))}
.officePage input[type=number],.officePage input[type=text],.officePage input:not([type]){box-shadow:none}
.officePage .ic-widget input{padding:0;border-radius:4px;background:transparent;min-height:0}
body.office-editing #sidebarToggle{display:none!important}
/* One title row and one tool row above the page. */
.fileViewerBar .officeBar{flex:1;min-width:0;padding:0;border:0;flex-wrap:nowrap}
.fileViewerBar .officeBar span:nth-child(2){min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fileViewerBar .officeBar:is([data-state=hold],[data-state=error]){border-radius:9px;padding:4px 10px}
.fileViewerBar .officeBar:is([data-state=hold],[data-state=error]) span:nth-child(2){white-space:normal;line-height:1.3}
.fileViewerBar .officeBar button{white-space:nowrap;padding:3px 11px}
.fileViewerBar:has(.officeBar){padding:3px 10px;min-height:36px;box-sizing:border-box}
.fileViewerBar:has(.officeBar) .fileViewerTitle{flex:0 1 auto;max-width:42%}
.fileViewerBar:has(.officeBar) #fileViewerOpenOsBtn{padding:3px 11px;min-height:0;font-size:.84rem}
.fileViewerBar:has(.officeBar) #fileViewerCloseBtn{width:28px;height:28px;min-width:0;min-height:0}
body.office-editing #workspace#workspace{padding:0;gap:0}
body.office-editing #viewer#viewer{padding:0;margin:0;border-radius:0;overflow:hidden}
body.office-editing #fileViewer{border-radius:0;box-shadow:none}
.officePage .docx-editor>div:has(>div .docx-menubar){flex-direction:row!important;align-items:center;box-shadow:none!important}
.officePage .docx-editor>div>div:has(.docx-menubar){flex:0 0 auto;padding:0 0 0 6px!important}
.officePage .docx-editor>div>div:has(.docx-menubar)>div>span{display:none}
.officePage .docx-editor>div>div:has(>.docx-toolbar){flex:1;min-width:0;padding:3px 8px 3px 4px!important}
.officePage .docx-toolbar{width:100%;box-sizing:border-box;margin:0;padding-top:1px;padding-bottom:1px;min-height:0}
`;
    document.head.append(style);
  }
  const bar = document.createElement("div"), dot = document.createElement("i"), say = document.createElement("span"), extra = document.createElement("span");
  bar.className = "officeBar"; dot.className = "officeDot"; say.setAttribute("role", "status");
  extra.style.cssText = "display:flex;gap:8px";
  const side = Object.assign(document.createElement("button"), { type: "button", hidden: true });
  bar.append(dot, say, extra, side);
  return {
    el: bar,
    /** Sits in the file's own title row, so the document keeps the height. */
    place(wrap) { const title = document.getElementById("fileViewerTitle"); if (title) title.after(bar); else wrap.prepend(bar); },
    /** The button at the end of the strip that shows or hides a panel. */
    side(label, run, on) { side.hidden = false; side.textContent = label; side.onclick = run; side.setAttribute("aria-pressed", String(Boolean(on))); },
    set(state, message, buttons = []) {
      bar.dataset.state = state; say.textContent = message;
      extra.replaceChildren(...buttons.map(([label, run]) => Object.assign(document.createElement("button"), { type: "button", textContent: label, onclick: run })));
    },
  };
}

const nameOf = (p) => String(p).split(/[\\/]/).pop();
/** Everyday wording for the saver's states. */
export function showSaving(bar, s, retry) {
  if (s.state === "saved") bar.set("saved", "Saved");
  else if (s.state === "editing" || s.state === "saving") bar.set(s.state, "Saving…");
  else if (s.state === "copy") bar.set("saved", `The file had changed somewhere else, so your version is now in “${nameOf(s.path)}” next to it.`);
  else bar.set("error", `Not saved yet: ${s.message} Kula keeps trying.`, [["Try now", retry]]);
}

export function officeCss(name) {
  const id = `office-${name}`;
  if (document.getElementById(id)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const link = Object.assign(document.createElement("link"), { id, rel: "stylesheet", href: new URL(`../../libs/${name}.css`, import.meta.url).href });
    link.onload = resolve; link.onerror = () => { link.remove(); reject(new Error("The editor's styles didn't load.")); };
    document.head.append(link);
  });
}
/** A Kula colour as the plain rgb() the spreadsheet's canvas needs. */
export function kulaColor(value) {
  const probe = document.body.appendChild(Object.assign(document.createElement("i"), { hidden: true }));
  const canvas = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
  probe.style.color = value;
  canvas.fillStyle = getComputedStyle(probe).color;
  probe.remove();
  canvas.fillRect(0, 0, 1, 1);
  const [r, g, b] = canvas.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}
export const isDark = () => document.body.classList.contains("dark");
