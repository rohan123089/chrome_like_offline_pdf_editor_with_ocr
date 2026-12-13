/**
 * Background motion: the on/off switch, its saved setting, the View menu row and the palette
 * commands. Small and always loaded; the layer itself (ambientLayer.js) is only fetched the first
 * time it is switched on, so with it off nothing here runs.
 */

import { THEMES, THEME_LABELS } from "./ambientGlyphs.js";
import { customQuestionChip, enrichMissed, loadVaultPools } from "./ambientVault.js";
import { createAmbientStats } from "./ambientStats.js";

export const AMBIENT_KEY = "chromeLikePdf.ambient.v1";

const DEFAULTS = { on: false, theme: "mix", intensity: 40, stall: 60, terms: true, streak: "rare", questions: 2, emojis: [], offered: false };
export const STREAKS = ["off", "rare", "often"];
const STREAK_LABELS = { off: "off", rare: "now and then", often: "often" };
export const QUESTIONS_KEY = "chromeLikePdf.ambient.questions.v1";

export function loadAmbientSettings(storage = globalThis.localStorage) {
  try {
    const raw = JSON.parse(storage?.getItem(AMBIENT_KEY) || "null");
    if (!raw || typeof raw !== "object") return { ...DEFAULTS };
    const num = (v, lo, hi, d) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : d);
    return {
      on: raw.on === true,
      theme: THEMES.includes(raw.theme) ? raw.theme : DEFAULTS.theme,
      intensity: num(raw.intensity, 0, 100, DEFAULTS.intensity),
      stall: num(raw.stall, 8, 300, DEFAULTS.stall),
      terms: raw.terms !== false,
      streak: STREAKS.includes(raw.streak) ? raw.streak : DEFAULTS.streak,
      questions: Math.round(num(raw.questions, 0, 6, DEFAULTS.questions)),
      emojis: Array.isArray(raw.emojis) ? raw.emojis.filter((e) => typeof e === "string" && e.trim() && e.length <= 16).slice(0, 40) : [],
      offered: raw.offered === true,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveAmbientSettings(settings, storage = globalThis.localStorage) {
  try {
    storage?.setItem(AMBIENT_KEY, JSON.stringify(settings));
  } catch {
    /* private mode or full: the switch still works for this session */
  }
}

/** Questions you wrote yourself. Stored on this device only. */
export function loadMyQuestions(storage = globalThis.localStorage) {
  try {
    const raw = JSON.parse(storage?.getItem(QUESTIONS_KEY) || "[]");
    return (Array.isArray(raw) ? raw : [])
      .filter((x) => x && typeof x.q === "string" && typeof x.a === "string" && x.q.trim() && x.a.trim())
      .slice(0, 200)
      .map((x) => ({ q: x.q.slice(0, 600), a: x.a.slice(0, 600) }));
  } catch {
    return [];
  }
}
export function saveMyQuestions(list, storage = globalThis.localStorage) {
  try {
    storage?.setItem(QUESTIONS_KEY, JSON.stringify(list.slice(0, 200)));
  } catch {
    /* full or blocked */
  }
}

const ICON =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="7" cy="16" r="2.5"/><rect x="13" y="4" width="6" height="6" rx="1.5"/><path d="M5 6c3 1 3 4 6 4M14 20c2-1 4-1 6-3"/></svg>';

/**
 * @param {{
 *   $: (id:string) => HTMLElement|null,
 *   layerDeps: object,          // everything ambientLayer needs except getSettings
 *   status?: (msg:string) => void,
 *   closeMenu?: () => void,
 * }} deps
 */
export function createAmbientControl(deps) {
  const { $, layerDeps, status = () => {}, closeMenu = () => {}, vaultApi = null } = deps;
  let settings = loadAmbientSettings();
  let layer = null;
  let loading = false;
  let lastPools = null;
  let vaultCache = null; // { at, pools }
  let offerTimer = 0;
  const stats = createAmbientStats({ isOn: () => settings.on });
  let row = null;
  const reduced = () => document.body.classList.contains("prefers-reduced-motion") || globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  function syncRow() {
    if (!row) return;
    row.setAttribute("aria-checked", String(settings.on));
    row.classList.toggle("active", settings.on);
    const label = row.querySelector(".ambientLabel");
    if (label) label.textContent = settings.on ? "Background motion: on" : "Background motion";
    row.title = reduced()
      ? "Your system asks for less motion. Turn this on only if you want it anyway."
      : "Calm shapes drift behind and over everything you open, and wake up when you pause. Right-click to give it a hotkey.";
  }

  /** Vault pools are read once per ten minutes at most; your own questions are always fresh. */
  async function loadExtras() {
    const mine = loadMyQuestions().map((x, i) => customQuestionChip(x, i)).filter(Boolean);
    let pools = vaultCache && Date.now() - vaultCache.at < 600000 ? vaultCache.pools : null;
    if (!pools && vaultApi) {
      pools = (await loadVaultPools({ ...vaultApi, roots: vaultApi.roots() }, { isStale: () => !settings.on })) || null;
      if (pools) vaultCache = { at: Date.now(), pools };
    }
    lastPools = pools;
    return { questions: pools?.questions || [], missed: pools?.missed || [], concepts: pools?.concepts || [], mine };
  }

  /** A small box to write one question and its answer. Nothing leaves this device. */
  function openAddQuestion() {
    if (document.getElementById("ambientAddQ")) return;
    const box = document.createElement("div");
    box.id = "ambientAddQ";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Add a question");
    box.style.cssText = "position:fixed;left:50%;top:18%;transform:translateX(-50%);width:min(420px,92vw);z-index:230;padding:16px 18px;border-radius:14px;background:var(--color-neutral-100);color:var(--color-text);border:1px solid var(--color-divider);box-shadow:var(--shadow-lg);font:14px/1.4 var(--font-ui,system-ui,sans-serif)";
    box.innerHTML =
      '<div style="font-weight:600;margin-bottom:10px">Add a question</div>' +
      '<label style="display:block;font-size:12px;opacity:.7;margin-bottom:4px">Question</label>' +
      '<textarea id="ambientAddQText" rows="3" maxlength="600" style="width:100%;box-sizing:border-box;margin-bottom:10px;font:inherit;padding:6px 8px;border-radius:8px;border:1px solid var(--color-divider);background:transparent;color:inherit"></textarea>' +
      '<label style="display:block;font-size:12px;opacity:.7;margin-bottom:4px">Answer</label>' +
      '<textarea id="ambientAddAText" rows="2" maxlength="600" style="width:100%;box-sizing:border-box;margin-bottom:12px;font:inherit;padding:6px 8px;border-radius:8px;border:1px solid var(--color-divider);background:transparent;color:inherit"></textarea>' +
      '<div style="display:flex;gap:8px;justify-content:flex-end"><button type="button" id="ambientAddCancel">Cancel</button><button type="button" id="ambientAddSave" class="primary">Save</button></div>';
    document.body.appendChild(box);
    const qEl = box.querySelector("#ambientAddQText");
    const aEl = box.querySelector("#ambientAddAText");
    const close = () => {
      document.removeEventListener("keydown", onKey, true);
      box.remove();
    };
    const save = () => {
      const q = qEl.value.trim();
      const a = aEl.value.trim();
      if (!q || !a) {
        status("Write both a question and its answer.");
        return;
      }
      const list = loadMyQuestions();
      list.unshift({ q, a });
      saveMyQuestions(list);
      close();
      status("Question added. It will drift by now and then.");
      layer?.reloadExtras?.();
      if (!settings.on) status("Question added. Turn on Background motion to see it.");
    };
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close();
      } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        save();
      }
    };
    document.addEventListener("keydown", onKey, true);
    box.querySelector("#ambientAddCancel").addEventListener("click", close);
    box.querySelector("#ambientAddSave").addEventListener("click", save);
    qEl.focus();
  }

  /** The plain-language options screen. */
  async function openOptions() {
    const mod = await import("./ambientOptions.js");
    mod.openAmbientOptions({
      get: () => ({ ...settings }),
      set: (patch) => update(patch),
      addQuestion: openAddQuestion,
      summary: () => stats.summary(),
      clearHistory: () => stats.reset(),
      reducedMotion: reduced(),
    });
  }

  /** Shown once, a little while after start-up, only if it was never offered and the system allows motion. */
  function showOffer() {
    offerTimer = 0;
    if (settings.on || settings.offered || reduced() || document.hidden || document.getElementById("ambientOffer")) return;
    const box = document.createElement("div");
    box.id = "ambientOffer";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Background motion");
    box.style.cssText = "position:fixed;left:18px;bottom:18px;width:320px;max-width:calc(100vw - 36px);z-index:210;padding:14px 16px;border-radius:14px;background:var(--color-neutral-100);color:var(--color-text);border:1px solid var(--color-divider);box-shadow:var(--shadow-lg);font:14px/1.45 var(--font-ui,system-ui,sans-serif)";
    const text = document.createElement("div");
    text.textContent = "Want calm shapes drifting in the background while you study? Seeing a little movement can help you refocus. You can turn it off any time from the View menu.";
    const row = document.createElement("div");
    row.style.cssText = "display:flex;gap:8px;margin-top:10px;flex-wrap:wrap";
    const done = (patch) => {
      box.remove();
      update({ offered: true, ...patch });
    };
    const mk = (label, fn, primary) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      if (primary) b.className = "primary";
      b.addEventListener("click", fn);
      return b;
    };
    row.append(
      mk("Try it", () => done({ on: true }), true),
      mk("Not now", () => box.remove()), // asked again next time the app starts
      mk("Don't ask again", () => done({})),
    );
    box.append(text, row);
    document.body.appendChild(box);
  }

  async function apply(changed) {
    if (!settings.on) {
      layer?.stop();
      syncRow();
      return;
    }
    if (!layer) {
      if (loading) return;
      loading = true;
      try {
        const mod = await import("./ambientLayer.js");
        layer = mod.createAmbientLayer({ ...layerDeps, getSettings: () => settings, onAnswer: (kind) => stats.noteAnswer(kind), loadExtras, enrich: vaultApi ? (p) => enrichMissed(p, vaultApi, lastPools) : null, readText: vaultApi ? async (path) => (await vaultApi.read(path, 60000))?.text || "" : null });
      } catch (error) {
        settings = { ...settings, on: false };
        saveAmbientSettings(settings);
        status("Couldn't start background motion.");
        console.warn("[ambient]", error);
        syncRow();
        return;
      } finally {
        loading = false;
      }
    }
    if (!settings.on) return; // switched off while the file was loading
    if (layer.isRunning()) layer.applySettings(changed || {});
    else layer.start();
    syncRow();
  }

  function update(patch, { announce = "" } = {}) {
    settings = { ...settings, ...patch };
    if ("on" in patch) {
      settings.offered = true;
      clearTimeout(offerTimer);
      document.getElementById("ambientOffer")?.remove();
    }
    saveAmbientSettings(settings);
    void apply(patch);
    syncRow();
    if (announce) status(announce);
  }

  const setOn = (on) => update({ on: Boolean(on) }, { announce: on ? "Background motion is on." : "Background motion is off." });
  const toggle = () => setOn(!settings.on);

  /** Adds the switch to the View menu, after the Comfort row. */
  function mountMenuRow() {
    const after = $("comfortMenuBtn");
    if (!after || $("ambientMenuBtn")) return;
    row = document.createElement("button");
    row.type = "button";
    row.id = "ambientMenuBtn";
    row.className = "menu-row";
    row.setAttribute("role", "menuitemcheckbox");
    row.innerHTML = `${ICON}<span class="ambientLabel">Background motion</span>`;
    row.addEventListener("click", () => {
      closeMenu();
      toggle();
    });
    after.after(row);
    const opts = document.createElement("button");
    opts.type = "button";
    opts.id = "ambientOptionsBtn";
    opts.className = "menu-row";
    opts.setAttribute("role", "menuitem");
    opts.innerHTML = `${ICON}<span>Background motion options…</span>`;
    opts.addEventListener("click", () => {
      closeMenu();
      void openOptions();
    });
    row.after(opts);
    syncRow();
  }

  const palette = () => [
    {
      id: "ambient-toggle",
      label: "Background motion: on/off",
      keywords: "background motion ambient shapes focus movement drift calm refocus",
      run: toggle,
    },
    {
      id: "ambient-options",
      label: "Background motion: options…",
      keywords: "background motion ambient options settings style calm lively pause packs",
      run: () => void openOptions(),
    },
    {
      id: "ambient-livelier",
      label: "Background motion: livelier",
      keywords: "background motion ambient more faster lively",
      run: () => update({ on: true, intensity: Math.min(100, settings.intensity + 20) }, { announce: "Background motion: livelier." }),
    },
    {
      id: "ambient-calmer",
      label: "Background motion: calmer",
      keywords: "background motion ambient less slower calm",
      run: () => update({ intensity: Math.max(0, settings.intensity - 20) }, { announce: "Background motion: calmer." }),
    },
    {
      id: "ambient-style",
      label: "Background motion: next style",
      keywords: "background motion ambient theme emoji shapes anatomy mix style",
      run: () => {
        const next = THEMES[(THEMES.indexOf(settings.theme) + 1) % THEMES.length];
        update({ theme: next }, { announce: `Background motion style: ${THEME_LABELS[next]}.` });
      },
    },
    {
      id: "ambient-streak",
      label: "Background motion: surprise streak across the page",
      keywords: "background motion ambient streak surprise sweep chip rare often off",
      run: () => {
        const next = STREAKS[(STREAKS.indexOf(settings.streak) + 1) % STREAKS.length];
        update({ streak: next }, { announce: `Surprise streak: ${STREAK_LABELS[next]}.` });
      },
    },
    {
      id: "ambient-add-question",
      label: "Background motion: add a question",
      keywords: "background motion ambient add write my own question quiz flashcard",
      run: openAddQuestion,
    },
    {
      id: "ambient-terms",
      label: "Background motion: show or hide terms from my highlights",
      keywords: "background motion ambient terms chips highlights quiz",
      run: () => update({ terms: !settings.terms }, { announce: settings.terms ? "Terms from your highlights are off." : "Terms from your highlights are on." }),
    },
  ];

  /** Called once at start-up. Off stays off; nothing loads unless the saved setting is on. */
  function init() {
    mountMenuRow();
    if (settings.on) void apply();
    // One quiet reminder per install; this timer exists only until the offer has been made.
    else if (!settings.offered && !reduced()) offerTimer = setTimeout(showOffer, 25000);
  }

  const statsView = () => stats;
  return { init, toggle, setOn, set: update, palette, isOn: () => settings.on, getSettings: () => ({ ...settings }), stats: () => layer?.stats?.() ?? { running: false },
    /** For checks only. */
    debug: () => ({ getDoc: layerDeps.getDoc, getPageText: layerDeps.getPageText, loadExtras }),
    openAddQuestion,
    openOptions,
    reducedMotion: reduced,
    summary: () => stats.summary(),
    clearHistory: () => stats.reset(),
    /** The app calls this when a page comes into view. Cheap; adds no timers or listeners. */
    notePage: (docKey, page) => stats.notePage(docKey, page),
    history: statsView,
  };
}
