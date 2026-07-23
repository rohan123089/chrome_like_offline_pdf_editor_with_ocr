const CONFIG_KEY = "chromeLikePdf.runtimeConfig";

export function getRuntimeConfig() {
  const raw = localStorage.getItem(CONFIG_KEY);
  const stored = raw ? JSON.parse(raw) : {};
  const injected = window.__PDF_EDITOR_CONFIG || {};
  return {
    enableOnlineModules: Boolean(injected.enableOnlineModules ?? stored.enableOnlineModules ?? false),
    driveAutoSave: Boolean(injected.driveAutoSave ?? stored.driveAutoSave ?? false),
    cloudApiBaseUrl: injected.cloudApiBaseUrl || stored.cloudApiBaseUrl || "",
    conversionApiUrl: injected.conversionApiUrl || stored.conversionApiUrl || "",
    aiApiUrl: injected.aiApiUrl || stored.aiApiUrl || "",
    authApiUrl: injected.authApiUrl || stored.authApiUrl || "",
    authToken: injected.authToken || stored.authToken || "",
    googleClientId: injected.googleClientId || stored.googleClientId || "",
  };
}

export function setRuntimeConfig(patch) {
  const current = getRuntimeConfig();
  const next = { ...current, ...patch };
  localStorage.setItem(CONFIG_KEY, JSON.stringify(next));
  return next;
}
