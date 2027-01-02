/**
 * Folder HTML apps: kulafolder://<token>/<rel> serves files under one registered
 * folder root, and IPC bridge ops (read/write/list/open) stay inside that root.
 */
"use strict";

const { protocol, ipcMain } = require("electron");
const crypto = require("node:crypto");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { findVaultRootSync } = require("./kulaIgnore.cjs");

const SCHEME = "kulafolder";
const MAX_READ = 8 * 1024 * 1024;
const MAX_WRITE = 4 * 1024 * 1024;
const MAX_LIST = 2000;
const TOKEN_RE = /^[a-f0-9]{16,64}$/i;
const OPEN_EXT = new Set([
  ".pdf",
  ".md",
  ".markdown",
  ".txt",
  ".html",
  ".htm",
  ".json",
  ".csv",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".svg",
  ".mp3",
  ".mp4",
  ".webm",
  ".wav",
]);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
};

/** @type {Map<string, { root: string, realRoot: string }>} */
const sessions = new Map();
/** realRoot → token (reuse sessions so reopening the same app is cheap). */
const tokenByRoot = new Map();

function registerFolderAppScheme() {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true,
      },
    },
  ]);
}

function normalizeRel(rel) {
  const raw = String(rel || "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "");
  if (!raw || raw.split("/").some((p) => !p || p === "." || p === "..")) {
    throw new Error("Invalid path.");
  }
  return raw;
}

function resolveUnderRoot(realRoot, rel) {
  const clean = normalizeRel(rel);
  const abs = path.resolve(realRoot, ...clean.split("/"));
  const prefix = realRoot.endsWith(path.sep) ? realRoot : realRoot + path.sep;
  if (abs !== realRoot && !abs.startsWith(prefix)) throw new Error("Path escapes the folder.");
  return { abs, rel: clean };
}

async function realExistingRoot(folderAbs) {
  const resolved = path.resolve(String(folderAbs || ""));
  const real = await fsp.realpath(resolved);
  const st = await fsp.stat(real);
  if (!st.isDirectory()) throw new Error("Not a folder.");
  return real;
}

async function assertInsideRoot(realRoot, absPath) {
  let real;
  try {
    real = await fsp.realpath(absPath);
  } catch {
    // New file: check parent
    real = await fsp.realpath(path.dirname(absPath));
    const parentPrefix = realRoot.endsWith(path.sep) ? realRoot : realRoot + path.sep;
    if (real !== realRoot && !real.startsWith(parentPrefix)) throw new Error("Path escapes the folder.");
    const leaf = path.resolve(real, path.basename(absPath));
    const prefix = realRoot.endsWith(path.sep) ? realRoot : realRoot + path.sep;
    if (!leaf.startsWith(prefix)) throw new Error("Path escapes the folder.");
    return leaf;
  }
  const prefix = realRoot.endsWith(path.sep) ? realRoot : realRoot + path.sep;
  if (real !== realRoot && !real.startsWith(prefix)) throw new Error("Path escapes the folder.");
  return real;
}

function sessionFor(token) {
  const s = sessions.get(String(token || ""));
  if (!s) throw new Error("Folder app session expired.");
  return s;
}

function bridgeScript(token) {
  return `<script data-kula-bridge="1">(function(){
  var TOKEN=${JSON.stringify(token)};
  var seq=0, pending={};
  window.addEventListener("message", function(e){
    var d=e&&e.data;
    if(!d||d.source!=="kula-folder-bridge-reply") return;
    var p=pending[d.id];
    if(!p) return;
    delete pending[d.id];
    if(d.ok) p.resolve(d.result); else p.reject(new Error(d.error||"bridge failed"));
  });
  function call(op, args){
    return new Promise(function(resolve, reject){
      var id=++seq;
      pending[id]={resolve:resolve,reject:reject};
      try{
        parent.postMessage({source:"kula-folder-bridge",token:TOKEN,id:id,op:op,args:args||{}}, "*");
      }catch(err){
        delete pending[id];
        reject(err);
      }
    });
  }
  function jsonResponse(obj, status){
    return new Response(JSON.stringify(obj), {status:status||200, headers:{"Content-Type":"application/json"}});
  }
  window.kulaBridge={
    read:function(rel){return call("read",{rel:rel});},
    write:function(rel,text){return call("write",{rel:rel,text:text});},
    list:function(rel){return call("list",{rel:rel||""});},
    open:function(rel){return call("open",{rel:rel});},
    practiceIndex:function(){return call("practiceIndex",{});},
    practiceTidyPlan:function(){return call("practiceTidyPlan",{});},
    practiceTidyApply:function(){return call("practiceTidyApply",{});},
    studyOpen:function(rels,replace){return call("studyOpen",{rels:rels,replace:!!replace});},
    progressAll:function(){return call("progressAll",{});},
    progressRev:function(){return call("progressRev",{});},
    progressRecord:function(id,ok,t){return call("progressRecord",{id:id,ok:!!ok,t:t});},
    progressClear:function(id){return call("progressClear",{id:id});}
  };
  /* window.kula: the documented surface for vault apps (docs/vault-apps.md). Same data Study uses. */
  var B=window.kulaBridge;
  function jsonFile(rel,fallback){
    return {
      get:function(){return B.read(rel).then(function(r){try{return JSON.parse(r.text||"null")}catch(e){return fallback}}).catch(function(){return fallback});},
      set:function(v){return B.write(rel,JSON.stringify(v));}
    };
  }
  window.kula={
    version:1,
    /* needs: practice-index */
    questions:function(){return B.practiceIndex();},
    study:function(rels,replace){return B.studyOpen(rels,replace);},
    /* needs: progress. One record per question id, shared with Study: {box,right,wrong,last,due,t,ok,hist}. */
    progress:{
      all:function(){return B.progressAll();},
      record:function(id,ok,t){return B.progressRecord(id,ok,t);},
      clear:function(id){return B.progressClear(id);},
      onChange:function(cb,ms){
        var rev=null,stop=false;
        (function tick(){
          if(stop) return;
          B.progressRev().then(function(r){if(rev!==null&&r.rev!==rev) cb();rev=r.rev;}).catch(function(){}).then(function(){if(!stop) setTimeout(tick,ms||2000);});
        })();
        return function(){stop=true;};
      }
    },
    /* The app's own small settings and layout, kept in a file inside the app folder. Never put question data here. */
    store:function(name){return jsonFile(String(name||"app").replace(/[^A-Za-z0-9_-]/g,"")+".json",null);},
    read:B.read,write:B.write,list:B.list,open:B.open
  };
  /* Understory helper-compatible /api/* over the bridge (dashboard-data.js still fetch()s). */
  var realFetch=window.fetch.bind(window);
  window.fetch=function(input, init){
    var url=typeof input==="string"?input:(input&&input.url)||"";
    var path=url.replace(/^https?:\\/\\/[^/]+/,"");
    if(path.charAt(0)!=="/") path=url;
    if(path.indexOf("/api/")!==0) return realFetch(input, init);
    init=init||{};
    var method=(init.method||"GET").toUpperCase();
    function body(){
      try{return JSON.parse(String(init.body||"{}"));}catch(e){return null;}
    }
    if(method==="GET"&&path.indexOf("/api/state")===0){
      return call("read",{rel:"state.json"}).then(function(r){
        var st;try{st=JSON.parse(r.text||"{}");}catch(e){st={};}
        return jsonResponse({ok:true,state:st});
      });
    }
    if(method==="GET"&&path.indexOf("/api/files")===0){
      return call("read",{rel:"helper-files.json"}).then(function(r){
        try{return jsonResponse(JSON.parse(r.text||"{}"));}catch(e){return jsonResponse({scannedAt:null,courses:{}});}
      }).catch(function(){return jsonResponse({scannedAt:null,courses:{}});});
    }
    if(method==="POST"&&path.indexOf("/api/set")===0){
      var b=body();
      if(!b||!b.unit) return Promise.resolve(jsonResponse({error:"invalid"},400));
      return call("read",{rel:"state.json"}).then(function(r){
        var st;try{st=JSON.parse(r.text||"{}");}catch(e){st={};}
        st.lectures=st.lectures||{};
        st.lectures[b.unit]=Object.assign({},st.lectures[b.unit]);
        st.lectures[b.unit][b.field]=b.value;
        st.updated=new Date().toISOString().slice(0,10);
        st.updatedBy="kula";
        return call("write",{rel:"state.json",text:JSON.stringify(st,null,2)+"\\n"});
      }).then(function(){return jsonResponse({ok:true});});
    }
    if(method==="POST"&&path.indexOf("/api/log")===0){
      var lb=body();
      if(!lb||typeof lb.text!=="string") return Promise.resolve(jsonResponse({error:"invalid"},400));
      return call("read",{rel:"state.json"}).then(function(r){
        var st;try{st=JSON.parse(r.text||"{}");}catch(e){st={};}
        st.log=Array.isArray(st.log)?st.log:[];
        st.log.push({at:lb.at,text:lb.text});
        if(st.log.length>2000)st.log=st.log.slice(-2000);
        st.updated=new Date().toISOString().slice(0,10);
        st.updatedBy="kula";
        return call("write",{rel:"state.json",text:JSON.stringify(st,null,2)+"\\n"});
      }).then(function(){return jsonResponse({ok:true});});
    }
    if(method==="POST"&&path.indexOf("/api/open")===0){
      var ob=body();
      return call("open",{rel:ob&&ob.rel}).then(function(){return jsonResponse({ok:true});});
    }
    return Promise.resolve(jsonResponse({error:"not found"},404));
  };
})();</script>`;
}

/* Same slim scroll bars as Kula itself, for vault apps (injected first so an app's own CSS can override). */
const SCROLLBAR_STYLE = `<style data-kula-scrollbars="1">*::-webkit-scrollbar{width:12px;height:12px;background:transparent}*::-webkit-scrollbar-track,*::-webkit-scrollbar-corner{background:transparent}*::-webkit-scrollbar-button{display:none;width:0;height:0}*::-webkit-scrollbar-thumb{background:color-mix(in srgb,CanvasText 24%,transparent);border:4px solid transparent;background-clip:padding-box;border-radius:999px;min-height:36px;min-width:36px}*::-webkit-scrollbar-thumb:hover{background-color:color-mix(in srgb,CanvasText 45%,transparent);border-width:3px}</style>`;

function injectBridge(html, token) {
  const snip = SCROLLBAR_STYLE + bridgeScript(token);
  if (/data-kula-bridge=/.test(html)) return html;
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => m + snip);
  if (/<html[^>]*>/i.test(html)) return html.replace(/<html[^>]*>/i, (m) => m + snip);
  return snip + html;
}

async function serve(request) {
  try {
    const url = new URL(request.url);
    if (url.protocol !== SCHEME + ":") return new Response("Bad scheme", { status: 400 });
    const token = url.hostname;
    if (!TOKEN_RE.test(token)) return new Response("Bad token", { status: 400 });
    const sess = sessions.get(token);
    if (!sess) return new Response("Unknown folder app", { status: 404 });
    let rel = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
    if (!rel || rel.endsWith("/")) rel = (rel || "") + "index.html";
    const { abs } = resolveUnderRoot(sess.realRoot, rel);
    const real = await assertInsideRoot(sess.realRoot, abs);
    const st = await fsp.stat(real);
    if (!st.isFile()) return new Response("Not a file", { status: 404 });
    if (st.size > MAX_READ) return new Response("File too large", { status: 413 });
    const ext = path.extname(real).toLowerCase();
    const type = MIME[ext] || "application/octet-stream";
    let body = await fsp.readFile(real);
    if (ext === ".html" || ext === ".htm") {
      body = Buffer.from(injectBridge(body.toString("utf8"), token), "utf8");
    }
    const cache =
      ext === ".html" || ext === ".htm" || ext === ".json"
        ? "no-store"
        : "private, max-age=120";
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": type,
        "Cache-Control": cache,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    return new Response(String(err?.message || err), { status: 404 });
  }
}

async function listDir(realRoot, rel) {
  const dirRel = rel ? normalizeRel(rel) : "";
  const abs = dirRel ? resolveUnderRoot(realRoot, dirRel).abs : realRoot;
  const real = await assertInsideRoot(realRoot, abs);
  const st = await fsp.stat(real);
  if (!st.isDirectory()) throw new Error("Not a folder.");
  const names = await fsp.readdir(real);
  const out = [];
  for (const name of names) {
    if (name.startsWith(".")) continue;
    if (out.length >= MAX_LIST) break;
    const childAbs = path.join(real, name);
    let cst;
    try {
      cst = await fsp.stat(childAbs);
    } catch {
      continue;
    }
    const childRel = dirRel ? `${dirRel}/${name}` : name;
    out.push({
      name,
      rel: childRel.replace(/\\/g, "/"),
      isDir: cst.isDirectory(),
      size: cst.isFile() ? cst.size : 0,
      mtimeMs: cst.mtimeMs || 0,
    });
  }
  return out;
}

async function bridgeOp(token, op, args = {}) {
  const sess = sessionFor(token);
  const { realRoot } = sess;
  if (op === "read") {
    const { abs } = resolveUnderRoot(realRoot, args.rel);
    const real = await assertInsideRoot(realRoot, abs);
    const st = await fsp.stat(real);
    if (!st.isFile()) throw new Error("Not a file.");
    if (st.size > MAX_READ) throw new Error("File too large.");
    const text = await fsp.readFile(real, "utf8");
    return { text, mtimeMs: st.mtimeMs || 0 };
  }
  if (op === "write") {
    const text = String(args.text ?? "");
    if (Buffer.byteLength(text, "utf8") > MAX_WRITE) throw new Error("Write too large.");
    const { abs } = resolveUnderRoot(realRoot, args.rel);
    await assertInsideRoot(realRoot, path.dirname(abs));
    let before = null;
    let created = false;
    try {
      before = await fsp.readFile(abs, "utf8");
    } catch {
      created = true;
    }
    const tmp = abs + ".kula-tmp-" + process.pid;
    await fsp.writeFile(tmp, text, "utf8");
    await fsp.rename(tmp, abs);
    const vault = findVaultRootSync(realRoot) || findVaultRootSync(path.dirname(abs));
    let batchId = "";
    if (vault) {
      const recorded = await require("./vaultWrite.cjs").journalVaultWrite({
        vaultRoot: vault,
        absPath: abs,
        before,
        after: text,
        created,
        client: "folder-app",
        tool: "kulaBridge",
        reason: "folder app write",
      });
      if (!recorded) {
        // Put the previous bytes back when we can so History and disk stay aligned (C3).
        try {
          if (created) await fsp.unlink(abs);
          else if (before != null) await fsp.writeFile(abs, before, "utf8");
        } catch {
          throw new Error("Wrote the file, but History couldn't record it and the previous text could not be restored.");
        }
        throw new Error("Couldn't record that in History. Nothing was changed.");
      }
      batchId = recorded.batchId || "";
    }
    const st = await fsp.stat(abs);
    return { ok: true, mtimeMs: st.mtimeMs || 0, batchId };
  }
  if (op === "list") {
    return { entries: await listDir(realRoot, args.rel || "") };
  }
  if (op === "practiceIndex" || op === "practiceTidyPlan" || op === "practiceTidyApply" || op === "studyOpen") {
    // Opt-in: the app's space.md must say `needs: practice-index`.
    let spaceText = "";
    try { spaceText = await fsp.readFile(path.join(realRoot, "space.md"), "utf8"); } catch { /* none */ }
    if (!/^needs:.*\bpractice-index\b/m.test(spaceText)) throw new Error("This app hasn't asked for the practice index (needs: practice-index in space.md).");
    const pi = require("./practiceIndex.cjs");
    if (op === "practiceIndex") return pi.getIndex(realRoot);
    if (op === "studyOpen") return pi.resolveStudyPaths(realRoot, args.rels, !!args.replace);
    if (op === "practiceTidyPlan") return pi.summarizeTidy(pi.planTidy(realRoot));
    return pi.applyTidy(realRoot, findVaultRootSync(realRoot));
  }
  if (op === "progressAll" || op === "progressRev" || op === "progressRecord" || op === "progressClear") {
    // Opt-in: `needs: progress` in space.md (apps that already asked for practice-index get it too).
    let spaceText = "";
    try { spaceText = await fsp.readFile(path.join(realRoot, "space.md"), "utf8"); } catch { /* none */ }
    if (!/^needs:.*\b(progress|practice-index)\b/m.test(spaceText)) throw new Error("This app hasn't asked for shared progress (needs: progress in space.md).");
    const ps = require("./progressStore.cjs");
    const vault = findVaultRootSync(realRoot);
    await ps.importLegacyOnce(vault, ps.medRootsFor(vault, path.dirname(realRoot))).catch(() => {});
    if (op === "progressRecord") return ps.record(vault, { q: args.id, ok: args.ok, t: args.t, src: "app:" + path.basename(realRoot) });
    if (op === "progressClear") return ps.clear(vault, args.id);
    const { rev, states } = await ps.load(vault);
    return op === "progressRev" ? { rev } : { rev, states };
  }
  if (op === "open") {
    let real;
    try {
      const { abs } = resolveUnderRoot(realRoot, args.rel);
      real = await assertInsideRoot(realRoot, abs);
    } catch {
      // Understory (and similar) pass vault-relative paths from their file index.
      const vault = findVaultRootSync(realRoot);
      if (!vault) throw new Error("Path escapes the folder.");
      const { abs } = resolveUnderRoot(vault, args.rel);
      real = await assertInsideRoot(vault, abs);
    }
    const ext = path.extname(real).toLowerCase();
    if (!OPEN_EXT.has(ext)) throw new Error("That file type can't be opened from the app.");
    return { ok: true, absPath: real, fileUrl: pathToFileURL(real).href };
  }
  throw new Error("Unknown bridge op.");
}

function registerFolderApps() {
  protocol.handle(SCHEME, (request) => serve(request));

  ipcMain.handle("folder-app-register", async (_event, { folderPath } = {}) => {
    const realRoot = await realExistingRoot(folderPath);
    const existing = tokenByRoot.get(realRoot);
    if (existing && sessions.has(existing)) {
      return {
        token: existing,
        baseUrl: `${SCHEME}://${existing}/`,
        root: realRoot,
      };
    }
    const token = crypto.randomBytes(16).toString("hex");
    sessions.set(token, { root: realRoot, realRoot });
    tokenByRoot.set(realRoot, token);
    return {
      token,
      baseUrl: `${SCHEME}://${token}/`,
      root: realRoot,
    };
  });

  ipcMain.handle("folder-app-release", (_event, { token } = {}) => {
    const key = String(token || "");
    const sess = sessions.get(key);
    if (sess) tokenByRoot.delete(sess.realRoot);
    if (sess) { try { require("./practiceIndex.cjs").releaseWatchers(sess.realRoot); } catch { /* none */ } }
    sessions.delete(key);
    return { ok: true };
  });

  ipcMain.handle("folder-app-bridge", async (_event, { token, op, args } = {}) => {
    try {
      const result = await bridgeOp(token, op, args || {});
      return { ok: true, result };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  });
}

/** Test helper: register a folder root without going through Electron IPC (async realpath matches assertInsideRoot). */
async function registerTestRoot(folderPath) {
  const realRoot = await fsp.realpath(path.resolve(String(folderPath || "")));
  const token = crypto.randomBytes(16).toString("hex");
  sessions.set(token, { root: realRoot, realRoot });
  tokenByRoot.set(realRoot, token);
  return token;
}

module.exports = { registerFolderAppScheme, registerFolderApps, SCHEME, bridgeOp, registerTestRoot };
