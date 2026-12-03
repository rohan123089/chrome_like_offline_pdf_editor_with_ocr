const path = require("path");
const fs = require("fs");
const os = require("os");
const { startLanServer, stopLanServer } = require("../electron/nookLanServer.cjs");

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nook-lan-"));
  fs.writeFileSync(
    path.join(root, "index.json"),
    JSON.stringify({ version: 1, items: [{ id: "t1", folder: "t1", title: "Test", hash: "abc" }] }),
  );
  fs.mkdirSync(path.join(root, "t1"));
  fs.writeFileSync(path.join(root, "t1", "meta.json"), JSON.stringify({ contentHash: "abc" }));
  fs.writeFileSync(path.join(root, "t1", "ch-001.html"), "<p>hi</p>");

  const status = await startLanServer({ root, port: 18766, token: "123456" });
  const base = `http://127.0.0.1:${status.port}`;
  const ok = await fetch(`${base}/index.json`, { headers: { Authorization: "Bearer 123456" } });
  const list = await fetch(`${base}/t1/list.json`, { headers: { Authorization: "Bearer 123456" } });
  const bad = await fetch(`${base}/index.json`);
  console.log("index", ok.status, await ok.text());
  console.log("list", list.status, await list.text());
  console.log("unauthorized", bad.status);
  stopLanServer();
  fs.rmSync(root, { recursive: true, force: true });
  if (ok.status !== 200 || list.status !== 200 || bad.status !== 401) process.exit(1);
  console.log("smoke ok");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
