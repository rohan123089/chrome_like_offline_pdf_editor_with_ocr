/**
 * Nook connect feedback: turns USB sync results into at most two quiet notices per plug-in
 * ("Nook connected", then one line saying what the first pass did). Pure logic, no Electron.
 */

const MAX_NAMES = 3;

function names(list) {
  const t = (list || []).map((x) => String(x || "").trim()).filter(Boolean);
  if (!t.length) return "";
  if (t.length <= MAX_NAMES) return t.map((x) => `“${x}”`).join(", ");
  return `${t.slice(0, MAX_NAMES).map((x) => `“${x}”`).join(", ")} +${t.length - MAX_NAMES} more`;
}

/**
 * @param {{ newItems?: string[], updatedItems?: string[], errors?: {title?:string,message?:string}[] }} r
 * @returns {{ kind: "sent"|"updated"|"nothing"|"error"|"mixed", text: string, signature: string }}
 */
function describeSync(r = {}) {
  const added = r.newItems || [];
  const updated = r.updatedItems || [];
  const errors = r.errors || [];
  const parts = [];
  if (added.length) {
    parts.push(
      added.length <= MAX_NAMES
        ? `sent ${added.length === 1 ? "a new document" : `${added.length} new documents`} (${names(added)})`
        : `sent ${added.length} new documents (${names(added)})`,
    );
  }
  if (updated.length) {
    parts.push(`updated ${updated.length} existing ${updated.length === 1 ? "item" : "items"} (${names(updated)})`);
  }
  if (errors.length) {
    const first = errors[0];
    const why = first?.message || "copy failed";
    const what = first?.title ? ` on “${first.title}”` : "";
    parts.push(errors.length === 1 ? `error${what}: ${why}` : `${errors.length} errors, first${what}: ${why}`);
  }
  const signature = JSON.stringify([added, updated, errors.map((e) => `${e.title}|${e.message}`)]);
  if (!parts.length) {
    return { kind: "nothing", text: "Nook: nothing to do, everything is already on it.", signature };
  }
  const kind = parts.length > 1 ? "mixed" : errors.length ? "error" : added.length ? "sent" : "updated";
  const body = parts.join("; ");
  return { kind, text: `Nook: ${body.charAt(0).toUpperCase()}${body.slice(1)}.`, signature };
}

/**
 * Tracks connect state across polling ticks. step() returns the events to show this tick.
 * - connect transition → {type:"connected"}
 * - first pass after connecting → always a result (even "nothing")
 * - later passes → a result only if it differs from the last one shown (so no repeats)
 */
function createConnectMonitor({ now = () => Date.now() } = {}) {
  let connected = false;
  let announced = false;
  let lastSignature = "";
  return {
    step({ root, sync } = {}) {
      const events = [];
      if (!root) {
        connected = false;
        announced = false;
        lastSignature = "";
        return events;
      }
      if (!connected) {
        connected = true;
        events.push({ type: "connected", at: now(), text: "Nook connected." });
      }
      if (sync) {
        const d = describeSync(sync);
        const changed = d.signature !== lastSignature;
        const interesting = d.kind !== "nothing";
        if (!announced || (changed && interesting)) {
          events.push({
            type: "result",
            at: now(),
            kind: d.kind,
            text: d.text,
            detail: { newItems: sync.newItems || [], updatedItems: sync.updatedItems || [], errors: sync.errors || [] },
          });
        }
        announced = true;
        lastSignature = d.signature;
      }
      return events;
    },
  };
}

module.exports = { describeSync, createConnectMonitor };
