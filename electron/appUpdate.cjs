/**
 * Settings > Updates: bring this copy of Kula up to date from GitHub.
 *
 * On the computer Kula is built on, the app runs from <repo>/dist/win-unpacked, so an update is: fetch, fast-forward `main`,
 * then hand over to "Open Kula.bat", which waits for Kula to close, rebuilds and opens it again. Only ever a fast-forward:
 * it never merges, resets or stashes, so edits and commits made on this computer are kept or the update is refused.
 * A copy installed from the Setup file has no source; for that one the button opens the download page.
 */
const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");

const REPO = "https://github.com/rohan123089/chrome_like_offline_pdf_editor_with_ocr";
const LAUNCHER = "Open Kula.bat";

class UpdateError extends Error {}

/** The source folder this app was built from, or "" for an installed copy. */
function sourceRoot({ isPackaged, execPath, appDir }) {
  const root = isPackaged ? path.resolve(path.dirname(execPath), "..", "..") : appDir;
  const ours = (() => { try { return JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).build?.appId === "com.rohanw.kula"; } catch { return false; } })();
  return ours && fs.existsSync(path.join(root, ".git")) ? root : "";
}

function createUpdater({ root, hasNode = () => true }) {
  const git = (args, timeout = 30000) => new Promise((resolve, reject) => {
    execFile("git", args, { cwd: root, timeout, windowsHide: true, maxBuffer: 8e6, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" } }, (error, stdout, stderr) => {
      if (!error) return resolve(stdout.trim());
      if (error.code === "ENOENT") return reject(new UpdateError("Git isn't installed on this computer, and Kula needs it to update. Get it from git-scm.com."));
      reject(Object.assign(new Error(String(stderr || error.message).trim()), { timedOut: error.killed }));
    });
  });
  const ask = (...args) => git(args).catch(() => "");

  async function check() {
    try { await git(["fetch", "--quiet", "origin", "+refs/heads/main:refs/remotes/origin/main"], 120000); } catch (error) {
      if (error instanceof UpdateError) throw error;
      if (error.timedOut || /resolve host|unable to access|connect|timed out/i.test(error.message)) throw new UpdateError("Couldn't reach GitHub. Check your connection and try again.");
      if (/authentic|could not read|permission|not found|denied/i.test(error.message)) throw new UpdateError("GitHub didn't let this computer in. Sign in to GitHub with Git or GitHub Desktop once, then try again.");
      throw new UpdateError(`Git couldn't check for updates: ${error.message.split("\n")[0]}`);
    }
    const branch = await ask("branch", "--show-current"), onMain = branch === "main";
    const base = onMain ? "HEAD" : (await ask("rev-parse", "--verify", "--quiet", "refs/heads/main")) ? "refs/heads/main" : "origin/main";
    const ahead = Number(await git(["rev-list", "--count", `origin/main..${base}`])), behind = Number(await git(["rev-list", "--count", `${base}..origin/main`]));
    // What's new compared with what is running now, one line for each pull request or direct change.
    const log = await git(["log", "--first-parent", "--format=%s%x1f%b%x1e", "HEAD..origin/main"]);
    const changes = log.split("\x1e").map((e) => e.trim()).filter(Boolean).map((e) => { const [s, b = ""] = e.split("\x1f"); return /^Merge (pull request|branch)/.test(s) ? b.trim().split("\n")[0] || s : s; });
    const head = await git(["rev-parse", "HEAD"]);
    let built = ""; try { built = fs.readFileSync(path.join(root, "dist", "built-from.txt"), "utf8").trim(); } catch { /* built before this was recorded */ }
    return { kind: "source", branch, onMain, ahead, behind, changes: changes.slice(0, 30), more: Math.max(0, changes.length - 30), unbuilt: Boolean(built && built !== head), version: await ask("log", "-1", "--format=%cI"), switching: !onMain };
  }

  async function apply() {
    if (!hasNode()) throw new UpdateError("Node.js isn't installed on this computer, and Kula needs it to rebuild itself. Get it from nodejs.org.");
    const s = await check();
    if (s.ahead && s.behind) throw new UpdateError("This computer has Kula changes that aren't on GitHub yet. Push them first, then update. Nothing was changed.");
    const from = await git(["rev-parse", "HEAD"]);
    try {
      // npm rewrites the lock file by itself; that alone shouldn't block an update.
      const edited = (await git(["diff", "--name-only", "HEAD", "--", "package.json", "package-lock.json"])).split("\n");
      if (edited.includes("package-lock.json") && !edited.includes("package.json")) await git(["checkout", "HEAD", "--", "package-lock.json"]);
      if (!s.onMain) await git(["checkout", "--quiet", "main"], 120000);
      if (s.behind) await git(["merge", "--ff-only", "--quiet", "origin/main"], 120000);
    } catch (error) {
      if (!s.onMain && (await ask("rev-parse", "HEAD")) !== from) await ask("checkout", "--quiet", s.branch || from);
      const files = [...error.message.matchAll(/^\t(.+)$/gm)].map((m) => m[1]);
      if (files.length) throw new UpdateError(`You've edited ${files.length === 1 ? "a file" : "files"} here that the update also changes: ${files.slice(0, 4).join(", ")}${files.length > 4 ? ` and ${files.length - 4} more` : ""}. Commit or undo those edits, then update. Nothing was changed.`);
      throw new UpdateError(`Git couldn't apply the update: ${error.message.split("\n")[0]}`);
    }
    return { ok: true };
  }
  return { check, apply };
}

function registerAppUpdate({ app, ipcMain, shell }) {
  const test = process.env.OPE_E2E_USER_DATA && process.env.OPE_E2E_UPDATE_ROOT;
  const root = test || sourceRoot({ isPackaged: app.isPackaged, execPath: process.execPath, appDir: path.join(__dirname, "..") });
  const hasNode = () => process.platform !== "win32" || (process.env.Path || process.env.PATH || "").split(";").some((d) => d && fs.existsSync(path.join(d.replace(/"/g, ""), "node.exe")));
  const updater = root ? createUpdater({ root, hasNode }) : null;
  let busy = false;
  const handle = (name, run) => ipcMain.handle(name, async () => {
    if (busy) return { error: "Kula is already checking for updates." };
    busy = true;
    try { return await run(); } catch (error) { if (!(error instanceof UpdateError)) console.error("[update]", error); return { error: error instanceof UpdateError ? error.message : "Something went wrong while updating. Nothing was changed." }; } finally { busy = false; }
  });
  handle("kula-update-check", () => (updater ? updater.check() : { kind: "installed" }));
  handle("kula-update-apply", async () => {
    if (!updater) { await shell.openExternal(`${REPO}/releases/tag/${process.platform === "darwin" ? "desktop-mac-latest" : "desktop-latest"}`); return { ok: true, opened: true }; }
    await updater.apply();
    if (test) { fs.writeFileSync(path.join(root, "launched.txt"), ""); return { ok: true }; }
    if (process.platform === "win32") {
      const problem = await shell.openPath(path.join(root, LAUNCHER)); // waits for Kula to close, rebuilds, opens it
      if (problem) return { error: `The update is downloaded, but "${LAUNCHER}" didn't start. Close Kula and double-click it in Kula's folder.` };
    } else app.relaunch();
    setTimeout(() => app.quit(), 900); // the usual way out, so open files are saved first
    return { ok: true };
  });
}

module.exports = { createUpdater, registerAppUpdate, sourceRoot, UpdateError };
