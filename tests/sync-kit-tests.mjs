/**
 * Sync Kit W2: crypto, invites, pack/unpack, local relay share → join.
 * Run: node tests/sync-kit-tests.mjs
 */

import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createNodeHarness } from "./node-harness.mjs";

const requireCjs = createRequire(import.meta.url);
const cryptoKit = requireCjs("../electron/syncKit/crypto.cjs");
const invite = requireCjs("../electron/syncKit/invite.cjs");
const pack = requireCjs("../electron/syncKit/pack.cjs");
const { createLocalRelay } = requireCjs("../electron/syncKit/localRelay.cjs");
const { createRelayClient } = requireCjs("../electron/syncKit/relayClient.cjs");
const { assertSafeRelayUrl } = requireCjs("../electron/syncKit/relayUrl.cjs");
const { createWorkspaceApi } = requireCjs("../electron/workspaces.cjs");
const { createSyncKitHost } = requireCjs("../electron/syncKitHost.cjs");

const { test, finish, assert, assertEq } = createNodeHarness("sync-kit");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kula-sync-kit-"));
const userData = path.join(tmp, "userData");
const documents = path.join(tmp, "Documents");
const userDataB = path.join(tmp, "userDataB");
const documentsB = path.join(tmp, "DocumentsB");
fs.mkdirSync(userData, { recursive: true });
fs.mkdirSync(documents, { recursive: true });
fs.mkdirSync(userDataB, { recursive: true });
fs.mkdirSync(documentsB, { recursive: true });

const write = (p, data = "x") => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, data);
};

const mockCrypto = {
  encryptString: (s) => s,
  decryptString: (s) => (Buffer.isBuffer(s) ? s.toString("utf8") : String(s)),
  encryptionAvailable: () => true,
  allowLoopbackJoin: true,
  /** Tests expect LAN-only behavior; ignore baked Cloudflare defaultRelay.json. */
  getDefaultRelay: () => ({}),
};

try {
  await test("encrypt / decrypt roundtrip", () => {
    const key = cryptoKit.randomKey();
    const box = cryptoKit.encrypt(key, Buffer.from("hello share"));
    assertEq(cryptoKit.decrypt(key, box).toString("utf8"), "hello share");
    assert(cryptoKit.verificationCode(key).length === 8);
  });

  await test("invite encode / decode keeps key in fragment and carries token", () => {
    const key = cryptoKit.randomKey();
    const link = invite.encodeInvite({
      workspaceId: "ws-1",
      relayUrl: "http://192.168.1.10:7777",
      name: "Class notes",
      key,
      token: "tok-abc",
    });
    assert(link.includes("#"), "key after #");
    assert(link.includes("token=tok-abc"), "token in query");
    assert(!link.split("#")[0].includes(cryptoKit.keyToB64url(key)), "key not in query");
    const d = invite.decodeInvite(link);
    assertEq(d.workspaceId, "ws-1");
    assertEq(d.relayUrl, "http://192.168.1.10:7777");
    assertEq(d.token, "tok-abc");
    assertEq(cryptoKit.keyToB64url(d.key), cryptoKit.keyToB64url(key));
  });

  await test("relay URL rejects metadata and loopback by default", () => {
    let err = null;
    try {
      assertSafeRelayUrl("http://169.254.169.254/");
    } catch (e) {
      err = e;
    }
    assert(err, "metadata blocked");
    err = null;
    try {
      assertSafeRelayUrl("http://127.0.0.1:9/");
    } catch (e) {
      err = e;
    }
    assert(err, "loopback blocked");
    assertSafeRelayUrl("http://127.0.0.1:9/", { allowLoopback: true });
  });

  await test("pack / unpack workspace files", async () => {
    const api = createWorkspaceApi({ userDataDir: userData, documentsDir: documents, getPinnedRoots: () => [], getSyncthingPaths: async () => [] });
    const created = await api.createWorkspace({ name: "Pack test" });
    write(path.join(created.path, "note.md"), "# Hi\n");
    write(path.join(created.path, "pdfs", "a.pdf"), "%PDF-1.4\n");
    const meta = await api.loadMeta(created.path);
    meta.files = [
      { fileId: "f1", path: "note.md", kind: "note", sha256: "x", addedAt: new Date().toISOString() },
      { fileId: "f2", path: "pdfs/a.pdf", kind: "pdf", sha256: "y", addedAt: new Date().toISOString() },
    ];
    await fs.promises.writeFile(path.join(created.path, ".ope-workspace", "workspace.json"), `${JSON.stringify(meta, null, 2)}\n`);
    const key = cryptoKit.randomKey();
    const packed = await pack.packWorkspace(created.path, meta, key);
    assert(packed.blobs.length >= 2, "blobs");
    const dest = path.join(tmp, "unpacked");
    const blobMap = new Map(packed.blobs.map((b) => [b.blobId, { nonceB64: b.nonceB64, cipherB64: b.cipherB64 }]));
    const result = await pack.unpackWorkspace(dest, key, {
      manifestBox: packed.manifestBox,
      getBlob: async (id) => blobMap.get(id),
    });
    assertEq(result.fileCount, 2);
    assertEq(fs.readFileSync(path.join(dest, "note.md"), "utf8"), "# Hi\n");
  });

  await test("unpack rejects path traversal in manifest", async () => {
    const key = cryptoKit.randomKey();
    const evil = cryptoKit.encryptJson(key, {
      format: pack.PACK_FORMAT,
      version: pack.PACK_VERSION,
      workspaceId: "ws",
      name: "Evil",
      createdAt: new Date().toISOString(),
      files: [{ path: "../outside.md", kind: "note", sha256: "a".repeat(64), size: 1, blobId: "b1" }],
    });
    const dest = path.join(tmp, "trav-dest");
    fs.mkdirSync(dest, { recursive: true });
    let err = null;
    try {
      await pack.unpackWorkspace(dest, key, {
        manifestBox: evil,
        getBlob: async () => cryptoKit.encrypt(key, Buffer.from("x")),
      });
    } catch (e) {
      err = e;
    }
    assert(err, "should reject");
    assert(!fs.existsSync(path.join(tmp, "outside.md")), "must not write outside dest");
  });

  await test("local relay requires bearer token", async () => {
    const relay = createLocalRelay({ rootDir: path.join(tmp, "relay-auth"), host: "127.0.0.1", port: 0 });
    const info = await relay.start();
    let err = null;
    try {
      await createRelayClient(info.urls[0]).putMeta("ws", { nonceB64: "x", cipherB64: "y" });
    } catch (e) {
      err = e;
    }
    assert(err?.status === 401, `expected 401, got ${err?.status || err}`);
    await createRelayClient(info.urls[0], { token: info.token }).putMeta("ws", { nonceB64: "x", cipherB64: "y" });
    await relay.stop();
  });

  await test("local relay rejects .. workspace id", async () => {
    const relay = createLocalRelay({ rootDir: path.join(tmp, "relay-dot"), host: "127.0.0.1", port: 0 });
    const info = await relay.start();
    const client = createRelayClient(info.urls[0], { token: info.token });
    let err = null;
    try {
      await client.putMeta("..", { nonceB64: "x", cipherB64: "y" });
    } catch (e) {
      err = e;
    }
    await relay.stop();
    assert(err, "relay should reject .. id");
  });

  await test("refuse share when safeStorage unavailable", async () => {
    const plainUser = path.join(tmp, "plainKeys");
    const plainDocs = path.join(tmp, "plainDocs");
    fs.mkdirSync(plainUser, { recursive: true });
    fs.mkdirSync(plainDocs, { recursive: true });
    const api = createWorkspaceApi({
      userDataDir: plainUser,
      documentsDir: plainDocs,
      getPinnedRoots: () => [],
      getSyncthingPaths: async () => [],
    });
    const created = await api.createWorkspace({ name: "No store" });
    const host = createSyncKitHost({
      userDataDir: plainUser,
      documentsDir: plainDocs,
      workspaceApi: api,
      encryptString: (s) => s,
      decryptString: (s) => s,
      encryptionAvailable: () => false,
      allowLoopbackJoin: true,
    });
    let err = null;
    try {
      await host.shareWorkspace(created.id);
    } catch (e) {
      err = e;
    }
    assert(err, "should refuse");
    assert(String(err.message).includes("key storage"), "mentions key storage");
  });

  await test("local relay reuses saved port and token after restart", async () => {
    const api = createWorkspaceApi({
      userDataDir: path.join(tmp, "relay-persist-user"),
      documentsDir: path.join(tmp, "relay-persist-docs"),
      getPinnedRoots: () => [],
      getSyncthingPaths: async () => [],
    });
    fs.mkdirSync(path.join(tmp, "relay-persist-user"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "relay-persist-docs"), { recursive: true });
    const host1 = createSyncKitHost({
      userDataDir: path.join(tmp, "relay-persist-user"),
      documentsDir: path.join(tmp, "relay-persist-docs"),
      workspaceApi: api,
      ...mockCrypto,
    });
    const first = await host1.ensureLocalRelay();
    assert(first.port > 0, "bound a port");
    assert(first.token, "has token");
    await host1.stop({ force: true });

    const host2 = createSyncKitHost({
      userDataDir: path.join(tmp, "relay-persist-user"),
      documentsDir: path.join(tmp, "relay-persist-docs"),
      workspaceApi: api,
      ...mockCrypto,
    });
    const second = await host2.ensureLocalRelay();
    assertEq(second.port, first.port);
    assertEq(second.token, first.token);
    await host2.stop({ force: true });
  });

  await test("opening a workspace file does not start the LAN relay", async () => {
    const api = createWorkspaceApi({
      userDataDir: path.join(tmp, "quiet-user"),
      documentsDir: path.join(tmp, "quiet-docs"),
      getPinnedRoots: () => [],
      getSyncthingPaths: async () => [],
    });
    fs.mkdirSync(path.join(tmp, "quiet-user"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "quiet-docs"), { recursive: true });
    const host = createSyncKitHost({
      userDataDir: path.join(tmp, "quiet-user"),
      documentsDir: path.join(tmp, "quiet-docs"),
      workspaceApi: api,
      ...mockCrypto,
    });
    const created = await api.createWorkspace({ name: "Quiet open" });
    const notePath = path.join(created.path, "open-me.md");
    write(notePath, "# Quiet\n");
    await api.adoptPresentFiles(created.id, [{ absPath: notePath, rel: "open-me.md" }]);
    assertEq(await host.resolveRelay({ startLocal: false }), null, "no relay before open");
    const session = await host.collabSessionForFile(notePath, { kind: "note" });
    assert(session?.keyB64, "collab session still prepared");
    assert(session.offline, "offline without a running relay");
    assertEq(session.relayWsUrl, "", "no websocket url");
    assertEq(await host.resolveRelay({ startLocal: false }), null, "still no LAN relay after open");
    await host.shareWorkspace(created.id);
    const after = await host.resolveRelay({ startLocal: false });
    assert(after?.local && after.relayUrl, "Share… starts the LAN relay");
    const live = await host.collabSessionForFile(notePath, { kind: "note" });
    assert(!live.offline && live.relayWsUrl, "collab can use the relay after Share");
    await host.stop({ force: true });
  });

  await test("local relay share → join downloads workspace", async () => {
    const apiA = createWorkspaceApi({
      userDataDir: userData,
      documentsDir: documents,
      getPinnedRoots: () => [],
      getSyncthingPaths: async () => [],
    });
    const created = await apiA.createWorkspace({ name: "Relay share" });
    await apiA.addFile(created.id, (() => {
      const p = path.join(tmp, "source.md");
      write(p, "# Shared note\nfrom A\n");
      return p;
    })());

    const hostA = createSyncKitHost({
      userDataDir: userData,
      documentsDir: documents,
      workspaceApi: apiA,
      ...mockCrypto,
    });

    const shared = await hostA.shareWorkspace(created.id);
    assert(shared.invite.startsWith("kula:"), "invite scheme");
    assert(shared.invite.includes("token="), "invite has token");
    assert(shared.fileCount >= 1, "uploaded files");

    const apiB = createWorkspaceApi({
      userDataDir: userDataB,
      documentsDir: documentsB,
      getPinnedRoots: () => [],
      getSyncthingPaths: async () => [],
    });
    const hostB = createSyncKitHost({
      userDataDir: userDataB,
      documentsDir: documentsB,
      workspaceApi: apiB,
      ...mockCrypto,
    });

    const joined = await hostB.joinInvite(shared.invite);
    assertEq(joined.fileCount, shared.fileCount);
    assert(fs.existsSync(joined.workspace.path), "dest exists");
    const notes = fs.readdirSync(joined.workspace.path).filter((n) => n.endsWith(".md"));
    assert(notes.length >= 1, "note downloaded");
    const text = fs.readFileSync(path.join(joined.workspace.path, notes[0]), "utf8");
    assert(text.includes("from A"), "content matches");

    await hostA.stop({ force: true });
    await hostB.stop({ force: true });
  });

  await test("W3: encrypted ydoc update roundtrip over relay WebSocket", async () => {
    const Y = requireCjs("yjs");
    const WebSocket = requireCjs("ws");
    const relay = createLocalRelay({ rootDir: path.join(tmp, "relay-ws"), host: "127.0.0.1", port: 0 });
    const info = await relay.start();
    const key = cryptoKit.randomKey();
    const wsId = "ws-live";
    const fileId = "note-1";

    const docA = new Y.Doc();
    const textA = docA.getText("content");
    textA.insert(0, "hello");
    const update = Y.encodeStateAsUpdate(docA);
    const box = cryptoKit.encrypt(key, Buffer.from(update));

    const client = createRelayClient(info.urls[0], { token: info.token });
    await client.putYdoc(wsId, fileId, box);
    const got = await client.getYdoc(wsId, fileId);
    assert(got?.cipherB64, "snapshot stored");
    const restored = cryptoKit.decrypt(key, got);
    const docB = new Y.Doc();
    Y.applyUpdate(docB, restored);
    assertEq(docB.getText("content").toString(), "hello");

    const url = `ws://127.0.0.1:${info.port}/v1/workspaces/${wsId}/ydocs/${fileId}/ws?token=${encodeURIComponent(info.token)}`;
    const peer1 = new WebSocket(url);
    const peer2 = new WebSocket(url);
    await Promise.all([
      new Promise((res, rej) => {
        peer1.once("open", res);
        peer1.once("error", rej);
      }),
      new Promise((res, rej) => {
        peer2.once("open", res);
        peer2.once("error", rej);
      }),
    ]);

    const nextBox = cryptoKit.encrypt(key, Buffer.from(Y.encodeStateAsUpdate(docA)));
    const msg = JSON.stringify({ t: "u", ...nextBox });
    const received = new Promise((resolve) => {
      peer2.on("message", (raw) => {
        const data = JSON.parse(String(raw));
        if (data.t === "u") resolve(data);
      });
    });
    peer1.send(msg);
    const seen = await Promise.race([
      received,
      new Promise((_, rej) => setTimeout(() => rej(new Error("ws timeout")), 3000)),
    ]);
    const live = cryptoKit.decrypt(key, seen);
    const docC = new Y.Doc();
    Y.applyUpdate(docC, live);
    assertEq(docC.getText("content").toString(), "hello");
    peer1.close();
    peer2.close();
    await relay.stop();
  });

  await test("W4: local pack export → import without relay", async () => {
    const localPack = requireCjs("../electron/syncKit/localPack.cjs");
    const apiA = createWorkspaceApi({
      userDataDir: path.join(tmp, "packA-user"),
      documentsDir: path.join(tmp, "packA-docs"),
      getPinnedRoots: () => [],
      getSyncthingPaths: async () => [],
    });
    fs.mkdirSync(path.join(tmp, "packA-user"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "packA-docs"), { recursive: true });
    const created = await apiA.createWorkspace({ name: "Offline pack" });
    await apiA.addFile(created.id, (() => {
      const p = path.join(tmp, "offline-src.md");
      write(p, "# Offline\npack\n");
      return p;
    })());

    const hostA = createSyncKitHost({
      userDataDir: path.join(tmp, "packA-user"),
      documentsDir: path.join(tmp, "packA-docs"),
      workspaceApi: apiA,
      ...mockCrypto,
    });
    const packPath = path.join(tmp, "out.kula-share");
    const exported = await hostA.exportLocalPack(created.id, packPath);
    assert(fs.existsSync(exported.path), "pack file written");
    assert(exported.offline, "offline flag");
    assertEq(exported.verification.length, 8);

    const apiB = createWorkspaceApi({
      userDataDir: path.join(tmp, "packB-user"),
      documentsDir: path.join(tmp, "packB-docs"),
      getPinnedRoots: () => [],
      getSyncthingPaths: async () => [],
    });
    fs.mkdirSync(path.join(tmp, "packB-user"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "packB-docs"), { recursive: true });
    const hostB = createSyncKitHost({
      userDataDir: path.join(tmp, "packB-user"),
      documentsDir: path.join(tmp, "packB-docs"),
      workspaceApi: apiB,
      ...mockCrypto,
    });
    const imported = await hostB.importLocalPack(exported.path);
    assert(imported.offline, "import offline");
    assertEq(imported.verification, exported.verification);
    const notes = fs.readdirSync(imported.workspace.path).filter((n) => n.endsWith(".md"));
    assert(notes.length >= 1, "note present");
    assert(fs.readFileSync(path.join(imported.workspace.path, notes[0]), "utf8").includes("Offline"), "content");
    assert(localPack.EXT === ".kula-share");
    await hostA.stop({ force: true });
    await hostB.stop({ force: true });
  });

  await test("failed local pack import removes the orphan workspace folder", async () => {
    const localPack = requireCjs("../electron/syncKit/localPack.cjs");
    const apiA = createWorkspaceApi({
      userDataDir: path.join(tmp, "orphanA-user"),
      documentsDir: path.join(tmp, "orphanA-docs"),
      getPinnedRoots: () => [],
      getSyncthingPaths: async () => [],
    });
    fs.mkdirSync(path.join(tmp, "orphanA-user"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "orphanA-docs"), { recursive: true });
    const hostA = createSyncKitHost({
      userDataDir: path.join(tmp, "orphanA-user"),
      documentsDir: path.join(tmp, "orphanA-docs"),
      workspaceApi: apiA,
      ...mockCrypto,
    });
    const created = await apiA.createWorkspace({ name: "Orphan source" });
    write(path.join(created.path, "note.md"), "# hi\n");
    await apiA.adoptPresentFiles(created.id, [{ absPath: path.join(created.path, "note.md"), rel: "note.md" }]);
    const exported = await hostA.exportLocalPack(created.id, path.join(tmp, "orphan-good.kula-share"));
    const raw = JSON.parse(fs.readFileSync(exported.path, "utf8"));
    raw.blobs = [];
    const badPath = path.join(tmp, "orphan-bad.kula-share");
    fs.writeFileSync(badPath, `${JSON.stringify(raw)}\n`);

    const docsB = path.join(tmp, "orphanB-docs");
    const parent = path.join(docsB, "PDF Editor Workspaces");
    fs.mkdirSync(parent, { recursive: true });
    const before = new Set(fs.readdirSync(parent));
    const apiB = createWorkspaceApi({
      userDataDir: path.join(tmp, "orphanB-user"),
      documentsDir: docsB,
      getPinnedRoots: () => [],
      getSyncthingPaths: async () => [],
    });
    fs.mkdirSync(path.join(tmp, "orphanB-user"), { recursive: true });
    const hostB = createSyncKitHost({
      userDataDir: path.join(tmp, "orphanB-user"),
      documentsDir: docsB,
      workspaceApi: apiB,
      ...mockCrypto,
    });
    let failed = false;
    try {
      await hostB.importLocalPack(badPath);
    } catch {
      failed = true;
    }
    assert(failed, "import should fail");
    const after = fs.readdirSync(parent);
    assertEq(after.filter((n) => !before.has(n)).join(","), "", "no orphan folder left behind");
    assertEq(apiB.listWorkspaces().length, 0, "registry empty");
    await hostA.stop({ force: true });
    await hostB.stop({ force: true });
    assert(localPack.EXT === ".kula-share");
  });

  await test("Y.Text replace keeps shared prefix/suffix (Tidy-safe)", async () => {
    const Y = requireCjs("yjs");
    const { replaceYText } = await import("../js/syncKit/yTextReplace.js");
    const doc = new Y.Doc();
    const ytext = doc.getText("content");
    ytext.insert(0, "Hello world!");
    replaceYText(ytext, "Hello there!");
    assertEq(ytext.toString(), "Hello there!");
    replaceYText(ytext, "Hi there!");
    assertEq(ytext.toString(), "Hi there!");
  });

  await test("Relay: invite token is scoped to one workspace and matches the Worker's derivation", async () => {
    const { deriveWorkspaceToken } = requireCjs("../electron/syncKit/crypto.cjs");
    const worker = await import("../relay/cloudflare/src/index.js");
    const a = deriveWorkspaceToken("pw", "ws-a");
    assertEq(a, await worker.deriveWorkspaceToken("pw", "ws-a"));
    assert(a !== deriveWorkspaceToken("pw", "ws-b"), "different workspace, different token");
    assert(a !== "pw", "token is not the password");
    const env = { RELAY_TOKEN: "pw", RELAY: { idFromName: (n) => n, get: () => ({ fetch: async () => new Response("ok") }) } };
    const call = async (id, tok) => (await worker.default.fetch(new Request(`https://r.test/v1/workspaces/${id}/meta?token=${tok}`), env)).status;
    assertEq(await call("ws-a", a), 200);
    assertEq(await call("ws-b", a), 401);
    assertEq(await call("ws-b", "pw"), 200);
    assertEq(await call("ws-a", "nope"), 401);
  });

  await test("W5: Cloudflare deploy helper finds relay project + parses workers URL", () => {
    const deploy = requireCjs("../electron/syncKit/deployCloudflare.cjs");
    assert(Boolean(deploy.findSourceRelayDir()), "relay/cloudflare present");
    assertEq(
      deploy.parseWorkersUrl("Published https://kula-sync-kit-relay.example.workers.dev (1.23 sec)"),
      "https://kula-sync-kit-relay.example.workers.dev",
    );
  });

  await test("W5: custom relay URL + token in settings (cloud-pluggable)", async () => {
    const api = createWorkspaceApi({
      userDataDir: path.join(tmp, "relay-settings-user"),
      documentsDir: path.join(tmp, "relay-settings-docs"),
      getPinnedRoots: () => [],
      getSyncthingPaths: async () => [],
    });
    fs.mkdirSync(path.join(tmp, "relay-settings-user"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "relay-settings-docs"), { recursive: true });
    const host = createSyncKitHost({
      userDataDir: path.join(tmp, "relay-settings-user"),
      documentsDir: path.join(tmp, "relay-settings-docs"),
      workspaceApi: api,
      ...mockCrypto,
    });
    host.setRelayUrl("https://kula-sync-kit-relay.example.workers.dev");
    host.setRelayToken("test-token");
    const relay = await host.resolveRelay();
    assertEq(relay.relayUrl, "https://kula-sync-kit-relay.example.workers.dev");
    assertEq(relay.token, "test-token");
    assertEq(relay.local, false);
    assertEq(relay.source, "settings");
    const settings = host.getSettings();
    assert(settings.effectiveRelayHint.includes("workers.dev"), "hint shows cloud url");
    host.setRelayUrl("");
    host.setRelayToken("");
    await host.stop({ force: true });
  });

  await test("relay Worker fails closed without a token, and /health reports it", async () => {
    const src = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), "..", "relay", "cloudflare", "src", "index.js"), "utf8");
    const file = path.join(tmp, "relay-worker.mjs");
    fs.writeFileSync(file, src);
    const worker = (await import(new URL(`file://${file.replace(/\\/g, "/")}`).href)).default;
    const stub = { fetch: async () => new Response("{}", { status: 200 }) };
    const mkEnv = (extra = {}) => ({ RELAY: { idFromName: (n) => n, get: () => stub }, ...extra });
    const call = (env, headers = {}) =>
      worker.fetch(new Request("https://r.example/v1/workspaces/ws1/meta", { headers }), env);
    // no token configured: refuse
    let res = await call(mkEnv());
    assertEq(res.status, 401);
    assertEq((await res.json()).error, "relay-needs-token");
    // token configured: needs the bearer
    res = await call(mkEnv({ RELAY_TOKEN: "s3cret" }));
    assertEq(res.status, 401);
    res = await call(mkEnv({ RELAY_TOKEN: "s3cret" }), { authorization: "Bearer s3cret" });
    assertEq(res.status, 200);
    // explicit opt-out still works
    res = await call(mkEnv({ ALLOW_OPEN_RELAY: "1" }));
    assertEq(res.status, 200);
    // /health tells the app whether the relay is locked
    const health = async (env) => (await worker.fetch(new Request("https://r.example/health"), env)).json();
    assertEq((await health(mkEnv({ RELAY_TOKEN: "x" }))).secured, true);
    assertEq((await health(mkEnv())).secured, false);
    assertEq((await health(mkEnv({ ALLOW_OPEN_RELAY: "1" }))).open, true);
  });

  await test("baked cloud relay with no password refuses to share", async () => {
    const u = path.join(tmp, "baked-user");
    const d = path.join(tmp, "baked-docs");
    fs.mkdirSync(u, { recursive: true });
    fs.mkdirSync(d, { recursive: true });
    const api = createWorkspaceApi({ userDataDir: u, documentsDir: d, getPinnedRoots: () => [], getSyncthingPaths: async () => [] });
    const host = createSyncKitHost({
      userDataDir: u,
      documentsDir: d,
      workspaceApi: api,
      encryptString: (x) => x,
      decryptString: (x) => String(x),
      encryptionAvailable: () => true,
      getDefaultRelay: () => ({ url: "https://relay.example.workers.dev", token: "" }),
    });
    let msg = "";
    try {
      await host.resolveRelay?.();
      const probe = await host.probeRelay();
      msg = String(probe.error || "");
    } catch (err) {
      msg = String(err.message || err);
    }
    assert(/Sharing needs a free Cloudflare account/i.test(msg), `expected a set-up message, got: ${msg}`);
    host.setRelayToken("pw");
    await host.stop({ force: true });
  });
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

finish();
