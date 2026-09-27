/**
 * Hit-test board client points in world space (inverse camera).
 */

import { clientToWorld } from "./boardCamera.js";

function viewportRect(boardEl) {
  return boardEl.getBoundingClientRect();
}

function getCamera(boardEl) {
  return boardEl.__boardCamera || { x: 0, y: 0, scale: 1 };
}

/** Attach live camera ref used by hit tests (set by controller). */
export function setHitTestCamera(boardEl, camera) {
  if (boardEl) boardEl.__boardCamera = camera;
}

/** Board-space (world) coords from a client point. */
export function boardSpaceFromClient(clientX, clientY, boardEl) {
  if (!boardEl) return null;
  const world = clientToWorld(clientX, clientY, getCamera(boardEl), viewportRect(boardEl));
  return { kind: "board", x: world.x, y: world.y };
}

/**
 * @returns {{ kind: "page", columnId, page, x, y, shell } | { kind: "board", x, y } | { kind: "chrome", columnId, x, y } | null}
 */
export function hitTestBoardPoint(clientX, clientY, boardEl) {
  if (!boardEl) return null;
  const camera = getCamera(boardEl);
  const vrect = viewportRect(boardEl);
  const world = clientToWorld(clientX, clientY, camera, vrect);

  // Page shells first (use screen rects — already camera-transformed)
  const shells = boardEl.querySelectorAll(".boardColumn .pageShell");
  for (const shell of shells) {
    const rect = shell.getBoundingClientRect();
    if (
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom
    ) {
      const columnEl = shell.closest(".boardColumn");
      return {
        kind: "page",
        columnId: columnEl?.dataset.columnId || "",
        page: Number(shell.dataset.page) || 1,
        x: ((clientX - rect.left) / Math.max(camera.scale, 0.001)),
        y: ((clientY - rect.top) / Math.max(camera.scale, 0.001)),
        shell,
      };
    }
  }

  // PDF chrome (title bar)
  const chromes = boardEl.querySelectorAll(".boardColumnChrome");
  for (const chrome of chromes) {
    const rect = chrome.getBoundingClientRect();
    if (
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom
    ) {
      const columnEl = chrome.closest(".boardColumn");
      return {
        kind: "chrome",
        columnId: columnEl?.dataset.columnId || "",
        x: world.x,
        y: world.y,
      };
    }
  }

  return { kind: "board", x: world.x, y: world.y };
}

/**
 * Track last pointer for paste placement (stores world + client).
 */
export function attachPointerTracker(boardEl, onMove) {
  const handler = (event) => {
    if (!boardEl) return;
    const world = clientToWorld(event.clientX, event.clientY, getCamera(boardEl), viewportRect(boardEl));
    onMove({
      clientX: event.clientX,
      clientY: event.clientY,
      x: world.x,
      y: world.y,
    });
  };
  boardEl.addEventListener("pointermove", handler);
  return () => boardEl.removeEventListener("pointermove", handler);
}
