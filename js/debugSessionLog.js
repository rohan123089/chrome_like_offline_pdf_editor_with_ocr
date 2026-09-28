/**
 * Debug-mode logger: Electron file append + HTTP ingest (best-effort).
 * Session 0c8a90 — do not use for production telemetry.
 */

const ENDPOINT = "http://127.0.0.1:7255/ingest/cb5df9dc-520d-49d3-b4b2-7cea485e1a40";
const SESSION = "0c8a90";

/**
 * @param {{ hypothesisId: string, location: string, message: string, data?: object, runId?: string }} payload
 */
export function agentLog(payload) {
  const body = {
    sessionId: SESSION,
    runId: payload.runId || "pre-fix",
    hypothesisId: payload.hypothesisId,
    location: payload.location,
    message: payload.message,
    data: payload.data || {},
    timestamp: Date.now(),
  };
  try {
    if (typeof window !== "undefined") {
      window.__agentDebugLogs = window.__agentDebugLogs || [];
      window.__agentDebugLogs.push(body);
      if (window.__agentDebugLogs.length > 200) window.__agentDebugLogs.shift();
    }
  } catch {
    /* ignore */
  }
  try {
    if (typeof window !== "undefined" && window.electronAPI?.agentDebugLog) {
      window.electronAPI.agentDebugLog(body);
    }
  } catch {
    /* ignore */
  }
  try {
    fetch(ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Debug-Session-Id": SESSION,
      },
      body: JSON.stringify(body),
    }).catch(() => {});
  } catch {
    /* ignore */
  }
}

/**
 * Snapshot of horizontal centering metrics for the viewer / first page shell.
 * @param {HTMLElement|null|undefined} viewer
 * @param {HTMLElement|null|undefined} pagesEl
 */
export function measureViewerCenter(viewer, pagesEl) {
  if (!viewer) {
    return { hasViewer: false };
  }
  const shell = pagesEl?.querySelector?.(".pageShell") || null;
  const vRect = viewer.getBoundingClientRect?.();
  const pRect = pagesEl?.getBoundingClientRect?.();
  const sRect = shell?.getBoundingClientRect?.();
  const scrollWidth = viewer.scrollWidth;
  const clientWidth = viewer.clientWidth;
  const scrollLeft = viewer.scrollLeft;
  const idealLeft =
    Number.isFinite(scrollWidth) && Number.isFinite(clientWidth) && scrollWidth > clientWidth
      ? (scrollWidth - clientWidth) / 2
      : 0;
  let padL = 0;
  let padR = 0;
  let alignItems = null;
  let pagesMarginLeft = null;
  let zoomLive = null;
  let pagesTransform = null;
  try {
    const vcs = getComputedStyle(viewer);
    padL = parseFloat(vcs.paddingLeft) || 0;
    padR = parseFloat(vcs.paddingRight) || 0;
  } catch {
    /* ignore */
  }
  try {
    if (pagesEl) {
      const pcs = getComputedStyle(pagesEl);
      alignItems = pcs.alignItems || null;
      pagesMarginLeft = pcs.marginLeft || null;
      zoomLive = pagesEl.classList.contains("zoom-live");
      pagesTransform = pagesEl.style.transform || pcs.transform || null;
    }
  } catch {
    /* ignore */
  }

  let shellOffsetX = null;
  let leftGap = null;
  let rightGap = null;
  let gapDelta = null;
  let contentWidth = null;
  let windowOffsetX = null;
  if (vRect && sRect) {
    const viewerMid = (vRect.left + vRect.right) / 2;
    const shellMid = (sRect.left + sRect.right) / 2;
    shellOffsetX = shellMid - viewerMid;
    contentWidth = Math.max(0, clientWidth - padL - padR);
    const contentLeft = vRect.left + padL;
    const contentRight = vRect.left + padL + contentWidth;
    leftGap = sRect.left - contentLeft;
    rightGap = contentRight - sRect.right;
    gapDelta = leftGap - rightGap;
    const winW = typeof window !== "undefined" ? window.innerWidth || 0 : 0;
    if (winW > 0) windowOffsetX = shellMid - winW / 2;
  }

  const sidebar = typeof document !== "undefined" ? document.getElementById("sidebar") : null;
  const workspace = typeof document !== "undefined" ? document.getElementById("workspace") : null;
  let sidebarW = null;
  let workspaceCols = null;
  try {
    if (sidebar) sidebarW = sidebar.getBoundingClientRect().width;
    if (workspace) workspaceCols = getComputedStyle(workspace).gridTemplateColumns;
  } catch {
    /* ignore */
  }

  return {
    hasViewer: true,
    hasShell: Boolean(shell),
    scrollWidth,
    clientWidth,
    scrollLeft,
    idealLeft,
    overflow: scrollWidth - clientWidth,
    pagesOffsetWidth: pagesEl?.offsetWidth ?? null,
    pagesScrollWidth: pagesEl?.scrollWidth ?? null,
    shellWidth: shell?.offsetWidth ?? null,
    shellOffsetX,
    leftGap,
    rightGap,
    gapDelta,
    windowOffsetX,
    contentWidth,
    viewerPadL: padL,
    viewerPadR: padR,
    alignItems,
    pagesMarginLeft,
    zoomLive,
    pagesTransform,
    sidebarCollapsed:
      typeof document !== "undefined"
        ? document.body.classList.contains("sidebar-collapsed")
        : null,
    sidebarW,
    workspaceCols,
    winW: typeof window !== "undefined" ? window.innerWidth || null : null,
    vRect: vRect
      ? { left: vRect.left, right: vRect.right, width: vRect.width }
      : null,
    pRect: pRect
      ? { left: pRect.left, right: pRect.right, width: pRect.width }
      : null,
    sRect: sRect
      ? { left: sRect.left, right: sRect.right, width: sRect.width }
      : null,
  };
}
