/** Pure visibility state for a split pane that can contain either a PDF or a note. */
export function splitOpenState(splitPane, splitNoteHost) {
  const paneOpen = Boolean(splitPane && !splitPane.hidden);
  return {
    paneOpen,
    noteOpen: Boolean(paneOpen && splitNoteHost && !splitNoteHost.hidden),
  };
}
