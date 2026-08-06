const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { shell, app } = require("electron");

const PROGID = "OfflinePDFEditor.PDF";
const APP_NAME = "Offline PDF Editor";
const CAPABILITIES_KEY = `Software\\${APP_NAME}\\Capabilities`;

function runReg(args) {
  execFileSync("reg.exe", args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
}

/** Prefer the packaged Offline PDF Editor.exe — never register bare electron.exe. */
function resolveRegisterableExePath(preferredExePath) {
  const candidates = [];
  if (preferredExePath) candidates.push(preferredExePath);
  try {
    if (app?.isPackaged && process.execPath) candidates.push(process.execPath);
  } catch {
    /* app may be unavailable in tests */
  }
  candidates.push(path.join(__dirname, "..", "dist", "win-unpacked", "Offline PDF Editor.exe"));
  try {
    const localApp = process.env.LOCALAPPDATA;
    if (localApp) {
      candidates.push(path.join(localApp, "Programs", "Offline PDF Editor", "Offline PDF Editor.exe"));
    }
  } catch {
    /* ignore */
  }

  for (const candidate of candidates) {
    if (!candidate) continue;
    const abs = path.resolve(candidate);
    const base = path.basename(abs).toLowerCase();
    if (base === "electron.exe") continue;
    if (fs.existsSync(abs)) return abs;
  }
  return null;
}

function registerPdfFileAssociation(exePath) {
  if (process.platform !== "win32") {
    return { ok: false, message: "Default PDF registration is only automated on Windows." };
  }

  const absExe = resolveRegisterableExePath(exePath);
  if (!absExe) {
    return {
      ok: false,
      message:
        "No Offline PDF Editor.exe found. Run “npm run dist” (or Install Desktop App), then open the built app and try Set as Default PDF again.",
    };
  }

  const command = `"${absExe}" "%1"`;
  const icon = `"${absExe}",0`;
  const exeBase = path.basename(absExe);

  try {
    // ProgID + open command
    runReg(["add", `HKCU\\Software\\Classes\\${PROGID}`, "/ve", "/d", "PDF Document", "/f"]);
    runReg(["add", `HKCU\\Software\\Classes\\${PROGID}`, "/v", "FriendlyTypeName", "/d", "PDF Document", "/f"]);
    runReg(["add", `HKCU\\Software\\Classes\\${PROGID}\\DefaultIcon`, "/ve", "/d", icon, "/f"]);
    runReg(["add", `HKCU\\Software\\Classes\\${PROGID}\\shell\\open`, "/ve", "/d", "Open", "/f"]);
    runReg([
      "add",
      `HKCU\\Software\\Classes\\${PROGID}\\shell\\open`,
      "/v",
      "FriendlyAppName",
      "/d",
      APP_NAME,
      "/f",
    ]);
    runReg(["add", `HKCU\\Software\\Classes\\${PROGID}\\shell\\open\\command`, "/ve", "/d", command, "/f"]);

    // Make it appear under Open with… (empty REG_NONE value — no /d)
    runReg(["add", "HKCU\\Software\\Classes\\.pdf\\OpenWithProgids", "/v", PROGID, "/t", "REG_NONE", "/f"]);

    // App Paths (helps Windows resolve the app)
    runReg([
      "add",
      `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${exeBase}`,
      "/ve",
      "/d",
      absExe,
      "/f",
    ]);
    runReg([
      "add",
      `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${exeBase}`,
      "/v",
      "Path",
      "/d",
      path.dirname(absExe),
      "/f",
    ]);

    // Default Apps list (RegisteredApplications → Capabilities)
    runReg(["add", "HKCU\\Software\\RegisteredApplications", "/v", APP_NAME, "/d", CAPABILITIES_KEY, "/f"]);
    runReg(["add", `HKCU\\Software\\${APP_NAME}`, "/f"]);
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
    runReg(["add", `HKCU\\Software\\${APP_NAME}\\Capabilities`, "/v", "ApplicationIcon", "/d", icon, "/f"]);
    runReg([
      "add",
      `HKCU\\Software\\${APP_NAME}\\Capabilities\\FileAssociations`,
      "/v",
      ".pdf",
      "/d",
      PROGID,
      "/f",
    ]);

    notifyShellAssocChanged();

    return {
      ok: true,
      exePath: absExe,
      message:
        "Registered Offline PDF Editor as a PDF app. In Windows Settings, choose it as the default for .pdf (search “.pdf” or look under Offline PDF Editor).",
    };
  } catch (error) {
    return { ok: false, message: error?.message || "Registry registration failed." };
  }
}

function notifyShellAssocChanged() {
  try {
    // SHCNE_ASSOCCHANGED = 0x08000000 — refreshes Default apps / Open with lists
    execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        "Add-Type -Namespace Win32 -Name Native -MemberDefinition '[DllImport(\"shell32.dll\")] public static extern void SHChangeNotify(int wEventId, uint uFlags, IntPtr dwItem1, IntPtr dwItem2);'; [Win32.Native]::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)",
      ],
      { windowsHide: true, stdio: ["ignore", "ignore", "ignore"] },
    );
  } catch {
    /* best-effort */
  }
}

function openWindowsDefaultAppsSettings() {
  if (process.platform !== "win32") {
    shell.openExternal("https://support.apple.com/guide/mac-help/change-default-apps-mchlp2771/mac").catch(() => {});
    return;
  }
  // Win11 supports file-extension deep link; fall back to Default apps root.
  const targets = ["ms-settings:defaultapps?fileextension=.pdf", "ms-settings:defaultapps"];
  (async () => {
    for (const url of targets) {
      try {
        await shell.openExternal(url);
        return;
      } catch {
        /* try next */
      }
    }
    try {
      execFileSync("cmd.exe", ["/c", "start", "", "ms-settings:defaultapps"], { windowsHide: true });
    } catch {
      /* ignore */
    }
  })();
}

module.exports = {
  registerPdfFileAssociation,
  openWindowsDefaultAppsSettings,
  resolveRegisterableExePath,
  PROGID,
  APP_NAME,
};
