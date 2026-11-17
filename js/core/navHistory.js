/**
 * Back / forward across documents (notes and PDFs), like a browser: each entry is a place
 * `{ kind: "note"|"pdf", path, line?, page?, title? }` and remembers where you were in it.
 * Visiting a new place drops the forward entries. Pure: storage is injected.
 */

const MAX = 50;

const same = (a, b) => Boolean(a && b && a.kind === b.kind && String(a.path).toLowerCase() === String(b.path).toLowerCase());

function clean(place) {
  if (!place?.path || (place.kind !== "note" && place.kind !== "pdf")) return null;
  const out = { kind: place.kind, path: String(place.path), title: String(place.title || "") };
  if (place.kind === "note" && Number(place.line) > 0) out.line = Math.floor(place.line);
  if (place.kind === "pdf" && Number(place.page) > 0) out.page = Math.floor(place.page);
  return out;
}

/**
 * @param {{ load?: () => any, save?: (data: { entries: object[], index: number }) => void, max?: number }} [io]
 */
export function createNavHistory({ load = () => null, save = () => {}, max = MAX } = {}) {
  let entries = [];
  let index = -1;
  try {
    const data = load();
    if (Array.isArray(data?.entries)) {
      entries = data.entries.map(clean).filter(Boolean).slice(-max);
      index = Math.min(entries.length - 1, Math.max(-1, Number.isInteger(data.index) ? data.index : entries.length - 1));
    }
  } catch {
    /* fresh history */
  }
  const persist = () => {
    try {
      save({ entries, index });
    } catch {
      /* storage blocked: history lasts this session */
    }
  };

  /**
   * Where you are now. Same document as the current entry: its position is updated.
   * A different document: becomes a new entry after the current one (forward entries dropped).
   * @returns {boolean} true when a new entry was added
   */
  function observe(place) {
    const p = clean(place);
    if (!p) return false;
    const cur = entries[index];
    if (same(cur, p)) {
      entries[index] = { ...cur, ...p };
      persist();
      return false;
    }
    entries = entries.slice(0, index + 1);
    entries.push(p);
    if (entries.length > max) entries = entries.slice(entries.length - max);
    index = entries.length - 1;
    persist();
    return true;
  }

  /** Step back (or forward) from where you are; `here` saves your position first. */
  function step(delta, here) {
    if (here) observe(here);
    const next = index + delta;
    if (next < 0 || next >= entries.length) return null;
    index = next;
    persist();
    return { ...entries[index] };
  }

  return {
    observe,
    back: (here) => step(-1, here),
    forward: (here) => step(1, here),
    get canBack() {
      return index > 0;
    },
    get canForward() {
      return index >= 0 && index < entries.length - 1;
    },
    get current() {
      return index >= 0 ? { ...entries[index] } : null;
    },
    /** The most recent place (for Continue after a relaunch). */
    get last() {
      return entries.length ? { ...entries[index >= 0 ? index : entries.length - 1] } : null;
    },
    entries: () => entries.map((e) => ({ ...e })),
  };
}
