/**
 * Right dock (P2): one side column with AI and Study tabs.
 * Wraps the existing #aiPanel / #studyPanel side panes — switching tabs closes one and opens the other
 * without dropping the dock column. Last tab is remembered in localStorage.
 */
const TAB_KEY = "pdfEditor.rightDockTab";
const WIDTH_KEY = "pdfEditor.rightDockWidth";
const DOCK_MIN = 300;

/**
 * @param {{
 *   openAi: (opts?: { tab?: string }) => void | Promise<void>,
 *   closeAi: () => void,
 *   isAiOpen: () => boolean,
 *   openStudy: () => void | Promise<void>,
 *   closeStudy: () => void,
 *   isStudyOpen: () => boolean,
 * }} deps
 */
export function createRightDock(deps) {
  let tab = loadTab();
  let switching = false;
  let onTabChange = null;

  function loadTab() {
    try {
      const t = localStorage.getItem(TAB_KEY);
      if (t === "ai" || t === "study") return t;
    } catch {
      /* private mode */
    }
    return "ai";
  }

  function saveTab(next) {
    tab = next;
    try {
      localStorage.setItem(TAB_KEY, next);
    } catch {
      /* private mode */
    }
  }

  function isOpen() {
    return Boolean(deps.isAiOpen?.() || deps.isStudyOpen?.());
  }

  function paintTabs() {
    for (const el of document.querySelectorAll("[data-dock-tab]")) {
      const name = el.getAttribute("data-dock-tab");
      const on = isOpen() && name === tab;
      el.setAttribute("aria-selected", on ? "true" : "false");
      el.classList.toggle("on", on);
    }
    document.body.classList.toggle("dock-open", isOpen());
    document.body.dataset.dockTab = isOpen() ? tab : "";
  }

  async function open(next = tab, opts = {}) {
    const want = next === "study" ? "study" : "ai";
    if (isOpen() && tab === want && !opts.force) {
      paintTabs();
      return want;
    }
    switching = true;
    try {
      if (want === "study") {
        const wasAi = deps.isAiOpen?.();
        if (wasAi) deps.closeAi?.();
        await deps.openStudy?.();
        if (!deps.isStudyOpen?.()) {
          // Study refused (e.g. no PDF) — keep the dock on AI.
          if (wasAi || !deps.isAiOpen?.()) await deps.openAi?.(opts.ai || {});
          saveTab("ai");
          onTabChange?.("ai");
          return "ai";
        }
      } else {
        if (deps.isStudyOpen?.()) deps.closeStudy?.();
        await deps.openAi?.(opts.ai || {});
      }
      saveTab(want);
      onTabChange?.(want);
    } finally {
      switching = false;
      paintTabs();
    }
    return want;
  }

  function close() {
    switching = true;
    try {
      if (deps.isAiOpen?.()) deps.closeAi?.();
      if (deps.isStudyOpen?.()) deps.closeStudy?.();
    } finally {
      switching = false;
      paintTabs();
    }
  }

  async function switchTo(next) {
    if (!isOpen()) return open(next);
    return open(next);
  }

  function ensureChrome(panel, { closeId } = {}) {
    if (!panel || panel.querySelector(".dockTabs")) return;
    const tabs = document.createElement("div");
    tabs.className = "dockTabs";
    tabs.setAttribute("role", "tablist");
    tabs.setAttribute("aria-label", "AI dock");
    for (const [id, label] of [
      ["ai", "AI"],
      ["study", "Study"],
    ]) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "dockTab";
      btn.setAttribute("role", "tab");
      btn.setAttribute("data-dock-tab", id);
      btn.textContent = label;
      btn.addEventListener("click", () => void switchTo(id));
      tabs.append(btn);
    }
    const head = panel.querySelector("header") || panel.firstElementChild;
    if (head && head.tagName === "HEADER") head.prepend(tabs);
    else panel.prepend(tabs);
    void closeId;
  }

  function install() {
    ensureChrome(document.getElementById("aiPanel"));
    ensureChrome(document.getElementById("studyPanel"));
    paintTabs();
    // Keep body.dock-open in sync when either panel toggles itself.
    if (typeof MutationObserver === "function") {
      const obs = new MutationObserver(() => {
        if (switching) return;
        if (deps.isAiOpen?.()) saveTab("ai");
        else if (deps.isStudyOpen?.()) saveTab("study");
        paintTabs();
      });
      for (const id of ["aiPanel", "studyPanel"]) {
        const el = document.getElementById(id);
        if (el) obs.observe(el, { attributes: true, attributeFilter: ["hidden"] });
      }
    }
    return api;
  }

  const api = {
    open,
    close,
    switchTo,
    isOpen,
    tab: () => tab,
    install,
    onTabChange: (fn) => {
      onTabChange = typeof fn === "function" ? fn : null;
    },
    WIDTH_KEY,
    DOCK_MIN,
  };
  return api;
}
