#!/usr/bin/env node
/**
 * Copy the static web app into www/ for Capacitor + GitHub Pages.
 * Keeps node_modules / electron / dist out of the Android APK and Pages deploy.
 * PREPARE_WWW_OUT overrides the output folder (tests).
 */
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const www = path.resolve(process.env.PREPARE_WWW_OUT || path.join(root, "www"));

const FILES = [
  "index.html",
  "chrome_like_offline_pdf_editor.html",
  "phone-draw.html",
  "note.html",
  "theme.css",
  "note.css",
  "fonts.css",
  "manifest.webmanifest",
  "sw.js",
  ".nojekyll",
];

const DIRS = ["js", "libs", "icons", "fonts"];

/** Root-level files the service worker precaches; a page that needs them offline needs them in www/ too. */
function precachedRootFiles() {
  const sw = fs.readFileSync(path.join(root, "sw.js"), "utf8");
  const list = /const SHELL_URLS = \[([\s\S]*?)\];/.exec(sw)?.[1] || "";
  return [...list.matchAll(/"\.\/([^"/]+)"/g)].map((m) => m[1]);
}

function rmrf(p) {
  fs.rmSync(p, { recursive: true, force: true });
}

function copyFile(rel) {
  const src = path.join(root, rel);
  const dest = path.join(www, rel);
  if (!fs.existsSync(src)) {
    console.warn("skip missing:", rel);
    return;
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

function copyDir(rel) {
  const src = path.join(root, rel);
  const dest = path.join(www, rel);
  if (!fs.existsSync(src)) {
    console.warn("skip missing dir:", rel);
    return;
  }
  fs.cpSync(src, dest, { recursive: true });
}

rmrf(www);
fs.mkdirSync(www, { recursive: true });
for (const f of new Set([...FILES, ...precachedRootFiles()])) copyFile(f);
for (const d of DIRS) copyDir(d);

console.log(`Prepared ${path.relative(root, www) || www} for Capacitor / Pages`);
