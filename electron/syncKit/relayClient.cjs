/**
 * Minimal Sync Kit HTTP relay client (W2).
 * PUT/GET encrypted meta + blobs. Optional Bearer token for LAN relay auth.
 */

const http = require("node:http");
const https = require("node:https");
const { URL } = require("node:url");

function request(method, urlStr, { body, headers } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlStr);
    const lib = url.protocol === "https:" ? https : http;
    const payload = body == null ? null : Buffer.isBuffer(body) ? body : Buffer.from(body);
    const req = lib.request(
      url,
      {
        method,
        headers: {
          ...(payload ? { "content-length": payload.length, "content-type": "application/json" } : {}),
          ...(headers || {}),
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const buf = Buffer.concat(chunks);
          if (res.statusCode >= 400) {
            const err = new Error(`Relay ${res.statusCode}: ${buf.toString("utf8").slice(0, 200)}`);
            err.status = res.statusCode;
            reject(err);
            return;
          }
          resolve({ status: res.statusCode, buf, headers: res.headers });
        });
      },
    );
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function createRelayClient(baseUrl, { token = "" } = {}) {
  const base = String(baseUrl || "").replace(/\/+$/, "");
  if (!base) throw new Error("Relay URL required.");
  const authHeaders = token ? { authorization: `Bearer ${token}` } : {};

  async function putJson(path, obj) {
    await request("PUT", `${base}${path}`, { body: JSON.stringify(obj), headers: authHeaders });
  }

  async function getJson(path) {
    const { buf } = await request("GET", `${base}${path}`, { headers: authHeaders });
    return JSON.parse(buf.toString("utf8"));
  }

  return {
    baseUrl: base,
    token: token || "",
    putMeta(workspaceId, manifestBox) {
      return putJson(`/v1/workspaces/${encodeURIComponent(workspaceId)}/meta`, manifestBox);
    },
    getMeta(workspaceId) {
      return getJson(`/v1/workspaces/${encodeURIComponent(workspaceId)}/meta`);
    },
    putBlob(workspaceId, blobId, box) {
      return putJson(`/v1/workspaces/${encodeURIComponent(workspaceId)}/blobs/${encodeURIComponent(blobId)}`, box);
    },
    getBlob(workspaceId, blobId) {
      return getJson(`/v1/workspaces/${encodeURIComponent(workspaceId)}/blobs/${encodeURIComponent(blobId)}`);
    },
    putYdoc(workspaceId, fileId, box) {
      return putJson(`/v1/workspaces/${encodeURIComponent(workspaceId)}/ydocs/${encodeURIComponent(fileId)}`, box);
    },
    async getYdoc(workspaceId, fileId) {
      try {
        return await getJson(`/v1/workspaces/${encodeURIComponent(workspaceId)}/ydocs/${encodeURIComponent(fileId)}`);
      } catch (err) {
        if (err?.status === 404) return null;
        throw err;
      }
    },
  };
}

module.exports = { createRelayClient, request };
