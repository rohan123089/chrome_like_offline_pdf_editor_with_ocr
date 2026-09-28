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
 * @returns {Promise<{ tablet: boolean, memoryGB: number|null, hasGpu: boolean, hasWebGpu: boolean }>}
 */
export async function getDeviceProfile(win = typeof window !== "undefined" ? window : null) {
  const profile = { tablet: isTabletLike(win), memoryGB: null, hasGpu: false, hasWebGpu: false };
  const api = win?.electronAPI;
  if (api?.aiSystemInfo) {
    try {
      const info = await api.aiSystemInfo();
      if (info?.totalMemBytes) profile.memoryGB = info.totalMemBytes / 2 ** 30;
      profile.hasGpu = (info?.gpuDevices || []).some((d) => d.vendorId && d.vendorId !== MICROSOFT_BASIC_RENDER);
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
