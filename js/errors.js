export function createErrorHandler(statusFn) {
  return function handleError(error, userMessage, details = {}) {
    const extra = Object.keys(details).length ? ` (${JSON.stringify(details)})` : "";
    console.error("[pdf-editor]", userMessage, error, details);
    statusFn(`${userMessage}${extra}`);
  };
}
