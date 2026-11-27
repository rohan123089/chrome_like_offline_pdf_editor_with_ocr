/**
 * Sync Kit invite URLs (W2).
 * Format (workspace key only in the fragment so it is never sent to a server):
 *   kula://join/v1/<workspaceId>?relay=<url>&name=<name>&token=<relayToken>#<keyB64url>
 */

const { PROTOCOL, keyToB64url, keyFromB64url, verificationCode } = require("./crypto.cjs");
const { assertSafeRelayUrl } = require("./relayUrl.cjs");

const SCHEME = "kula:";

function encodeInvite({ workspaceId, relayUrl, name, key, token }) {
  if (!workspaceId) throw new Error("workspaceId required");
  if (!relayUrl) throw new Error("relayUrl required");
  const keyB64 = Buffer.isBuffer(key) ? keyToB64url(key) : String(key);
  const q = new URLSearchParams({
    relay: String(relayUrl),
    name: String(name || "Shared workspace"),
  });
  if (token) q.set("token", String(token));
  return `${SCHEME}//join/v${PROTOCOL}/${encodeURIComponent(workspaceId)}?${q.toString()}#${keyB64}`;
}

function decodeInvite(raw, { allowLoopback = false } = {}) {
  const text = String(raw || "").trim();
  if (!text) throw new Error("Paste an invite link.");
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new Error("That isn't a Kula invite link.");
  }
  if (url.protocol !== "kula:") throw new Error("That isn't a Kula invite link.");
  const parts = url.pathname.replace(/^\/+/, "").split("/");
  const host = url.hostname || "";
  let version;
  let workspaceId;
  if (host === "join") {
    version = parts[0];
    workspaceId = decodeURIComponent(parts[1] || "");
  } else if (parts[0] === "join") {
    version = parts[1];
    workspaceId = decodeURIComponent(parts[2] || "");
  } else {
    throw new Error("That invite link is incomplete.");
  }
  if (version !== `v${PROTOCOL}`) throw new Error("This invite needs a newer (or older) Kula.");
  if (!workspaceId) throw new Error("Invite is missing the workspace id.");
  const relayRaw = url.searchParams.get("relay");
  const name = url.searchParams.get("name") || "Shared workspace";
  const token = url.searchParams.get("token") || "";
  if (!relayRaw) throw new Error("Invite is missing the relay.");
  const relayUrl = assertSafeRelayUrl(relayRaw, { allowLoopback });
  const keyB64 = (url.hash || "").replace(/^#/, "");
  if (!keyB64) throw new Error("Invite is missing the key (the part after #).");
  const key = keyFromB64url(keyB64);
  return {
    protocol: PROTOCOL,
    workspaceId,
    relayUrl,
    name,
    token,
    key,
    keyB64,
    verification: verificationCode(key),
    invite: encodeInvite({ workspaceId, relayUrl, name, key, token }),
  };
}

module.exports = { SCHEME, PROTOCOL, encodeInvite, decodeInvite };
