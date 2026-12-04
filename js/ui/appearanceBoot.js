/* Runs before first paint (plain script in <head>) so Paper & Ink users never see Classic flash by.
   Mirrors normalizeAppearance() in appearance.js; keep the key and defaults in step.
   Also follows changes made in another Kula window (a note window opened beside the main one). */
(function () {
  var KEY = "kula.appearance.v1";
  function apply() {
    try {
      var p = JSON.parse(localStorage.getItem(KEY) || "null") || {};
      var look = p.look === "paper" ? "paper" : "classic";
      var mode = p.mode === "dark" || p.mode === "auto" ? p.mode : "light";
      var dark = mode === "dark" || (mode === "auto" && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
      var root = document.documentElement;
      root.setAttribute("data-theme", look);
      root.setAttribute("data-mode", dark ? "dark" : "light");
      if (document.body) document.body.classList.toggle("dark", dark);
      else document.addEventListener("DOMContentLoaded", function () { document.body.classList.toggle("dark", dark); });
    } catch (e) { /* keep Classic */ }
  }
  apply();
  window.addEventListener("storage", function (e) { if (e.key === KEY) apply(); });
})();
