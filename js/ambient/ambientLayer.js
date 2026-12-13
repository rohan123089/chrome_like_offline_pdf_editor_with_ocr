/**
 * Background motion: a quiet layer of drifting shapes (and now and then a term from your highlights)
 * that sits over the whole workspace and never blocks it. Loaded only when switched on.
 *
 * Rules this file keeps: only `transform` and `opacity` are animated (Web Animations API), at most
 * 9 shapes and 2 chips, no canvas, one 1-second timer, passive listeners. `stop()` removes every
 * node, timer, listener, observer and animation. The layer is a sibling of the page area, so
 * switching tabs, files and views never rebuilds it; scroll is read from whichever panel scrolls.
 */

import { EMOJI, PACKS, makeGlyph } from "./ambientGlyphs.js";
import { buildPassages } from "./ambientSource.js";
import { extractNoteHighlights, firstDefinition } from "./ambientVault.js";

const Z_LAYER = 55;
const Z_CHIPS = 56;
const Z_CARD = 210; // below menus (220) and dialogs

const CSS = `
#ambientLayer,#ambientChips{position:fixed;pointer-events:none;overflow:hidden;contain:strict}
#ambientLayer{z-index:${Z_LAYER};opacity:0;transition:opacity 1.4s ease}
#ambientChips{z-index:${Z_CHIPS}}
body.presentation #ambientLayer,body.presentation #ambientChips{display:none}
#ambientLayer .amItem{position:absolute;top:0;left:0;opacity:0;transition:opacity 1.8s ease;line-height:1;will-change:transform}
#ambientLayer .amItem.in{opacity:var(--o,.8)}
#ambientLayer .amItem span{display:block;text-align:center;line-height:1}
#ambientLayer .amRipple{position:absolute;border:1.5px solid var(--color-teal-600);border-radius:50%;opacity:0;animation:amRip 2.8s ease-out forwards}
@keyframes amRip{0%{transform:scale(.2);opacity:.6}100%{transform:scale(1);opacity:0}}
#ambientChips .amChip{position:absolute;top:0;left:0;width:max-content;max-width:230px;white-space:nowrap;padding:7px 12px;border-radius:999px;
  background:var(--color-neutral-100);border:1px solid var(--color-divider);color:var(--color-text);
  font:12px/1.2 var(--font-ui,system-ui,sans-serif);display:flex;gap:8px;align-items:center;pointer-events:auto;cursor:pointer;
  opacity:0;transition:opacity 1.6s ease;will-change:transform;user-select:none;box-shadow:var(--shadow-sm)}
#ambientChips .amChip.in{opacity:.82}
#ambientChips .amChip:hover{opacity:1}
#ambientChips .amChip em{font-style:normal;font-size:10px;letter-spacing:.08em;text-transform:uppercase;opacity:.6}
#ambientChips .amChip.gone{opacity:0!important}
#ambientChips .amChip.q{border-color:var(--warn)}
#ambientChips .amChip.streak{background:var(--color-neutral-900);border-color:var(--color-teal-600);color:var(--color-neutral-50);box-shadow:var(--shadow-lg);opacity:1;max-width:270px}
#ambientChips .amChip.streak i{font-style:normal;font-size:17px;line-height:1}
#ambientChips .amChip.streak span{overflow:hidden;text-overflow:ellipsis}
#ambientChips .amChip.docked{animation:amBob 4s ease-in-out infinite}
@keyframes amBob{0%,100%{translate:0 0}50%{translate:0 -5px}}
#ambientCard{position:fixed;left:18px;bottom:18px;width:332px;max-width:calc(100vw - 36px);z-index:${Z_CARD};padding:16px 18px 14px;border-radius:14px;
  background:var(--color-neutral-100);color:var(--color-text);border:1px solid var(--color-divider);box-shadow:var(--shadow-lg);
  font:14px/1.5 var(--font-ui,system-ui,sans-serif);opacity:0;transform:translateY(10px);transition:opacity .2s ease,transform .2s ease}
#ambientCard.show{opacity:1;transform:none}
#ambientCard[hidden]{display:none}
#ambientCard .amSrc{font-size:10px;letter-spacing:.12em;text-transform:uppercase;opacity:.65;margin:0 24px 8px 0}
#ambientCard .amTxt{font-size:16px;line-height:1.4;margin-bottom:12px}
#ambientCard .amBody{white-space:pre-line;font-size:13px;opacity:.85;margin:-4px 0 10px}
#ambientCard .amAns{font-size:14px;margin:0 0 12px;padding:8px 10px;border-radius:8px;background:color-mix(in srgb,var(--color-accent) 12%,transparent)}
#ambientCard .amNote{font-size:11px;opacity:.65;margin-top:8px}
#ambientCard .amActs{display:flex;gap:6px;flex-wrap:wrap}
#ambientCard button{font:inherit;font-size:12px;padding:7px 11px;border-radius:8px;border:1px solid var(--color-divider);background:transparent;color:inherit;cursor:pointer}
#ambientCard button.pri{background:var(--color-accent);color:var(--accent-ink);border-color:transparent}
#ambientCard .amX{position:absolute;top:8px;right:8px;border:0;padding:2px 7px;font-size:18px;line-height:1}
@media (prefers-reduced-motion:reduce){#ambientLayer .amItem,#ambientChips .amChip{transition:none}}
`;

const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (a) => a[Math.floor(Math.random() * a.length)];

/** Keyframes that drift one shape from below the layer to above it, swaying a little. */
function driftPath(H, size, travel, sway, cycles, rot, phase) {
  const kf = [];
  for (let k = 0; k <= 8; k++) {
    const o = k / 8;
    const y = H + size - travel * o;
    const x = sway * Math.sin(o * Math.PI * 2 * cycles + phase);
    const r = rot * Math.sin(o * Math.PI * 2 + phase);
    kf.push({ transform: `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0) rotate(${r.toFixed(1)}deg)`, offset: o });
  }
  return kf;
}

/**
 * @param {{
 *   workspace: HTMLElement,
 *   getSettings: () => { theme:string, intensity:number, stall:number, terms:boolean },
 *   getDoc: () => ({ kind?:"pdf"|"note", key:string, sig:string, annotations?:object[], text?:string, path?:string } | null),
 *   loadExtras?: () => Promise<{ questions:object[], missed:object[], concepts:object[], mine?:object[] }|null>,
 *   readText?: (path:string) => Promise<string>,
 *   getPageText: (page:number) => Promise<{items:object[], toView:Function}|null>,
 *   openSource: (p:{ page:number, id:string }) => void,
 *   hasPen?: () => boolean,
 * }} deps
 */
export function createAmbientLayer(deps) {
  const { workspace, getSettings, getDoc, getPageText, openSource, hasPen = () => false, loadExtras = null, readText = null, enrich = null } = deps;

  let running = false;
  let waking = false;
  let quiet = false;
  let penDown = false;
  let layer = null;
  let chipsLayer = null;
  let card = null;
  let styleEl = null;
  let items = [];
  const chips = new Set();
  const pools = { highlight: [], missed: [], other: [] };
  let nextStreakAt = 0;
  const againQueue = [];
  let lastText = "";
  let lastSig = null;
  let sourceToken = 0;
  let lastAct = 0;
  let pendingDy = 0;
  let scrollQueued = false;
  let rate = 1;
  let rampRaf = 0;
  let tickId = 0;
  let quietT = 0;
  let resizeT = 0;
  let nextChipAt = 0;
  let lastRipple = 0;
  let nextBurstAt = 0;
  let openObj = null;
  let caught = 0;
  let bodySig = "";
  let resizeObs = null;
  let fitKey = "";
  let sourceKey = null;
  let sourceDirty = false;
  let bodyObs = null;
  const lastTop = new WeakMap();
  const timers = new Set();
  const later = (fn, ms) => {
    const id = setTimeout(() => {
      timers.delete(id);
      fn();
    }, ms);
    timers.add(id);
    return id;
  };

  const S = () => getSettings();
  const maxChips = () => Math.max(0, Math.min(6, Number.isFinite(Number(S().questions)) ? Number(S().questions) : 2));
  const reduced = () => document.body.classList.contains("prefers-reduced-motion") || Boolean(globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  const baseOpacity = () => 0.14 + (S().intensity / 100) * 0.2; // 0.14 to 0.34
  const targetRate = () => (0.7 + (S().intensity / 100) * 0.6) * (waking && !reduced() ? 1.8 : 1);
  const itemCount = () => Math.round(3 + (S().intensity / 100) * 6); // 3 to 9
  const paused = () => document.hidden || penDown || document.body.classList.contains("presentation");

  /* ---------- geometry (layer coordinates start at the workspace's top-left) ---------- */
  function fit() {
    const r = workspace.getBoundingClientRect();
    for (const el of [layer, chipsLayer]) {
      el.style.left = `${r.left}px`;
      el.style.top = `${r.top}px`;
      el.style.width = `${r.width}px`;
      el.style.height = `${r.height}px`;
    }
    fitKey = rectKey(r);
    return r;
  }
  const rectKey = (r) => [r.left, r.top, r.width, r.height].map(Math.round).join(",");
  const W = () => layer.clientWidth;
  const H = () => layer.clientHeight;

  /** Left and right margins beside the open page or note, in layer coordinates (null = none). */
  function margins(minWidth) {
    const b = document.body.classList;
    if (b.contains("libraryHome") || b.contains("boardMode") || b.contains("file-viewer-open")) return null;
    if (document.getElementById("splitPane") && !document.getElementById("splitPane").hidden) return null;
    if (document.getElementById("sidePane") && !document.getElementById("sidePane").hidden) return null;
    const wr = workspace.getBoundingClientRect();
    let left = Infinity;
    let right = -Infinity;
    if (b.contains("note-doc-open")) {
      const el = document.querySelector("#noteDoc .noteArticle, #noteDoc .noteBody");
      if (!el) return null;
      const r = el.getBoundingClientRect();
      left = r.left;
      right = r.right;
    } else {
      for (const el of document.querySelectorAll("#pages .pageShell")) {
        const r = el.getBoundingClientRect();
        if (r.bottom < wr.top || r.top > wr.bottom || !r.width) continue;
        left = Math.min(left, r.left);
        right = Math.max(right, r.right);
      }
    }
    if (!Number.isFinite(left) || !Number.isFinite(right)) return null;
    const L = [6, left - wr.left - minWidth - 8];
    const R = [right - wr.left + 8, wr.width - minWidth - 6];
    const out = [L, R].filter((m) => m[1] > m[0]);
    return out.length ? out : null;
  }
  function pickX(width, { marginOnly = false, marginBias = 1 } = {}) {
    const m = margins(width);
    const free = [6, Math.max(7, W() - width - 6)];
    if (!m) {
      if (marginOnly) return null;
      // No clear margin (split view, narrow window): hug the far left or right edge, never the middle.
      const strip = Math.min(28, (free[1] - free[0]) / 4);
      return Math.random() < 0.5 ? rnd(free[0], free[0] + strip) : rnd(free[1] - strip, free[1]);
    }
    if (!marginOnly && Math.random() > marginBias) return rnd(free[0], free[1]);
    const total = m.reduce((acc, r) => acc + (r[1] - r[0]), 0);
    let t = Math.random() * total;
    for (const r of m) {
      const w = r[1] - r[0];
      if (t <= w) return r[0] + t;
      t -= w;
    }
    return m[0][0];
  }

  /* ---------- shapes ---------- */
  function applyOpacity() {
    if (!layer) return;
    const o = baseOpacity() * (waking ? 1.5 : 1) * (quiet ? 0.35 : 1);
    layer.style.opacity = Math.min(0.5, o).toFixed(3);
  }
  function spawnItem(i) {
    const theme = S().theme;
    const kinds = theme === "mix" ? PACKS : [theme];
    const size = Math.round(rnd(32, 56));
    const g = makeGlyph(kinds[i % kinds.length], size, S().emojis);
    const el = document.createElement("div");
    el.className = "amItem";
    el.innerHTML = g.html;
    el.style.width = el.style.height = `${size}px`;
    if (g.color) el.style.color = g.color;
    el.style.setProperty("--o", rnd(0.6, 0.95).toFixed(2));
    el.style.left = `${pickX(size).toFixed(0)}px`;
    const h = H();
    const travel = h + size * 2.2;
    const dur = rnd(55, 95) * 1000;
    layer.appendChild(el);
    const anim = el.animate(driftPath(h, size, travel, rnd(10, 26), Math.round(rnd(1, 2)), rnd(8, 24), rnd(0, 6.28)), {
      duration: dur,
      iterations: Infinity,
      easing: "linear",
    });
    anim.currentTime = rnd(0, dur);
    anim.playbackRate = rate;
    if (paused()) anim.pause();
    requestAnimationFrame(() => el.classList.add("in"));
    items.push({ el, anim, dur, travel, kind: g.kind, boost: 1, depth: (size / 56) * 0.9 + 0.4 });
  }
  function clearItems() {
    for (const it of items) {
      it.anim.cancel();
      it.el.remove();
    }
    items = [];
  }
  function buildItems() {
    clearItems();
    const n = itemCount();
    for (let i = 0; i < n; i++) spawnItem(i);
  }

  /* ---------- parallax: scrolling anywhere advances the drift ---------- */
  function onScroll(e) {
    const t = e.target;
    if (!(t instanceof Element) || !workspace.contains(t)) return;
    const top = t.scrollTop;
    const prev = lastTop.get(t);
    lastTop.set(t, top);
    markAct();
    if (prev == null) return;
    pendingDy += top - prev;
    if (!scrollQueued) {
      scrollQueued = true;
      requestAnimationFrame(applyScroll);
    }
  }
  function applyScroll() {
    scrollQueued = false;
    const dy = pendingDy;
    pendingDy = 0;
    if (!dy || !running) return;
    for (const it of items) {
      const cur = (it.anim.currentTime || 0) % it.dur;
      const d = ((dy * it.depth * 0.35) / it.travel) * it.dur;
      it.anim.currentTime = (((cur + d) % it.dur) + it.dur) % it.dur;
    }
    if (Math.abs(dy) > 90) quietFor(500);
  }
  function quietFor(ms) {
    quiet = true;
    applyOpacity();
    clearTimeout(quietT);
    quietT = setTimeout(() => {
      quiet = false;
      applyOpacity();
    }, ms);
  }

  /* ---------- speed (smooth wake and calm) ---------- */
  function setRate(r) {
    rate = r;
    for (const it of items) it.anim.playbackRate = r * (it.boost || 1);
  }
  function rampTo(target, ms) {
    cancelAnimationFrame(rampRaf);
    const from = rate;
    const t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / ms);
      setRate(from + (target - from) * (p * p * (3 - 2 * p)));
      if (p < 1) rampRaf = requestAnimationFrame(step);
    };
    rampRaf = requestAnimationFrame(step);
  }

  /* ---------- stall wake-up ---------- */
  function markAct() {
    lastAct = performance.now();
  }
  function wake() {
    waking = true;
    applyOpacity();
    rampTo(targetRate(), 1400);
    ripple();
    lastRipple = performance.now();
    if (S().terms) nextChipAt = performance.now();
    if (S().terms && S().streak !== "off") nextStreakAt = Math.min(nextStreakAt, performance.now() + 1200);
  }
  function calm() {
    waking = false;
    applyOpacity();
    rampTo(targetRate(), 1400);
  }
  function ripple() {
    if (reduced()) return;
    const size = rnd(90, 150);
    const el = document.createElement("div");
    el.className = "amRipple";
    el.style.cssText = `left:${pickX(size).toFixed(0)}px;top:${(rnd(0.2, 0.75) * H()).toFixed(0)}px;width:${size}px;height:${size}px`;
    el.addEventListener("animationend", () => el.remove());
    layer.appendChild(el);
  }

  /** The 1-second heartbeat: stall check, next chip, next zip, and a look at which file is open. */
  function tick() {
    const now = performance.now();
    const idle = (now - lastAct) / 1000;
    if (hasPen() !== penDown && hasPen()) setPen(true);
    const d = getDoc();
    const sig = d ? d.sig : "";
    const key = d ? d.key : "";
    if (key !== sourceKey) {
      sourceKey = key;
      lastSig = sig;
      sourceDirty = false;
      refreshSource(false);
    } else if (sig !== lastSig) {
      lastSig = sig;
      sourceDirty = true; // highlights were added or removed in the same file
    }
    // Reading the page text again is work: wait until the user has paused from annotating.
    if (sourceDirty && idle >= 3) {
      sourceDirty = false;
      refreshSource(true);
    }
    if (paused()) return;
    if (!waking && idle >= S().stall) wake();
    else if (waking && idle < S().stall) calm();
    if (waking && now - lastRipple > 14000) {
      ripple();
      lastRipple = now;
    }
    if (now >= nextBurstAt) {
      burst();
      nextBurstAt = now + rnd(90000, 180000);
    }
    if (S().terms && S().streak !== "off" && now >= nextStreakAt) {
      // A try that finds no room (or nothing to show) is retried soon, not after a full wait.
      nextStreakAt = now + (spawnStreak() ? (S().streak === "often" ? rnd(60000, 110000) : rnd(240000, 420000)) : 8000);
    }
    if (S().terms && now >= nextChipAt) {
      spawnChip();
      nextChipAt = now + (waking ? rnd(8000, 12000) : rnd(20000, 35000) - S().intensity * 80);
    }
  }

  /* ---------- chips: highlights, questions, missed topics, concept notes ---------- */
  const hasAny = () => pools.highlight.length + pools.missed.length + pools.other.length > 0;

  /** The open file's own highlights (PDF) or ==marked== passages (note). */
  function refreshSource(keepChips) {
    const token = ++sourceToken;
    if (!keepChips) {
      clearChips();
      againQueue.length = 0;
    }
    pools.highlight = [];
    const d = getDoc();
    if (!d) return;
    if (d.kind === "note") {
      pools.highlight = extractNoteHighlights(d.text || "").map((h) => ({ ...h, src: "From your highlights", path: d.path }));
      return;
    }
    buildPassages(d.annotations, getPageText, { isStale: () => token !== sourceToken || !running }).then((p) => {
      if (token !== sourceToken || !running) return;
      pools.highlight = p.map((x) => ({ kind: "highlight", text: x.text, title: x.text, src: `From your highlights · page ${x.page}`, page: x.page, id: x.id }));
      nextChipAt = Math.min(nextChipAt, performance.now() + 2500);
    });
  }

  /** Questions, missed topics and concept notes from the vault, plus your own questions. Read once per start. */
  function refreshExtras() {
    if (!loadExtras) return;
    loadExtras()
      .then((x) => {
        if (!running || !x) return;
        pools.missed = x.missed || [];
        pools.other = [...(x.mine || []), ...(x.questions || []), ...(x.concepts || [])];
        nextChipAt = Math.min(nextChipAt, performance.now() + 2500);
      })
      .catch(() => {});
  }

  /** About half from your highlights, a third from missed topics, the rest from questions and concepts. */
  function nextItem() {
    if (againQueue.length) return againQueue.shift();
    const groups = [["highlight", 0.5], ["missed", 0.3], ["other", 0.2]].filter(([k]) => pools[k].length);
    if (!groups.length) return null;
    let t = Math.random() * groups.reduce((acc, [, w]) => acc + w, 0);
    let key = groups[0][0];
    for (const [k, w] of groups) {
      if (t <= w) {
        key = k;
        break;
      }
      t -= w;
    }
    const list = pools[key];
    let p;
    let guard = 0;
    do {
      p = pick(list);
    } while (list.length > 1 && p.title === lastText && ++guard < 6);
    lastText = p.title;
    return p;
  }
  const chipLabel = (p) => (p.text.length > 22 ? `${p.text.slice(0, 21)}…` : p.text);
  const chipTag = (p) => (p.kind === "question" || p.kind === "mine" ? "quiz" : p.kind === "missed" ? "missed" : "open");

  function makeChip(p, { streak = false } = {}) {
    const el = document.createElement("button");
    el.type = "button";
    el.className = `amChip${p.answer ? " q" : ""}${streak ? " streak" : ""}`;
    el.tabIndex = -1;
    const label = document.createElement("span");
    label.textContent = chipLabel(p);
    const tag = document.createElement("em");
    tag.textContent = chipTag(p);
    if (streak) {
      const emoji = document.createElement("i");
      emoji.textContent = pick(S().emojis?.length ? S().emojis : EMOJI);
      el.append(emoji, label, tag);
    } else el.append(label, tag);
    return el;
  }
  function track(obj, { hover = true } = {}) {
    const { el, anim } = obj;
    chips.add(obj);
    if (hover) {
      el.addEventListener("pointerenter", () => {
        if (!obj.pinned) anim.pause();
      });
      el.addEventListener("pointerleave", () => {
        if (!obj.pinned && !paused()) anim.play();
      });
    }
    el.addEventListener("click", () => (openObj === obj ? closeCard(true) : openCard(obj)));
  }
  const liveDrifting = () => [...chips].filter((c) => !c.streak).length;

  function spawnChip() {
    if (!running || !S().terms || liveDrifting() >= maxChips() || W() < 420) return;
    const p = nextItem();
    if (!p) return;
    const x = pickX(220, { marginOnly: false, marginBias: 1 });
    if (x == null) return;
    const el = makeChip(p);
    el.style.left = `${x.toFixed(0)}px`;
    const h = H();
    const ch = 34;
    const dur = rnd(42, 58) * 1000;
    chipsLayer.appendChild(el);
    const anim = el.animate(driftPath(h, ch, h + ch * 2, rnd(8, 16), 1, 0, rnd(0, 6.28)), { duration: dur, easing: "linear", fill: "forwards" });
    anim.currentTime = rnd(0.3, 0.55) * dur;
    if (paused()) anim.pause();
    const obj = { el, anim, p, pinned: false, dead: false, streak: false };
    anim.onfinish = () => removeChip(obj);
    requestAnimationFrame(() => el.classList.add("in"));
    track(obj);
  }

  /** A chip rides an emoji across the reading area, then settles in the far margin for a while. */
  function spawnStreak() {
    if (!running || !S().terms || paused() || W() < 520) return false;
    if ([...chips].some((c) => c.streak)) return true; // one at a time; check again after the usual wait
    const m = margins(200);
    if (!m) return false;
    const right = m.find((r) => r[0] > W() / 2);
    const left = m.find((r) => r[0] < W() / 2);
    const dir = right && left ? (Math.random() < 0.5 ? 1 : -1) : right ? 1 : -1;
    const tgt = dir > 0 ? right : left;
    if (!tgt) return false;
    const p = nextItem();
    if (!p) return false;
    const el = makeChip(p, { streak: true });
    chipsLayer.appendChild(el);
    const w = W();
    const h = H();
    const y0 = rnd(0.18, 0.62) * h;
    const y1 = y0 + rnd(-50, 90);
    const x0 = dir > 0 ? -300 : w + 30;
    const x1 = rnd(tgt[0], tgt[1]);
    const T = (x, y) => `translate3d(${x.toFixed(0)}px,${y.toFixed(0)}px,0)`;
    const anim = el.animate(
      [
        { transform: T(x0, y0), opacity: 0 },
        { transform: T(x0 + (x1 - x0) * 0.12, y0 + (y1 - y0) * 0.1), opacity: 0.9, offset: 0.1 },
        { transform: T(x1, y1), opacity: 1 },
      ],
      { duration: reduced() ? 1200 : 3300, easing: "cubic-bezier(.22,.8,.25,1)", fill: "forwards" },
    );
    const obj = { el, anim, p, pinned: false, dead: false, streak: true };
    anim.onfinish = () => {
      el.classList.add("docked");
      later(function dismiss() {
        if (obj.dead) return;
        if (obj.pinned) later(dismiss, 4000);
        else removeChip(obj);
      }, 18000);
    };
    track(obj, { hover: false });
    return true;
  }
  function removeChip(obj) {
    if (obj.dead) return;
    if (openObj === obj) closeCard(false);
    obj.dead = true;
    chips.delete(obj);
    obj.anim.cancel();
    obj.el.remove();
  }
  function clearChips() {
    for (const c of [...chips]) removeChip(c);
  }

  /* ---------- one shape occasionally zips ahead ---------- */
  function burst() {
    const pool2 = items.filter((i) => i.kind === "emoji");
    const it = pick(pool2.length ? pool2 : items);
    if (!it || paused() || reduced()) return;
    it.boost = 12;
    it.anim.playbackRate = rate * 12;
    later(() => {
      const t0 = performance.now();
      const step = (now) => {
        if (!running || !items.includes(it)) return;
        const p = Math.min(1, (now - t0) / 1600);
        it.boost = 12 - 11 * p;
        it.anim.playbackRate = rate * it.boost;
        if (p < 1) requestAnimationFrame(step);
        else it.boost = 1;
      };
      requestAnimationFrame(step);
    }, 3000);
  }

  /* ---------- quick view ---------- */
  function buildCard() {
    card = document.createElement("div");
    card.id = "ambientCard";
    card.hidden = true;
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-label", "Quick view");
    card.innerHTML =
      '<button type="button" class="amX" aria-label="Close">×</button>' +
      '<div class="amSrc"></div><div class="amTxt"></div><div class="amBody" hidden></div><div class="amAns" hidden></div>' +
      '<div class="amActs"><button type="button" class="pri amReveal">Show answer</button>' +
      '<button type="button" class="pri amGot">Got it</button>' +
      '<button type="button" class="amAgain">Again</button>' +
      '<button type="button" class="amOpen">Open source ↗</button></div><div class="amNote"></div>';
    card.querySelector(".amX").addEventListener("click", () => closeCard(true));
    card.querySelector(".amReveal").addEventListener("click", () => {
      card.querySelector(".amAns").hidden = false;
      card.querySelector(".amReveal").hidden = true;
    });
    card.querySelector(".amGot").addEventListener("click", () => resolveChip(false));
    card.querySelector(".amAgain").addEventListener("click", () => resolveChip(true));
    card.querySelector(".amOpen").addEventListener("click", () => {
      if (!openObj) return;
      const p = openObj.p;
      if (!p.path && p.page == null) {
        card.querySelector(".amNote").textContent = "This one is your own, so there is nowhere to open.";
        return;
      }
      closeCard(true);
      openSource(p);
    });
    document.body.appendChild(card);
  }
  function openCard(obj) {
    if (openObj && openObj !== obj) closeCard(true);
    openObj = obj;
    obj.pinned = true;
    obj.anim.pause();
    const p = obj.p;
    const q = (sel) => card.querySelector(sel);
    q(".amSrc").textContent = p.src || "";
    q(".amTxt").textContent = p.title || p.text;
    const body = q(".amBody");
    body.textContent = p.body || "";
    body.hidden = !p.body;
    q(".amAns").textContent = p.answer ? `Answer: ${p.answer}` : "";
    q(".amAns").hidden = true;
    q(".amReveal").hidden = !p.answer;
    q(".amOpen").hidden = !p.path && p.page == null;
    q(".amNote").textContent = "";
    // A concept note shows its first line once it is read (only the one you open).
    if (p.kind === "concept" && !p.body && readText) {
      readText(p.path)
        .then((t) => {
          const line = firstDefinition(t);
          if (line) p.body = line;
          if (openObj === obj && line) {
            body.textContent = line;
            body.hidden = false;
          }
        })
        .catch(() => {});
    }
    // A missed topic looks for its note and a practice question the first time it is opened.
    if (p.kind === "missed" && enrich && !p.enriched) {
      body.textContent = "Looking in your notes…";
      body.hidden = false;
      enrich(p)
        .catch(() => {})
        .finally(() => {
          if (openObj !== obj) return;
          q(".amTxt").textContent = p.title || p.text;
          q(".amSrc").textContent = p.src || "";
          body.textContent = p.body || "";
          body.hidden = !p.body;
          q(".amAns").textContent = p.answer ? `Answer: ${p.answer}` : "";
          q(".amReveal").hidden = !p.answer;
          q(".amOpen").hidden = !p.path;
        });
    }
    card.hidden = false;
    requestAnimationFrame(() => card?.classList.add("show"));
  }
  function closeCard(resume) {
    if (!openObj) return;
    const o = openObj;
    openObj = null;
    o.pinned = false;
    card.classList.remove("show");
    later(() => {
      if (!openObj && card) card.hidden = true;
    }, 220);
    if (resume && !o.dead && !o.streak && !paused()) o.anim.play();
  }
  function resolveChip(again) {
    const o = openObj;
    if (!o) return;
    if (again) againQueue.push(o.p);
    else caught++;
    deps.onAnswer?.(again ? "again" : "got");
    closeCard(false);
    o.el.classList.add("gone");
    later(() => removeChip(o), 450);
    if (again && S().terms) nextChipAt = Math.min(nextChipAt, performance.now() + 9000);
  }

  /* ---------- pausing: hidden window, stylus down ---------- */
  function pauseAll() {
    for (const it of items) it.anim.pause();
    for (const c of chips) c.anim.pause();
  }
  function resumeAll() {
    if (paused()) return;
    for (const it of items) it.anim.play();
    for (const c of chips) if (!c.pinned) c.anim.play();
  }
  function setPen(on) {
    if (penDown === on) return;
    penDown = on;
    on ? pauseAll() : resumeAll();
  }
  const onVis = () => {
    if (document.hidden) pauseAll();
    else {
      markAct();
      resumeAll();
    }
  };
  const onDown = (e) => {
    markAct();
    if (openObj && !card.contains(e.target) && !e.target.closest?.(".amChip")) closeCard(true);
    if (e.pointerType === "pen") setPen(true);
  };
  const onUp = (e) => {
    if (penDown && (e.pointerType === "pen" || !hasPen())) setPen(false);
  };
  const onKey = (e) => {
    markAct();
    if (e.key === "Escape") closeCard(true);
    else if (e.target instanceof Element && e.target.closest("textarea,input,[contenteditable]")) quietFor(1500);
  };
  const onResize = () => {
    clearTimeout(resizeT);
    resizeT = setTimeout(() => {
      if (!running || rectKey(workspace.getBoundingClientRect()) === fitKey) return;
      fit();
      clearChips();
      buildItems();
    }, 300);
  };

  /** A new surface (note, Home, board, file viewer, presentation) is activity; shapes carry on untouched. */
  function bodyKey() {
    const b = document.body.classList;
    return ["libraryHome", "boardMode", "note-doc-open", "file-viewer-open", "html-app-open", "presentation", "side-open"]
      .filter((c) => b.contains(c))
      .join(",");
  }
  function onBodyClass() {
    const k = bodyKey();
    if (k === bodySig) return;
    bodySig = k;
    markAct();
    closeCard(false);
    if (paused()) pauseAll();
    else resumeAll();
  }

  /* ---------- start / stop ---------- */
  const ACT = ["wheel", "pointermove", "touchstart"];
  function start() {
    if (running) return;
    running = true;
    waking = false;
    quiet = false;
    penDown = false;
    styleEl = document.createElement("style");
    styleEl.id = "ambientStyle";
    styleEl.textContent = CSS;
    document.head.appendChild(styleEl);
    layer = document.createElement("div");
    layer.id = "ambientLayer";
    layer.setAttribute("aria-hidden", "true");
    chipsLayer = document.createElement("div");
    chipsLayer.id = "ambientChips";
    document.body.append(layer, chipsLayer);
    buildCard();
    fit();
    lastAct = performance.now();
    rate = targetRate();
    bodySig = bodyKey();
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    for (const ev of ACT) window.addEventListener(ev, markAct, { passive: true });
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onDown, { passive: true, capture: true });
    window.addEventListener("pointerup", onUp, { passive: true, capture: true });
    window.addEventListener("pointercancel", onUp, { passive: true, capture: true });
    window.addEventListener("resize", onResize);
    document.addEventListener("visibilitychange", onVis);
    resizeObs = new ResizeObserver(onResize);
    resizeObs.observe(workspace);
    bodyObs = new MutationObserver(onBodyClass);
    bodyObs.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    buildItems();
    requestAnimationFrame(applyOpacity);
    lastSig = null;
    sourceKey = null;
    sourceDirty = false;
    nextChipAt = performance.now() + 3500;
    nextStreakAt = performance.now() + (S().streak === "often" ? 25000 : 120000);
    nextBurstAt = performance.now() + 20000;
    lastRipple = 0;
    tickId = setInterval(tick, 1000);
    tick();
    refreshExtras();
  }
  function stop() {
    if (!running) return;
    running = false;
    sourceToken++;
    clearInterval(tickId);
    for (const id of timers) clearTimeout(id);
    timers.clear();
    clearTimeout(quietT);
    clearTimeout(resizeT);
    cancelAnimationFrame(rampRaf);
    document.removeEventListener("scroll", onScroll, { capture: true });
    for (const ev of ACT) window.removeEventListener(ev, markAct);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("pointerdown", onDown, { capture: true });
    window.removeEventListener("pointerup", onUp, { capture: true });
    window.removeEventListener("pointercancel", onUp, { capture: true });
    window.removeEventListener("resize", onResize);
    document.removeEventListener("visibilitychange", onVis);
    resizeObs?.disconnect();
    bodyObs?.disconnect();
    resizeObs = bodyObs = null;
    openObj = null;
    clearChips();
    clearItems();
    layer?.remove();
    chipsLayer?.remove();
    card?.remove();
    styleEl?.remove();
    layer = chipsLayer = card = styleEl = null;
    pools.highlight = [];
    pools.missed = [];
    pools.other = [];
    againQueue.length = 0;
    pendingDy = 0;
    scrollQueued = false;
  }

  /** For a changed set of your own questions: read the pools again. */
  function reloadExtras() {
    refreshExtras();
  }

  /** Settings changed while on (style, liveliness, chips on/off, wake time). */
  function applySettings(changed = {}) {
    if (!running) return;
    applyOpacity();
    rampTo(targetRate(), 400);
    if ("theme" in changed || "intensity" in changed || "emojis" in changed) buildItems();
    if ("questions" in changed) {
      const drifting = [...chips].filter((c) => !c.streak);
      for (const c of drifting.slice(maxChips())) removeChip(c);
    }
    if ("streak" in changed) nextStreakAt = performance.now() + (S().streak === "often" ? 25000 : 120000);
    if ("terms" in changed) {
      if (!S().terms) clearChips();
      else nextChipAt = performance.now() + 2000;
    }
  }

  return {
    start,
    stop,
    applySettings,
    reloadExtras,
    isRunning: () => running,
    /** For checks: what is alive right now. */
    stats: () => ({ running, shapes: items.length, chips: chips.size, passages: pools.highlight.length + pools.missed.length + pools.other.length, pools: { highlight: pools.highlight.length, missed: pools.missed.length, other: pools.other.length }, streaks: [...chips].filter((c) => c.streak).length, caught, timers: running ? 1 + timers.size : 0 }),
  };
}
