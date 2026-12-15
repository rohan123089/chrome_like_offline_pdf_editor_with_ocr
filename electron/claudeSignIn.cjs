/**
 * "Sign in again" for Claude Code: opens the computer's own terminal and runs `claude auth logout`
 * then `claude auth login` there, so the person finishes signing in in their browser. Kula never sees
 * the password or the token. The terminal stays open so any message stays readable.
 */
"use strict";

const { spawn } = require("node:child_process");
const { onPath } = require("./terminalHost.cjs");

/** What to launch on one platform: { cmd, args, verbatim? } candidates in preference order. */
function planSignIn(platform, file, has = () => false) {
  const q = (p) => `"${String(p).replace(/"/g, "")}"`;
  if (platform === "win32") {
    // `start` opens a real console window that stays open (/k); `&` runs login even if logout had nothing to do.
    const line = `${q(file)} auth logout & ${q(file)} auth login`;
    return [{ cmd: "cmd.exe", args: ["/c", "start", '"Sign in to Claude"', "cmd.exe", "/k", `"${line}"`], verbatim: true }];
  }
  const sh = `${q(file)} auth logout; ${q(file)} auth login; echo; echo "You can close this window."; exec "$SHELL"`;
  if (platform === "darwin") {
    const script = `tell application "Terminal"\nactivate\ndo script ${JSON.stringify(sh)}\nend tell`;
    return [{ cmd: "osascript", args: ["-e", script] }];
  }
  return [
    ["x-terminal-emulator", ["-e", "sh", "-c", sh]],
    ["gnome-terminal", ["--", "sh", "-c", sh]],
    ["konsole", ["-e", "sh", "-c", sh]],
    ["xfce4-terminal", ["-e", `sh -c ${JSON.stringify(sh)}`]],
    ["xterm", ["-e", "sh", "-c", sh]],
  ]
    .filter(([cmd]) => has(cmd))
    .map(([cmd, args]) => ({ cmd, args }));
}

function launch(plan, spawnFn = spawn) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawnFn(plan.cmd, plan.args, { detached: true, stdio: "ignore", windowsHide: false, windowsVerbatimArguments: Boolean(plan.verbatim) });
    } catch (error) {
      reject(error);
      return;
    }
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve(true);
    });
  });
}

async function openClaudeSignIn({ file, platform = process.platform, has, spawnFn } = {}) {
  if (!file) return { ok: false, error: "Claude Code isn't installed on this computer." };
  const probe = has || ((cmd) => onPath(cmd, process.env, platform));
  const plans = planSignIn(platform, file, probe);
  if (!plans.length) return { ok: false, error: "No terminal program was found. Open a terminal yourself and run: claude auth login" };
  let last;
  for (const plan of plans) {
    try {
      await launch(plan, spawnFn);
      return { ok: true, message: "A sign-in window opened. Finish signing in there (it opens your browser), then come back and send your message again." };
    } catch (error) {
      last = error;
    }
  }
  return { ok: false, error: `Couldn't open a terminal: ${last?.message || "unknown error"}. Run \`claude auth login\` yourself.` };
}

module.exports = { planSignIn, openClaudeSignIn };
