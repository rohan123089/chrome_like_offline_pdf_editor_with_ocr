/** A tiny Google: sign-in page, tokens, and enough of Drive v3 for driveFiles.cjs. One Drive per account. */
const http = require("node:http");
const crypto = require("node:crypto");
const md5 = (b) => crypto.createHash("md5").update(b).digest("hex");
const FOLDER = "application/vnd.google-apps.folder";

async function fakeGoogle() {
  const drives = { "one@gmail.com": new Map(), "two@school.edu": new Map() };
  const s = { drives, next: "one@gmail.com", down: false, revoked: new Set(), expireAccess: false, calls: [] };
  let n = 0;
  s.put = (who, name, body, extra = {}) => {
    const id = extra.id || `f${(n += 1)}`;
    drives[who].set(id, { id, name, mimeType: "text/markdown", parents: ["root"], body: Buffer.from(body || ""), modifiedTime: new Date(1.79e12 + (n += 1) * 1000).toISOString(), can: true, ...extra });
    return id;
  };
  const show = (f) => ({ id: f.id, name: f.name, mimeType: f.mimeType, trashed: Boolean(f.trashed), modifiedTime: f.modifiedTime, parents: f.parents, webViewLink: `https://drive.google.com/file/d/${f.id}`,
    ...(f.mimeType.startsWith("application/vnd.google-apps") ? {} : { size: String(f.body.length), md5Checksum: md5(f.body) }),
    capabilities: { canEdit: f.can, canTrash: f.can, canMoveItemWithinDrive: f.can } });
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, "http://x"), chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const send = (code, o) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); };
    s.calls.push(`${req.method} ${u.pathname}`);
    if (u.pathname === "/auth") {
      s.lastAuth = Object.fromEntries(u.searchParams);
      const back = new URL(u.searchParams.get("redirect_uri"));
      back.searchParams.set("code", s.next); back.searchParams.set("state", u.searchParams.get("state"));
      res.writeHead(302, { Location: back.toString() }); return res.end();
    }
    if (u.pathname === "/token") {
      const p = new URLSearchParams(body.toString()), who = p.get("code") || p.get("refresh_token").slice(2);
      if (p.get("refresh_token") && s.revoked.has(who)) return send(400, { error: "invalid_grant" });
      return send(200, { access_token: `a:${who}:${(n += 1)}`, expires_in: 3600, scope: "https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/userinfo.email", ...(p.get("code") ? { refresh_token: `r:${who}` } : {}) });
    }
    if (s.down) return req.socket.destroy();
    const who = (req.headers.authorization || "").split(":")[1], files = drives[who];
    if (!files) return send(401, { error: { message: "bad token" } });
    if (s.expireAccess) { s.expireAccess = false; return send(401, { error: { message: "expired" } }); }
    if (u.pathname === "/oauth2/v2/userinfo") return send(200, { email: who });
    if (u.pathname === "/drive/v3/files") {
      const q = u.searchParams.get("q"), parent = /'([^']+)' in parents/.exec(q)?.[1], text = /fullText contains '((?:\\.|[^'])+)'/.exec(q)?.[1]?.replace(/\\(.)/g, "$1");
      const all = [...files.values()].filter((f) => !f.trashed && (!parent || f.parents.includes(parent)) && (!text || f.name.toLowerCase().includes(text.toLowerCase())) && (!/mimeType='/.test(q) || f.mimeType === FOLDER) && (!/sharedWithMe/.test(q) || f.shared));
      return send(200, { files: all.map(show) });
    }
    if (u.pathname === "/upload/drive/v3/files") {
      const mark = /boundary=(.+)$/.exec(req.headers["content-type"])[1], raw = body.toString("latin1").split(`--${mark}`);
      const part = (t) => t.slice(t.indexOf("\r\n\r\n") + 4, -2), about = JSON.parse(Buffer.from(part(raw[1]), "latin1").toString("utf8"));
      const id = s.put(who, about.name, Buffer.from(part(raw[2]), "latin1"), { parents: about.parents || ["root"] });
      return send(200, show(files.get(id)));
    }
    const m = /^\/(upload\/)?drive\/v3\/files\/([^/]+)(\/export)?$/.exec(u.pathname), f = m && files.get(m[2]);
    if (!f) return send(404, { error: { message: "File not found" } });
    if (m[3]) { res.writeHead(200); return res.end("%PDF-1.4 exported"); }
    if (req.method === "PATCH") {
      if (!f.can) return send(403, { error: { message: "No permission" } });
      if (m[1]) { f.body = body; f.modifiedTime = new Date().toISOString(); } else {
        Object.assign(f, body.length ? JSON.parse(body.toString()) : {});
        const add = u.searchParams.get("addParents"), rm = u.searchParams.get("removeParents")?.split(",") || [];
        if (add) f.parents = [...f.parents.filter((p) => !rm.includes(p)), add];
      }
      return send(200, show(f));
    }
    if (u.searchParams.get("alt") === "media") { res.writeHead(200); return res.end(f.body); }
    return send(200, show(f));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  s.base = `http://127.0.0.1:${server.address().port}`;
  s.close = () => { server.closeAllConnections(); server.close(); };
  return s;
}
module.exports = { fakeGoogle, FOLDER, md5 };
