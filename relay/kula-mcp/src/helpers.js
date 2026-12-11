/** Pure helpers for the tool layer (no Cloudflare APIs, so they are tested in plain Node). */

export const STALE_AFTER_MIN = 30;

/** How old the mirror is, in whole minutes (null if Kula never pushed). */
export const ageMinutes = (lastPush, now = Date.now()) => (lastPush ? Math.max(0, Math.round((now - lastPush) / 60000)) : null);

const human = (min) => (min >= 2880 ? `${Math.round(min / 1440)} days` : min >= 120 ? `${Math.round(min / 60)} hours` : `${min} minutes`);

/** A one-line warning for read results when the mirror has not been refreshed lately, else null. */
export function staleWarning(lastPush, now = Date.now()) {
  const m = ageMinutes(lastPush, now);
  if (m === null) return "Kula has never pushed to this online copy, so it is empty. Open Kula on the laptop and press Back up now in Settings > Online copy.";
  if (m < STALE_AFTER_MIN) return null;
  return `Heads up: this is a copy of the vault from ${human(m)} ago, so notes written since may be missing or out of date. Open Kula on the laptop (it pushes on a timer) or press Back up now in Settings > Online copy.`;
}

/** Extra fields for kula_status: the plain-words state so an agent can say why results look old. */
export function statusExtras(s, now = Date.now()) {
  const m = ageMinutes(s.lastPush, now);
  const stale = m === null || m >= STALE_AFTER_MIN;
  const oldest = s.oldestPending ? Math.max(0, Math.round((now - s.oldestPending) / 60000)) : null;
  return {
    lastPushAgo: m === null ? "never" : `${m} min`,
    stale,
    summary: stale ? staleWarning(s.lastPush, now)
      : "Fresh: Kula pushed recently.",
    pendingNote: s.pendingChanges
      ? `${s.pendingChanges} proposed change(s) are waiting${oldest !== null ? ` (oldest ${human(oldest)})` : ""}. They are applied only when Rohan accepts them in Kula's suggestions list, so they stay pending while he hasn't looked.`
      : undefined,
  };
}

/** Headings of a note with line numbers and character offsets, so a long note's shape can be seen without its text. */
export function outline(text) {
  const out = [];
  let offset = 0, inFence = false;
  const lines = String(text).split("\n");
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*(```|~~~)/.test(l)) inFence = !inFence;
    const m = !inFence && /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l);
    if (m) out.push({ level: m[1].length, heading: m[2], line: i + 1, offset });
    offset += l.length + 1;
  }
  return out;
}

/** Frontmatter keys of a note (flat `key: value` lines only), or {}. */
export function frontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(text));
  if (!m) return {};
  const out = {};
  for (const l of m[1].split(/\r?\n/)) { const k = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(l); if (k) out[k[1]] = k[2]; }
  return out;
}

/** A path as people and agents write it: backslashes, a leading slash, a leading "./". */
export const cleanPath = (p) => String(p ?? "").replace(/\\/g, "/").replace(/^\.?\/+/, "").trim();
