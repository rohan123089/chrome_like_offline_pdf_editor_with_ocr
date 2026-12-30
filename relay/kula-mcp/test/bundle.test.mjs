/** The ready-made Worker really runs, with the same bindings deployDirect.cjs asks for. Needs miniflare (comes with wrangler). */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import * as M from "miniflare";
const old = (o) => (M.convertV4MiniflareOptions ? M.convertV4MiniflareOptions(o) : o); // newer miniflare changed its options
const mf = new M.Miniflare(old({ modules: [{ type: "ESModule", path: "worker.mjs", contents: readFileSync(new URL("../bundle/worker.mjs", import.meta.url), "utf8") }], compatibilityDate: "2025-03-10", compatibilityFlags: ["nodejs_compat"],
  durableObjects: { MIRROR: { className: "KulaMirror", useSQLite: true } }, kvNamespaces: ["OAUTH_KV"], r2Buckets: ["FILES"], bindings: { INGEST_TOKEN: "t", OWNER_PASSPHRASE: "p", CONTENT_KEY: Buffer.alloc(32, 1).toString("base64"), SEARCH_KEY: Buffer.alloc(32, 2).toString("base64") } }));
const go = (p, o = {}) => mf.dispatchFetch("https://x.dev" + p, { ...o, headers: { authorization: "Bearer t", ...o.headers } });
assert.equal((await (await go("/health")).json()).ok, true);
const s = await (await go("/ingest/status")).json(); assert.ok(s.keysSet && s.filesBucket && s.partialPush);
assert.equal((await go("/ingest/status", { headers: { authorization: "Bearer no" } })).status, 401);
assert.equal((await go("/ingest/blob/0123456789abcdef", { method: "PUT", body: "hello", headers: { "content-length": "5" } })).status, 200);
assert.equal(await (await go("/ingest/blob/0123456789abcdef")).text(), "hello");
await mf.dispose(); console.log("ready-made online copy ok");
