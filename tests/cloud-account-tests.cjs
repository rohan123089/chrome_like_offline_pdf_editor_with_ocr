/**
 * "Sign in with Cloudflare" and notes sync: a pretend Cloudflare, a pretend online copy, no network.
 * Run: node tests/cloud-account-tests.cjs
 */
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const signin = require("../electron/cloudVault/cfSignIn.cjs");
const account = require("../electron/cloudVault/account.cjs");
const CS = require("../electron/cloudVault/cardSync.cjs");
const { deployDirect, updateDirect, deployRelayDirect } = require("../electron/cloudVault/deployDirect.cjs");
const pickup = require("../electron/cloudVault/tokenPickup.cjs");
const { createCloudVaultHost } = require("../electron/cloudVaultHost.cjs");

let passed = 0, failed = 0;
const test = async (name, fn) => { try { await fn(); passed++; console.log("ok  ", name); } catch (e) { failed++; console.log("FAIL", name, "\n   ", e.stack); } };
const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), `kula-acct-${n}-`));
const put = (root, rel, text, t) => { const abs = path.join(root, rel); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, text); if (t) fs.utimesSync(abs, t / 1000, t / 1000); };
const read = (root, rel) => { try { return fs.readFileSync(path.join(root, rel), "utf8"); } catch { return null; } };

/** Cloudflare's API, as far as Kula uses it. */
function pretendCloudflare({ accounts = [{ id: "acct1", name: "Sam" }], scripts = [], r2 = true, subdomain = "" } = {}) {
  const w = { kv: new Map(), values: new Map(), scripts: scripts.map((id) => ({ id })), uploads: [], subdomain, bucket: false, calls: [], r2 };
  const ok = (result) => Response.json({ success: true, result }), no = (status, code, message) => Response.json({ success: false, errors: [{ code, message }] }, { status });
  w.fetch = async (url, init = {}) => {
    const u = new URL(url), p = u.pathname.replace("/client/v4", ""), m = init.method || "GET";
    w.calls.push(`${m} ${p}`);
    assert.equal(init.headers.Authorization, "Bearer pass-1");
    if (p === "/accounts") return ok(accounts);
    const at = p.replace(/^\/accounts\/acct1/, "");
    if (at === "/storage/kv/namespaces" && m === "GET") return ok([...w.kv].map(([title, id]) => ({ title, id })));
    if (at === "/storage/kv/namespaces" && m === "POST") { const { title } = JSON.parse(init.body); w.kv.set(title, "kv-" + title); return ok({ id: "kv-" + title }); }
    const v = /^\/storage\/kv\/namespaces\/([^/]+)\/values\/(.+)$/.exec(at);
    if (v && m === "PUT") { w.values.set(v[1] + v[2], init.body); return ok(null); }
    if (v) return w.values.has(v[1] + v[2]) ? new Response(w.values.get(v[1] + v[2])) : no(404, 10009, "key not found");
    if (at === "/r2/buckets") { if (!w.r2) return no(403, 10042, "enable R2"); if (w.bucket) return no(409, 10004, "exists"); w.bucket = true; return ok({}); }
    if (at === "/workers/scripts") return ok(w.scripts);
    if (at === "/workers/subdomain") { if (m === "PUT") w.subdomain = JSON.parse(init.body).subdomain; return w.subdomain ? ok({ subdomain: w.subdomain }) : no(404, 10007, "none"); }
    const s = /^\/workers\/scripts\/([^/]+)(\/subdomain)?$/.exec(at);
    if (s && s[2]) return ok({});
    if (s && m === "PUT") { const f = new Response(init.body).formData ? init.body : null; w.uploads.push({ name: s[1], meta: JSON.parse(await f.get("metadata").text()), code: await f.get("worker.mjs").text() }); if (!w.scripts.some((x) => x.id === s[1])) w.scripts.push({ id: s[1] }); return ok({}); }
    throw new Error("unexpected " + m + " " + p);
  };
  return w;
}
/** The online copy itself: only its owner's key opens it. */
function pretendCopy() {
  const blobs = new Map(); let token = null;
  return { blobs, makeClient: ({ url, token: t }) => { token ||= t; const gate = () => { if (t !== token) throw new Error("GET status -> 401"); };
    return { url, status: async () => { gate(); return { keysSet: true, filesBucket: true, partialPush: true }; }, setExcluded: async () => ({}), pending: async () => [],
      putBlob: async (id, b) => { gate(); assert.match(id, /^[a-f0-9]{16,80}$/); blobs.set(id, Buffer.from(b)); }, getBlobOrNull: async (id) => { gate(); return blobs.get(id) || null; } }; } };
}
const safeStorage = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from("x" + s), decryptString: (b) => b.toString().slice(1) };
function computer(cf, copy, { relay = "" } = {}) {
  const live = { url: relay, got: "", ready: () => Boolean(live.url), use: (x) => { live.url = x.url; live.token = x.token; }, pairing: () => `kula-live-v1\nws\nkey\n${live.url}`, accept: (t) => { live.got = t; } };
  const root = tmp("vault"), revoked = [];
  const host = createCloudVaultHost({ userDataDir: tmp("data"), getVaultRoots: () => [root], safeStorage, makeClient: copy.makeClient, settle: async () => {},
    signIn: async () => "pass-1", revoke: async (t) => { revoked.push(t); }, cloudflare: (o) => account.cloudflare({ ...o, fetchImpl: cf.fetch }), deployNew: (o) => deployDirect({ ...o, fetchImpl: cf.fetch }), updateOnline: (o) => updateDirect({ ...o, fetchImpl: cf.fetch }), deployRelay: (o) => deployRelayDirect({ ...o, fetchImpl: cf.fetch }), live,
    clipboard: cf.clipboard, openBrowser: cf.open });
  return { root, host, revoked, live, stop: () => host.stopTimer() };
}
const PW = "correct horse battery";

(async () => {
  await test("sign-in: opens Cloudflare with PKCE, ignores a stranger's callback, trades the code for a pass", async () => {
    const cfg = { ...signin.CONFIG, clientId: "abc", redirectPort: 47899 }; let asked, sent;
    const token = await signin.signIn({ cfg,
      openBrowser: async (url) => { asked = new URL(url); const back = (q) => fetch(`${signin.redirectUri(cfg)}?${new URLSearchParams(q)}`);
        assert.equal((await back({ code: "evil", state: "wrong" })).status, 400);
        assert.equal((await back({ code: "good", state: asked.searchParams.get("state") })).status, 200); },
      fetchImpl: async (_u, init) => { sent = new URLSearchParams(init.body); return Response.json({ access_token: "pass-1" }); } });
    assert.equal(token, "pass-1"); assert.equal(sent.get("code"), "good"); assert.equal(sent.get("redirect_uri"), "http://127.0.0.1:47899/kula");
    assert.equal(asked.searchParams.get("code_challenge_method"), "S256"); assert.equal(asked.searchParams.get("code_challenge"), signin.challenge(sent.get("code_verifier")));
    assert.equal(sent.has("client_secret"), false);
  });
  await test("sign-in: pressing Cancel on Cloudflare's page says so", async () => {
    const cfg = { ...signin.CONFIG, clientId: "abc", redirectPort: 47898 };
    await assert.rejects(signin.signIn({ cfg, openBrowser: (url) => fetch(`${signin.redirectUri(cfg)}?${new URLSearchParams({ error: "access_denied", state: new URL(url).searchParams.get("state") })}`) }), /pressed Cancel/);
  });
  await test("the account note opens with the Kula password only, and holds nothing readable", async () => {
    const n = await account.lock({ pairing: "SECRET-TEXT", url: "https://x.workers.dev", password: PW });
    assert.equal(JSON.stringify(n).includes("SECRET"), false); assert.equal(await account.unlock(n, PW), "SECRET-TEXT");
    await assert.rejects(account.unlock(n, "wrong password!"), /isn't your Kula password/);
    await assert.rejects(account.unlock({ ...n, iter: 1 }, PW), /damaged/); await assert.rejects(account.lock({ pairing: "a", url: "", password: "short" }), /at least 10/);
  });

  await test("a new person: signs in, picks a password, and a second computer gets every note", async () => {
    const cf = pretendCloudflare(), copy = pretendCopy(), one = computer(cf, copy), two = computer(cf, copy);
    put(one.root, "School/Cardio/heart.md", "lub dub"); put(one.root, "Records/private.md", "keep home"); put(one.root, "School/x.pdf", "pdf");
    assert.equal((await one.host.accountStart({ apiToken: "pass-1" })).next, "new");
    const r = await one.host.accountFinish({ password: PW }); assert.match(r.recoveryKey, /^KULA-/); assert.match(r.url, /^https:\/\/kula-mcp-[a-f0-9]{10}\.kula-[a-f0-9]{8}\.workers\.dev$/);
    assert.deepEqual(one.revoked, []); // a pasted token is not ours to cancel
    assert.match(one.live.url, /^https:\/\/kula-live-/); assert.deepEqual(cf.uploads[1].meta.migrations.steps, [{ new_sqlite_classes: ["WorkspaceRelay"] }]); assert.ok(cf.uploads[1].code.includes("WorkspaceRelay"));
    const up = cf.uploads[0]; assert.deepEqual(up.meta.bindings.map((b) => b.name).sort(), ["CONTENT_KEY", "FILES", "INGEST_TOKEN", "MIRROR", "OAUTH_KV", "OWNER_PASSPHRASE", "SEARCH_KEY"]); assert.ok(up.code.includes("KulaMirror"));
    await one.host.notesNow();
    assert.equal((await two.host.accountStart({ apiToken: "pass-1" })).next, "join");
    await assert.rejects(two.host.accountFinish({ password: "not the password" }), /isn't your Kula password/);
    await two.host.accountFinish({ password: PW }); assert.equal(two.live.got, one.live.pairing()); await two.host.notesNow();
    assert.equal(read(two.root, "School/Cardio/heart.md"), "lub dub"); assert.equal(read(two.root, "Records/private.md"), null); assert.equal(read(two.root, "School/x.pdf"), null);
    put(two.root, "School/Cardio/heart.md", "lub dub, twice"); await two.host.notesNow(); await one.host.notesNow();
    assert.equal(read(one.root, "School/Cardio/heart.md"), "lub dub, twice");
    assert.equal((await one.host.accountStart({ apiToken: "pass-1" })).again, true); await one.host.accountCancel();
    one.stop(); two.stop();
  });
  await test("someone who already has an online copy connects it without rebuilding it", async () => {
    const cf = pretendCloudflare({ scripts: ["kula-mcp-0123456789"] }), copy = pretendCopy(), old = computer(cf, copy, { relay: "https://mine.workers.dev" }), other = computer(cf, copy);
    await old.host.setup({ apiToken: "x", passphrase: "a long enough passphrase", build: async () => ({ url: "https://kula-mcp-0123456789.me.workers.dev" }) });
    assert.equal((await other.host.accountStart({ apiToken: "pass-1" })).next, "older");
    assert.equal((await old.host.accountStart({ apiToken: "pass-1" })).next, "protect"); await old.host.accountFinish({ password: PW });
    assert.equal(cf.uploads.length, 1); assert.equal(cf.uploads[0].name, "kula-mcp-0123456789"); assert.ok(cf.uploads[0].meta.bindings.every((b) => b.type === "inherit")); assert.equal(cf.uploads[0].meta.migrations, undefined);
    assert.equal((await other.host.accountStart({ apiToken: "pass-1" })).next, "join"); await other.host.accountFinish({ password: PW }); assert.equal(other.live.got, "kula-live-v1\nws\nkey\nhttps://mine.workers.dev");
    const wrong = computer(pretendCloudflare(), copy); await wrong.host.setup({ apiToken: "x", build: async () => ({ url: "https://kula-mcp-0123456789.me.workers.dev" }) }).catch(() => {}); assert.equal((await wrong.host.accountStart({ apiToken: "pass-1" })).next, "other"); wrong.stop();
    old.stop(); other.stop();
  });
  await test("updating the online copy keeps the key other devices use", async () => {
    const copy = pretendCopy(), c = computer(pretendCloudflare(), copy), seen = []; const build = async (o) => { seen.push(o.secrets.INGEST_TOKEN); return { url: "https://a.workers.dev" }; };
    await c.host.setup({ apiToken: "x", build }); await c.host.setup({ apiToken: "x", build }); assert.equal(seen[0], seen[1]); c.stop();
  });
  await test("R2 not switched on: says what to press; several accounts: asks which", async () => {
    const w = pretendCloudflare({ r2: false }); const c = computer(w, pretendCopy()); await c.host.accountStart({ apiToken: "pass-1" }); assert.deepEqual(await c.host.accountFinish({}), { needs: "storage" }); w.r2 = true; const done = await c.host.accountFinish({}); assert.match(done.password, /^[a-z2-9]{4}(-[a-z2-9]{4}){3}$/); assert.equal(c.host.accountPassword(), done.password); assert.ok(c.host.accountPassword() && !JSON.stringify(await c.host.status()).includes(done.password)); c.stop();
    const b = computer(pretendCloudflare({ accounts: [{ id: "acct1", name: "Me" }, { id: "acct2", name: "Work" }] }), pretendCopy());
    assert.equal((await b.host.accountStart({ apiToken: "pass-1" })).next, "pick"); assert.equal((await b.host.accountStart({ accountId: "acct1" })).next, "new"); await b.host.accountCancel();
  });

  const TOKEN = "Ab3dEf6hIj9kLmNoPqRsTuVwXyZ0123456789_-aB".slice(0, 41);
  await test("one press: opens Cloudflare filled in, picks up the copied token, ignores everything else on the clipboard", async () => {
    const u = new URL(pickup.tokenPageUrl()); assert.equal(u.origin + u.pathname, "https://dash.cloudflare.com/profile/api-tokens");
    assert.deepEqual(JSON.parse(u.searchParams.get("permissionGroupKeys")), [{ key: "workers_scripts", type: "edit" }, { key: "workers_kv_storage", type: "edit" }, { key: "workers_r2", type: "edit" }, { key: "account_settings", type: "read" }]);
    for (const no of ["hello", "a".repeat(40), "da39a3ee5e6b4b0d3255bfef95601890afd80709", "ghp_Ab3dEf6hIj9kLmNoPqRsTuVwXyZ012345678", "sk-Ab3dEf6hIj9kLmNoPqRsTuVwXyZ01234567890", TOKEN + " x"]) assert.equal(pickup.looksLikeToken(no), false, no);
    assert.equal(TOKEN.length, 41); const tok = TOKEN.slice(0, 40); assert.ok(pickup.looksLikeToken(tok)); assert.ok(pickup.looksLikeToken("cfut_" + tok));
    let board = "Zz" + tok.slice(2); const seen = []; const clipboard = { readText: () => board, clear: () => { board = ""; } };
    const p = pickup.waitForToken({ clipboard, everyMs: 5, open: () => { seen.push("opened"); } }).then((x) => { seen.push(x); return x; });
    await new Promise((r) => setTimeout(r, 30)); assert.deepEqual(seen, ["opened"]); assert.equal(pickup.isSecret(tok), true); assert.equal(pickup.isSecret("shopping list"), false);
    board = tok; assert.equal(await p, tok); assert.equal(board, ""); assert.equal(pickup.isSecret(tok), true);
    const ac = new AbortController(), q = pickup.waitForToken({ clipboard, everyMs: 5, open() {}, signal: ac.signal }); ac.abort(); await assert.rejects(q, /cancelled/);
  });

  // ---- the notes track ----
  const keys = require("../electron/cloudVault/keys.cjs"); const k = keys.deriveAll(Buffer.alloc(32, 7)); let now = 1_800_000_000_000; const t = () => (now += 1000);
  const dev = (copy, folders, keepOff) => { const root = tmp("notes"), state = CS.loadState("/nope"); return { root, state, sync: (at) => CS.runCardSync({ root, client: copy.makeClient({ token: "t" }), keys: k, state, track: CS.notesTrack(folders), keepOff, now: at || t() }) }; };
  await test("cards and notes stay on their own tracks", async () => {
    const c = pretendCopy(), a = dev(c, ["School", "Keep"]); put(a.root, "School/n.md", "n", t()); put(a.root, "Keep/c.md", "c", t()); put(a.root, "School/cursor-backup-2026/x.md", "x", t());
    const r = await a.sync(); assert.deepEqual(r.changed, ["School/n.md"]);
    const st = CS.loadState("/nope"), root = tmp("old"); const old = await CS.runCardSync({ root, client: c.makeClient({ token: "t" }), keys: k, state: st, now: t() }); assert.equal(old.downloaded, 0);
  });
  await test("no longer sharing a folder never deletes it on other devices", async () => {
    const c = pretendCopy(), a = dev(c, ["A", "B"]), b = dev(c, undefined); put(a.root, "A/1.md", "1", t()); put(a.root, "B/2.md", "2", t());
    await a.sync(); await b.sync(); assert.equal(read(b.root, "B/2.md"), "2");
    a.sync = () => CS.runCardSync({ root: a.root, client: c.makeClient({ token: "t" }), keys: k, state: a.state, track: CS.notesTrack(["A"]), now: t() });
    await a.sync(); await b.sync(); assert.equal(read(b.root, "B/2.md"), "2");
    fs.writeFileSync(path.join(a.root, "A", ".kula-private"), ""); await a.sync(); await b.sync(); assert.equal(read(b.root, "A/1.md"), "1"); assert.equal(read(a.root, "A/1.md"), "1");
  });
  await test("a whole folder vanishing waits ten minutes, then goes to quarantine, not the bin", async () => {
    const c = pretendCopy(), a = dev(c, ["A", "B"]), b = dev(c, undefined); for (let i = 0; i < 12; i++) { put(a.root, `A/${i}.md`, "a" + i, t()); for (let j = 0; j < 3; j++) put(a.root, `B/${i}-${j}.md`, "b" + i + j, t()); }
    await a.sync(); await b.sync(); fs.rmSync(path.join(a.root, "A"), { recursive: true });
    await assert.rejects(a.sync(), /most notes in "A"/); now += 11 * 60_000; await a.sync(); await b.sync();
    assert.equal(read(b.root, "A/1.md"), null); assert.equal(fs.readdirSync(path.join(b.root, "_Quarantine", "sync-deleted")).length, 12);
  });
  await test("a device waits until the first one has said which folders, and keeps its own closed folders closed", async () => {
    const c = pretendCopy(), b = dev(c, undefined, ["Private stuff"]); assert.equal((await b.sync()).waiting, true);
    const a = dev(c, ["A", "Private stuff"]); put(a.root, "A/1.md", "1", t()); put(a.root, "Private stuff/2.md", "2", t()); await a.sync(); await b.sync();
    assert.equal(read(b.root, "A/1.md"), "1"); assert.equal(read(b.root, "Private stuff/2.md"), null);
  });
  await test("two devices edit different lines of a note while offline: both edits stay", async () => {
    const c = pretendCopy(), a = dev(c, ["A"]), b = dev(c, undefined); put(a.root, "A/n.md", "one\ntwo\nthree\nfour\n", t()); await a.sync(); await b.sync();
    put(a.root, "A/n.md", "ONE\ntwo\nthree\nfour\n", t()); put(b.root, "A/n.md", "one\ntwo\nthree\nFOUR\n", t()); await a.sync(); await b.sync(); await a.sync();
    assert.equal(read(a.root, "A/n.md"), "ONE\ntwo\nthree\nFOUR\n"); assert.equal(read(b.root, "A/n.md"), "ONE\ntwo\nthree\nFOUR\n");
  });
  await test("the phone app has the same sign-in settings and opens the same note", async () => {
    const kt = fs.readFileSync(path.join(__dirname, "../satchel/format/src/main/kotlin/com/rohanw/kulasatchel/cloud/CloudflareSignIn.kt"), "utf8"), C = signin.CONFIG;
    assert.equal(/CLIENT_ID = "([^"]*)"/.exec(kt)[1], C.clientId, "put the same client ID in signin.json and CloudflareSignIn.kt"); assert.equal(Number(/PORT = (\d+)/.exec(kt)[1]), C.redirectPort); assert.equal(/PATH = "([^"]*)"/.exec(kt)[1], C.redirectPath);
    for (const u of [C.authorizeUrl, C.tokenUrl, C.revokeUrl]) assert.ok(kt.includes(u));
    const a = fs.readFileSync(path.join(__dirname, "fixtures/contracts/cloud-account.json"), "utf8"); assert.equal(a, fs.readFileSync(path.join(__dirname, "../satchel/format/src/test/resources/contracts/cloud-account.json"), "utf8"));
    const f = JSON.parse(a); assert.equal(await account.unlock(JSON.parse(f.note), f.password), f.pairing); for (const [p, want] of Object.entries(f.scope)) assert.equal(CS.noteInScope(p, f.folders), want, p);
  });
  await test("the ready-made online copy matches its source", async () => {
    let made; try { made = await require("../scripts/bundle-online-copy.cjs").bundle(); } catch { console.log("     (skipped: run npm install in relay/kula-mcp to check this)"); return; }
    assert.equal(fs.readFileSync(path.join(__dirname, "../relay/kula-mcp/bundle/worker.mjs"), "utf8").replace(/\r\n/g, "\n"), made);
  });

  console.log(`\ncloud-account: ${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
})();
