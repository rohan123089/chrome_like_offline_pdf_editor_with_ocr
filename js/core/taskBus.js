const listeners = new Set();
const tasks = new Map();

function emit(event) {
  for (const listener of listeners) listener(event);
}

export function subscribeTasks(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getTasks() {
  return [...tasks.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function runTask(kind, run) {
  const id = `${kind}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  const ac = typeof AbortController === "function" ? new AbortController() : null;
  const task = {
    id,
    kind,
    status: "running",
    progress: 0,
    message: "Starting...",
    createdAt: Date.now(),
    updatedAt: Date.now(),
    cancel: () => ac?.abort(),
  };
  tasks.set(id, task);
  emit({ type: "created", task: { ...task } });
  const update = (patch) => {
    const next = { ...tasks.get(id), ...patch, updatedAt: Date.now() };
    tasks.set(id, next);
    emit({ type: "updated", task: { ...next } });
  };
  try {
    const result = await run(update, ac?.signal);
    update({ status: "success", progress: 100, message: "Completed" });
    return result;
  } catch (error) {
    update({ status: "error", message: error?.message || "Failed" });
    throw error;
  } finally {
    const done = tasks.get(id);
    if (done) {
      delete done.cancel;
      tasks.set(id, done);
    }
  }
}

/** Abort a running task by id (no-op if missing or already finished). */
export function cancelTask(id) {
  const t = tasks.get(id);
  t?.cancel?.();
}
