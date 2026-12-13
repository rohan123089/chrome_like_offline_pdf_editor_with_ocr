/**
 * Open the computer's own terminal in a vault folder (Home: + New, folder right-click).
 *
 *   open-terminal-here   folder path → opens Windows Terminal / PowerShell, Terminal.app, or the desktop's terminal there
 *
 * Only folders Home shows (or inside them) are accepted. Nothing is typed into the terminal.
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

/**
 * What to run for one platform. `has(cmd)` says whether a command is on PATH (probed only on Linux and Windows).
 * Returns candidates in preference order: { cmd, args, cwd?, verbatim? }.
 */
function planTerminal(platform, dir, has = () => false) {
  if (platform === "win32") {
    const plans = [];
    if (has("wt.exe")) plans.push({ cmd: "wt.exe", args: ["-d", dir] });
    // `start` opens a real console window; /D sets the folder, so no quoting of the path is needed in a command line.
    plans.push({ cmd: "cmd.exe", args: ["/c", "start", '""', "/D", `"${dir}"`, "powershell.exe", "-NoExit"], verbatim: true });
    return plans;
  }
  if (platform === "darwin") return [{ cmd: "open", args: ["-a", "Terminal", dir] }];
  const linux = [
    ["x-terminal-emulator", []],
    ["gnome-terminal", [`--working-directory=${dir}`]],
    ["konsole", ["--workdir", dir]],
    ["xfce4-terminal", [`--working-directory=${dir}`]],
    ["kitty", ["--directory", dir]],
    ["alacritty", ["--working-directory", dir]],
    ["xterm", []],
  ];
  return linux.filter(([cmd]) => has(cmd)).map(([cmd, args]) => ({ cmd, args, cwd: dir }));
}

function onPath(cmd, env = process.env, platform = process.platform) {
  const dirs = String(env.PATH || env.Path || "").split(platform === "win32" ? ";" : ":").filter(Boolean);
  const exts = platform === "win32" ? [""] : [""];
  for (const d of dirs) {
    for (const e of exts) {
      try {
        fs.accessSync(path.join(d, cmd + e), fs.constants.X_OK);
        return true;
      } catch {
        /* keep looking */
      }
    }
  }
  return false;
}

/** Spawn detached; resolves once the process started, rejects if it can't be launched. */
function launch(plan, { spawnFn = spawn } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawnFn(plan.cmd, plan.args, {
        cwd: plan.cwd,
        detached: true,
        stdio: "ignore",
        windowsHide: false,
        windowsVerbatimArguments: Boolean(plan.verbatim),
      });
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

async function openTerminalAt(dir, { platform = process.platform, has, spawnFn } = {}) {
  const probe = has || ((cmd) => onPath(cmd, process.env, platform));
  const plans = planTerminal(platform, dir, probe);
  if (!plans.length) throw new Error("No terminal program was found on this computer.");
  let last;
  for (const plan of plans) {
    try {
      return await launch(plan, { spawnFn });
    } catch (error) {
      last = error;
    }
  }
  throw new Error(`Couldn't open a terminal: ${last?.message || "unknown error"}`);
}

function registerTerminal({ ipcMain, insideHomeRoot }) {
  ipcMain.handle("open-terminal-here", async (_event, folderPath) => {
    if (typeof folderPath !== "string" || !folderPath || !path.isAbsolute(folderPath)) throw new Error("Missing folder path.");
    const abs = path.resolve(folderPath);
    if (!insideHomeRoot(abs)) throw new Error("That folder isn't one Kula shows on Home.");
    let st;
    try {
      st = await fs.promises.stat(abs);
    } catch {
      throw new Error("That folder isn't on this computer anymore.");
    }
    if (!st.isDirectory()) throw new Error("That isn't a folder.");
    return openTerminalAt(abs);
  });
}

module.exports = { planTerminal, openTerminalAt, registerTerminal, onPath };
