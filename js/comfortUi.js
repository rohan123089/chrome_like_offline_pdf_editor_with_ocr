/**
 * Comfort panel + command-palette entry for writing / eye comfort (notes first).
 * Prefs live in js/core/writingComfort.js; fonts from js/core/fonts.js.
 */

import { listFonts } from "./core/fonts.js";
import {
  STORAGE_KEY,
  PRESETS,
  applyComfortCssVars,
  getComfort,
  resetComfort,
  setComfort,
} from "./core/writingComfort.js";

const SURFACE = "note";

/**
 * @param {{
 *   openModal: (id: string) => void,
 *   closeModal: (id: string) => void,
 *   status?: (msg: string) => void,
 * }} deps
 */
export function createComfortUi(deps) {
  const { openModal, closeModal, status = () => {} } = deps;
  let wired = false;

  function hasStoredComfort() {
    try {
      return Boolean(globalThis.localStorage?.getItem(STORAGE_KEY));
    } catch {
      return false;
    }
  }

  function applyToDom(comfort = getComfort(SURFACE)) {
    const root = document.documentElement;
    applyComfortCssVars(root, comfort);
    // Paper & Ink supplies its own page, ink and fonts until the user chooses their own in Comfort.
    if (root.getAttribute("data-theme") === "paper" && !hasStoredComfort()) {
      for (const v of ["--comfort-page", "--comfort-ink", "--comfort-font-writing", "--comfort-font-app", "--comfort-font-mono", "--font-body"]) root.style.removeProperty(v);
      return;
    }
    // App font affects chrome when the user has engaged Comfort.
    if (comfort?.appFontId) {
      const appStack = document.documentElement.style.getPropertyValue("--comfort-font-app");
      if (appStack) document.documentElement.style.setProperty("--font-body", appStack);
    }
  }

  function fillSelect(sel, group, value) {
    if (!sel) return;
    const opts = group === "writing"
      ? [...listFonts({ group: "serif" }), ...listFonts({ group: "sans" }), ...listFonts({ group: "reading-aid" })]
      : group === "app"
        ? listFonts({ group: "sans" })
        : listFonts({ group: "mono" });
    sel.replaceChildren(
      ...opts.map((f) => {
        const opt = document.createElement("option");
        opt.value = f.id;
        opt.textContent = f.family;
        opt.style.fontFamily = f.cssFamily;
        return opt;
      }),
    );
    if (value && [...sel.options].some((o) => o.value === value)) sel.value = value;
  }

  function readForm() {
    const checked = /** @type {HTMLInputElement|null} */ (document.querySelector('input[name="comfortPreset"]:checked'));
    const preset = checked?.value || "custom";
    return {
      preset: /** @type {'standard'|'comfort'|'dim'|'custom'} */ (preset),
      fontId: /** @type {HTMLSelectElement} */ ($("comfortWritingFont"))?.value,
      appFontId: /** @type {HTMLSelectElement} */ ($("comfortAppFont"))?.value,
      monoFontId: /** @type {HTMLSelectElement} */ ($("comfortMonoFont"))?.value,
      fontSizePx: Number($("comfortFontSize")?.value) || 16,
      lineHeight: Number($("comfortLineHeight")?.value) || 1.65,
      pageColor: $("comfortPageColor")?.value || "#FFFFFF",
      textColor: $("comfortTextColor")?.value || "#1F1B16",
    };
  }

  function writeForm(c) {
    const radio = document.querySelector(`input[name="comfortPreset"][value="${cssEscape(c.preset === "custom" ? "standard" : c.preset)}"]`);
    if (c.preset !== "custom" && radio) /** @type {HTMLInputElement} */ (radio).checked = true;
    if (c.preset === "custom") {
      document.querySelectorAll('input[name="comfortPreset"]').forEach((el) => {
        /** @type {HTMLInputElement} */ (el).checked = false;
      });
    }
    fillSelect($("comfortWritingFont"), "writing", c.fontId);
    fillSelect($("comfortAppFont"), "app", c.appFontId);
    fillSelect($("comfortMonoFont"), "mono", c.monoFontId);
    if ($("comfortFontSize")) $("comfortFontSize").value = String(c.fontSizePx);
    if ($("comfortFontSizeVal")) $("comfortFontSizeVal").textContent = `${c.fontSizePx}px`;
    if ($("comfortLineHeight")) $("comfortLineHeight").value = String(c.lineHeight);
    if ($("comfortLineHeightVal")) $("comfortLineHeightVal").textContent = String(c.lineHeight);
    if ($("comfortPageColor")) $("comfortPageColor").value = c.pageColor;
    if ($("comfortTextColor")) $("comfortTextColor").value = c.textColor;
    updatePreview(c);
  }

  function updatePreview(c) {
    const el = $("comfortPreview");
    if (!el) return;
    el.style.background = c.pageColor;
    el.style.color = c.textColor;
    el.style.fontFamily = document.documentElement.style.getPropertyValue("--comfort-font-writing") || "";
    el.style.fontSize = `${c.fontSizePx}px`;
    el.style.lineHeight = String(c.lineHeight);
    el.style.filter = c.brightness != null && c.brightness < 1 ? `brightness(${c.brightness})` : "";
  }

  function liveApply() {
    const partial = readForm();
    // Preset radios expand page/ink/spacing; then overlays size/fonts/colors from the form.
    const next = setComfort(SURFACE, partial);
    applyToDom(next);
    writeForm(next);
  }

  function onPresetChange() {
    const preset = /** @type {HTMLInputElement|null} */ (document.querySelector('input[name="comfortPreset"]:checked'))?.value;
    if (!preset || !PRESETS[preset]) return;
    const next = setComfort(SURFACE, { preset });
    applyToDom(next);
    writeForm(next);
  }

  function wireOnce() {
    if (wired) return;
    wired = true;
    document.querySelectorAll('input[name="comfortPreset"]').forEach((el) => {
      el.addEventListener("change", onPresetChange);
    });
    for (const id of ["comfortWritingFont", "comfortAppFont", "comfortMonoFont", "comfortPageColor", "comfortTextColor"]) {
      $(id)?.addEventListener("change", () => {
        // Keep Comfort/Dim/Standard selected so switching presets can restore these tweaks.
        const next = setComfort(SURFACE, readForm());
        applyToDom(next);
        writeForm(next);
      });
    }
    $("comfortFontSize")?.addEventListener("input", () => {
      const v = Number($("comfortFontSize").value);
      if ($("comfortFontSizeVal")) $("comfortFontSizeVal").textContent = `${v}px`;
      const next = setComfort(SURFACE, readForm());
      applyToDom(next);
      updatePreview(next);
    });
    $("comfortLineHeight")?.addEventListener("input", () => {
      const v = Number($("comfortLineHeight").value);
      if ($("comfortLineHeightVal")) $("comfortLineHeightVal").textContent = String(v);
      const next = setComfort(SURFACE, readForm());
      applyToDom(next);
      updatePreview(next);
    });
    $("comfortResetBtn")?.addEventListener("click", () => {
      const next = resetComfort(SURFACE);
      applyToDom(next);
      writeForm(next);
      status("Comfort reset to Standard.");
    });
    $("comfortCloseBtn")?.addEventListener("click", () => closeModal("comfortModal"));
    $("comfortApplyBtn")?.addEventListener("click", () => {
      liveApply();
      closeModal("comfortModal");
      status("Comfort applied to notes.");
    });
  }

  function open() {
    wireOnce();
    writeForm(getComfort(SURFACE));
    openModal("comfortModal");
  }

  function initFromStorage() {
    if (!hasStoredComfort()) return;
    applyToDom(getComfort(SURFACE));
  }

  /** Re-apply stored Comfort after switching notes / Reading↔Live↔Word↔Source. */
  function reapply() {
    applyToDom(getComfort(SURFACE));
  }

  return { open, applyToDom, initFromStorage, reapply, hasStoredComfort };
}

/**
 * Tiny command palette — searchable app commands (Comfort, …).
 * @param {{
 *   commands: Array<{ id: string, label: string, keywords?: string, when?: () => boolean, run: () => void }>,
 *   dynamic?: (query: string) => { items: Array<{ id: string, label: string, hint?: string, run: () => void }>, only?: boolean },
 * }} opts
 * `dynamic` adds items made from what's typed (headings, a page number); `only` hides the commands.
 */
export function createCommandPalette(opts) {
  const commands = opts.commands || [];
  let open = false;
  let active = 0;
  let filtered = commands;

  function availableCommands() {
    return commands.filter((c) => {
      try {
        return c.when == null || Boolean(c.when());
      } catch {
        return true;
      }
    });
  }

  const overlay = document.createElement("div");
  overlay.id = "cmdPalette";
  overlay.className = "cmdPalette hidden";
  overlay.innerHTML = `
    <div class="cmdPalettePanel" role="dialog" aria-modal="true" aria-label="Command palette">
      <input type="search" class="cmdPaletteInput" placeholder="Type a command…" aria-label="Command" autocomplete="off" spellcheck="false" />
      <div class="cmdPaletteList" role="listbox"></div>
      <div class="cmdPaletteHint">↑/↓ · Enter run · Esc close · “#” headings · a number goes to that page</div>
    </div>`;
  document.body.append(overlay);
  const input = overlay.querySelector(".cmdPaletteInput");
  const list = overlay.querySelector(".cmdPaletteList");

  function render() {
    list.replaceChildren(
      ...filtered.map((c, i) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `cmdPaletteRow${i === active ? " active" : ""}`;
        btn.setAttribute("role", "option");
        btn.setAttribute("aria-selected", i === active ? "true" : "false");
        btn.textContent = c.label;
        if (c.hint) {
          const hint = document.createElement("span");
          hint.className = "cmdPaletteRowHint";
          hint.textContent = c.hint;
          btn.append(hint);
        }
        btn.addEventListener("click", () => run(i));
        return btn;
      }),
    );
  }

  function filter(q) {
    const needle = String(q || "").trim().toLowerCase();
    let extra = { items: [], only: false };
    try {
      extra = opts.dynamic?.(String(q || "")) || extra;
    } catch {
      /* a provider's problem never breaks the palette */
    }
    const pool = extra.only ? [] : availableCommands();
    filtered = [
      ...(extra.items || []),
      ...(!needle ? pool.slice() : pool.filter((c) => `${c.label} ${c.keywords || ""} ${c.id}`.toLowerCase().includes(needle))),
    ];
    active = 0;
    render();
  }

  function run(i) {
    const c = filtered[i];
    hide();
    if (c) c.run();
  }

  function show() {
    open = true;
    overlay.classList.remove("hidden");
    filter("");
    input.value = "";
    input.focus();
  }

  function hide() {
    open = false;
    overlay.classList.add("hidden");
  }

  input.addEventListener("input", () => filter(input.value));
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      hide();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      active = Math.min(filtered.length - 1, active + 1);
      render();
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      active = Math.max(0, active - 1);
      render();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      run(active);
    }
  });
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) hide();
  });

  return {
    show,
    hide,
    isOpen: () => open,
    /** Every command (with its `when` guard), for hotkeys. */
    list: () => commands.slice(),
    openComfort: () => {
      const c = commands.find((x) => x.id === "comfort");
      if (c) c.run();
    },
  };
}

function $(id) {
  return document.getElementById(id);
}

function cssEscape(s) {
  return String(s).replace(/"/g, "");
}
