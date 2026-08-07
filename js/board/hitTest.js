/**
 * Hit-test board client points against column page shells.
 */

/** Board-space coords from a client point (ignores page shells). */
export function boardSpaceFromClient(clientX, clientY, boardEl) {
  if (!boardEl) return null;
  const boardRect = boardEl.getBoundingClientRect();
  return {
    kind: "board",
    x: clientX - boardRect.left + boardEl.scrollLeft,
    y: clientY - boardRect.top + boardEl.scrollTop,
  };
}

/**
 * @param {number} clientX
 * @param {number} clientY
 * @param {HTMLElement} boardEl
 * @returns {{ kind: "page", columnId: string, page: number, x: number, y: number, shell: HTMLElement }
 *   | { kind: "board", x: number, y: number }
 *   | null}
 */
export function hitTestBoardPoint(clientX, clientY, boardEl) {
  if (!boardEl) return null;
  const boardRect = boardEl.getBoundingClientRect();
  const boardX = clientX - boardRect.left + boardEl.scrollLeft;
  const boardY = clientY - boardRect.top + boardEl.scrollTop;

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
        x: clientX - rect.left,
        y: clientY - rect.top,
        shell,
      };
    }
  }

  return { kind: "board", x: boardX, y: boardY };
}

/**
 * Track last pointer for paste placement when no event coords exist.
 */
export function attachPointerTracker(boardEl, onMove) {
  const handler = (event) => {
    if (!boardEl) return;
    const rect = boardEl.getBoundingClientRect();
    onMove({
      clientX: event.clientX,
      clientY: event.clientY,
      x: event.clientX - rect.left + boardEl.scrollLeft,
      y: event.clientY - rect.top + boardEl.scrollTop,
    });
  };
  boardEl.addEventListener("pointermove", handler);
  return () => boardEl.removeEventListener("pointermove", handler);
}
