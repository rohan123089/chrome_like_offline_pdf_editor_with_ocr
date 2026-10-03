/**
 * pdf.js `getViewport({ rotation })` replaces the page's own `/Rotate` instead of adding to it,
 * so every viewport must be built from the page rotation plus the user's view rotation.
 */
export function effectiveRotation(page, viewRotation = 0) {
  const own = Number(page?.rotate) || 0;
  return (((own + (Number(viewRotation) || 0)) % 360) + 360) % 360;
}
