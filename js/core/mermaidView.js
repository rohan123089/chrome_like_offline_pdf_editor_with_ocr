/**
 * ```mermaid blocks drawn as diagrams: themed to match the app (light and dark), sized to the
 * note's width without shrinking tall diagrams, zoom (Ctrl+wheel or buttons) and drag-to-pan,
 * a full-window view, copy as an image, and the code one click away. Mermaid loads on first use.
 */

let libPromise = null;
let queue = Promise.resolve();
let seq = 0;
let configured = "";

const MIN_SCALE = 0.1;
const MAX_SCALE = 8;
const STEP = 1.25;

const PALETTES = {
  light: {
    darkMode: false,
    background: "#f9f4ed",
    primaryColor: "#fff2eb",
    primaryBorderColor: "#d67f48",
    primaryTextColor: "#201e1d",
    secondaryColor: "#f0fae1",
    secondaryBorderColor: "#8fa073",
    secondaryTextColor: "#201e1d",
    tertiaryColor: "#eee7db",
    tertiaryBorderColor: "#a19786",
    tertiaryTextColor: "#201e1d",
    lineColor: "#645c50",
    textColor: "#201e1d",
    mainBkg: "#fff2eb",
    nodeBorder: "#d67f48",
    clusterBkg: "#f5ead8",
    clusterBorder: "#c0b6a5",
    edgeLabelBackground: "#f9f4ed",
    titleColor: "#201e1d",
    noteBkgColor: "#fff2c7",
    noteBorderColor: "#c0a24a",
    noteTextColor: "#201e1d",
    actorBkg: "#fff2eb",
    actorBorder: "#d67f48",
    actorTextColor: "#201e1d",
    actorLineColor: "#82796a",
    signalColor: "#474238",
    signalTextColor: "#201e1d",
    labelBoxBkgColor: "#f0fae1",
    labelBoxBorderColor: "#8fa073",
    activationBkgColor: "#ffe1d0",
    activationBorderColor: "#d67f48",
  },
  dark: {
    darkMode: true,
    background: "#2e2b25",
    primaryColor: "#474238",
    primaryBorderColor: "#f6a06b",
    primaryTextColor: "#f5ead8",
    secondaryColor: "#3d4630",
    secondaryBorderColor: "#8fa073",
    secondaryTextColor: "#f5ead8",
    tertiaryColor: "#3a362f",
    tertiaryBorderColor: "#82796a",
    tertiaryTextColor: "#f5ead8",
    lineColor: "#c0b6a5",
    textColor: "#f5ead8",
    mainBkg: "#474238",
    nodeBorder: "#f6a06b",
    clusterBkg: "#3a362f",
    clusterBorder: "#645c50",
    edgeLabelBackground: "#3a362f",
    titleColor: "#f5ead8",
    noteBkgColor: "#4a3d12",
    noteBorderColor: "#a38a3a",
    noteTextColor: "#f5ead8",
    actorBkg: "#474238",
    actorBorder: "#f6a06b",
    actorTextColor: "#f5ead8",
    actorLineColor: "#a19786",
    signalColor: "#dcd3c4",
    signalTextColor: "#f5ead8",
    labelBoxBkgColor: "#3d4630",
    labelBoxBorderColor: "#8fa073",
    activationBkgColor: "#643312",
    activationBorderColor: "#f6a06b",
  },
};

const SERIES = {
  light: {
    pie: ["#d67f48", "#8fa073", "#d4b14f", "#7f93ab", "#b2622d", "#a3b98a", "#c49a6c", "#9b8fb8", "#e0a37a", "#6f8a6a", "#b8a47a", "#8c7a6a"],
    scale: ["#ffe1d0", "#e1eecc", "#f6e7b8", "#dfe6ef", "#f8d2b8", "#d6e5c3", "#eedcc6", "#e4def0", "#fbe3d3", "#d3e0d1", "#ece2cc", "#e2d8cf"],
  },
  dark: {
    pie: ["#f6a06b", "#a9bb8a", "#e0c46a", "#9db0c8", "#d67f48", "#7e9466", "#d3ad80", "#b3a6d3", "#c47a4a", "#8fae88", "#cdb98d", "#a6917e"],
    scale: ["#643312", "#3d4630", "#5a4a1c", "#34404d", "#7a3f1c", "#36452e", "#5a4630", "#463f57", "#6b3d22", "#2f4232", "#4f4630", "#4a3f37"],
  },
};

for (const [name, p] of Object.entries(PALETTES)) {
  const { pie, scale } = SERIES[name];
  pie.forEach((c, i) => (p[`pie${i + 1}`] = c));
  scale.forEach((c, i) => {
    p[`cScale${i}`] = c;
    p[`cScaleLabel${i}`] = p.textColor;
  });
  Object.assign(p, {
    pieStrokeColor: p.background,
    pieStrokeWidth: "2px",
    pieOuterStrokeColor: p.background,
    pieOuterStrokeWidth: "2px",
    pieOpacity: "1",
    pieTitleTextColor: p.textColor,
    pieLegendTextColor: p.textColor,
    pieSectionTextColor: "#201e1d",
  });
}

const isDark = () => Boolean(document.body?.classList.contains("dark"));

function loadMermaid() {
  libPromise ||= import("../../libs/mermaid/mermaid.esm.min.mjs").then((mod) => mod.default || mod);
  libPromise.catch(() => {
    libPromise = null;
  });
  return libPromise;
}

function configure(mermaid, font) {
  const dark = isDark();
  const key = `${dark}|${font}`;
  if (key === configured) return;
  configured = key;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    suppressErrorRendering: true,
    theme: "base",
    darkMode: dark,
    fontFamily: font,
    // SVG text instead of HTML labels, so "Copy image" can draw the diagram onto a canvas.
    htmlLabels: false,
    themeVariables: { ...PALETTES[dark ? "dark" : "light"], fontFamily: font, fontSize: "15px" },
    flowchart: { curve: "basis", padding: 14, nodeSpacing: 46, rankSpacing: 52, wrappingWidth: 240, useMaxWidth: false },
    sequence: { useMaxWidth: false, mirrorActors: false },
    gantt: { useMaxWidth: false },
    journey: { useMaxWidth: false },
    class: { useMaxWidth: false },
    state: { useMaxWidth: false },
    er: { useMaxWidth: false },
    pie: { useMaxWidth: false },
    mindmap: { useMaxWidth: false },
    timeline: { useMaxWidth: false },
    gitGraph: { useMaxWidth: false },
  });
}

/** One render at a time: Mermaid keeps global state while it draws. */
function draw(source, font) {
  const job = queue.then(async () => {
    const mermaid = await loadMermaid();
    await document.fonts?.ready;
    configure(mermaid, font);
    const id = `obsMmd${++seq}`;
    try {
      const { svg } = await mermaid.render(id, source);
      return svg;
    } finally {
      document.getElementById(id)?.remove();
      document.getElementById(`d${id}`)?.remove();
    }
  });
  queue = job.catch(() => {});
  return job;
}

function naturalSize(svg) {
  const vb = svg.viewBox?.baseVal;
  if (vb?.width && vb?.height) return { w: vb.width, h: vb.height };
  const box = svg.getBBox?.();
  return { w: box?.width || 300, h: box?.height || 150 };
}

function button(label, title, onClick, cls = "") {
  const b = document.createElement("button");
  b.type = "button";
  b.className = `mmdBtn${cls ? ` ${cls}` : ""}`;
  b.textContent = label;
  b.title = title;
  b.setAttribute("aria-label", title);
  b.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    onClick(b);
  });
  return b;
}

function flash(btn, text) {
  const was = btn.dataset.label || btn.textContent;
  btn.dataset.label = was;
  btn.textContent = text;
  clearTimeout(btn._flash);
  btn._flash = setTimeout(() => {
    btn.textContent = was;
  }, 1400);
}

/**
 * Zoom and pan for one diagram. `inline` (in the note): wheel scrolls the note unless Ctrl is
 * held, and dragging only pans once zoomed in. Full-window: wheel zooms, drag always pans.
 */
function panZoom(stage, svg, { inline, onChange }) {
  const canvas = svg.parentElement;
  const { w, h } = naturalSize(svg);
  let s = 1;
  let x = 0;
  let y = 0;
  let fitted = true;
  const pad = inline ? 12 : 32;

  function apply() {
    svg.setAttribute("width", String(Math.max(1, Math.round(w * s))));
    svg.setAttribute("height", String(Math.max(1, Math.round(h * s))));
    canvas.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    stage.classList.toggle("mmdZoomed", !fitted);
    onChange?.(s, fitted);
  }

  function fit() {
    const sw = stage.clientWidth - pad * 2;
    if (inline) {
      s = Math.min(1, Math.max(MIN_SCALE, sw / w));
      const height = `${Math.round(h * s + pad * 2)}px`;
      if (stage.style.height !== height) {
        stage.style.height = height;
        stage.dispatchEvent(new Event("mmdresize", { bubbles: true }));
      }
    } else {
      const sh = stage.clientHeight - pad * 2;
      s = Math.min(2, Math.max(MIN_SCALE, Math.min(sw / w, sh / h)));
    }
    x = (stage.clientWidth - w * s) / 2;
    y = inline ? pad : (stage.clientHeight - h * s) / 2;
    fitted = true;
    apply();
  }

  function zoomAt(factor, cx = stage.clientWidth / 2, cy = stage.clientHeight / 2) {
    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, s * factor));
    if (next === s) return;
    x = cx - ((cx - x) * next) / s;
    y = cy - ((cy - y) * next) / s;
    s = next;
    fitted = false;
    apply();
  }

  stage.addEventListener(
    "wheel",
    (event) => {
      if (inline && !event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const r = stage.getBoundingClientRect();
      zoomAt(Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015)), event.clientX - r.left, event.clientY - r.top);
    },
    { passive: false },
  );

  let drag = null;
  stage.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || (inline && fitted)) return;
    event.preventDefault();
    event.stopPropagation();
    drag = { id: event.pointerId, sx: event.clientX, sy: event.clientY, x, y };
    stage.setPointerCapture(event.pointerId);
    stage.classList.add("mmdDragging");
  });
  stage.addEventListener("pointermove", (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    x = drag.x + event.clientX - drag.sx;
    y = drag.y + event.clientY - drag.sy;
    fitted = false;
    apply();
  });
  const end = (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    drag = null;
    stage.classList.remove("mmdDragging");
  };
  stage.addEventListener("pointerup", end);
  stage.addEventListener("pointercancel", end);
  // Inside the note editor, a press on a zoomed diagram pans instead of opening its code.
  stage.addEventListener("mousedown", (event) => {
    if (!inline || !fitted) event.stopPropagation();
  });
  stage.addEventListener("dblclick", (event) => {
    event.preventDefault();
    event.stopPropagation();
    fit();
  });

  return {
    fit,
    zoomIn: () => zoomAt(STEP),
    zoomOut: () => zoomAt(1 / STEP),
    get fitted() {
      return fitted;
    },
  };
}

function zoomControls(getPz) {
  const label = document.createElement("span");
  label.className = "mmdZoom";
  label.textContent = "100%";
  const out = button("−", "Zoom out", () => getPz().zoomOut());
  const into = button("+", "Zoom in", () => getPz().zoomIn());
  const fit = button("Fit", "Fit the diagram (or double-click it)", () => getPz().fit());
  return { nodes: [fit, out, label, into], onChange: (s) => (label.textContent = `${Math.round(s * 100)}%`) };
}

async function svgToPng(svg, scale = 2) {
  const { w, h } = naturalSize(svg);
  const clone = svg.cloneNode(true);
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(w));
  clone.setAttribute("height", String(h));
  clone.removeAttribute("style");
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(clone))}`;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = Math.ceil(w * scale);
  c.height = Math.ceil(h * scale);
  const g = c.getContext("2d");
  g.fillStyle = PALETTES[isDark() ? "dark" : "light"].background;
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  const blob = await new Promise((resolve) => c.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("The diagram couldn't be turned into a picture.");
  return blob;
}

async function copyImage(svg, btn) {
  try {
    const blob = await svgToPng(svg);
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    flash(btn, "Copied");
  } catch {
    try {
      await navigator.clipboard.writeText(svg.outerHTML);
      flash(btn, "Copied SVG");
    } catch {
      flash(btn, "Couldn't copy");
    }
  }
}

function openFullWindow(svgSource, title) {
  const overlay = document.createElement("div");
  overlay.className = "mmdOverlay obsMd";
  overlay.tabIndex = -1;
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-label", title);
  const stage = document.createElement("div");
  stage.className = "mmdStage mmdStageFull";
  const canvas = document.createElement("div");
  canvas.className = "mmdCanvas";
  canvas.innerHTML = svgSource;
  stage.append(canvas);
  const svg = canvas.querySelector("svg");
  let pz = null;
  const zoom = zoomControls(() => pz);
  const close = () => {
    overlay.remove();
    document.removeEventListener("keydown", onKey, true);
    restore?.focus?.({ preventScroll: true });
  };
  const onKey = (event) => {
    if (event.key === "Escape") close();
    else if (event.key === "+" || event.key === "=") pz.zoomIn();
    else if (event.key === "-") pz.zoomOut();
    else if (event.key === "0") pz.fit();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  const bar = document.createElement("div");
  bar.className = "mmdBar mmdBarFull";
  const name = document.createElement("span");
  name.className = "mmdTitle";
  name.textContent = title;
  const copy = button("Copy image", "Copy the diagram as a picture", (b) => copyImage(svg, b));
  const shut = button("Close", "Close (Esc)", close, "mmdClose");
  bar.append(name, ...zoom.nodes, copy, shut);
  overlay.append(bar, stage);
  const restore = document.activeElement;
  document.body.append(overlay);
  document.addEventListener("keydown", onKey, true);
  pz = panZoom(stage, svg, { inline: false, onChange: zoom.onChange });
  pz.fit();
  overlay.focus({ preventScroll: true });
}

/* ---------- mounting in a note ---------- */

const mounted = new Set();
let resizeObs = null;
let themeObs = null;

function watchTheme() {
  if (themeObs || typeof MutationObserver === "undefined" || !document.body) return;
  let wasDark = isDark();
  themeObs = new MutationObserver(() => {
    if (isDark() === wasDark) return;
    wasDark = isDark();
    for (const fig of [...mounted]) {
      if (fig.isConnected) fig._mmdRender?.();
      else forget(fig);
    }
  });
  themeObs.observe(document.body, { attributes: true, attributeFilter: ["class"] });
}

function forget(fig) {
  mounted.delete(fig);
  if (fig._mmdStage) resizeObs?.unobserve(fig._mmdStage);
}

function observeSize(fig, stage) {
  resizeObs ||= new ResizeObserver((entries) => {
    for (const e of entries) {
      const owner = e.target.closest(".obsMermaid");
      if (owner?._mmdPz?.fitted) owner._mmdPz.fit();
    }
  });
  if (fig._mmdStage && fig._mmdStage !== stage) resizeObs.unobserve(fig._mmdStage);
  fig._mmdStage = stage;
  resizeObs.observe(stage);
}

function errorText(error) {
  const msg = String(error?.message || error || "Unknown error").replace(/^Error:\s*/, "").trim();
  return msg.length > 1200 ? `${msg.slice(0, 1200)}…` : msg;
}

/**
 * Draws one `.obsMermaid` placeholder (from renderObsidianHtml) in place. Safe to call again:
 * it redraws (the theme changed) with the same source.
 * @param {HTMLElement} fig
 */
export async function mountMermaid(fig) {
  const srcEl = fig.querySelector(".obsMermaidSrc");
  const source = fig._mmdSource ?? srcEl?.textContent ?? "";
  fig._mmdSource = source;
  if (!source.trim()) return;
  const font = getComputedStyle(fig).fontFamily || "system-ui, sans-serif";
  const my = (fig._mmdToken = (fig._mmdToken || 0) + 1);
  fig._mmdRender = () => mountMermaid(fig);
  let svgText;
  try {
    svgText = await draw(source, font);
  } catch (error) {
    if (my !== fig._mmdToken) return;
    showError(fig, source, error);
    return;
  }
  if (my !== fig._mmdToken || !fig.isConnected) return;

  const stage = document.createElement("div");
  stage.className = "mmdStage";
  const canvas = document.createElement("div");
  canvas.className = "mmdCanvas";
  canvas.innerHTML = svgText;
  stage.append(canvas);
  const svg = canvas.querySelector("svg");
  if (!svg) {
    showError(fig, source, new Error("Mermaid didn't return a diagram."));
    return;
  }
  svg.removeAttribute("style");
  svg.setAttribute("aria-hidden", "false");

  const code = sourceBlock(source);
  code.hidden = !fig._mmdShowCode;
  const zoom = zoomControls(() => fig._mmdPz);
  const codeBtn = button("Code", "Show the diagram's Mermaid code", () => {
    code.hidden = !code.hidden;
    fig._mmdShowCode = !code.hidden;
    codeBtn.setAttribute("aria-pressed", String(!code.hidden));
  });
  codeBtn.setAttribute("aria-pressed", String(!code.hidden));
  const copy = button("Copy image", "Copy the diagram as a picture", (b) => copyImage(svg, b));
  const expand = button("Expand", "Open the diagram full-window (zoom with the wheel, drag to pan)", () =>
    openFullWindow(svg.outerHTML, diagramTitle(svg, source)),
  );
  const bar = document.createElement("div");
  bar.className = "mmdBar";
  bar.append(...zoom.nodes, codeBtn, copy, expand);
  // In the note editor, a press on the toolbar mustn't move the caret into the code.
  for (const type of ["mousedown", "pointerdown"]) bar.addEventListener(type, (event) => event.stopPropagation());

  fig.classList.remove("mmdError");
  fig.classList.add("mmdReady");
  fig.replaceChildren(stage, bar, code);
  fig._mmdPz = panZoom(stage, svg, { inline: true, onChange: zoom.onChange });
  fig._mmdPz.fit();
  observeSize(fig, stage);
  mounted.add(fig);
  watchTheme();
}

function sourceBlock(source) {
  const pre = document.createElement("pre");
  pre.className = "obsMermaidSrc";
  const code = document.createElement("code");
  code.textContent = source;
  pre.append(code);
  return pre;
}

function diagramTitle(svg, source) {
  const t = svg.querySelector("title")?.textContent?.trim() || /^\s*title\s*:?\s*(.+)$/m.exec(source)?.[1]?.trim();
  return t || "Mermaid diagram";
}

function showError(fig, source, error) {
  const box = document.createElement("div");
  box.className = "mmdErrorBox";
  const head = document.createElement("div");
  head.className = "mmdErrorHead";
  head.textContent = "This diagram has a mistake, so it can't be drawn.";
  const msg = document.createElement("pre");
  msg.className = "mmdErrorMsg";
  msg.textContent = errorText(error);
  box.append(head, msg);
  fig.classList.remove("mmdReady");
  fig.classList.add("mmdError");
  fig.replaceChildren(box, sourceBlock(source));
  forget(fig);
  mounted.add(fig);
  fig._mmdRender = () => mountMermaid(fig);
  watchTheme();
}

/** Draws every Mermaid placeholder in a rendered note. */
export function renderMermaidIn(container) {
  const figs = [...container.querySelectorAll(".obsMermaid:not(.mmdReady):not(.mmdError)")];
  return Promise.all(figs.map((fig) => mountMermaid(fig).catch(() => {})));
}
