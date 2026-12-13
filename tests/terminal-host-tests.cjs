"use strict";
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { planTerminal, openTerminalAt } = require("../electron/terminalHost.cjs");

const win = planTerminal("win32", "C:\\Vault\\Renal", (c) => c === "wt.exe");
assert.deepEqual(win[0], { cmd: "wt.exe", args: ["-d", "C:\\Vault\\Renal"] });
assert.equal(win[1].cmd, "cmd.exe", "falls back to PowerShell in a console window");
assert.ok(win[1].args.includes('"C:\\Vault\\Renal"'));
assert.equal(planTerminal("win32", "C:\\x", () => false).length, 1, "no Windows Terminal: only the fallback");

assert.deepEqual(planTerminal("darwin", "/Users/a/Vault")[0], { cmd: "open", args: ["-a", "Terminal", "/Users/a/Vault"] });

const lin = planTerminal("linux", "/home/a/v", (c) => c === "konsole" || c === "xterm");
assert.deepEqual(lin.map((p) => p.cmd), ["konsole", "xterm"]);
assert.equal(lin[1].cwd, "/home/a/v");
assert.deepEqual(planTerminal("linux", "/x", () => false), []);

function fakeSpawn(failCmds) {
  const calls = [];
  const fn = (cmd, args, opts) => {
    calls.push(cmd);
    const child = new EventEmitter();
    child.unref = () => {};
    setImmediate(() => (failCmds.includes(cmd) ? child.emit("error", new Error("ENOENT")) : child.emit("spawn")));
    return child;
  };
  fn.calls = calls;
  return fn;
}

(async () => {
  const spawnFn = fakeSpawn(["wt.exe"]);
  await openTerminalAt("C:\\v", { platform: "win32", has: () => true, spawnFn });
  assert.deepEqual(spawnFn.calls, ["wt.exe", "cmd.exe"], "falls back when Windows Terminal fails to start");
  await assert.rejects(openTerminalAt("/v", { platform: "linux", has: () => false, spawnFn: fakeSpawn([]) }), /No terminal/);
  await assert.rejects(openTerminalAt("/v", { platform: "linux", has: () => true, spawnFn: fakeSpawn(["x-terminal-emulator", "gnome-terminal", "konsole", "xfce4-terminal", "kitty", "alacritty", "xterm"]) }), /Couldn't open/);
  console.log("terminal-host tests passed");
})();
