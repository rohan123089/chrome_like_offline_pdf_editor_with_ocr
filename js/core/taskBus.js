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
  const task = {
    id,
    kind,
    status: "running",
    progress: 0,
    message: "Starting...",
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  tasks.set(id, task);
  emit({ type: "created", task: { ...task } });
  const update = (patch) => {
    const next = { ...tasks.get(id), ...patch, updatedAt: Date.now() };
    tasks.set(id, next);
    emit({ type: "updated", task: { ...next } });
  };
  try {
    const result = await run(update);
    update({ status: "success", progress: 100, message: "Completed" });
    return result;
  } catch (error) {
    update({ status: "error", message: error?.message || "Failed" });
    throw error;
  }
}
