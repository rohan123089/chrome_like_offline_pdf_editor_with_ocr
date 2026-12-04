/**
 * Link preview fetch for the Inbox, in the main process (a page in the renderer cannot read other
 * sites: CORS). One narrow job: GET one public http(s) page or picture and hand back a capped
 * body. The renderer's single logged network function (js/capture/net.js) is the only caller.
 *
 * Safety: http(s) only; every hop (redirects are followed by hand, at most 5) must resolve to a
 * public address, so a link cannot reach localhost, the home network or a cloud metadata address;
 * no cookies or credentials are sent; the body is capped and the call times out.
 */
const dns = require("node:dns");
const net = require("node:net");

const MAX_HOPS = 5;

/** True for an address on the public internet (not loopback, private, link-local, CGNAT or multicast). */
function isPublicAddress(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && (b === 168 || (b === 0 && ip.startsWith("192.0.0.")))) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    return true;
  }
  if (net.isIPv6(ip)) {
    const low = ip.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(low);
    if (mapped) return isPublicAddress(mapped[1]);
    if (low === "::" || low === "::1") return false;
    if (/^f[cd]/.test(low) || /^fe[89ab]/.test(low) || low.startsWith("ff")) return false;
    return true;
  }
  return false;
}

async function assertPublicHost(hostname, lookup = dns.promises.lookup) {
  const host = hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host)) {
    if (!isPublicAddress(host)) throw new Error("That address isn't on the public internet.");
    return;
  }
  const found = await lookup(host, { all: true });
  if (!found.length || found.some((a) => !isPublicAddress(a.address))) throw new Error("That address isn't on the public internet.");
}

async function readCapped(res, maxBytes) {
  const reader = res.body?.getReader?.();
  const chunks = [];
  let total = 0;
  if (!reader) {
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.subarray(0, maxBytes);
  }
  while (total < maxBytes) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(Buffer.from(value));
    total += value.length;
  }
  reader.cancel?.().catch?.(() => {});
  return Buffer.concat(chunks).subarray(0, maxBytes);
}

/**
 * @param {{ url: string, as?: "text"|"bytes", timeoutMs?: number, maxBytes?: number }} req
 * @param {{ fetchImpl?: typeof fetch, lookup?: Function }} [deps]
 */
async function linkFetch({ url, as = "text", timeoutMs = 6000, maxBytes = 512 * 1024 } = {}, deps = {}) {
  const doFetch = deps.fetchImpl || globalThis.fetch;
  const cap = Math.min(Math.max(Number(maxBytes) || 0, 1024), 4 * 1024 * 1024);
  const limit = Math.min(Math.max(Number(timeoutMs) || 0, 500), 15000);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), limit);
  try {
    let current = String(url || "");
    for (let hop = 0; hop <= MAX_HOPS; hop += 1) {
      const u = new URL(current);
      if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("Only web links can be fetched.");
      await assertPublicHost(u.hostname, deps.lookup);
      const res = await doFetch(u.href, {
        method: "GET",
        redirect: "manual",
        credentials: "omit",
        signal: ctl.signal,
        headers: { Accept: as === "bytes" ? "image/*" : "text/html,application/xhtml+xml", "User-Agent": "Mozilla/5.0 (compatible; KulaPreview)" },
      });
      if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
        current = new URL(res.headers.get("location"), u.href).href;
        continue;
      }
      const contentType = res.headers.get("content-type") || "";
      const base = { ok: res.ok, status: res.status, contentType, finalUrl: u.href };
      if (!res.ok) return { ...base, error: `The site answered ${res.status}.` };
      const body = await readCapped(res, cap);
      return as === "bytes" ? { ...base, bytes: new Uint8Array(body) } : { ...base, text: body.toString("utf8") };
    }
    return { ok: false, status: 0, contentType: "", finalUrl: "", error: "Too many redirects." };
  } catch (error) {
    const timedOut = error?.name === "AbortError";
    return { ok: false, status: 0, contentType: "", finalUrl: "", error: timedOut ? "The site took too long." : error?.message || "Couldn't reach the site." };
  } finally {
    clearTimeout(timer);
  }
}

function registerLinkFetch(ipcMain) {
  ipcMain.handle("link-fetch", (_event, req) => linkFetch(req || {}));
}

module.exports = { linkFetch, registerLinkFetch, isPublicAddress, assertPublicHost };
