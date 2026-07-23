const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { shell } = require("electron");

const PROGID = "OfflinePDFEditor.PDF";
const APP_NAME = "Offline PDF Editor";

function runReg(args) {
  execFileSync("reg.exe", args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
}

function registerPdfFileAssociation(exePath) {
  if (process.platform !== "win32") {
    return { ok: false, message: "Default PDF registration is only automated on Windows." };
  }
  const absExe = path.resolve(exePath);
  if (!fs.existsSync(absExe)) {
    return { ok: false, message: `Executable not found: ${absExe}` };
  }
  const command = `"${absExe}" "%1"`;
  try {
    runReg(["add", `HKCU\\Software\\Classes\\${PROGID}`, "/ve", "/d", "PDF Document", "/f"]);
    runReg(["add", `HKCU\\Software\\Classes\\${PROGID}\\DefaultIcon`, "/ve", "/d", `"${absExe}",0`, "/f"]);
    runReg(["add", `HKCU\\Software\\Classes\\${PROGID}\\shell\\open\\command`, "/ve", "/d", command, "/f"]);
    runReg(["add", "HKCU\\Software\\Classes\\.pdf\\OpenWithProgids", `/${PROGID}`, "/d", "", "/f"]);
    runReg(["add", `HKCU\\Software\\Classes\\.pdf\\OpenWithList\\${path.basename(absExe)}`, "/f"]);
    runReg([
      "add",
      `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${path.basename(absExe)}`,
      "/ve",
      "/d",
      absExe,
      "/f",
    ]);
    runReg([
      "add",
      "HKCU\\Software\\RegisteredApplications",
      `/v`,
      APP_NAME,
      "/d",
      `Software\\${APP_NAME}\\Capabilities`,
      "/f",
    ]);
    runReg(["add", `HKCU\\Software\\${APP_NAME}\\Capabilities`, "/v", "ApplicationName", "/d", APP_NAME, "/f"]);
    runReg([
      "add",
      `HKCU\\Software\\${APP_NAME}\\Capabilities`,
      "/v",
      "ApplicationDescription",
      "/d",
      "Offline PDF viewer and editor",
      "/f",
    ]);
    runReg(["add", `HKCU\\Software\\${APP_NAME}\\Capabilities\\FileAssociations`, "/v", ".pdf", "/d", PROGID, "/f"]);
    return {
      ok: true,
      message:
        "Registered Offline PDF Editor as a PDF app. In the Windows Settings window, choose it as the default for .pdf.",
    };
  } catch (error) {
    return { ok: false, message: error?.message || "Registry registration failed." };
  }
}

function openWindowsDefaultAppsSettings() {
  if (process.platform !== "win32") {
    shell.openExternal("https://support.apple.com/guide/mac-help/change-default-apps-mchlp2771/mac").catch(() => {});
    return;
  }
  // Prefer deep-link into file-type defaults when available; fall back to default apps.
  shell.openExternal("ms-settings:defaultapps").catch(() => {
    try {
      execFileSync("cmd.exe", ["/c", "start", "", "ms-settings:defaultapps"], { windowsHide: true });
    } catch {
      /* ignore */
    }
  });
}

module.exports = {
  registerPdfFileAssociation,
  openWindowsDefaultAppsSettings,
  PROGID,
};
