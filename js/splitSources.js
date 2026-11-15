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
