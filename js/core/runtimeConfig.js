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
    googleClientSecret: injected.googleClientSecret || stored.googleClientSecret || "",
    // AI engines. Every key must be listed here or setRuntimeConfig drops it on the next save.
    aiEngine: pick("aiEngine", ""),
    aiSetupDone: Boolean(pick("aiSetupDone", false)),
    aiConsent: Boolean(pick("aiConsent", false)),
    aiOllamaUrl: pick("aiOllamaUrl", ""),
    aiOllamaModel: pick("aiOllamaModel", ""),
    aiOllamaAutoStart: Boolean(pick("aiOllamaAutoStart", true)),
    aiOllamaContext: Number(pick("aiOllamaContext", 4096)) || 4096,
    aiOnlineProvider: pick("aiOnlineProvider", "gemini"),
    aiOnlineModel: pick("aiOnlineModel", ""),
    aiOnlineAllowed: Boolean(pick("aiOnlineAllowed", false)),
    aiApiKeys: plainObject(pick("aiApiKeys", {})),
    aiModel: pick("aiModel", ""),
    aiBuiltinModel: pick("aiBuiltinModel", ""),
    // Recorder. Its default folder lives in the main process (recorder.json), which alone may write there.
    recorderMicId: pick("recorderMicId", ""),
    recorderMic: Boolean(pick("recorderMic", true)),
    recorderSystemAudio: Boolean(pick("recorderSystemAudio", true)),
    recorderLiveCaptions: Boolean(pick("recorderLiveCaptions", false)),
    recorderKeepAudio: pick("recorderKeepAudio", "ask"),
    recorderPass2: pick("recorderPass2", ""),
    whisperModel: pick("whisperModel", "base.en"),
    whisperDraftModel: pick("whisperDraftModel", "tiny.en"),
    tidyStyle: pick("tidyStyle", "lecture"),
    tidyCustomPrompt: pick("tidyCustomPrompt", ""),
    /** Home search box answers with vault-index Ask (S5) instead of only listing hits. */
    homeAskMode: Boolean(pick("homeAskMode", false)),
  };

  function pick(key, fallback) {
    return injected[key] ?? stored[key] ?? fallback;
  }
}

function plainObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? { ...value } : {};
}

export function setRuntimeConfig(patch) {
  const current = getRuntimeConfig();
  const next = { ...current, ...patch };
  localStorage.setItem(CONFIG_KEY, JSON.stringify(next));
  return next;
}
