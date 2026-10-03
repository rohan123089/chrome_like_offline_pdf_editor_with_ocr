/**
 * Autosave scheduler for the open document: debounced, capped wait, one save in flight,
 * edits made during a save trigger exactly one follow-up save.
 *
 * Status: idle | pending | saving | saved | conflict | error | unlinked | readonly
 */
export function createSaveController({
  save, // async () => ({ ok: true } | { ok: false, status: "conflict"|"unlinked"|"readonly"|"error", message })
  canSave = () => true, // false -> status "unlinked" (no file to write to yet)
  onStatus = () => {},
  debounceMs = 1500,
  maxWaitMs = 5000,
} = {}) {
  let status = "idle";
  let message = "";
  let version = 0;
  let savedVersion = 0;
  let debounceTimer = 0;
  let maxTimer = 0;
  let inFlight = null;
  let blocked = false;
  let lastSavedAt = 0;
  let epoch = 0;

  function setStatus(next, msg = "") {
    if (next === status && msg === message) return;
    status = next;
    message = msg;
    try {
      onStatus({ status, message, lastSavedAt, dirty: version !== savedVersion });
    } catch {
      /* listener errors must not break saving */
    }
  }

  function clearTimers() {
    clearTimeout(debounceTimer);
    clearTimeout(maxTimer);
    debounceTimer = 0;
    maxTimer = 0;
  }

  async function runSave() {
    clearTimers();
    if (inFlight) return inFlight;
    if (version === savedVersion) {
      if (status === "pending") setStatus("saved");
      return { ok: true };
    }
    if (!canSave()) {
      setStatus("unlinked");
      return { ok: false, status: "unlinked" };
    }
    const target = version;
    const myEpoch = epoch;
    setStatus("saving");
    inFlight = (async () => {
      let result;
      try {
        result = await save();
        // Never mark edits saved on a missing answer; the file may not have been written.
        if (!result || typeof result.ok !== "boolean") result = { ok: false, status: "error", message: "Save didn't report a result." };
      } catch (error) {
        result = { ok: false, status: "error", message: error?.message || String(error) };
      }
      inFlight = null;
      if (myEpoch !== epoch) {
        // reset() happened mid-save (another document): this result isn't about the current one.
        if (version !== savedVersion && !debounceTimer) return runSave();
        return result;
      }
      if (result.ok) {
        savedVersion = Math.max(savedVersion, target);
        lastSavedAt = Date.now();
        blocked = false;
        if (version !== savedVersion) {
          setStatus("pending");
          return runSave();
        }
        setStatus("saved");
      } else {
        // Conflicts and read-only files need the user; don't loop retries against them.
        blocked = result.status === "conflict" || result.status === "readonly";
        setStatus(result.status || "error", result.message || "");
      }
      return result;
    })();
    return inFlight;
  }

  return {
    /** Something changed: save soon. */
    schedule() {
      version += 1;
      if (blocked) {
        // Keep the conflict/readonly banner; the edit is still held locally.
        onStatus({ status, message, lastSavedAt, dirty: true });
        return;
      }
      if (!canSave()) {
        setStatus("unlinked");
        return;
      }
      if (!inFlight) setStatus("pending");
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(runSave, debounceMs);
      if (!maxTimer) maxTimer = setTimeout(runSave, maxWaitMs);
    },
    /** Save now (Ctrl+S, close, switching files). Resolves after the newest edits are written. */
    async flush({ force = false } = {}) {
      if (force) blocked = false;
      if (inFlight) await inFlight;
      return runSave();
    },
    /** New document loaded / just saved externally: nothing pending. */
    reset(nextStatus = "idle") {
      clearTimers();
      epoch += 1;
      version = 0;
      savedVersion = 0;
      blocked = false;
      setStatus(nextStatus);
    },
    /** Mark everything up to now as saved (e.g. after a manual Save As). */
    markSaved() {
      clearTimers();
      // An autosave still in flight was aimed at the old target; its result must not override this.
      epoch += 1;
      savedVersion = version;
      lastSavedAt = Date.now();
      blocked = false;
      setStatus("saved");
    },
    unblock() {
      blocked = false;
    },
    get status() {
      return status;
    },
    get message() {
      return message;
    },
    get dirty() {
      return version !== savedVersion;
    },
    get saving() {
      return Boolean(inFlight);
    },
    get lastSavedAt() {
      return lastSavedAt;
    },
  };
}
