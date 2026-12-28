/** Talks to the user's own kula-mcp Worker. Retries network blips and 5xx; never logs the token. */
function createClient({ url, token }) {
  const base = String(url || "").replace(/\/+$/, "");
  if (!/^https?:\/\//.test(base)) throw new Error("No cloud address set yet.");
  async function call(method, route, { body, headers } = {}, tries = 4) {
    let last;
    for (let i = 0; i < tries; i++) {
      try {
        // A request that never answers (Wi-Fi drop, sleeping laptop) must not freeze the whole backup: give up after a while and retry.
        const limit = /^(blob|manifest-file)/.test(route) ? 4 * 60_000 : 90_000;
        const res = await fetch(`${base}/ingest/${route}`, { method, body, headers: { authorization: `Bearer ${token}`, ...headers }, signal: AbortSignal.timeout(limit) });
        if (res.status >= 500 || res.status === 429) { last = new Error(`${method} ${route} -> ${res.status}`); }
        else return res;
      } catch (e) { last = e?.name === "TimeoutError" ? new Error(`${method} ${route}: Cloudflare didn't answer in time (check your internet)`) : e; }
      await new Promise((r) => setTimeout(r, 400 * 2 ** i));
    }
    throw last;
  }
  const json = async (method, route, obj) => {
    const res = await call(method, route, obj === undefined ? {} : { body: JSON.stringify(obj), headers: { "content-type": "application/json" } });
    if (!res.ok) throw new Error(`${method} ${route} -> ${res.status} ${(await res.text()).slice(0, 200)}`);
    return res.json();
  };
  return {
    status: () => json("GET", "status"),
    manifest: () => json("GET", "manifest"),
    usage: () => json("GET", "usage"),
    pushRecords: (records, remove = []) => json("POST", "files", { records, remove }),
    /** A few records on their own: does not count as a full backup, so the copy's age stays honest. */
    pushSome: (records, remove = []) => json("POST", "files", { records, remove, partial: true }),
    pending: () => json("GET", "pending"),
    ack: (id, status, result) => json("POST", "pending/ack", { id, status, result }),
    deleteBlobs: (ids) => json("POST", "blob-delete", { ids }),
    /** Tell the Worker which folders (as keyed hashes) are kept off the online copy; it drops what it holds under them. An older Worker has no such route. */
    async setExcluded(hashes) {
      const res = await call("PUT", "excluded", { body: JSON.stringify({ hashes }), headers: { "content-type": "application/json" } });
      if (res.status === 404) return { unsupported: true };
      if (!res.ok) throw new Error(`PUT excluded -> ${res.status} ${(await res.text()).slice(0, 200)}`);
      return res.json();
    },
    async putBlob(id, buf) {
      const res = await call("PUT", `blob/${id}`, { body: buf, headers: { "content-type": "application/octet-stream" } });
      if (!res.ok) throw new Error(`PUT blob ${id} -> ${res.status} ${(await res.text()).slice(0, 200)}`);
    },
    async getBlob(id) {
      const res = await call("GET", `blob/${id}`);
      if (!res.ok) throw new Error(`GET blob ${id} -> ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    },
    /** Like getBlob, but a blob that isn't there is null instead of an error. */
    async getBlobOrNull(id) {
      const res = await call("GET", `blob/${id}`);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`GET blob ${id} -> ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    },
    async getManifestFile() {
      const res = await call("GET", "manifest-file");
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`GET manifest -> ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    },
    async putManifestFile(buf) {
      const res = await call("PUT", "manifest-file", { body: buf, headers: { "content-type": "application/octet-stream" } });
      if (!res.ok) throw new Error(`PUT manifest -> ${res.status}`);
    },
  };
}
module.exports = { createClient };
