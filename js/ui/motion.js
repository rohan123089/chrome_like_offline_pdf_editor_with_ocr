/**
 * Shared motion helpers for Kula (Kula-Implementation-Plan, "The look": motion signature).
 *
 *   flip(items, change)     neighbours slide to their new places instead of jumping (FLIP)
 *   lift(el, options)       pick up: rise 2 px and grow 2%
 *   settle(el)              put down: ease back into the slot
 *
 * Rules: only transform and opacity animate. Durations and easing come from the CSS variables in
 * tokens.css (--dur-flip, --ease-flip, ...), never from numbers here. With reduced motion every
 * movement becomes a quick fade (--dur-lift).
 */

/** @returns {boolean} true when the user asked for less motion. */
export function prefersReducedMotion(win = globalThis) {
  try {
    return Boolean(win.matchMedia && win.matchMedia("(prefers-reduced-motion: reduce)").matches);
  } catch {
    return false;
  }
}

/** Parses a CSS time ("200ms", "0.2s", "200") into milliseconds. Anything else is 0 (instant). */
export function parseTime(text) {
  const m = /^\s*(-?\d*\.?\d+)\s*(ms|s)?\s*$/.exec(String(text ?? ""));
  if (!m) return 0;
  const n = Number(m[1]);
  return m[2] === "s" ? n * 1000 : n;
}

/** Reads a duration variable (for example "--dur-flip") from an element, in milliseconds. */
export function readDuration(el, name) {
  const view = el?.ownerDocument?.defaultView || globalThis;
  const raw = view.getComputedStyle ? view.getComputedStyle(el).getPropertyValue(name) : "";
  return parseTime(raw);
}

function readEasing(el, name) {
  const view = el?.ownerDocument?.defaultView || globalThis;
  const raw = view.getComputedStyle ? view.getComputedStyle(el).getPropertyValue(name).trim() : "";
  return raw || "ease-out";
}

function readNumber(el, name) {
  const view = el?.ownerDocument?.defaultView || globalThis;
  const raw = view.getComputedStyle ? view.getComputedStyle(el).getPropertyValue(name).trim() : "";
  const n = parseFloat(raw);
  return Number.isFinite(n) ? n : 0;
}

/** Quick fade used in place of movement when motion is reduced. */
function fade(el, durVar = "--dur-lift") {
  if (!el.animate) return null;
  return el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: readDuration(el, durVar), easing: "linear" });
}

/**
 * The move from where an element was to where it is now, as a transform start value.
 * Pure: takes two rectangles ({left, top, width, height}) and returns null when nothing moved.
 */
export function flipDelta(before, after) {
  if (!before || !after) return null;
  const dx = before.left - after.left;
  const dy = before.top - after.top;
  const sx = after.width ? before.width / after.width : 1;
  const sy = after.height ? before.height / after.height : 1;
  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(sx - 1) < 0.005 && Math.abs(sy - 1) < 0.005) return null;
  return { dx, dy, sx, sy };
}

/**
 * FLIP: measure, change the layout, measure again, then slide each moved item from its old place.
 * `items` is an array (or a function returning one, called after the change) of elements.
 * Returns the animations that started.
 */
export function flip(items, change, win = globalThis) {
  const list = () => (typeof items === "function" ? items() : items);
  const first = new Map();
  for (const el of list()) first.set(el, el.getBoundingClientRect());
  change?.();
  const reduced = prefersReducedMotion(win);
  const started = [];
  for (const el of list()) {
    const was = first.get(el);
    if (!was || !el.animate) continue;
    const d = flipDelta(was, el.getBoundingClientRect());
    if (!d) continue;
    if (reduced) {
      const a = fade(el);
      if (a) started.push(a);
      continue;
    }
    started.push(
      el.animate(
        [{ transformOrigin: "top left", transform: `translate(${d.dx}px, ${d.dy}px) scale(${d.sx}, ${d.sy})` }, { transformOrigin: "top left", transform: "none" }],
        { duration: readDuration(el, "--dur-flip"), easing: readEasing(el, "--ease-flip") },
      ),
    );
  }
  return started;
}

/**
 * Pick a card up to drag it: rises by --lift-y and grows by --grow, and stays there until settle().
 * Returns the animation, or null when it could not run.
 */
export function lift(el, { grow = true } = {}) {
  if (!el?.animate) return null;
  if (prefersReducedMotion(el.ownerDocument?.defaultView || globalThis)) {
    const a = fade(el);
    el.dataset.lifted = "1";
    return a;
  }
  const rise = readNumber(el, "--lift-y");
  const scale = grow ? readNumber(el, "--grow") || 1 : 1;
  const to = `translateY(${-rise}px) scale(${scale})`;
  el.dataset.lifted = "1";
  el.style.transform = to;
  return el.animate([{ transform: "none" }, { transform: to }], { duration: readDuration(el, "--dur-lift"), easing: readEasing(el, "--ease-lift") });
}

/** Put a lifted card down: eases from the lifted pose back to rest. */
export function settle(el) {
  if (!el?.animate) return null;
  const was = el.style.transform || "none";
  delete el.dataset.lifted;
  el.style.transform = "";
  if (prefersReducedMotion(el.ownerDocument?.defaultView || globalThis)) return fade(el);
  return el.animate([{ transform: was }, { transform: "none" }], { duration: readDuration(el, "--dur-settle"), easing: readEasing(el, "--ease-settle") });
}
