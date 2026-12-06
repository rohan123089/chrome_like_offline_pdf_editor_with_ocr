/**
 * Paper & Ink: appearance prefs, motion helpers, and the token / contrast scripts.
 * Run: node tests/look-tests.mjs
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createNodeHarness } from "./node-harness.mjs";
import {
  DEFAULT_APPEARANCE, normalizeAppearance, resolveDark, paintAppearance, createAppearance, loadAppearance, STORAGE_KEY,
} from "../js/ui/appearance.js";
import { parseTime, flipDelta, flip, lift, prefersReducedMotion } from "../js/ui/motion.js";

const require = createRequire(import.meta.url);
const contrast = require("../scripts/check-contrast.cjs");
const tokens = require("../scripts/check-tokens.cjs");
const { test, finish, assert, assertEq } = createNodeHarness("look");

// ── tiny DOM fakes ─────────────────────────────────────────────
function fakeDoc() {
  const attrs = {};
  const classes = new Set();
  return {
    documentElement: { setAttribute: (k, v) => (attrs[k] = v), getAttribute: (k) => attrs[k] ?? null },
    body: { classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)), contains: (c) => classes.has(c) } },
    attrs,
    classes,
  };
}
function fakeStorage(seed = {}) {
  const m = new Map(Object.entries(seed));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), m };
}
const win = (dark = false, reduced = false) => ({
  matchMedia: (q) => ({ matches: q.includes("reduced-motion") ? reduced : dark, addEventListener() {} }),
});

// ── appearance ─────────────────────────────────────────────────
await test("Classic and light stay the default until Rohan flips it", () => {
  assertEq(DEFAULT_APPEARANCE.look, "classic");
  assertEq(DEFAULT_APPEARANCE.mode, "light");
  assertEq(JSON.stringify(normalizeAppearance(null)), JSON.stringify({ look: "classic", mode: "light" }));
  assertEq(normalizeAppearance({ look: "neon", mode: "blue" }).look, "classic");
});

await test("match device follows the device, light and dark ignore it", () => {
  assert(resolveDark("auto", true));
  assert(!resolveDark("auto", false));
  assert(resolveDark("dark", false));
  assert(!resolveDark("light", true));
});

await test("paintAppearance sets data-theme, data-mode and the body dark class", () => {
  const d = fakeDoc();
  const dark = paintAppearance({ look: "paper", mode: "dark" }, { root: d.documentElement, body: d.body });
  assert(dark);
  assertEq(d.attrs["data-theme"], "paper");
  assertEq(d.attrs["data-mode"], "dark");
  assert(d.classes.has("dark"));
  paintAppearance({ look: "classic", mode: "light" }, { root: d.documentElement, body: d.body });
  assertEq(d.attrs["data-theme"], "classic");
  assert(!d.classes.has("dark"));
});

await test("controller saves the choice and reloads it", () => {
  const d = fakeDoc();
  const store = fakeStorage();
  const a = createAppearance({ doc: d, win: win(), storage: store });
  a.init();
  a.set({ look: "paper" });
  assertEq(JSON.parse(store.m.get(STORAGE_KEY)).look, "paper");
  assertEq(loadAppearance(store).look, "paper");
  a.set({ mode: "auto" });
  assertEq(d.attrs["data-mode"], "light");
  const b = createAppearance({ doc: fakeDoc(), win: win(true), storage: store });
  b.init();
  assert(b.isDark(), "auto + dark device = dark");
});

await test("old Dark mode button still toggles, and keeps the look", () => {
  const d = fakeDoc();
  const a = createAppearance({ doc: d, win: win(), storage: fakeStorage() });
  a.set({ look: "paper" });
  a.toggleDark();
  assert(d.classes.has("dark"));
  assertEq(a.get().look, "paper");
  a.toggleDark();
  assert(!d.classes.has("dark"));
});

await test("a broken saved value falls back to the default", () => {
  assertEq(loadAppearance(fakeStorage({ [STORAGE_KEY]: "{not json" })).look, "classic");
});

// ── motion ─────────────────────────────────────────────────────
await test("parseTime reads ms, s and junk", () => {
  assertEq(parseTime("200ms"), 200);
  assertEq(parseTime(" 0.28s "), 280);
  assertEq(parseTime(""), 0);
  assertEq(parseTime("fast"), 0);
});

await test("flipDelta is the move from the old place, and null when nothing moved", () => {
  const d = flipDelta({ left: 100, top: 50, width: 200, height: 100 }, { left: 40, top: 10, width: 200, height: 100 });
  assertEq(d.dx, 60);
  assertEq(d.dy, 40);
  assertEq(flipDelta({ left: 5, top: 5, width: 10, height: 10 }, { left: 5.2, top: 5.1, width: 10, height: 10 }), null);
});

function fakeEl(rects) {
  let i = 0;
  const calls = [];
  const el = {
    dataset: {},
    style: {},
    ownerDocument: { defaultView: { getComputedStyle: () => ({ getPropertyValue: (n) => ({ "--dur-flip": "200ms", "--dur-lift": "120ms", "--dur-settle": "200ms", "--ease-flip": "ease-out", "--lift-y": "2px", "--grow": "1.02" })[n] || "" }) } },
    getBoundingClientRect: () => rects[Math.min(i++, rects.length - 1)],
    animate: (frames, opts) => (calls.push({ frames, opts }), { frames, opts }),
    calls,
  };
  return el;
}

await test("flip slides a moved item with the token duration and animates only transform", () => {
  const el = fakeEl([{ left: 0, top: 100, width: 50, height: 50 }, { left: 0, top: 0, width: 50, height: 50 }]);
  const started = flip([el], () => {}, win());
  assertEq(started.length, 1);
  assertEq(el.calls[0].opts.duration, 200);
  for (const f of el.calls[0].frames) assertEq(Object.keys(f).filter((k) => k !== "transformOrigin" && k !== "transform").length, 0);
});

await test("reduced motion turns flip into a fade", () => {
  const el = fakeEl([{ left: 0, top: 100, width: 50, height: 50 }, { left: 0, top: 0, width: 50, height: 50 }]);
  el.ownerDocument.defaultView.matchMedia = win(false, true).matchMedia;
  const old = globalThis.matchMedia;
  globalThis.matchMedia = win(false, true).matchMedia;
  try {
    assert(prefersReducedMotion());
    flip([el], () => {});
    const frames = el.calls[0].frames;
    assert(frames.every((f) => "opacity" in f && !("transform" in f)), "fade only");
  } finally {
    globalThis.matchMedia = old;
  }
});

await test("lift raises by --lift-y and grows by --grow", () => {
  const el = fakeEl([{ left: 0, top: 0, width: 1, height: 1 }]);
  lift(el);
  assertEq(el.style.transform, "translateY(-2px) scale(1.02)");
  assertEq(el.dataset.lifted, "1");
  assertEq(el.calls[0].opts.duration, 120);
});

await test("motion.js exports flip and lift only (no settle)", async () => {
  const mod = await import("../js/ui/motion.js");
  assert(typeof mod.flip === "function");
  assert(typeof mod.lift === "function");
  assertEq(typeof mod.settle, "undefined");
});

// ── scripts ────────────────────────────────────────────────────
await test("contrast: every Paper & Ink pair in tokens.css passes", () => {
  const css = fs.readFileSync(new URL("../tokens.css", import.meta.url), "utf8");
  const { failures, lines } = contrast.check(css);
  assertEq(failures.length, 0, failures.join("; "));
  assert(lines.length >= 40);
});

await test("contrast: plain muted fails on tints in light, and the picked secondary passes", () => {
  const light = { "--muted": "#6B6358", "--color-text": "#1F1B16", "--tint-butter": "#F3E7B8", "--tint-blush": "#F2D5CC", "--tint-sage": "#D7E3CB", "--tint-sky": "#D3E1EA", "--tint-lilac": "#E1D9EA", "--tint-teal": "#CDE3DF", "--tint-rose": "#F0CFD8" };
  assert(contrast.ratio("#6B6358", "#F0CFD8") < 4.5, "muted on rose fails, as the plan says");
  const picked = contrast.pickInk2(light);
  for (const k of Object.keys(light).filter((k) => k.startsWith("--tint-"))) assert(contrast.ratio(picked, light[k]) >= 4.5, `${picked} on ${k}`);
  assert(contrast.luminance(picked) < contrast.luminance("#6B6358"), "darker than muted");
});

await test("contrast: a failing pair is reported", () => {
  const css = fs.readFileSync(new URL("../tokens.css", import.meta.url), "utf8").replace("--muted:#6B6358", "--muted:#B0A89A");
  assert(contrast.check(css).failures.length > 0);
});

await test("tokens: the Paper & Ink sets match and the real tokens.css is clean", () => {
  const css = fs.readFileSync(new URL("../tokens.css", import.meta.url), "utf8");
  assertEq(tokens.checkThemes(css).length, 0, tokens.checkThemes(css).join("; "));
  assert(tokens.checkThemes(css.replace("--accent-ink:#17140F;", "")).length > 0, "dark set missing a name is caught");
});

await test("tokens: hex colours, font names, pixel radii and ms durations are caught in a new folder", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kula-tok-"));
  const bad = path.join(dir, "bad.css");
  fs.writeFileSync(bad, ".a{color:#c8441b;font-family:\"Inter\",sans-serif;border-radius:12px;transition:opacity 200ms}\n.b{background:rgba(0,0,0,.4)}\n");
  const rules = new Set(tokens.scanFile(bad).map((h) => h.rule));
  for (const r of ["hex colour", "font name", "pixel radius", "ms duration", "rgb/hsl colour"]) assert(rules.has(r), `missing ${r}`);
  const good = path.join(dir, "good.css");
  fs.writeFileSync(good, ".a{color:var(--ink);font-family:var(--font-ui);border-radius:var(--radius-card);transition:opacity var(--dur-lift) var(--ease-out)}\n#panel{margin:0}\n");
  assertEq(tokens.scanFile(good).length, 0, JSON.stringify(tokens.scanFile(good)));
  fs.rmSync(dir, { recursive: true, force: true });
});

await test("tokens: js/ui is clean", () => {
  for (const f of ["motion.js", "appearance.js", "appearanceBoot.js"]) {
    const hits = tokens.scanFile(new URL(`../js/ui/${f}`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1").replace(/%20/g, " "));
    assertEq(hits.length, 0, `${f}: ${JSON.stringify(hits)}`);
  }
});

await test("tool pages do not use inset:auto which parks Inbox/Keep/To-do off-screen", () => {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1").replace(/%20/g, " ")), "..");
  const src = fs.readFileSync(path.join(root, "js/ui/tools.js"), "utf8");
  const rule = src.match(/\.isPage\{[^}]+\}/)?.[0] || "";
  assert(rule.includes("right:auto!important") && rule.includes("bottom:auto!important"), "isPage clears only right/bottom so placePage can set top/left/width/height");
  assert(!/inset\s*:\s*auto/.test(rule), "isPage must not set inset:auto (overrides placePage top/left)");
  assert(/z-index:\s*10040\s*!important/.test(rule), "isPage z-index must sit above Home chrome");
});

await test("look-shots covers desktop, phone (390x844) and one tablet size", () => {
  const { VIEWPORTS } = require("../scripts/look-viewports.cjs");
  assertEq(VIEWPORTS.length, 3);
  const byId = Object.fromEntries(VIEWPORTS.map((v) => [v.id, v]));
  assertEq(byId.desktop.width, 1280);
  assertEq(byId.desktop.height, 800);
  assertEq(byId.phone.width, 390);
  assertEq(byId.phone.height, 844);
  assert(byId.tablet.width >= 768 && byId.tablet.height >= 1024, "tablet size missing or too small");
  const shots = fs.readFileSync(new URL("../scripts/look-shots.cjs", import.meta.url), "utf8");
  assert(shots.includes('require("./look-viewports.cjs")') || shots.includes("look-viewports"), "look-shots must use shared viewports");
  assert(shots.includes("phone") || shots.includes("VIEWPORTS"), "look-shots must iterate phone size");
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1").replace(/%20/g, " ")), "..");
  const dir = path.join(root, "docs", "look-checks");
  for (const mode of ["light", "dark"]) {
    for (const screen of ["home", "note", "pdf"]) {
      for (const vp of ["phone", "tablet"]) {
        const name = `paper-${mode}-${screen}-${vp}.png`;
        assert(fs.existsSync(path.join(dir, name)), `missing look-shot ${name}`);
      }
    }
  }
});

await test("legacy inboxPanel.js is gone", () => {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1").replace(/%20/g, " ")), "..");
  assert(!fs.existsSync(path.join(root, "js/capture/inboxPanel.js")), "dead inboxPanel.js still on disk");
  const sw = fs.readFileSync(path.join(root, "sw.js"), "utf8");
  assert(!sw.includes("inboxPanel.js"), "sw.js still precaches inboxPanel.js");
});

await test("Paper-dark chrome files no longer carry the worst raw hex fallbacks", () => {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1").replace(/%20/g, " ")), "..");
  const note = fs.readFileSync(path.join(root, "js/noteView.js"), "utf8");
  assert(!/#111827\b/.test(note), "noteView still hard-codes ink #111827");
  assert(!/#fff200\b/.test(note), "noteView still hard-codes highlighter #fff200");
  const ambient = fs.readFileSync(path.join(root, "js/ambient/ambientLayer.js"), "utf8")
    + fs.readFileSync(path.join(root, "js/ambient/ambientControl.js"), "utf8")
    + fs.readFileSync(path.join(root, "js/ambient/ambientGlyphs.js"), "utf8");
  assert(!/#[0-9a-fA-F]{6}\b/.test(ambient), "ambient chrome still has raw hex");
  const shell = fs.readFileSync(path.join(root, "chrome_like_offline_pdf_editor.html"), "utf8");
  assert(!/background:rgba\(32,30,29,/.test(shell), "shell scrims still use Classic cream-ink rgba");
});

finish();
