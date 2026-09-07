#!/usr/bin/env node
/**
 * Copy the static web app into www/ for Capacitor + GitHub Pages.
 * Keeps node_modules / electron / dist out of the Android APK and Pages deploy.
 */
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const www = path.join(root, "www");

const FILES = [
  "index.html",
  "chrome_like_offline_pdf_editor.html",
  "phone-draw.html",
  "manifest.webmanifest",
  "sw.js",
  ".nojekyll",
];

const DIRS = ["js", "libs", "icons"];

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
for (const f of FILES) copyFile(f);
for (const d of DIRS) copyDir(d);

console.log("Prepared www/ for Capacitor / Pages");
