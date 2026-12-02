(() => {
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __esm = (fn, res, err) => function __init() {
    if (err) throw err[0];
    try {
      return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
    } catch (e) {
      throw err = [e], e;
    }
  };
  var __commonJS = (cb, mod) => function __require() {
    try {
      return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
    } catch (e) {
      throw mod = 0, e;
    }
  };

  // ../mnt/chrome_like_offline_pdf_editor_with_ocr/chrome_like_offline_pdf_editor_with_ocr/js/home/homeModel.js
  function isPdfName(name) {
    return /\.pdf$/i.test(String(name || ""));
  }
  function isMdName(name) {
    return /\.md$/i.test(String(name || ""));
  }
  function isTextName(name) {
    return /\.txt$/i.test(String(name || ""));
  }
  function isJsonName(name) {
    return /\.json$/i.test(String(name || ""));
  }
  function isYamlName(name) {
    return /\.ya?ml$/i.test(String(name || ""));
  }
  function isTomlName(name) {
    return /\.toml$/i.test(String(name || ""));
  }
  function isCsvName(name) {
    return /\.csv$/i.test(String(name || ""));
  }
  function isHtmlName(name) {
    return /\.html?$/i.test(String(name || ""));
  }
  function isNoteName(name) {
    return isMdName(name) || isTextName(name) || isJsonName(name) || isYamlName(name) || isTomlName(name) || isCsvName(name) || isHtmlName(name);
  }
  function extLabel(name) {
    const m = /\.([a-z0-9]{1,6})$/i.exec(String(name || ""));
    return m ? m[1].toUpperCase() : "FILE";
  }
  function startOfDay(ms) {
    const d = new Date(ms);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }
  function folderHue(name) {
    let h = 2166136261;
    const s = String(name || "").toLowerCase();
    for (let i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return Math.abs(h) % 360;
  }
  function displayName(fileName) {
    return String(fileName || "").replace(/\.(pdf|md)$/i, "");
  }
  function formatFileSize(n) {
    const b = Number(n) || 0;
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${Math.round(b / 1024)} KB`;
    if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(b < 10 * 1024 * 1024 ? 1 : 0)} MB`;
    return `${(b / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  }
  function formatWhen(ms, now = Date.now()) {
    const t = Number(ms) || 0;
    if (!t) return "";
    const diff = now - t;
    if (diff < 6e4) return "Just now";
    if (diff < 36e5) return `${Math.floor(diff / 6e4)}m ago`;
    if (t >= startOfDay(now)) return `${Math.floor(diff / 36e5)}h ago`;
    if (diff < 7 * DAY) return `${Math.max(1, Math.round(diff / DAY))}d ago`;
    return new Date(t).toLocaleDateString();
  }
  function countLabel(pdfCount, mdCount = 0, otherCount = 0) {
    const parts = [];
    if (pdfCount || !mdCount && !otherCount) parts.push(`${pdfCount} PDF${pdfCount === 1 ? "" : "s"}`);
    if (mdCount) parts.push(`${mdCount} note${mdCount === 1 ? "" : "s"}`);
    if (otherCount) parts.push(`${otherCount} other`);
    return parts.join(" \xB7 ");
  }
  function readingProgress(stats) {
    const pages = Number(stats?.pageCount) || 0;
    const last = Number(stats?.lastPage) || 0;
    if (!pages || !last) return null;
    return Math.max(0, Math.min(1, last / pages));
  }
  var collator, DAY, FRECENCY_BUCKETS;
  var init_homeModel = __esm({
    "../mnt/chrome_like_offline_pdf_editor_with_ocr/chrome_like_offline_pdf_editor_with_ocr/js/home/homeModel.js"() {
      collator = typeof Intl !== "undefined" ? new Intl.Collator(void 0, { numeric: true, sensitivity: "base" }) : null;
      DAY = 864e5;
      FRECENCY_BUCKETS = [
        [DAY, 100],
        [7 * DAY, 70],
        [30 * DAY, 40],
        [90 * DAY, 20]
      ];
    }
  });

  // ../mnt/chrome_like_offline_pdf_editor_with_ocr/chrome_like_offline_pdf_editor_with_ocr/js/home/homeView.js
  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = v;
      else if (k === "html") node.innerHTML = v;
      else if (k === "style" && typeof v === "object") {
        for (const [prop, val] of Object.entries(v)) node.style.setProperty(prop.startsWith("--") ? prop : prop.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`), val);
      } else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === "dataset") Object.assign(node.dataset, v);
      else node.setAttribute(k, v === true ? "" : String(v));
    }
    for (const child of children.flat()) {
      if (child == null || child === false) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  }
  function iconSpan(name, cls = "homeIco") {
    return el("span", { class: cls, html: icons[name] || "" });
  }
  function tintStyle(name, style = null) {
    const hue = Number.isFinite(style?.hue) ? style.hue : folderHue(name);
    return { "--tint-h": String(hue) };
  }
  function folderGlyph(style, cls) {
    return style?.emoji ? el("span", { class: `${cls} homeEmoji`, text: style.emoji }) : iconSpan("folder", cls);
  }
  function closeMenu() {
    if (!openMenu) return;
    openMenu.remove();
    openMenu = null;
  }
  function showMenu(anchor, items) {
    closeMenu();
    const menu = el("div", { class: "homeMenu", role: "menu" });
    for (const item of items) {
      if (item.divider) {
        menu.append(el("div", { class: "homeMenuDivider" }));
        continue;
      }
      if (item.heading) {
        menu.append(el("div", { class: "homeMenuHeading", text: item.label }));
        continue;
      }
      const row = el(
        "button",
        {
          type: "button",
          role: "menuitem",
          class: `homeMenuItem${item.active ? " current" : ""}${item.danger ? " danger" : ""}`,
          style: item.tint ? tintStyle(item.tint, item.tintStyle) : null,
          "aria-disabled": item.disabled ? "true" : null,
          title: item.title || null,
          onclick: () => {
            if (item.disabled) return;
            closeMenu();
            item.onClick?.();
          }
        },
        item.tintStyle?.emoji ? el("span", { class: "homeTintEmoji", text: item.tintStyle.emoji }) : item.tint ? el("span", { class: "homeTintDot" }) : item.icon ? iconSpan(item.icon) : null,
        el("span", { class: "homeMenuLabel", text: item.label }),
        item.hint ? el("span", { class: "homeMenuHint", text: item.hint }) : null
      );
      menu.append(row);
    }
    document.body.append(menu);
    const rect = anchor instanceof Element ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y };
    const mw = menu.offsetWidth;
    const mh = menu.offsetHeight;
    let left = rect.left;
    let top = rect.bottom + 6;
    if (left + mw > window.innerWidth - 8) left = Math.max(8, window.innerWidth - mw - 8);
    if (top + mh > window.innerHeight - 8) top = Math.max(8, rect.top - mh - 6);
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    openMenu = menu;
    menu.querySelector(".homeMenuItem")?.focus({ preventScroll: true });
    return menu;
  }
  function fileMeta(file, { pages = 0, showFolder = false, now = Date.now() } = {}) {
    const bits = [];
    if (showFolder && file.dirRel) bits.push(file.dirRel.split("/").join(" / "));
    if (file.cloud) bits.push("On Drive only");
    if (pages) bits.push(`${pages} page${pages === 1 ? "" : "s"}`);
    bits.push(formatWhen(file.mtime, now));
    bits.push(formatFileSize(file.size));
    return bits.filter(Boolean).join(" \xB7 ");
  }
  function statusDots(file, stats, cls = "homeDots") {
    const dots = [];
    const n = Number(stats?.annotationCount) || 0;
    if (n) dots.push(["annot", `${n} annotation${n === 1 ? "" : "s"}`]);
    if (stats?.unsaved) dots.push(["unsaved", "Unsaved changes"]);
    if (Number(stats?.ocrPages) > 0) dots.push(["ocr", "OCR done"]);
    if (!file.cloud && (file.drive || stats?.driveId)) dots.push(["drive", "On Drive"]);
    if (!dots.length) return null;
    return el(
      "span",
      { class: cls, title: dots.map(([, t]) => t).join(" \xB7 ") },
      dots.map(([kind, title]) => el("span", { class: `homeDot ${kind}`, "aria-label": title }))
    );
  }
  function progressBar(stats) {
    const p = readingProgress(stats);
    if (p == null) return null;
    const pct = Math.round(p * 100);
    return el(
      "span",
      { class: "homeProgress", title: `Read to page ${stats.lastPage} of ${stats.pageCount}` },
      el("span", { class: "homeProgressFill", style: { width: `${Math.max(4, pct)}%` } })
    );
  }
  function cloudThumb(file, thumbKey) {
    const link = file.cloud?.thumbnailLink;
    const box = el("span", { class: `homeThumb homeCloudThumb ${link ? "loaded" : "noimg"}`, dataset: { key: thumbKey } });
    const fallback = () => {
      box.classList.remove("loaded");
      box.classList.add("noimg");
      box.replaceChildren(iconSpan("cloudDown", "homeThumbIco"));
    };
    if (link) {
      box.append(el("img", { referrerpolicy: "no-referrer", src: link, alt: "", draggable: "false", onerror: fallback }));
    } else {
      fallback();
    }
    return box;
  }
  function notePaperContent(meta) {
    if (!meta) return [iconSpan("note", "homeThumbIco")];
    return [
      el("span", { class: "homeNoteTitle", text: meta.title }),
      ...meta.excerpt.map((line) => el("span", { class: "homeNoteLine", text: line })),
      meta.tags.length ? el("span", { class: "homeNoteTags" }, meta.tags.slice(0, 4).map((t) => el("span", { class: "homeNoteTag", text: `#${t}` }))) : null
    ];
  }
  function noteCardMeta(file, showFolder) {
    const bits = [];
    if (showFolder && file.dirRel) bits.push(file.dirRel.split("/").join(" / "));
    bits.push("Note", formatWhen(file.mtime));
    return bits.filter(Boolean).join(" \xB7 ");
  }
  function fileCard(file, { thumbKey, thumb, noteMeta, selected, showFolder, tintName, stats = null }) {
    const isNote = isNoteName(file.name);
    const isOther = !isNote && !isPdfName(file.name);
    let thumbBox;
    if (isOther) {
      thumbBox = el("span", { class: "homeThumb homeOtherThumb noimg", dataset: { key: thumbKey } }, iconSpan("doc", "homeThumbIco"), el("span", { class: "homeExt", text: extLabel(file.name) }));
    } else if (isNote) {
      thumbBox = el("span", { class: `homeThumb homeNotePaper${noteMeta ? " loaded" : ""}`, dataset: { key: thumbKey } }, notePaperContent(noteMeta));
    } else if (file.cloud) {
      thumbBox = cloudThumb(file, thumbKey);
    } else {
      thumbBox = el(
        "span",
        { class: `homeThumb${thumb?.url ? " loaded" : thumb ? " noimg" : ""}`, dataset: { key: thumbKey } },
        thumb?.url ? el("img", { src: thumb.url, alt: "", draggable: "false" }) : iconSpan("doc", "homeThumbIco")
      );
    }
    return el(
      "button",
      {
        type: "button",
        class: `homeCard${isNote ? " homeNoteCard" : ""}${isOther ? " homeOtherCard" : ""}${file.cloud ? " homeCloudCard" : ""}${selected ? " selected" : ""}`,
        dataset: { rel: file.rel },
        title: file.cloud ? `${file.name} \u2014 on Drive, not on this device yet` : file.name,
        draggable: isNote && file.cloud ? null : "true",
        style: tintName ? tintStyle(tintName) : null
      },
      el(
        "span",
        { class: "homeThumbWrap" },
        thumbBox,
        file.cloud ? el("span", { class: "homeCloudBadge", title: "On Drive \u2014 opening downloads it into this folder", html: icons.cloudDown }) : null,
        isNote || isOther ? null : statusDots(file, stats),
        isNote || isOther ? null : progressBar(stats)
      ),
      el("span", { class: "homeCardName", text: noteMeta?.title || displayName(file.name) }),
      el("span", { class: "homeCardMeta", text: isNote ? noteCardMeta(file, showFolder) : isOther ? `${extLabel(file.name)} \xB7 ${formatFileSize(file.size)}` : fileMeta(file, { pages: thumb?.pages || stats?.pageCount, showFolder }) })
    );
  }
  function fileRow(file, { thumbKey, thumb, noteMeta, selected, showFolder, stats = null }) {
    const isNote = isNoteName(file.name);
    const isOther = !isNote && !isPdfName(file.name);
    let thumbBox;
    if (isOther) thumbBox = el("span", { class: "homeRowThumb homeThumb noimg homeOtherThumb" }, iconSpan("doc", "homeThumbIco"));
    else if (isNote) thumbBox = el("span", { class: "homeRowThumb homeThumb noimg homeNoteIco" }, iconSpan("note", "homeThumbIco"));
    else if (file.cloud) thumbBox = el("span", { class: "homeRowThumb homeThumb noimg homeCloudThumb" }, iconSpan("cloudDown", "homeThumbIco"));
    else {
      thumbBox = el(
        "span",
        { class: `homeRowThumb homeThumb${thumb?.url ? " loaded" : ""}`, dataset: { key: thumbKey } },
        thumb?.url ? el("img", { src: thumb.url, alt: "", draggable: "false" }) : iconSpan("doc", "homeThumbIco")
      );
    }
    const progress = isNote || isOther ? null : readingProgress(stats);
    return el(
      "button",
      {
        type: "button",
        class: `homeRow${isNote ? " homeNoteRow" : ""}${isOther ? " homeOtherRow" : ""}${file.cloud ? " homeCloudRow" : ""}${selected ? " selected" : ""}`,
        dataset: { rel: file.rel },
        title: file.cloud ? `${file.name} \u2014 on Drive, not on this device yet` : file.name,
        draggable: isNote && file.cloud ? null : "true"
      },
      thumbBox,
      el(
        "span",
        { class: "homeRowMain" },
        el(
          "span",
          { class: "homeRowNameLine" },
          el("span", { class: "homeRowName", text: noteMeta?.title || displayName(file.name) }),
          isNote || isOther ? null : statusDots(file, stats, "homeDots inline")
        ),
        showFolder && file.dirRel ? el("span", { class: "homeRowFolder", text: file.dirRel.split("/").join(" / ") }) : null
      ),
      el(
        "span",
        { class: "homeRowPages", title: progress != null ? `Read to page ${stats.lastPage} of ${stats.pageCount}` : null },
        isNote ? "note" : isOther ? extLabel(file.name).toLowerCase() : file.cloud ? "Drive" : progress != null ? `p. ${stats.lastPage}/${stats.pageCount}` : thumb?.pages ? `${thumb.pages} p` : ""
      ),
      el("span", { class: "homeRowWhen", text: formatWhen(file.mtime) }),
      el("span", { class: "homeRowSize", text: formatFileSize(file.size) })
    );
  }
  function folderTile(dir, { label, dense, pdfCount = dir.pdfCount, mdCount = dir.mdCount || 0, style = null, sub = "" }) {
    return el(
      "button",
      { type: "button", class: `homeFolder${dense ? " dense" : ""}`, dataset: { rel: dir.rel }, style: tintStyle(dir.name, style), title: label, draggable: "true" },
      el("span", { class: "homeFolderTab" }),
      folderGlyph(style, "homeFolderIco"),
      el("span", { class: "homeFolderName", text: label }),
      el("span", { class: "homeFolderCount", text: sub || countLabel(pdfCount, mdCount) })
    );
  }
  function jumpChip({ label, sub, icon = "doc", thumbUrl = "", style = null, tintName = "", dataset = {}, progress = null, className = "" }) {
    return el(
      "button",
      { type: "button", class: `homeJump ${className}`.trim(), dataset, style: tintName ? tintStyle(tintName, style) : null, title: sub ? `${label} \u2014 ${sub}` : label },
      thumbUrl ? el("span", { class: "homeJumpThumb" }, el("img", { src: thumbUrl, alt: "", draggable: "false" })) : style?.emoji ? el("span", { class: "homeJumpIco homeEmoji", text: style.emoji }) : iconSpan(icon, "homeJumpIco"),
      el("span", { class: "homeJumpText" }, el("span", { class: "homeJumpLabel", text: label }), sub ? el("span", { class: "homeJumpSub", text: sub }) : null),
      progress != null ? el("span", { class: "homeJumpProgress" }, el("span", { style: { width: `${Math.max(4, Math.round(progress * 100))}%` } })) : null
    );
  }
  var SVG_ATTRS, icons, openMenu;
  var init_homeView = __esm({
    "../mnt/chrome_like_offline_pdf_editor_with_ocr/chrome_like_offline_pdf_editor_with_ocr/js/home/homeView.js"() {
      init_homeModel();
      SVG_ATTRS = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
      icons = {
        folder: `<svg ${SVG_ATTRS}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>`,
        doc: `<svg ${SVG_ATTRS}><path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4"/></svg>`,
        clock: `<svg ${SVG_ATTRS}><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>`,
        cloud: `<svg ${SVG_ATTRS}><path d="M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.1 9.4 4.3 4.3 0 0 0 7 18z"/></svg>`,
        cloudOff: `<svg ${SVG_ATTRS}><path d="M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.1 9.4 4.3 4.3 0 0 0 7 18z"/><path d="M4 4l16 16"/></svg>`,
        board: `<svg ${SVG_ATTRS}><rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M9 4.5v15M3.5 10h5.5"/></svg>`,
        play: `<svg ${SVG_ATTRS}><path d="M8 5.5v13l10.5-6.5z"/></svg>`,
        plus: `<svg ${SVG_ATTRS}><path d="M12 5v14M5 12h14"/></svg>`,
        sparkle: `<svg ${SVG_ATTRS}><path d="M12 3.5l1.9 5.1 5.1 1.9-5.1 1.9L12 17.5l-1.9-5.1L5 10.5l5.1-1.9z"/><path d="M18.5 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/></svg>`,
        up: `<svg ${SVG_ATTRS}><path d="M15 18l-6-6 6-6"/></svg>`,
        chevDown: `<svg ${SVG_ATTRS}><path d="M7 10l5 5 5-5"/></svg>`,
        more: `<svg ${SVG_ATTRS}><circle cx="6" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18" cy="12" r="1.3"/></svg>`,
        grid: `<svg ${SVG_ATTRS}><rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/></svg>`,
        list: `<svg ${SVG_ATTRS}><path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/></svg>`,
        layers: `<svg ${SVG_ATTRS}><path d="M12 4l8.5 4.5L12 13 3.5 8.5z"/><path d="M3.5 12.5L12 17l8.5-4.5"/><path d="M3.5 16.5L12 21l8.5-4.5"/></svg>`,
        menu: `<svg ${SVG_ATTRS}><path d="M4 7h16M4 12h16M4 17h10"/></svg>`,
        search: `<svg ${SVG_ATTRS}><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/></svg>`,
        note: `<svg ${SVG_ATTRS}><path d="M6 3.5h12v17H6z"/><path d="M9 8h6M9 12h6M9 16h3.5"/></svg>`,
        eye: `<svg ${SVG_ATTRS}><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/></svg>`,
        boardAdd: `<svg ${SVG_ATTRS}><rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M12 9v6M9 12h6"/></svg>`,
        external: `<svg ${SVG_ATTRS}><path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>`,
        close: `<svg ${SVG_ATTRS}><path d="M6 6l12 12M18 6L6 18"/></svg>`,
        cloudDown: `<svg ${SVG_ATTRS}><path d="M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.1 9.4 4.3 4.3 0 0 0 7 18z"/><path d="M12 10.5v5.5M9.8 13.8L12 16l2.2-2.2"/></svg>`,
        palette: `<svg ${SVG_ATTRS}><path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.2 0 1.8-.8 1.8-1.7 0-1.3-1.1-1.6-1.1-2.7 0-.9.7-1.6 1.6-1.6h2.1a4.1 4.1 0 0 0 4.1-4.1C20.5 6.8 16.7 3.5 12 3.5z"/><circle cx="7.8" cy="11" r="1"/><circle cx="10.5" cy="7.4" r="1"/><circle cx="15" cy="7.6" r="1"/></svg>`,
        link: `<svg ${SVG_ATTRS}><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>`,
        trash: `<svg ${SVG_ATTRS}><path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13"/></svg>`,
        bundle: `<svg ${SVG_ATTRS}><path d="M3.5 7.5L12 3l8.5 4.5v9L12 21l-8.5-4.5z"/><path d="M3.5 7.5L12 12l8.5-4.5M12 12v9"/></svg>`,
        scan: `<svg ${SVG_ATTRS}><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M8 10h8M8 14h5"/></svg>`
      };
      openMenu = null;
      document.addEventListener("pointerdown", (event) => {
        if (openMenu && !openMenu.contains(event.target)) closeMenu();
      }, true);
      document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") closeMenu();
      });
      window.addEventListener("resize", closeMenu);
    }
  });

  // ../mnt/chrome_like_offline_pdf_editor_with_ocr/chrome_like_offline_pdf_editor_with_ocr/sandbox/home-preview/entry.js
  var require_entry = __commonJS({
    "../mnt/chrome_like_offline_pdf_editor_with_ocr/chrome_like_offline_pdf_editor_with_ocr/sandbox/home-preview/entry.js"() {
      init_homeView();
      var params = new URLSearchParams(location.search);
      var view = params.get("view") || "list";
      if (params.get("dark")) document.body.classList.add("dark");
      var page = (c1, c2) => "data:image/svg+xml;utf8," + encodeURIComponent(
        `<svg xmlns='http://www.w3.org/2000/svg' width='120' height='160'><rect width='120' height='160' fill='#fbfaf6'/><rect x='12' y='14' width='64' height='8' rx='2' fill='${c1}'/>${[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => `<rect x='12' y='${34 + i * 10}' width='${96 - i % 3 * 14}' height='4' rx='2' fill='#c9c3b6'/>`).join("")}<rect x='12' y='128' width='40' height='18' rx='3' fill='${c2}' opacity='.5'/></svg>`
      );
      var ico = (n) => iconSpan(n);
      var places = el("div", { class: "x" });
      var placesList = document.getElementById("homePlacesList");
      var topPlaces = [["clock", "Recent", ""], ["board", "Boards", ""], ["cloud", "Other Drive files", "2"]];
      for (const [i, t, c] of topPlaces) placesList.append(el("button", { class: "homePlace", type: "button" }, ico(i), el("span", { class: "homePlaceText" }, el("span", { class: "homePlaceLabel", text: t })), c ? el("span", { class: "homePlaceCount", text: c }) : null));
      placesList.append(el("div", { class: "homePlacesHeading", text: "Folders" }));
      var roots = [["Organized", "3433", 160, true], ["Course Materials", "533", 205], ["Projects", "1243", 140], ["Projects", "936", 140]];
      for (const [n, c, h, cur] of roots) placesList.append(el("button", { class: `homePlace${cur ? " current" : ""}`, type: "button", style: `--tint-h:${h}` }, el("span", { class: "homeTintDot" }), el("span", { class: "homePlaceText" }, el("span", { class: "homePlaceLabel", text: n })), el("span", { class: "homePlaceCount", text: c })));
      var crumb = (name, cur, h) => el("span", { class: `homeCrumb${cur ? " current" : ""}`, style: `--tint-h:${h}` }, el("button", { class: "homeCrumbName", type: "button", text: name }), el("button", { class: "homeCrumbMenu", type: "button", html: icons.chevDown }));
      var bar = document.getElementById("homePathBar");
      bar.append(crumb("Organized", false, 160), el("span", { class: "homeCrumbSep", text: "\u203A" }), crumb("Documents", true, 150));
      document.getElementById("homePathRow").classList.remove("hidden");
      document.getElementById("homeViewTools").classList.remove("hidden");
      var tool = (on, cls, ...kids) => el("button", { type: "button", class: `homeTool ${cls || ""}${on ? " on" : ""}`, "aria-pressed": on ? "true" : "false" }, ...kids);
      var sort = "time";
      var deep = params.get("deep") === "1";
      var kind = "all";
      var mode = view;
      var tools = document.getElementById("homeViewTools");
      function renderTools() {
        const sortLabel = sort === "time" ? "Recent" : "A\u2013Z";
        const sortBtn = el("button", { type: "button", class: "homeTool homeSortBtn", title: "Sort and scope" }, el("span", { text: sortLabel }), el("span", { html: icons.chevDown }));
        sortBtn.onclick = () => showMenu(sortBtn, [
          { heading: true, label: "Sort by" },
          { label: "Recent", active: sort === "time", onClick: () => {
            sort = "time";
            renderTools();
          } },
          { label: "Name (A\u2013Z)", active: sort === "az", onClick: () => {
            sort = "az";
            renderTools();
          } },
          { divider: true },
          { label: "Include everything below", icon: "layers", active: deep, onClick: () => {
            deep = !deep;
            renderTools();
          } }
        ]);
        const kindBtn = (k, t) => {
          const b = tool(kind === k, "text");
          b.textContent = t;
          b.onclick = () => {
            kind = k;
            renderTools();
          };
          return b;
        };
        const viewBtn = (m, icon, label) => {
          const b = tool(mode === m, "", iconSpan(icon));
          b.title = label;
          b.onclick = () => {
            mode = m;
            renderTools();
          };
          return b;
        };
        tools.replaceChildren(
          ...deep ? [el("button", { type: "button", class: "homeTool homeDeepChip", title: "Showing everything below this folder", onclick: () => {
            deep = false;
            renderTools();
          } }, el("span", { text: "Everything below" }), el("span", { class: "x", text: "\xD7" }))] : [],
          el("span", { class: "homeSeg homeKindSeg", role: "group" }, kindBtn("all", "All"), kindBtn("pdf", "PDFs"), kindBtn("md", "Notes"), kindBtn("other", "Other")),
          el("span", { class: "homeToolsDiv" }),
          el("span", { class: "homeSeg" }, viewBtn("grid", "grid", "Grid"), viewBtn("list", "list", "List")),
          sortBtn
        );
      }
      renderTools();
      window.__render = () => {
      };
      var content = document.getElementById("homeContent");
      var head = (t, extra) => el("div", { class: "homeSectionHead" }, el("span", { text: t }), extra ? el("span", { class: "homeSectionExtra", text: extra }) : null);
      var stagger = (root) => root.querySelectorAll(".homeJumpRow > *, .homeFolders > *, .homeList > *, .homeGrid > *").forEach((n, i) => n.style.setProperty("--i", Math.min(i, 14)));
      var jumps = [
        jumpChip({ label: "2024 Mini Medical School", sub: "Documents \xB7 10/5/2026", thumbUrl: page("#7a8fb8", "#d77"), progress: 0.62, dataset: {} }),
        jumpChip({ label: "Cornell", sub: "3 opened this week", icon: "folder", tintName: "Cornell", className: "folder" }),
        jumpChip({ label: "MICRO/IMMUNO \u2014 HANDOFF", sub: "Documents \xB7 8/24/2026", icon: "note" })
      ];
      content.append(
        el("section", { class: "homeJumpSection" }, head("Jump back in"), el("div", { class: "homeJumpRow" }, jumps)),
        el("section", {}, head("Folders", "2"), el(
          "div",
          { class: "homeFolders" },
          folderTile({ rel: "Cornell", name: "Cornell", pdfCount: 1, mdCount: 2 }, { label: "Cornell" }),
          folderTile({ rel: "Waves", name: "WavesAudio.MaxxAu\u2026", pdfCount: 0, mdCount: 1 }, { label: "WavesAudio.MaxxAu\u2026" })
        ))
      );
      var files = [
        { name: "2024 Mini Medical School.pdf", rel: "a.pdf", mtime: Date.parse("2026-10-04"), size: 266240 },
        { name: "MICRO/IMMUNO \u2014 HANDOFF DOCUMENT.md", rel: "b.md", mtime: Date.parse("2026-08-24"), size: 23552 },
        { name: "upload.txt", rel: "c.txt", mtime: Date.parse("2026-07-16"), size: 14336 },
        { name: "complete_pdf_text.txt", rel: "d.txt", mtime: Date.parse("2025-11-26"), size: 1024 },
        { name: "Anatomy lab photos.zip", rel: "e.zip", mtime: Date.parse("2026-06-02"), size: 48234496 },
        { name: "Cardiac cycle diagram.png", rel: "f.png", mtime: Date.parse("2026-05-11"), size: 912384 },
        { name: "SDOY resume draft.docx", rel: "g.docx", mtime: Date.parse("2026-10-30"), size: 53248 }
      ];
      var list = el("div", { class: mode === "grid" ? "homeGrid" : "homeList" });
      for (const f of files) list.append(mode === "grid" ? fileCard(f, { thumbKey: f.rel, thumb: f.name.endsWith(".pdf") ? { url: page("#7a8fb8", "#d77"), pages: 1 } : null, selected: false, showFolder: false }) : fileRow(f, { thumbKey: f.rel, thumb: f.name.endsWith(".pdf") ? { url: page("#7a8fb8", "#d77"), pages: 1 } : null, selected: f.rel === "a.pdf", showFolder: false }));
      content.append(el("div", { class: "homeGroup" }, el("div", { class: "homeGroupHead", text: "Earlier" }), list));
      stagger(content);
      if (params.get("sel")) document.getElementById("homeBrowser").classList.add("hasPreview");
      document.getElementById("homeSubtitle").textContent = "2 PDFs \xB7 6 notes \xB7 3 other \xB7 2 folders";
      var studyBtn = el("button", { type: "button", class: "homeAskToggle homeStudyBtn", text: "Study" });
      studyBtn.onclick = () => showMenu(studyBtn, [{ label: "Make questions from files\u2026", icon: "sparkle" }, { label: "Study from notes\u2026", icon: "sparkle" }]);
      var mock = document.getElementById("mockIcons");
      mock.style.display = "contents";
      var connBtn = el("button", { type: "button", id: "driveLibraryConnectBtn", class: "icon-btn homeSyncBtn connected", title: "Connections", html: icons.link });
      connBtn.onclick = () => showMenu(connBtn, [
        { label: "Account & Drive sync\u2026", icon: "cloud", hint: "On" },
        { label: "Device sync (tablet)\u2026", icon: "external" },
        { label: "AI Access (connect Claude, ChatGPT\u2026)", icon: "sparkle" },
        { divider: true },
        { label: "Import a note bundle (zip)\u2026", icon: "bundle" },
        { label: "Import an extracted bundle folder\u2026", icon: "bundle" }
      ]);
      mock.append(studyBtn, connBtn);
      document.getElementById("homeNewBtn").onclick = (ev) => showMenu(ev.currentTarget, [{ label: "New blank note", icon: "doc" }, { label: "New plan", icon: "doc" }, { label: "New from template\u2026", icon: "doc" }]);
      document.getElementById("homePreview").append(
        el("div", { class: "homePreviewThumb homeThumb loaded" }, el("img", { src: page("#7a8fb8", "#d77"), alt: "" })),
        el("div", { class: "homePreviewTitle", text: "2024 Mini Medical School" }),
        el("div", { class: "homePreviewMeta", text: "Documents" }),
        el("dl", { class: "homePreviewFacts" }, el("dt", { text: "Pages" }), el("dd", { text: "1" }), el("dt", { text: "Modified" }), el("dd", { text: "10/4/2026" }), el("dt", { text: "Size" }), el("dd", { text: "260 KB" })),
        el("div", { class: "homePreviewActions" }, el("button", { class: "primary", type: "button", text: "Open" }), el("button", { type: "button", text: "Quick Look" }), el("button", { type: "button", text: "Show in Explorer" }))
      );
      document.getElementById("homeStatus").textContent = "535 PDFs \xB7 2898 notes in Organized \xB7 updated 3m ago \xB7 reading text paused";
      document.getElementById("homeTitle").textContent = "Organized";
    }
  });
  require_entry();
})();
