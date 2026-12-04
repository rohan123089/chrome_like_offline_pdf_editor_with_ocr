/**
 * Link previews for captures: title, description, site and picture, fetched once.
 * Parsing is pure and tested on saved samples; the fetch goes through net.js only.
 *
 * Instagram, TikTok and X (and Facebook, Threads) are UNVERIFIED: their pages often return
 * no tags to a plain request. We try the same generic parse, accept whatever comes back, and
 * fall back to the link plus the text that came with it. No video is ever downloaded.
 */
import { netCall } from "./net.js";
import { readFrontmatter, setFields } from "./frontmatter.js";

const SOCIAL_HOSTS = /(^|\.)(instagram\.com|tiktok\.com|x\.com|twitter\.com|facebook\.com|fb\.com|threads\.net)$/i;

export function hostOf(url) {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** True for sites whose previews are not verified (see the note at the top). */
export function isUnverifiedPreviewHost(url) {
  return SOCIAL_HOSTS.test(hostOf(url));
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", hellip: "…" };

function decode(s) {
  return String(s || "")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => safeChar(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safeChar(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m)
    .replace(/\s+/g, " ")
    .trim();
}

function safeChar(code) {
  try {
    return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
  } catch {
    return "";
  }
}

/** meta tags as { key: content }, first one wins (og: before twitter: before name=). */
function metaMap(html) {
  const map = {};
  for (const tag of String(html || "").matchAll(/<meta\b[^>]*>/gi)) {
    const t = tag[0];
    const key = /\b(?:property|name|itemprop)\s*=\s*["']([^"']+)["']/i.exec(t)?.[1]?.toLowerCase();
    const val = /\bcontent\s*=\s*"([^"]*)"/i.exec(t)?.[1] ?? /\bcontent\s*=\s*'([^']*)'/i.exec(t)?.[1];
    if (key && val != null && !(key in map)) map[key] = decode(val);
  }
  return map;
}

function absolute(src, base) {
  if (!src) return "";
  try {
    const u = new URL(src, base);
    return /^https?:$/.test(u.protocol) ? u.href : "";
  } catch {
    return "";
  }
}

function clip(s, n) {
  const t = String(s || "").trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
}

/**
 * @param {string} html the start of the page
 * @param {string} pageUrl
 * @returns {{ title: string, description: string, site: string, imageUrl: string }} empty strings when absent
 */
export function parsePreview(html, pageUrl) {
  const head = String(html || "").slice(0, 200 * 1024);
  const meta = metaMap(head);
  const pageTitle = decode(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1] || "");
  return {
    title: clip(meta["og:title"] || meta["twitter:title"] || pageTitle, 160),
    description: clip(meta["og:description"] || meta["twitter:description"] || meta.description || "", 300),
    site: clip(meta["og:site_name"] || hostOf(pageUrl), 80),
    imageUrl: absolute(meta["og:image"] || meta["og:image:url"] || meta["twitter:image"] || meta["twitter:image:src"], pageUrl),
  };
}

/** A capture that still needs a preview: a link, with none of title, description or image stored. */
export function needsPreview(text) {
  const { fm } = readFrontmatter(text);
  if ((fm.kind || "") !== "link" || !fm.url) return false;
  return !(fm.title || fm.description || fm.image);
}

/** Fetches and parses one preview. Never throws. `ok` is false when the page gave us nothing usable. */
export async function fetchPreview(url, { net = netCall } = {}) {
  const res = await net(url, { purpose: "link preview", as: "text" });
  if (!res.ok || !res.text) return { ok: false, error: res.error || "No preview.", preview: null };
  if (res.contentType && !/html|xml/i.test(res.contentType)) return { ok: false, error: "That link isn't a web page.", preview: null };
  const preview = parsePreview(res.text, res.finalUrl || url);
  const any = preview.title || preview.description || preview.imageUrl;
  return any ? { ok: true, error: "", preview } : { ok: false, error: "The page has no preview.", preview: null };
}

function extFor(contentType, url) {
  if (/png/i.test(contentType)) return "png";
  if (/webp/i.test(contentType)) return "webp";
  if (/gif/i.test(contentType)) return "gif";
  if (/jpe?g/i.test(contentType)) return "jpg";
  const m = /\.(png|jpe?g|webp|gif)(?:$|\?)/i.exec(url);
  return m ? m[1].toLowerCase().replace("jpeg", "jpg") : "jpg";
}

/**
 * Fill one link capture in place, once. Writes title, description and site; saves the picture
 * under `Inbox/_attachments/<id>/` when the vault adapter can store binaries.
 * A capture that already has a preview is left alone ("never re-fetches").
 * @param {{ readText: Function, writeText: Function, saveBinary?: Function }} ops
 * @returns {Promise<{ status: "filled"|"skipped"|"failed", error?: string }>}
 */
export async function fillPreview(ops, rel, { net = netCall } = {}) {
  const before = await ops.readText(rel);
  if (!needsPreview(before)) return { status: "skipped" };
  const { fm } = readFrontmatter(before);
  const got = await fetchPreview(String(fm.url), { net });
  if (!got.ok) return { status: "failed", error: got.error };
  const { preview } = got;
  const patch = { title: preview.title || undefined, description: preview.description || undefined, site: preview.site || undefined };
  if (preview.imageUrl && ops.saveBinary) {
    const img = await net(preview.imageUrl, { purpose: "link preview picture", as: "bytes", maxBytes: 2 * 1024 * 1024 });
    if (img.ok && img.bytes?.length && /^image\//i.test(img.contentType || "image/")) {
      const id = rel.replace(/^Inbox\//, "").replace(/\.md$/i, "");
      const savedRel = `Inbox/_attachments/${id}/preview.${extFor(img.contentType, preview.imageUrl)}`;
      try {
        if (await ops.saveBinary(savedRel, img.bytes)) patch.image = savedRel;
      } catch {
        /* the card is fine without a picture */
      }
    }
  }
  await ops.writeText(rel, setFields(before, patch), { reason: "link preview" });
  return { status: "filled" };
}
