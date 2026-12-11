/**
 * Which open tabs can sit in the split pane, and whether a loaded source is a note.
 * Kept out of splitView.js so Node tests don't have to load the viewer.
 */

/** Tabs the split picker can show: skip the note already on screen (it is the left side). */
export function listSplitCandidateTabs(tabs) {
  return (tabs || []).filter(
    (t) => t && !(t.kind === "note" && t.active) && (t.kind !== "note" || t.sourcePath || t.handle),
  );
}

export function isNoteSplitSource(src) {
  return Boolean(src && (src.kind === "note" || src.note));
}

/** Sync is only safe while both PDF layouts describe the same number of pages. */
export function shouldPauseSplitSync(mainPages, splitPages) {
  const main = Number(mainPages) || 0;
  const split = Number(splitPages) || 0;
  return main < 1 || split < 1 || main !== split;
}

/** Whether a changed tab is the PDF currently rendered in the open split pane. */
export function splitSourceNeedsReload({ paneOpen, kind, sourceId, changedSourceId } = {}) {
  return Boolean(paneOpen && kind === "pdf" && sourceId && changedSourceId && sourceId === changedSourceId);
}

/**
 * Plan how dropping/opening an incoming document affects the workspace.
 *
 * Invariant: whenever the resulting split pair has one PDF and one note, the PDF always
 * becomes `mainDoc` (hosted in the interactive `#viewer` with `#editBar` and full highlighting)
 * and the note always becomes `splitDoc` (hosted in `#splitNoteHost` with full editing + ink).
 * `flipped` controls visual left/right placement (`true` = split pane on the left, main on the right).
 */
export function planSplitDrop({ leftDoc = null, rightDoc = null, isSplit = false, incomingDoc, zone = "right" } = {}) {
  if (!incomingDoc) return { mode: "single", mainDoc: leftDoc || rightDoc || null, splitDoc: null, flipped: false };
  const targetZone = zone === "left" || zone === "center" ? zone : "right";

  if (targetZone === "center" || (!leftDoc && !rightDoc)) {
    return { mode: "single", mainDoc: incomingDoc, splitDoc: null, flipped: false };
  }

  let visualLeft;
  let visualRight;
  if (isSplit && leftDoc && rightDoc) {
    if (targetZone === "left") {
      visualLeft = incomingDoc;
      visualRight = rightDoc;
    } else {
      visualLeft = leftDoc;
      visualRight = incomingDoc;
    }
  } else {
    const current = leftDoc || rightDoc;
    if (targetZone === "left") {
      visualLeft = incomingDoc;
      visualRight = current;
    } else {
      visualLeft = current;
      visualRight = incomingDoc;
    }
  }

  if (visualLeft.kind === "note" && visualRight.kind === "pdf") {
    return { mode: "split", mainDoc: visualRight, splitDoc: visualLeft, flipped: true };
  }
  if (visualLeft.kind === "pdf" && visualRight.kind === "note") {
    return { mode: "split", mainDoc: visualLeft, splitDoc: visualRight, flipped: false };
  }

  return { mode: "split", mainDoc: visualLeft, splitDoc: visualRight, flipped: false };
}
