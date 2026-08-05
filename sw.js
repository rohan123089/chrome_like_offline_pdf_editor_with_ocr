/* Minimal app-shell service worker. Does not cache user PDFs. */
const CACHE_NAME = "pdf-editor-shell-v1";
const SHELL_URLS = [
  "./",
  "./chrome_like_offline_pdf_editor.html",
  "./manifest.webmanifest",
  "./phone-draw.html",
  "./icons/favicon.ico",
  "./icons/favicon.png",
  "./icons/pdf-editor-icon.png",
  "./libs/pdf.min.js",
  "./libs/pdf.worker.min.js",
  "./libs/pdf-lib.min.js",
  "./libs/qrcode.min.js",
  "./libs/tesseract.min.js",
  "./js/app.js",
  "./js/deviceProfile.js",
  "./js/capabilities.js",
  "./js/interactiveZoom.js",
  "./js/ocr.js",
  "./js/phoneCompanion.js",
  "./js/state.js",
  "./js/errors.js",
  "./js/commands.js",
  "./js/validation.js",
  "./js/core/featureFlags.js",
  "./js/core/taskBus.js",
  "./js/core/runtimeConfig.js",
  "./js/core/googleDrive.js",
  "./js/core/accountSync.js",
  "./js/core/docOps.js",
  "./js/core/conversion.js",
  "./js/core/compare.js",
  "./js/core/security.js",
  "./js/core/ai.js",
  "./js/core/secureRedact.js",
  "./js/core/recentPdfs.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_URLS).catch(() => undefined))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function isShellRequest(url) {
  const path = url.pathname;
  if (path.endsWith(".pdf") || path.endsWith(".traineddata") || path.endsWith(".traineddata.gz")) return false;
  if (path.includes("/tessdata/")) return false;
  return (
    path.endsWith(".html") ||
    path.endsWith(".js") ||
    path.endsWith(".css") ||
    path.endsWith(".webmanifest") ||
    path.endsWith(".png") ||
    path.endsWith(".ico") ||
    path.endsWith(".svg") ||
    path.endsWith("/") ||
    path.includes("/js/") ||
    path.includes("/libs/") ||
    path.includes("/icons/")
  );
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (!isShellRequest(url)) return;

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(req);
      const network = fetch(req)
        .then((res) => {
          if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
          return res;
        })
        .catch(() => cached);
      return cached || network;
    }),
  );
});
