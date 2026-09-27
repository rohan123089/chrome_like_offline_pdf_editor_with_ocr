# Tablet builds (Phase 4)

Native shells that share the **v5 page-point project schema** with the Electron desktop app.

| Platform | Underlay | Overlay | Chrome |
|----------|----------|---------|--------|
| iOS | PDFKit `PDFView` | Core Animation / Metal vector layer | SwiftUI |
| Android | `PdfRenderer` or Pdfium C++ | Canvas / OpenGL | Kotlin |

## Shared contract

See [`../shared/project-schema-v5.json`](../shared/project-schema-v5.json) and the TypeScript/JS helpers in `js/core/documentSpace.js`.

Both tablet apps must:

1. Store annotation geometry in **page points** (zoom=1, top-left, Y down).
2. Treat view zoom as a **camera** only.
3. Round-trip the same `*-editable-annotations.json` sidecar as desktop.
4. Implement a `ViewerBackend`-shaped bridge: page count, sizes, transform, paint requests.

## Explicitly out of scope

Wrapping the current Electron/HTML UI in Capacitor/React Native as the long-term tablet path.

## Next steps

1. Scaffold Xcode / Android Studio projects under `ios/` and `android/`.
2. Wire PDF open + first-page paint.
3. Port ink tools against the shared schema (native or JS core bridge).
