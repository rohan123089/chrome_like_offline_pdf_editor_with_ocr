/** Pure view-model for the Nook panel: one status line and one state per item. No DOM. */

const RECENT_MS = 10 * 60 * 1000;

const clock = (at) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** @returns {{ tone: "ok"|"warn"|"error"|"idle", text: string }} */
export function statusLine(log = [], connected = false) {
  const last = log[0];
  if (!last) {
    return {
      tone: "idle",
      text: connected
        ? "Nook connected. Checking what needs copying…"
        : "No plug-in yet. Plug the Nook in and Kula copies new and edited notes by itself.",
    };
  }
  const body = String(last.text || "").replace(/^Nook:\s*/i, "");
  const text = `${connected ? "Nook connected. " : ""}Last plug-in ${clock(last.at)}: ${body.charAt(0).toUpperCase()}${body.slice(1)}`;
  const tone = last.kind === "error" ? "error" : last.kind === "mixed" ? "warn" : "ok";
  return { tone, text };
}

/**
 * One state per item: Up to date, Updated just now, Waiting to send, or Failed (with a reason).
 * @param {{ items?: {title:string,onUsb:boolean|null}[], queue?: {title?:string,sourcePath?:string}[], log?: any[], usbConnected?: boolean, now?: number }} o
 */
export function itemStates({ items = [], queue = [], log = [], usbConnected = false, now = Date.now() } = {}) {
  const latest = log[0];
  const detail = latest?.detail || {};
  const recent = latest && now - Number(latest.at || 0) < RECENT_MS;
  const errs = new Map((detail.errors || []).filter((e) => e.title).map((e) => [e.title, e.message]));
  const justNew = new Set(recent ? detail.newItems || [] : []);
  const justUpdated = new Set(recent ? detail.updatedItems || [] : []);
  const waitingTitles = new Set(queue.map((q) => q.title).filter(Boolean));

  const out = items.map((it) => {
    const t = it.title;
    if (errs.has(t) && recent) return { title: t, state: "failed", label: "Failed", reason: errs.get(t) };
    if (waitingTitles.has(t)) return { title: t, state: "waiting", label: "Waiting to send", reason: "Copies when the Nook is plugged in." };
    if (usbConnected && it.onUsb === false) return { title: t, state: "waiting", label: "Waiting to send", reason: "Not on the Nook yet." };
    if (justNew.has(t)) return { title: t, state: "updated", label: "Sent just now", reason: "" };
    if (justUpdated.has(t)) return { title: t, state: "updated", label: "Updated just now", reason: "" };
    return { title: t, state: "ok", label: "Up to date", reason: "" };
  });
  const have = new Set(items.map((i) => i.title));
  for (const q of queue) {
    if (q.title && !have.has(q.title)) out.push({ title: q.title, state: "waiting", label: "Waiting to send", reason: "Copies when the Nook is plugged in.", queueId: q.id });
  }
  return out;
}
