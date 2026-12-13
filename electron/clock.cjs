"use strict";
/** The date and time for AI agents, so they can tell how long ago something happened. */

/** "3 days ago", "just now", "in 2 hours". */
function agoText(ms, now = Date.now()) {
  const diff = Math.round((now - Number(ms)) / 1000);
  if (!Number.isFinite(diff)) return "";
  const abs = Math.abs(diff);
  const unit = abs < 60 ? ["just now", 0] : abs < 3600 ? ["minute", 60] : abs < 86400 ? ["hour", 3600] : abs < 86400 * 60 ? ["day", 86400] : abs < 86400 * 730 ? ["month", 86400 * 30.44] : ["year", 86400 * 365.25];
  if (!unit[1]) return "just now";
  const n = Math.max(1, Math.round(abs / unit[1]));
  const label = `${n} ${unit[0]}${n === 1 ? "" : "s"}`;
  return diff >= 0 ? `${label} ago` : `in ${label}`;
}

/** { iso, local, weekday, timezone, utcOffset } for the computer's own clock and time zone. */
function nowInfo(date = new Date(), timeZone) {
  const tz = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const local = new Intl.DateTimeFormat("en-US", { timeZone: tz, dateStyle: "full", timeStyle: "short" }).format(date);
  const weekday = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "long" }).format(date);
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "longOffset" }).formatToParts(date);
  const utcOffset = (parts.find((p) => p.type === "timeZoneName")?.value || "GMT").replace("GMT", "UTC") || "UTC";
  return { iso: date.toISOString(), local, weekday, timezone: tz, utcOffset: utcOffset === "UTC" ? "UTC+00:00" : utcOffset };
}

/** One sentence for a system prompt. */
function clockLine(date = new Date(), timeZone) {
  const n = nowInfo(date, timeZone);
  return `Right now it is ${n.local} (${n.timezone}, ${n.utcOffset}). Use this to judge how long ago things happened; file dates and notes older than this are in the past.`;
}

module.exports = { agoText, nowInfo, clockLine };
