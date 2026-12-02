/**
 * Validate Sync Kit relay URLs (join-side SSRF guard).
 */

const { URL } = require("node:url");
const net = require("node:net");

function isLoopbackHost(hostname) {
  const h = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "0.0.0.0";
}

function isMetadataHost(hostname) {
  const h = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  return h === "169.254.169.254" || h === "metadata.google.internal" || h.endsWith(".metadata.google.internal");
}

/**
 * @param {string} relayUrl
 * @param {{ allowLoopback?: boolean }} [opts]
 */
function assertSafeRelayUrl(relayUrl, { allowLoopback = false } = {}) {
  let url;
  try {
    url = new URL(String(relayUrl || ""));
  } catch {
    throw new Error("Relay URL is not valid.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Relay URL must be http or https.");
  }
  if (!url.hostname) throw new Error("Relay URL is missing a host.");
  if (url.username || url.password) throw new Error("Relay URL must not include credentials.");
  if (isMetadataHost(url.hostname)) throw new Error("That relay host is not allowed.");
  if (isLoopbackHost(url.hostname) && !allowLoopback) {
    throw new Error("This invite points at localhost on your machine. That is blocked for safety.");
  }
  // Literal IPv6 link-local / unique-local still allowed for LAN; only loopback blocked above.
  if (net.isIP(url.hostname) === 4) {
    const parts = url.hostname.split(".").map(Number);
    // 0.0.0.0 as host is odd; treat as loopback-ish
    if (parts[0] === 0 && !allowLoopback) throw new Error("That relay host is not allowed.");
  }
  return url.href.replace(/\/+$/, "");
}

module.exports = { assertSafeRelayUrl, isLoopbackHost, isMetadataHost };
