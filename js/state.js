export const state = {
  pdfBytes: null,
  pdfName: "",
  pdfFingerprint: "",
  pdfDoc: null,
  pageInfo: [],
  pageTextCache: [],
  annotations: [],
  selectedId: null,
  tool: "select",
  zoom: 1.5,
  rotation: 0,
  twoPage: false,
  history: [],
  redoStack: [],
  savedSignature: localStorage.getItem("chromeLikePdf.signature") || "",
};

export function cloneAnnotations(annotations) {
  return JSON.parse(JSON.stringify(annotations));
}

export function snapshotHistory() {
  state.history.push(cloneAnnotations(state.annotations));
  if (state.history.length > 80) state.history.shift();
  state.redoStack = [];
}

export function undoState() {
  if (!state.history.length) return false;
  state.redoStack.push(cloneAnnotations(state.annotations));
  state.annotations = state.history.pop();
  state.selectedId = null;
  return true;
}

export function redoState() {
  if (!state.redoStack.length) return false;
  state.history.push(cloneAnnotations(state.annotations));
  state.annotations = state.redoStack.pop();
  state.selectedId = null;
  return true;
}

export function resetForNewPdf() {
  state.annotations = [];
  state.selectedId = null;
  state.history = [];
  state.redoStack = [];
  state.pageInfo = [];
  state.pageTextCache = [];
}

export function setTool(tool) {
  state.tool = tool;
}
