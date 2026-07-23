/**
 * Optional runtime config. Copy to config.js and load it from the HTML
 * before the app module if you want a baked-in Google Client ID.
 *
 * <script src="config.js"></script>
 */
window.__PDF_EDITOR_CONFIG = {
  // From Google Cloud Console → OAuth Web client
  googleClientId: "",
  // Leave false unless you also set custom API URLs below
  enableOnlineModules: false,
  driveAutoSave: false,
  cloudApiBaseUrl: "",
  conversionApiUrl: "",
  authApiUrl: "",
  authToken: "",
};
