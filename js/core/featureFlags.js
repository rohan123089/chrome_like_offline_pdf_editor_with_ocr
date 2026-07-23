export const featureFlags = {
  onlineModulesEnabled: false,
  aiEnabled: true,
  cloudSyncEnabled: false,
  docxExcelConversionEnabled: false,
  securityEnabled: true,
};

export function isFeatureEnabled(key) {
  return Boolean(featureFlags[key]);
}

export function setFeatureFlag(key, value) {
  if (!(key in featureFlags)) return;
  featureFlags[key] = Boolean(value);
}
