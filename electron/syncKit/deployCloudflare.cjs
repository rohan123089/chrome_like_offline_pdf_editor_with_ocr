/**
 * Deploy the Sync Kit relay Worker from inside Kula (guided Cloudflare setup).
 * Uses wrangler with the user's API token; never logs the token.
 */

const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

function repoRelayDir() {
  return path.join(__dirname, "..", "..", "relay", "cloudflare");
}

function packagedRelayDir() {
  try {
    const { app } = require("electron");
    if (app?.isPackaged && process.resourcesPath) {
      const p = path.join(process.resourcesPath, "sync-kit-cf-relay");
      if (fs.existsSync(path.join(p, "wrangler.toml"))) return p;
    }
  } catch {
    /* not in electron */
  }
  return "";
}

function findSourceRelayDir() {
  const packaged = packagedRelayDir();
  if (packaged) return packaged;
  const repo = repoRelayDir();
  if (fs.existsSync(path.join(repo, "wrangler.toml"))) return repo;
  return "";
}

function copyRelayProject(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const name of ["package.json", "wrangler.toml", "README.md"]) {
    const from = path.join(src, name);
    if (fs.existsSync(from)) fs.copyFileSync(from, path.join(dest, name));
  }
  const srcDir = path.join(src, "src");
  const destSrc = path.join(dest, "src");
  fs.mkdirSync(destSrc, { recursive: true });
  for (const name of fs.readdirSync(srcDir)) {
    const from = path.join(srcDir, name);
    if (fs.statSync(from).isFile()) fs.copyFileSync(from, path.join(destSrc, name));
  }
}

function run(cmd, args, { cwd, env, onLine } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd,
      env: { ...process.env, ...(env || {}), FORCE_COLOR: "0", CI: "1" },
      shell: process.platform === "win32",
      windowsHide: true,
    });
    let out = "";
    let err = "";
    const take = (buf, which) => {
      const text = buf.toString("utf8");
      if (which === "out") out += text;
      else err += text;
      for (const line of text.split(/\r?\n/)) {
        const t = line.trim();
        if (t) onLine?.(t);
      }
    };
    child.stdout?.on("data", (b) => take(b, "out"));
    child.stderr?.on("data", (b) => take(b, "err"));
    child.on("error", reject);
    child.on("close", (code) => {
      resolve({ code: code ?? 1, out, err, combined: `${out}\n${err}` });
    });
  });
}

function parseWorkersUrl(text) {
  const m =
    text.match(/https:\/\/[a-z0-9.-]+\.workers\.dev\/?/i) ||
    text.match(/Deployed\s+(https:\/\/\S+)/i) ||
    text.match(/Published\s+(https:\/\/\S+)/i);
  if (!m) return "";
  return String(m[1] || m[0]).replace(/\/+$/, "").replace(/[).,]+$/, "");
}

/**
 * @param {{
 *   userDataDir: string,
 *   apiToken: string,
 *   accountId?: string,
 *   relayBearerToken?: string,
 *   onProgress?: (line: string) => void,
 * }} opts
 */
async function deployCloudflareRelay(opts) {
  const apiToken = String(opts.apiToken || "").trim();
  if (!apiToken) throw new Error("Paste a Cloudflare API token first.");
  const source = findSourceRelayDir();
  if (!source) {
    throw new Error("Cloudflare relay project is missing from this install. Reinstall Kula or run from the source folder.");
  }

  const work = path.join(opts.userDataDir, "sync-kit-cf-relay");
  copyRelayProject(source, work);
  opts.onProgress?.("Preparing Cloudflare project…");

  if (!fs.existsSync(path.join(work, "node_modules", "wrangler"))) {
    opts.onProgress?.("Installing wrangler (one-time)…");
    const npm = await run("npm", ["install", "--omit=dev", "--no-fund", "--no-audit"], {
      cwd: work,
      onLine: opts.onProgress,
    });
    if (npm.code !== 0) {
      throw new Error(`npm install failed: ${(npm.err || npm.out).slice(-400)}`);
    }
  }

  let hasNode = false;
  try { hasNode = require("node:child_process").spawnSync("node", ["--version"], { windowsHide: true, shell: process.platform === "win32" }).status === 0; } catch {}
  const env = {
    CLOUDFLARE_API_TOKEN: apiToken,
    // Avoid interactive prompts
    WRANGLER_SEND_METRICS: "false",
    // process.execPath is the Kula exe inside Electron; run it as plain Node so it runs wrangler.
    ...(hasNode ? {} : { ELECTRON_RUN_AS_NODE: "1" }),
  };
  if (opts.accountId) env.CLOUDFLARE_ACCOUNT_ID = String(opts.accountId).trim();

  opts.onProgress?.("Deploying Worker…");
  const wranglerJs = path.join(work, "node_modules", "wrangler", "bin", "wrangler.js");
  const args = fs.existsSync(wranglerJs)
    ? [wranglerJs, "deploy"]
    : ["wrangler", "deploy"];
  const cmd = fs.existsSync(wranglerJs) ? (hasNode ? "node" : process.execPath) : "npx";
  const deploy = await run(cmd, args, { cwd: work, env, onLine: opts.onProgress });
  if (deploy.code !== 0) {
    const tip = /authentication|api token|unauthorized|login/i.test(deploy.combined)
      ? " Create a token at dash.cloudflare.com → My Profile → API Tokens (Workers Scripts Edit)."
      : "";
    throw new Error(`Deploy failed.${tip} ${(deploy.err || deploy.out).slice(-500)}`);
  }

  let url = parseWorkersUrl(deploy.combined);
  if (!url) {
    // Fallback: wrangler whoami / deployments list is heavy; ask user to confirm from log
    throw new Error(
      "Deploy finished but no workers.dev URL was found in the output. Check Cloudflare dashboard → Workers, then paste the URL in Settings.",
    );
  }

  const bearer = String(opts.relayBearerToken || "").trim();
  if (bearer) {
    opts.onProgress?.("Setting RELAY_TOKEN secret…");
    const secretArgs = fs.existsSync(wranglerJs)
      ? [wranglerJs, "secret", "put", "RELAY_TOKEN"]
      : ["wrangler", "secret", "put", "RELAY_TOKEN"];
    // wrangler secret put reads stdin
    await new Promise((resolve, reject) => {
      const child = spawn(cmd, secretArgs, {
        cwd: work,
        env: { ...process.env, ...env, FORCE_COLOR: "0", CI: "1" },
        shell: process.platform === "win32",
        windowsHide: true,
      });
      let err = "";
      child.stderr?.on("data", (b) => {
        err += b.toString("utf8");
      });
      child.on("error", reject);
      child.on("close", (code) => {
        if (code === 0) resolve();
        else reject(new Error(`Could not set RELAY_TOKEN: ${err.slice(-300)}`));
      });
      child.stdin.write(bearer);
      child.stdin.end();
    });
  }

  opts.onProgress?.(`Live at ${url}`);
  return { ok: true, relayUrl: url, workDir: work };
}

module.exports = { deployCloudflareRelay, findSourceRelayDir, parseWorkersUrl };
