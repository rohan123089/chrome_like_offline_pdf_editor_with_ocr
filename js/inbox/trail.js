/**
 * The routing trail ([[Capture]]): every triage action leaves one entry
 * `{ to, as, ts, by }` in the capture's `routed:` list. Pure helpers only.
 */
import { localCreatedIso } from "../capture/captureFormat.js";

export const STUCK_AFTER_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/** One trail entry. `by` is `human` for a keypress here, `ai-suggested-accepted` for an accepted suggestion. */
export function routedEntry({ to, as, by = "human", now = new Date() }) {
  return { to: String(to), as: String(as), ts: localCreatedIso(now), by };
}

/** True while a capture still needs sorting. */
export function isOpenStatus(status) {
  return status === "new" || status === "triaged" || !status;
}

/** Whole days a capture has waited (created → now), or 0 when the time is unknown. */
export function ageDays(item, now = Date.now(), fallbackMs = 0) {
  const t = item?.created ? Date.parse(item.created) : NaN;
  const ms = Number.isFinite(t) ? t : Number(fallbackMs) || 0;
  if (!ms) return 0;
  return Math.max(0, Math.floor((Number(now) - ms) / DAY_MS));
}

/** "waiting N days" for a capture still new after 7 days, else "". */
export function waitingLabel(item, now = Date.now(), fallbackMs = 0) {
  if (item?.status && item.status !== "new") return "";
  const days = ageDays(item, now, fallbackMs);
  return days >= STUCK_AFTER_DAYS ? `waiting ${days} days` : "";
}
