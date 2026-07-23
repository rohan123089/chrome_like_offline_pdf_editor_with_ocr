import { state, snapshotHistory } from "./state.js";
import { clampAnnotation } from "./validation.js";

export function executeCommand(command, opts = {}) {
  const { render, pageInfoByPage, onInvalid } = opts;
  snapshotHistory();

  if (command.type === "add") {
    const cleaned = clampAnnotation(command.annotation, pageInfoByPage?.(command.annotation.page));
    if (!cleaned) return onInvalid?.("Invalid annotation.");
    state.annotations.push(cleaned);
  } else if (command.type === "replaceAll") {
    state.annotations = [];
    for (const ann of command.annotations) {
      const cleaned = clampAnnotation(ann, pageInfoByPage?.(ann.page));
      if (cleaned) state.annotations.push(cleaned);
    }
  } else if (command.type === "removeById") {
    state.annotations = state.annotations.filter((a) => a.id !== command.id);
    if (state.selectedId === command.id) state.selectedId = null;
  } else if (command.type === "updateById") {
    const index = state.annotations.findIndex((a) => a.id === command.id);
    if (index < 0) return onInvalid?.("Annotation not found.");
    const merged = { ...state.annotations[index], ...command.patch };
    const cleaned = clampAnnotation(merged, pageInfoByPage?.(merged.page));
    if (!cleaned) return onInvalid?.("Invalid annotation update.");
    state.annotations[index] = cleaned;
  } else {
    return onInvalid?.("Unknown command.");
  }

  render?.();
  return true;
}
