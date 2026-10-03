/**
 * Which AI engine to suggest on the first-use setup screen, based on what this device can run.
 * Online AI can be recommended (weak tablets) but is never preselected: it sends documents to a company.
 */

const MICROSOFT_BASIC_RENDER = 0x1414;

/** Android app, or a touch-only browser that isn't the desktop app. */
export function isTabletLike(win = typeof window !== "undefined" ? window : null) {
  if (!win) return false;
  if (win.Capacitor?.isNativePlatform?.()) return true;
  if (win.electronAPI) return false;
  try {
    return Boolean(win.matchMedia?.("(pointer: coarse)").matches) && !win.matchMedia?.("(any-pointer: fine)").matches;
  } catch {
    return false;
  }
}

/**
 * @returns {Promise<{ tablet: boolean, memoryGB: number|null, hasGpu: boolean, hasWebGpu: boolean,
 *   vramGB: number|null, gpuName: string }>}
 */
export async function getDeviceProfile(win = typeof window !== "undefined" ? window : null) {
  const profile = { tablet: isTabletLike(win), memoryGB: null, hasGpu: false, hasWebGpu: false, vramGB: null, gpuName: "" };
  const api = win?.electronAPI;
  if (api?.aiSystemInfo) {
    try {
      const info = await api.aiSystemInfo();
      if (info?.totalMemBytes) profile.memoryGB = info.totalMemBytes / 2 ** 30;
      profile.hasGpu = (info?.gpuDevices || []).some((d) => d.vendorId && d.vendorId !== MICROSOFT_BASIC_RENDER);
      const best = (info?.gpus || []).reduce((a, g) => (!a || (g.vramBytes || 0) > (a.vramBytes || 0) ? g : a), null);
      if (best) {
        profile.gpuName = String(best.name || "");
        if (best.vramBytes > 0) profile.vramGB = best.vramBytes / 2 ** 30;
      }
    } catch {
      /* fall through to browser signals */
    }
  }
  const nav = win?.navigator;
  if (profile.memoryGB == null && nav?.deviceMemory) profile.memoryGB = Number(nav.deviceMemory);
  if (nav?.gpu?.requestAdapter) {
    try {
      const adapter = await nav.gpu.requestAdapter();
      profile.hasWebGpu = Boolean(adapter);
      if (adapter && !api) profile.hasGpu = true;
    } catch {
      /* no WebGPU */
    }
  }
  return profile;
}

/**
 * @param {{ ollamaAvailable: boolean, builtinAvailable: boolean,
 *   profile?: { tablet: boolean, memoryGB: number|null, hasGpu: boolean, hasWebGpu: boolean } }} input
 * @returns {{ recommended: string, preselect: string, showSmart: boolean, showSmarter: boolean, weakTablet: boolean }}
 *   choice values: "ollama" | "builtin-smarter" | "builtin-smart" | "online" | "basic"
 */
export function recommendEngine({ ollamaAvailable, builtinAvailable, profile = {} }) {
  const memory = profile.memoryGB ?? 0;
  const weakTablet = Boolean(profile.tablet) && (!profile.hasWebGpu || (profile.memoryGB != null && memory < 4));
  // navigator.deviceMemory tops out at 8, so 7.5 is the most a browser can confirm.
  const canSmarter = Boolean(builtinAvailable) && profile.hasWebGpu && (profile.hasGpu || profile.tablet) && memory >= 7.5 && !weakTablet;
  const showSmart = Boolean(builtinAvailable);
  const out = (recommended, preselect = recommended) => ({ recommended, preselect, showSmart, showSmarter: canSmarter, weakTablet });

  if (ollamaAvailable) return out("ollama");
  if (canSmarter) return out("builtin-smarter");
  if (showSmart && !weakTablet) return out("builtin-smart");
  if (weakTablet) return out("online", "basic");
  return out("basic");
}

/** Ollama models worth suggesting, from most to least capable. Sizes are the download in GB. */
export const OLLAMA_RECOMMENDATIONS = [
  { model: "gemma3:12b", sizeGB: 8.1, minVramGB: 11.5, label: "Gemma 3 12B" },
  { model: "qwen3:8b", sizeGB: 5.2, minVramGB: 7.5, label: "Qwen 3 8B" },
  { model: "qwen3:4b", sizeGB: 2.6, minVramGB: 0, label: "Qwen 3 4B" },
];

/**
 * The local model to suggest for this PC, sized to the graphics card's memory (a model that
 * spills out of VRAM runs several times slower). Under 8 GB of RAM: null, the built-in AI is the better fit.
 * Cards report a little under their nominal size (an "8 GB" card shows ~7.99), hence the .5 thresholds.
 * @param {{ memoryGB?: number|null, vramGB?: number|null, gpuName?: string }} profile
 * @returns {{ model: string, sizeGB: number, label: string, reason: string } | null}
 */
export function recommendOllamaModel(profile = {}) {
  if (profile.memoryGB != null && profile.memoryGB < 7.5) return null;
  const vram = profile.vramGB || 0;
  const pick = OLLAMA_RECOMMENDATIONS.find((m) => vram >= m.minVramGB) || OLLAMA_RECOMMENDATIONS[OLLAMA_RECOMMENDATIONS.length - 1];
  const card = profile.gpuName ? `${profile.gpuName}${vram ? ` (${Math.round(vram)} GB)` : ""}` : "";
  const reason = vram >= 7.5 ? `fits your ${card || "graphics card"}` : card ? `runs well on your ${card}` : "runs on most PCs";
  return { ...pick, reason };
}
