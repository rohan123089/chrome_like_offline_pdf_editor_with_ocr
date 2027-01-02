#!/usr/bin/env node
/** Settings > Updates in the real app, against a throwaway git repo: check, see what's new, update. */
const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { sleep, killTree, pageTarget, connect, waitEval } = require("./helpers/electron-cdp.cjs");
const ROOT = path.join(__dirname, ".."), PORT = Number(process.env.PDF_EDITOR_E2E_PORT || 9467);
(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ope-update-")), hub = path.join(tmp, "hub.git"), dev = path.join(tmp, "dev"), pc = path.join(tmp, "pc");
  const git = (cwd, ...a) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { cwd, stdio: "pipe" });
  git(tmp, "init", "-q", "--bare", "-b", "main", hub); git(tmp, "clone", "-q", hub, dev); git(dev, "checkout", "-q", "-B", "main");
  const push = (t, m) => { fs.writeFileSync(path.join(dev, "a.txt"), t); git(dev, "add", "."); git(dev, "commit", "-qm", m); git(dev, "push", "-q", "origin", "main"); };
  push("1", "first"); git(tmp, "clone", "-q", hub, pc); push("2", "Word comments and suggested changes"); push("3", "Charts in Word and Excel");
  let failed = 0, child, cdp; const check = (ok, name, d) => { if (!ok) failed += 1; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${JSON.stringify(d)}`}`); };
  try {
    child = spawn(require("electron"), [...(process.platform === "linux" && process.getuid() === 0 ? ["--no-sandbox"] : []), ROOT, `--remote-debugging-port=${PORT}`], { cwd: ROOT, env: { ...process.env, OPE_E2E_USER_DATA: path.join(tmp, "profile"), OPE_E2E_UPDATE_ROOT: pc }, stdio: "ignore", windowsHide: true });
    cdp = await connect(await pageTarget(PORT)); const ev = (x) => cdp.evaluate(x), until = (x, l) => waitEval(cdp, x, l, 30000), text = `document.getElementById("updateKulaText")?.textContent || ""`, press = `document.getElementById("updateKulaBtn").click(), true`;
    await until(`Boolean(window.__pdfEditorBooted && window.__pdfEditorDebug)`, "boot"); await sleep(1500);
    await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: ",", code: "Comma", windowsVirtualKeyCode: 188, modifiers: 2 });
    await until(`Boolean(document.querySelector(".stNav"))`, "settings"); await ev(`[...document.querySelectorAll(".stNavItem")].find((b) => b.textContent === "Updates").click(), true`);
    await ev(press); await until(`/2 new changes/.test(${text})`, "what's new"); check(await ev(`document.getElementById("updateKulaList").innerText`).then((t) => /Charts in Word/.test(t) && /Word comments/.test(t)), "one press says what's new");
    if (process.env.OFFICE_SHOTS) { await sleep(400); const r = await Promise.race([cdp.send("Page.captureScreenshot", { format: "png" }), sleep(8000)]); if (r) fs.writeFileSync(path.join(process.env.OFFICE_SHOTS, "update.png"), Buffer.from(r.data, "base64")); }
    check(fs.readFileSync(path.join(pc, "a.txt"), "utf8") === "1", "and changes nothing yet");
    await ev(press); await until(`/Kula will close/.test(${text})`, "updating"); check(fs.readFileSync(path.join(pc, "a.txt"), "utf8") === "3" && fs.existsSync(path.join(pc, "launched.txt")), "the next press updates and hands over to the rebuild");
  } catch (e) { failed += 1; console.error("FAIL ", e.message); } finally { cdp?.close(); killTree(child); await sleep(400); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* temp */ } }
  process.exit(failed ? 1 : 0);
})();
