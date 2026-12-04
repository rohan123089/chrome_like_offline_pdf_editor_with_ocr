/**
 * Appearance: which look (Paper & Ink or Classic) and which colours (light, dark, or match the device).
 *
 * The look is the `data-theme` attribute on <html>; the colours are `data-mode` on <html> plus the
 * existing `dark` class on <body> that old screens still key off. Classic stays the default until
 * Rohan flips it. Token sets live in tokens.css.
 */

export const LOOKS = Object.freeze(["classic", "paper"]);
export const MODES = Object.freeze(["light", "dark", "auto"]);
export const LOOK_LABELS = Object.freeze({ classic: "Classic", paper: "Paper & Ink" });
export const MODE_LABELS = Object.freeze({ light: "Light", dark: "Dark", auto: "Match this device" });
export const STORAGE_KEY = "kula.appearance.v1";
/** Shipped default. Flip `look` to "paper" here (and in appearanceBoot.js) when Rohan decides. */
export const DEFAULT_APPEARANCE = Object.freeze({ look: "classic", mode: "light" });

/** Turns anything stored into a valid { look, mode }. */
export function normalizeAppearance(raw) {
  const o = raw && typeof raw === "object" ? raw : {};
  return {
    look: LOOKS.includes(o.look) ? o.look : DEFAULT_APPEARANCE.look,
    mode: MODES.includes(o.mode) ? o.mode : DEFAULT_APPEARANCE.mode,
  };
}

/** Is the screen dark right now? "auto" follows the device. */
export function resolveDark(mode, systemDark) {
  return mode === "dark" || (mode === "auto" && Boolean(systemDark));
}

export function loadAppearance(storage = globalThis.localStorage) {
  try {
    return normalizeAppearance(JSON.parse(storage?.getItem(STORAGE_KEY) || "null"));
  } catch {
    return normalizeAppearance(null);
  }
}

export function saveAppearance(prefs, storage = globalThis.localStorage) {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(normalizeAppearance(prefs)));
  } catch {
    /* private mode or quota: the choice still applies for this session */
  }
}

/** Writes the attributes. Pure DOM, no storage. Returns whether the screen is dark. */
export function paintAppearance(prefs, { root, body, systemDark = false }) {
  const p = normalizeAppearance(prefs);
  const dark = resolveDark(p.mode, systemDark);
  root.setAttribute("data-theme", p.look);
  root.setAttribute("data-mode", dark ? "dark" : "light");
  body?.classList?.toggle("dark", dark);
  return dark;
}

/**
 * The live controller. `doc` and `win` are injectable for tests.
 * set() crossfades (View Transitions) unless motion is reduced.
 */
export function createAppearance({ doc = globalThis.document, win = globalThis, storage = globalThis.localStorage, onChange } = {}) {
  let prefs = loadAppearance(storage);
  const media = win.matchMedia ? win.matchMedia("(prefers-color-scheme: dark)") : null;
  const reduced = () => Boolean(win.matchMedia && win.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const systemDark = () => Boolean(media?.matches);
  const paint = () => paintAppearance(prefs, { root: doc.documentElement, body: doc.body, systemDark: systemDark() });

  function apply(animate) {
    if (animate && !reduced() && !doc.hidden && typeof doc.startViewTransition === "function") {
      try {
        const t = doc.startViewTransition(paint);
        // A skipped or interrupted transition rejects these; the repaint itself still ran.
        for (const k of ["ready", "finished", "updateCallbackDone"]) t?.[k]?.catch?.(() => {});
        return;
      } catch {
        /* fall through to a plain repaint */
      }
    }
    paint();
  }
  const notify = () => onChange?.({ ...prefs, dark: resolveDark(prefs.mode, systemDark()) });

  media?.addEventListener?.("change", () => {
    if (prefs.mode === "auto") {
      apply(true);
      notify();
    }
  });

  return {
    get: () => ({ ...prefs }),
    isDark: () => resolveDark(prefs.mode, systemDark()),
    init() {
      paint();
      notify();
    },
    set(next) {
      prefs = normalizeAppearance({ ...prefs, ...next });
      saveAppearance(prefs, storage);
      apply(true);
      notify();
      return { ...prefs };
    },
    /** The old Dark mode button: flips light and dark, leaves the look alone. */
    toggleDark() {
      return this.set({ mode: resolveDark(prefs.mode, systemDark()) ? "light" : "dark" });
    },
  };
}
