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
