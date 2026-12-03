/**
 * Lightweight EPUB open: title, author, chapter list, Send to Nook / Tablet.
 * Not a full reader (send-first).
 */

import { canSendToNook, canSendToTablet, sendFileToNook, sendFileToTablet } from "./nookActions.js";

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

let modal;
let bodyEl;
let statusEl;
let styleInjected = false;

function ensureStyle() {
  if (styleInjected) return;
  styleInjected = true;
  document.head.append(
    h(
      "style",
      {},
      `
.epubPreviewCard{width:min(480px,96vw)}
.epubPreviewCard h2{margin:0 0 4px;font-size:1.25rem}
.epubPreviewCard .epubAuthor{margin:0 0 12px;opacity:0.75}
.epubChapterList{margin:8px 0 0;padding-left:1.2em;max-height:240px;overflow:auto}
.epubChapterList li{margin:3px 0}
.epubPreviewStatus{min-height:1.2em;margin-top:8px}
`,
    ),
  );
}

function close() {
  if (modal) modal.style.display = "none";
}

/**
 * @param {{ absPath: string, name?: string, status?: (msg: string) => void }} opts
 */
export async function openEpubPreview({ absPath, name, status } = {}) {
  const api = typeof window !== "undefined" ? window.electronAPI : null;
  if (!api?.nookInspectEpub) {
    status?.("EPUB preview needs the desktop app.");
    return;
  }
  ensureStyle();
  if (!modal) {
    statusEl = h("p", { class: "mini epubPreviewStatus" });
    bodyEl = h("div", { class: "epubPreviewBody" });
    modal = h(
      "div",
      { id: "epubPreviewModal", class: "panelModal", role: "dialog", "aria-modal": "true", "aria-labelledby": "epubPreviewTitle" },
      h(
        "div",
        { class: "panelCard epubPreviewCard" },
        h("div", { id: "epubPreviewTitleHost" }),
        bodyEl,
        statusEl,
        h("div", { class: "panelRow", style: "margin-top:12px" }, h("button", { type: "button", onclick: close }, "Close")),
      ),
    );
    modal.addEventListener("click", (e) => {
      if (e.target === modal) close();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && modal.style.display === "flex") close();
    });
    document.body.append(modal);
  }

  modal.style.display = "flex";
  statusEl.textContent = "Reading EPUB…";
  bodyEl.replaceChildren();
  const titleHost = modal.querySelector("#epubPreviewTitleHost");
  titleHost.replaceChildren(h("h2", { id: "epubPreviewTitle", text: name || "EPUB" }));

  try {
    const info = await api.nookInspectEpub(absPath);
    if (info.encrypted) {
      statusEl.textContent = "This EPUB is DRM-protected — Kula can only send DRM-free books to the Nook.";
      titleHost.replaceChildren(h("h2", { id: "epubPreviewTitle", text: info.title || name || "EPUB" }));
      bodyEl.replaceChildren(h("p", { class: "mini", text: "Remove DRM isn’t supported. Use your own DRM-free files." }));
      return;
    }
    titleHost.replaceChildren(
      h("h2", { id: "epubPreviewTitle", text: info.title || name || "EPUB" }),
      info.author ? h("p", { class: "epubAuthor mini", text: info.author }) : null,
    );
    const chapters = info.chapters || [];
    bodyEl.replaceChildren(
      h("p", { class: "mini", text: chapters.length ? `${chapters.length} chapter${chapters.length === 1 ? "" : "s"}` : "No chapters found." }),
      chapters.length
        ? h(
            "ol",
            { class: "epubChapterList" },
            ...chapters.slice(0, 80).map((ch, i) => h("li", { text: ch.title || `Chapter ${i + 1}` })),
          )
        : null,
      h(
        "div",
        { class: "panelRow", style: "margin-top:14px" },
        canSendToNook()
          ? h(
              "button",
              {
                type: "button",
                onclick: () =>
                  void sendFileToNook({
                    absPath,
                    status: (msg) => {
                      statusEl.textContent = msg;
                      status?.(msg);
                    },
                  }),
              },
              "Send to Nook",
            )
          : null,
        canSendToTablet()
          ? h(
              "button",
              {
                type: "button",
                onclick: () =>
                  void sendFileToTablet({
                    absPath,
                    status: (msg) => {
                      statusEl.textContent = msg;
                      status?.(msg);
                    },
                  }),
              },
              "Send to tablet",
            )
          : null,
      ),
    );
    statusEl.textContent = "Send when ready — if the device isn’t connected, Kula waits and copies later.";
  } catch (error) {
    statusEl.textContent = error?.message || "Could not read that EPUB.";
    bodyEl.replaceChildren();
  }
}
