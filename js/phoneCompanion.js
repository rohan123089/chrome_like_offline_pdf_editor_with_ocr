/**
 * Phone Draw companion (desktop host).
 * Phone uploads strokes to Google Drive; this module polls and shows a live preview.
 */

import {
  canUseGoogleDrive,
  clearPhoneDrawingInbox,
  ensureAccessToken,
  isDriveConnected,
  pullPhoneDrawing,
} from "./core/googleDrive.js";
import { getRuntimeConfig } from "./core/runtimeConfig.js";

let pollTimer = null;
let sessionId = "";
let lastModified = "";
let latestDataUrl = "";
let latestStatus = "waiting";
let onUpdate = null;

function $(id) {
  return document.getElementById(id);
}

function setBadge(text, tone = "") {
  const el = $("phoneDrawStatus");
  if (!el) return;
  el.textContent = text;
  el.dataset.tone = tone;
}

function arrayBufferToDataUrl(buffer, mime = "image/png") {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

function paintPreview(dataUrl) {
  const canvas = $("phoneDrawPreview");
  if (!canvas || !dataUrl) return;
  const ctx = canvas.getContext("2d");
  const img = new Image();
  img.onload = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = canvas.clientWidth || 480;
    const h = canvas.clientHeight || 220;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    const scale = Math.min(w / img.width, h / img.height);
    const dw = img.width * scale;
    const dh = img.height * scale;
    ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
  };
  img.src = dataUrl;
}

function renderQr(url) {
  const host = $("phoneDrawQr");
  if (!host) return;
  host.innerHTML = "";
  if (typeof QRCode === "undefined") {
    host.textContent = "QR library missing.";
    return;
  }
  // qrcodejs renders into the container
  // eslint-disable-next-line no-new
  new QRCode(host, {
    text: url,
    width: 180,
    height: 180,
    correctLevel: QRCode.CorrectLevel.M,
  });
}

function phoneDrawUrl() {
  const base = new URL("phone-draw.html", location.href);
  base.searchParams.set("session", sessionId);
  const clientId = getRuntimeConfig().googleClientId;
  if (clientId) base.searchParams.set("clientId", clientId);
  return base.href;
}

function blankPreview() {
  const preview = $("phoneDrawPreview");
  if (!preview) return;
  const ctx = preview.getContext("2d");
  const w = preview.clientWidth || 480;
  const h = preview.clientHeight || 220;
  preview.width = w;
  preview.height = h;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
}

function laterIso(a, b) {
  if (!a) return b || "";
  if (!b) return a;
  return a >= b ? a : b;
}

async function pollOnce() {
  if (!isDriveConnected()) {
    setBadge("Connect Google Drive first", "warn");
    return;
  }
  try {
    const cfg = getRuntimeConfig();
    await ensureAccessToken(cfg.googleClientId);
    const pulled = await pullPhoneDrawing(sessionId);
    if (!pulled) {
      setBadge("Waiting for phone…", "waiting");
      return;
    }
    const changeKey = laterIso(pulled.modifiedTime, pulled.metaModified);
    if (changeKey && changeKey === lastModified) return;
    lastModified = changeKey || lastModified;
    latestStatus = pulled.meta?.status || "drawing";

    if (latestStatus === "waiting") {
      latestDataUrl = "";
      blankPreview();
      setBadge("Waiting for phone…", "waiting");
      $("phoneDrawUseSigBtn")?.setAttribute("disabled", "true");
      $("phoneDrawPlaceBtn")?.setAttribute("disabled", "true");
      onUpdate?.({ dataUrl: "", status: "waiting" });
      return;
    }

    latestDataUrl = arrayBufferToDataUrl(pulled.pngBytes);
    paintPreview(latestDataUrl);
    if (latestStatus === "done") {
      setBadge("Connected — drawing received from phone", "done");
      $("phoneDrawUseSigBtn")?.removeAttribute("disabled");
      $("phoneDrawPlaceBtn")?.removeAttribute("disabled");
    } else {
      setBadge("Phone is drawing…", "drawing");
      $("phoneDrawUseSigBtn")?.removeAttribute("disabled");
      $("phoneDrawPlaceBtn")?.removeAttribute("disabled");
    }
    onUpdate?.({ dataUrl: latestDataUrl, status: latestStatus });
  } catch (err) {
    setBadge(err?.message || "Drive poll failed", "warn");
  }
}

export function getImageDataUrl() {
  return latestDataUrl;
}

export function getPhoneDrawStatus() {
  return latestStatus;
}

export async function openPhoneDrawSession({ onChange } = {}) {
  onUpdate = onChange || null;
  sessionId = `s-${Date.now().toString(36)}`;
  lastModified = "";
  latestDataUrl = "";
  latestStatus = "waiting";

  const modal = $("phoneDrawModal");
  if (modal) modal.style.display = "flex";

  $("phoneDrawUseSigBtn")?.setAttribute("disabled", "true");
  $("phoneDrawPlaceBtn")?.setAttribute("disabled", "true");

  const url = phoneDrawUrl();
  const urlInput = $("phoneDrawUrl");
  if (urlInput) urlInput.value = url;
  renderQr(url);

  if (!canUseGoogleDrive()) {
    setBadge("Open via Start-Web.bat (http) for Drive sync", "warn");
    return { sessionId, url };
  }
  if (/localhost|127\.0\.0\.1/i.test(url)) {
    setBadge("Tip: open the app via your PC LAN IP so the phone can load this link", "warn");
  }
  if (!isDriveConnected()) {
    setBadge("Connect Google Drive in Account, then reopen Phone Draw", "warn");
    return { sessionId, url };
  }

  try {
    await clearPhoneDrawingInbox(sessionId);
  } catch {
    /* first-time inbox may not exist yet */
  }

  setBadge("Waiting for phone…", "waiting");
  blankPreview();

  clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    pollOnce().catch(() => {});
  }, 1500);
  pollOnce().catch(() => {});

  return { sessionId, url };
}

export function closePhoneDrawSession() {
  clearInterval(pollTimer);
  pollTimer = null;
  onUpdate = null;
  const modal = $("phoneDrawModal");
  if (modal) modal.style.display = "none";
}

export function copyPhoneDrawUrl() {
  const url = $("phoneDrawUrl")?.value || phoneDrawUrl();
  return navigator.clipboard.writeText(url).then(() => url);
}
