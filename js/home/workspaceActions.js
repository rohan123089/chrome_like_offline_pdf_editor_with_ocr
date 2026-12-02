/**
 * Home helpers for local share workspaces (W1): create, pin, add copies.
 * Cloud invite/download is W2.
 */

import { loadBundleDepth, loadBundleWithFiles, BUNDLE_DEPTHS, depthHint } from "./bundleActions.js";
import { el } from "./homeView.js";

const api = () => (typeof window !== "undefined" ? window.electronAPI : null);

export function canUseWorkspaces() {
  return Boolean(api()?.workspaceCreate && api()?.workspaceList);
}

export async function listRegisteredWorkspaces() {
  if (!canUseWorkspaces()) return [];
  return (await api().workspaceList()) || [];
}

/**
 * @param {string} name
 * @param {{ pinnedRoots?: string[] }} [opts]
 */
export async function createWorkspace(name, { pinnedRoots = [] } = {}) {
  if (!canUseWorkspaces()) throw new Error("Workspaces need the desktop app.");
  return api().workspaceCreate({ name, pinnedRoots });
}

export async function addFileToWorkspace(workspaceId, sourcePath, destRel) {
  return api().workspaceAddFile({ workspaceId, sourcePath, destRel });
}

export async function addNoteWithLinksToWorkspace(workspaceId, notePath, { depth, includeFiles } = {}) {
  return api().workspaceAddWithLinks({
    workspaceId,
    notePath,
    depth: depth ?? loadBundleDepth(),
    includeFiles: includeFiles ?? loadBundleWithFiles(),
  });
}

export async function applyWorkspaceMoves(workspaceId, moves) {
  if (!workspaceId || !moves?.length || !api()?.workspaceApplyMoves) return null;
  return api().workspaceApplyMoves({ workspaceId, moves });
}

export async function removeWorkspacePaths(workspaceId, paths) {
  if (!workspaceId || !paths?.length || !api()?.workspaceRemovePaths) return null;
  return api().workspaceRemovePaths({ workspaceId, paths });
}

export async function adoptWorkspaceFiles(workspaceId, entries) {
  if (!workspaceId || !entries?.length || !api()?.workspaceAdoptFiles) return null;
  return api().workspaceAdoptFiles({ workspaceId, entries });
}

/**
 * Small depth picker for "Add with linked files…" (same depths as export bundle).
 * Resolves { depth, includeFiles } or null if cancelled.
 */
export function pickLinkedDepth({ noteName = "note" } = {}) {
  return new Promise((resolve) => {
    let depth = loadBundleDepth();
    let withFiles = loadBundleWithFiles();
    const hint = el("div", { class: "qmHeadSub", text: depthHint(depth, withFiles) });
    const depthSelect = el(
      "select",
      {
        class: "homeQOInput",
        "aria-label": "How many linked notes to include",
        onchange: () => {
          depth = Number(depthSelect.value);
          hint.textContent = depthHint(depth, withFiles);
        },
      },
      ...BUNDLE_DEPTHS.map((d) => el("option", { value: String(d), selected: d === depth ? "selected" : null, text: d === 0 ? "Just this note" : `${d} link${d === 1 ? "" : "s"} deep` })),
    );
    const filesCheck = el("input", {
      type: "checkbox",
      checked: withFiles ? "checked" : null,
      onchange: () => {
        withFiles = filesCheck.checked;
        hint.textContent = depthHint(depth, withFiles);
      },
    });
    const close = (value) => {
      overlay.remove();
      resolve(value);
    };
    const panel = el(
      "div",
      { class: "homeQOPanel qmPanel bxPanel", role: "dialog", "aria-modal": "true", "aria-label": "Add with linked files" },
      el("div", { class: "qmHeadText" }, el("div", { class: "qmHeadTitle", text: "Add with linked files" }), el("div", { class: "qmHeadSub", text: noteName })),
      hint,
      el("div", { class: "panelRow" }, el("label", { text: "Depth " }, depthSelect)),
      el("div", { class: "panelRow" }, el("label", {}, filesCheck, el("span", { text: " Include PDFs, images and other linked files" }))),
      el(
        "div",
        { class: "homeMoveFoot" },
        el("button", { type: "button", class: "homeMoveCancel", text: "Cancel", onclick: () => close(null) }),
        el("button", {
          type: "button",
          class: "homeMoveGo",
          text: "Add to workspace",
          onclick: () => close({ depth, includeFiles: withFiles }),
        }),
      ),
    );
    const overlay = el("div", { class: "homeQO", onclick: (e) => e.target === overlay && close(null) }, panel);
    document.body.append(overlay);
    panel.querySelector(".homeMoveGo")?.focus();
  });
}
