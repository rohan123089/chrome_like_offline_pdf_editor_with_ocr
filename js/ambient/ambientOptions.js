/**
 * The plain-language options for background motion. Used as a standalone dialog
 * or inlined under Settings → Study. Every change applies at once; nothing needs a Save.
 */

import { EMOJI, THEMES, THEME_LABELS } from "./ambientGlyphs.js";

const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "text") el.textContent = v;
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  el.append(...kids.filter((k) => k != null && k !== false));
  return el;
};

const PAUSE_CHOICES = [
  [30, "30 seconds"],
  [60, "1 minute"],
  [120, "2 minutes"],
  [300, "5 minutes"],
];
const STREAK_CHOICES = [
  ["off", "Never"],
  ["rare", "Sometimes"],
  ["often", "Often"],
];

let open = null;

/**
 * @param {{
 *   get: () => { on:boolean, theme:string, intensity:number, stall:number, terms:boolean, streak:string },
 *   set: (patch: object) => void,
 *   addQuestion: () => void,
 *   summary: () => string,
 *   clearHistory: () => void,
 *   reducedMotion?: boolean,
 * }} api
 * @returns {HTMLElement[]}
 */
export function buildAmbientOptionsRows(api) {
  const s = api.get();
  const row = (title, sub, ...controls) =>
    h("div", { class: "stRow" }, h("div", { class: "stText" }, h("div", { class: "stTitle", text: title }), sub ? h("div", { class: "stSub", text: sub }) : null), h("div", { class: "stControls" }, ...controls));

  const onBox = h("input", { type: "checkbox", checked: s.on, "aria-label": "Background motion", onchange: (e) => api.set({ on: e.target.checked }) });

  const level = h("input", {
    type: "range",
    min: 0,
    max: 100,
    step: 10,
    value: s.intensity,
    "aria-label": "Calm to lively",
    oninput: (e) => api.set({ intensity: Number(e.target.value) }),
  });

  const styleBtns = THEMES.map((t) =>
    h("button", {
      type: "button",
      class: "hkBtn",
      "aria-pressed": String(s.theme === t),
      text: THEME_LABELS[t],
      onclick: () => {
        api.set({ theme: t });
        for (const b of styleBtns) b.setAttribute("aria-pressed", String(b.textContent === THEME_LABELS[t]));
      },
    }),
  );

  const pause = h("select", { class: "stInput", "aria-label": "Liven up when I pause for", onchange: (e) => api.set({ stall: Number(e.target.value) }) });
  const choices = PAUSE_CHOICES.some(([v]) => v === s.stall) ? PAUSE_CHOICES : [...PAUSE_CHOICES, [s.stall, `${s.stall} seconds`]].sort((a, b) => a[0] - b[0]);
  for (const [v, label] of choices) pause.append(h("option", { value: v, text: label, selected: v === s.stall }));

  const termsBox = h("input", { type: "checkbox", checked: s.terms, "aria-label": "Show terms and questions", onchange: (e) => api.set({ terms: e.target.checked }) });

  const streak = h("select", { class: "stInput", "aria-label": "Surprise me now and then", onchange: (e) => api.set({ streak: e.target.value }) });
  for (const [v, label] of STREAK_CHOICES) streak.append(h("option", { value: v, text: label, selected: v === s.streak }));

  const qCount = h("span", { class: "stSub", text: String(s.questions ?? 2) });
  const qSlider = h("input", {
    type: "range", min: 0, max: 6, step: 1, value: s.questions ?? 2, "aria-label": "How many questions float by at once",
    oninput: (e) => { qCount.textContent = e.target.value; api.set({ questions: Number(e.target.value) }); },
  });

  // Which emoji float by. Nothing picked means all of them.
  let picked = new Set(s.emojis || []);
  const emojiWrap = h("div", { class: "stControls", role: "group", "aria-label": "Emoji to show" });
  const saveEmoji = () => api.set({ emojis: [...picked] });
  const paintEmoji = () => {
    const all = [...new Set([...EMOJI, ...picked])];
    emojiWrap.replaceChildren(
      ...all.map((e) => h("button", {
        type: "button", class: "hkBtn", text: e, title: picked.has(e) ? "Click to stop showing" : "Click to show",
        "aria-pressed": String(picked.has(e)),
        onclick: () => { if (picked.has(e)) picked.delete(e); else picked.add(e); saveEmoji(); paintEmoji(); },
      })),
    );
  };
  paintEmoji();
  const emojiAdd = h("input", { type: "text", class: "stInput", maxlength: "8", size: "6", placeholder: "Your own", "aria-label": "Add your own emoji" });
  const addEmoji = () => {
    const v = emojiAdd.value.trim();
    if (!v) return;
    picked.add(v); emojiAdd.value = ""; saveEmoji(); paintEmoji();
  };
  emojiAdd.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addEmoji(); } });

  const help = h("div", { class: "stSub", text: api.summary() });

  return [
    api.reducedMotion ? h("div", { class: "stSub", text: "Your system asks for less motion, so the ripple, the quick zip and the faster wake-up are left out." }) : null,
    row("Background motion", "Calm shapes drift over everything you open and never block it.", h("label", { class: "stSwitch" }, onBox, h("span", { text: "On" }))),
    row("Calm to lively", "How many shapes, how bright, how fast.", level),
    row("Style", "Pick a subject, or Mix to rotate through them all.", h("div", { class: "stControls" }, ...styleBtns)),
    row("Liven up when I pause for", "After this long without scrolling or typing, the motion picks up to catch your eye.", pause),
    h("div", { class: "hkSection", text: "Terms and questions" }),
    row("Show terms and questions", "Words from your highlights, practice questions, topics you missed and your own questions. They stay on this device.", h("label", { class: "stSwitch" }, termsBox, h("span", { text: "On" }))),
    row("How many questions at once", "0 turns the floating questions off; topics stay as they are.", qSlider, qCount),
    row("Emoji to show", "Tap the ones you want. With none picked, all of them float by.", emojiWrap, emojiAdd, h("button", { type: "button", class: "hkBtn", text: "Add", onclick: addEmoji })),
    row("Surprise me now and then", "A term sweeps across the page and waits at the side.", streak),
    row("Add a question", "Write one of your own, with its answer.", h("button", { type: "button", class: "hkBtn", text: "Add…", onclick: () => api.addQuestion() })),
    h("div", { class: "hkSection", text: "Did it help?" }),
    row("Your own numbers", "Pages read per hour with it on and off. Private, and only on this device.", h("button", { type: "button", class: "hkBtn", text: "Clear this history", onclick: () => {
      api.clearHistory();
      help.textContent = api.summary();
    } })),
    h("div", { class: "stRow" }, help),
  ].filter(Boolean);
}

/**
 * @param {{
 *   get: () => { on:boolean, theme:string, intensity:number, stall:number, terms:boolean, streak:string },
 *   set: (patch: object) => void,
 *   addQuestion: () => void,
 *   summary: () => string,
 *   clearHistory: () => void,
 *   reducedMotion?: boolean,
 * }} api
 */
export function openAmbientOptions(api) {
  if (open) return open;

  const close = () => {
    document.removeEventListener("keydown", onEsc, true);
    layer.remove();
    open = null;
  };
  const onEsc = (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      close();
    }
  };

  const rows = buildAmbientOptionsRows(api);
  const help = rows[rows.length - 1]?.querySelector?.(".stSub") || null;
  const panel = h(
    "div",
    { class: "hkDialog hkSettings stPage", role: "dialog", "aria-modal": "true", "aria-label": "Background motion" },
    h("div", { class: "hkHead" }, h("div", { class: "hkTitle", text: "Background motion" }), h("button", { type: "button", class: "hkBtn", text: "Done", onclick: close })),
    h("div", { class: "hkList" }, ...rows),
  );
  const layer = h("div", { class: "hkLayer", onmousedown: (e) => e.target === layer && close() }, panel);
  document.body.append(layer);
  document.addEventListener("keydown", onEsc, true);
  panel.querySelector('input[aria-label="Background motion"]')?.focus();
  open = { close, refresh: () => { if (help) help.textContent = api.summary(); } };
  return open;
}
