const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const PROGID = "OfflinePDFEditor.PDF";
const MD_PROGID = "OfflinePDFEditor.MD";
const TXT_PROGID = "OfflinePDFEditor.TXT";
const APP_NAME = "Offline PDF Editor";
const APP_ID = "com.rohanw.chromepdfeditor";
/** Relative path under HKCU — RegisteredApplications values must not include HKCU\ prefix. */
const CAPABILITIES_KEY = `Software\\${APP_NAME}\\Capabilities`;

function runReg(args) {
  execFileSync("reg.exe", args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
}

function tryRequireElectron() {
  try {
    return require("electron");
  } catch {
    return null;
  }
}

/** Prefer the packaged Offline PDF Editor.exe — never register bare electron.exe. */
function isBareElectronExe(exePath) {
  if (!exePath) return false;
  return path.basename(String(exePath)).toLowerCase() === "electron.exe";
}

function resolveRegisterableExePath(preferredExePath) {
  const candidates = [];
  if (preferredExePath && !isBareElectronExe(preferredExePath)) candidates.push(preferredExePath);

  const electron = tryRequireElectron();
  try {
    if (electron?.app?.isPackaged && process.execPath && !isBareElectronExe(process.execPath)) {
      candidates.push(process.execPath);
    }
  } catch {
    /* app may be unavailable outside Electron */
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
    if (isBareElectronExe(abs)) continue;
    if (fs.existsSync(abs)) return abs;
  }
  return null;
}

function registerPdfFileAssociation(exePath) {
  if (process.platform !== "win32") {
    return { ok: false, message: "Default PDF registration is only automated on Windows." };
  }

  if (isBareElectronExe(exePath)) {
    return {
      ok: false,
      needsBuild: true,
      wouldUseBareElectron: true,
      message:
        "Refusing to register bare electron.exe as the default PDF app. Build Offline PDF Editor.exe (npm run dist:dir), then try again.",
    };
  }

  const absExe = resolveRegisterableExePath(exePath);
  if (!absExe) {
    return {
      ok: false,
      needsBuild: true,
      message:
        "No Offline PDF Editor.exe found. Run Open PDF Editor.bat (or “npm run build:app”), then try again.",
    };
  }

  const command = `"${absExe}" "%1"`;
  const icon = `"${absExe}",0`;
  const exeBase = path.basename(absExe);

  try {
    // ProgID + open command
    runReg(["add", `HKCU\\Software\\Classes\\${PROGID}`, "/ve", "/d", `${APP_NAME} PDF`, "/f"]);
    runReg(["add", `HKCU\\Software\\Classes\\${PROGID}`, "/v", "FriendlyTypeName", "/d", `${APP_NAME} PDF`, "/f"]);
    runReg(["add", `HKCU\\Software\\Classes\\${PROGID}`, "/v", "AppUserModelID", "/d", APP_ID, "/f"]);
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

    // Also register Applications\<exe> so Open with / Default apps can discover it.
    runReg(["add", `HKCU\\Software\\Classes\\Applications\\${exeBase}`, "/f"]);
    runReg([
      "add",
      `HKCU\\Software\\Classes\\Applications\\${exeBase}`,
      "/v",
      "FriendlyAppName",
      "/d",
      APP_NAME,
      "/f",
    ]);
    runReg([
      "add",
      `HKCU\\Software\\Classes\\Applications\\${exeBase}`,
      "/v",
      "AppUserModelID",
      "/d",
      APP_ID,
      "/f",
    ]);
    runReg([
      "add",
      `HKCU\\Software\\Classes\\Applications\\${exeBase}\\shell\\open\\command`,
      "/ve",
      "/d",
      command,
      "/f",
    ]);
    runReg([
      "add",
      `HKCU\\Software\\Classes\\Applications\\${exeBase}\\SupportedTypes`,
      "/v",
      ".pdf",
      "/d",
      "",
      "/f",
    ]);

    // Make it appear under Open with… (empty REG_NONE value — no /d)
    runReg(["add", "HKCU\\Software\\Classes\\.pdf\\OpenWithProgids", "/v", PROGID, "/t", "REG_NONE", "/f"]);
    runReg([
      "add",
      "HKCU\\Software\\Classes\\.pdf\\OpenWithList",
      "/v",
      exeBase,
      "/d",
      "",
      "/f",
    ]);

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
    // Value must be a relative HKCU path like Software\App\Capabilities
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

    registerNoteTypes(command, icon, exeBase);

    notifyShellAssocChanged();

    return {
      ok: true,
      exePath: absExe,
      message:
        "Registered Offline PDF Editor for .pdf, .md and .txt. In Windows Settings, choose it as the default for .pdf or .txt (search the extension or look under Offline PDF Editor).",
    };
  } catch (error) {
    return { ok: false, message: error?.message || "Registry registration failed." };
  }
}

function registerProgId(progId, typeName, command, icon) {
  runReg(["add", `HKCU\\Software\\Classes\\${progId}`, "/ve", "/d", `${APP_NAME} ${typeName}`, "/f"]);
  runReg(["add", `HKCU\\Software\\Classes\\${progId}`, "/v", "FriendlyTypeName", "/d", typeName, "/f"]);
  runReg(["add", `HKCU\\Software\\Classes\\${progId}`, "/v", "AppUserModelID", "/d", APP_ID, "/f"]);
  runReg(["add", `HKCU\\Software\\Classes\\${progId}\\DefaultIcon`, "/ve", "/d", icon, "/f"]);
  runReg(["add", `HKCU\\Software\\Classes\\${progId}\\shell\\open`, "/v", "FriendlyAppName", "/d", APP_NAME, "/f"]);
  runReg(["add", `HKCU\\Software\\Classes\\${progId}\\shell\\open\\command`, "/ve", "/d", command, "/f"]);
}

function offerFor(ext, progId, exeBase) {
  runReg(["add", `HKCU\\Software\\Classes\\Applications\\${exeBase}\\SupportedTypes`, "/v", ext, "/d", "", "/f"]);
  runReg(["add", `HKCU\\Software\\Classes\\${ext}\\OpenWithProgids`, "/v", progId, "/t", "REG_NONE", "/f"]);
  runReg(["add", `HKCU\\Software\\${APP_NAME}\\Capabilities\\FileAssociations`, "/v", ext, "/d", progId, "/f"]);
}

/**
 * Offers the app under Open with / Default apps for notes. The default itself is never written:
 * Windows keeps it in a hash-protected UserChoice that only the user can change (Settings, or
 * Open with → Always), and new handlers it hasn't seen are ignored until then.
 */
function registerNoteTypes(command, icon, exeBase) {
  registerProgId(MD_PROGID, "Markdown note", command, icon);
  registerProgId(TXT_PROGID, "Text file", command, icon);
  offerFor(".md", MD_PROGID, exeBase);
  offerFor(".markdown", MD_PROGID, exeBase);
  offerFor(".txt", TXT_PROGID, exeBase);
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
    const electron = tryRequireElectron();
    electron?.shell
      ?.openExternal?.("https://support.apple.com/guide/mac-help/change-default-apps-mchlp2771/mac")
      ?.catch?.(() => {});
    return;
  }

  const targets = ["ms-settings:defaultapps?fileextension=.pdf", "ms-settings:defaultapps"];
  for (const url of targets) {
    const opened = spawnSync("cmd.exe", ["/c", "start", "", url], {
      windowsHide: true,
      stdio: "ignore",
    });
    if (!opened.error && opened.status === 0) return;
  }

  const electron = tryRequireElectron();
  if (electron?.shell?.openExternal) {
    electron.shell.openExternal(targets[0]).catch(() => {
      electron.shell.openExternal(targets[1]).catch(() => {});
    });
  }
}

module.exports = {
  registerPdfFileAssociation,
  openWindowsDefaultAppsSettings,
  resolveRegisterableExePath,
  isBareElectronExe,
  PROGID,
  MD_PROGID,
  TXT_PROGID,
  APP_NAME,
  APP_ID,
};

/** Allow: node electron/registerPdfAssociation.cjs */
if (require.main === module) {
  const preferred = process.argv[2] || "";
  const result = registerPdfFileAssociation(preferred || undefined);
  if (result.ok) {
    openWindowsDefaultAppsSettings();
    console.log(`OK: ${result.message}`);
    console.log(`EXE: ${result.exePath}`);
    process.exit(0);
  }
  console.error(`FAILED: ${result.message}`);
  process.exit(1);
}
