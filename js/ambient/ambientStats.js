/**
 * The private "did it help?" line. Keeps a few counts per day on this device only (pages read,
 * reading minutes, questions marked "Got it" or "Again"), split by whether background motion was on.
 * Never sent anywhere, never part of sharing or sync. It can show a pattern; it cannot say why.
 *
 * This file only adds numbers when the app tells it a page came into view, so it adds no timers,
 * listeners or work of its own, with the layer on or off.
 */

export const STATS_KEY = "chromeLikePdf.ambient.stats.v1";

const GAP_MS = 3 * 60 * 1000; // a longer gap between pages is a break, not reading
const KEEP_DAYS = 60;
const WRITE_EVERY_MS = 60 * 1000;
const MIN_MS_EACH = 20 * 60 * 1000; // need this much reading on both sides before comparing

const dayKey = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const blank = () => ({ on: { pages: 0, ms: 0 }, off: { pages: 0, ms: 0 }, got: 0, again: 0 });

/**
 * @param {{ storage?: Storage|null, now?: () => number, isOn: () => boolean }} deps
 */
export function createAmbientStats({ storage = globalThis.localStorage, now = Date.now, isOn }) {
  let data = null;
  let dirty = false;
  let lastWrite = 0;
  let last = null; // { at, mode }
  const seen = new Set(); // page views already counted this run: "<doc>|<page>"

  function load() {
    if (data) return data;
    try {
      const raw = JSON.parse(storage?.getItem(STATS_KEY) || "null");
      data = raw && typeof raw === "object" && raw.days && typeof raw.days === "object" ? raw : { days: {} };
    } catch {
      data = { days: {} };
    }
    return data;
  }
  function prune() {
    const keys = Object.keys(data.days).sort();
    for (const k of keys.slice(0, Math.max(0, keys.length - KEEP_DAYS))) delete data.days[k];
  }
  function save(force = false) {
    if (!dirty) return;
    const t = now();
    if (!force && t - lastWrite < WRITE_EVERY_MS) return;
    lastWrite = t;
    dirty = false;
    prune();
    try {
      storage?.setItem(STATS_KEY, JSON.stringify(data));
    } catch {
      /* full or blocked: the numbers stay for this run */
    }
  }
  const today = () => {
    const d = load();
    const k = dayKey(now());
    return (d.days[k] ||= blank());
  };

  return {
    /** A page came into view in a document. Counts each (document, page) once per run. */
    notePage(docKey, page) {
      if (!docKey || !(page > 0)) return;
      const t = now();
      const mode = isOn() ? "on" : "off";
      const day = today();
      if (last && t - last.at < GAP_MS && t > last.at) day[last.mode].ms += t - last.at;
      last = { at: t, mode };
      const id = `${docKey}|${page}`;
      if (!seen.has(id)) {
        seen.add(id);
        day[mode].pages += 1;
      }
      dirty = true;
      save();
    },
    /** "Got it" or "Again" on a quick-view card. */
    noteAnswer(kind) {
      const day = today();
      if (kind === "again") day.again += 1;
      else day.got += 1;
      dirty = true;
      save(true);
    },
    /** Totals over the last `days` days. */
    totals(days = 14) {
      const d = load();
      const keys = Object.keys(d.days).sort().slice(-days);
      const t = { on: { pages: 0, ms: 0 }, off: { pages: 0, ms: 0 }, got: 0, again: 0, days: keys.length };
      for (const k of keys) {
        const x = d.days[k];
        for (const m of ["on", "off"]) {
          t[m].pages += Number(x?.[m]?.pages) || 0;
          t[m].ms += Number(x?.[m]?.ms) || 0;
        }
        t.got += Number(x?.got) || 0;
        t.again += Number(x?.again) || 0;
      }
      return t;
    },
    /** One plain sentence (or two) for the options screen. */
    summary(days = 14) {
      return describeTotals(this.totals(days), days);
    },
    reset() {
      data = { days: {} };
      dirty = false;
      last = null;
      seen.clear();
      try {
        storage?.removeItem(STATS_KEY);
      } catch {
        /* nothing to clear */
      }
    },
    flush: () => save(true),
  };
}

const hours = (ms) => ms / 3600000;
const perHour = (m) => (m.ms > 0 ? m.pages / hours(m.ms) : 0);

export function describeTotals(t, days = 14) {
  const onH = hours(t.on.ms);
  const offH = hours(t.off.ms);
  const cards = t.got + t.again ? ` You marked ${t.got} card${t.got === 1 ? "" : "s"} "Got it" and ${t.again} "Again".` : "";
  if (t.on.ms < MIN_MS_EACH && t.off.ms < MIN_MS_EACH) {
    return `Not enough yet. Read for a few sessions with it on and a few with it off, and this will compare them.${cards}`;
  }
  if (t.on.ms < MIN_MS_EACH || t.off.ms < MIN_MS_EACH) {
    const have = t.on.ms >= MIN_MS_EACH ? "on" : "off";
    return `So far only the sessions with it ${have} have enough reading to count. Use it both ways for a few days to compare.${cards}`;
  }
  const a = Math.round(perHour(t.on));
  const b = Math.round(perHour(t.off));
  const word = a > b * 1.1 ? "more" : a < b * 0.9 ? "fewer" : "about the same";
  return (
    `With background motion on you read about ${a} pages an hour (${onH.toFixed(1)} h of reading); with it off, about ${b} (${offH.toFixed(1)} h), ` +
    `over the last ${days} days. That is ${word} with it on. It is only your own numbers on this device, and it cannot tell whether the motion is the reason.${cards}`
  );
}
