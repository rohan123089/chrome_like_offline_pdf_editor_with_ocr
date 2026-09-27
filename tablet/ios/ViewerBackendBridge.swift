/**
 * iOS ViewerBackend-shaped bridge stub (Phase 4).
 * Implement against PDFKit; keep annotation coords in page points (documentSpace v5).
 */

import Foundation
import PDFKit

protocol ViewerBackendBridge {
  func open(url: URL, password: String?) async throws
  func close() async
  var pageCount: Int { get }
  func pageSize(page: Int) -> CGSize?          // layout size at current scale
  func basePageSize(page: Int) -> CGSize?      // zoom = 1 page points
  func setViewTransform(scale: CGFloat, scrollX: CGFloat, scrollY: CGFloat)
  func requestPaint(pages: [Int], quality: String)
}

/// Maps document-space (page points) ↔ view for overlays.
struct PagePointConverter {
  var zoom: CGFloat = 1
  func toLayout(_ value: CGFloat) -> CGFloat { value * zoom }
  func toPage(_ value: CGFloat) -> CGFloat { value / max(zoom, 0.01) }
}

final class PdfKitViewerBackendStub: NSObject, ViewerBackendBridge {
  private var document: PDFDocument?
  private(set) var transformScale: CGFloat = 1

  func open(url: URL, password: String?) async throws {
    let doc = PDFDocument(url: url)
    if let password, doc?.isLocked == true {
      _ = doc?.unlock(withPassword: password)
    }
    document = doc
  }

  func close() async {
    document = nil
  }

  var pageCount: Int { document?.pageCount ?? 0 }

  func pageSize(page: Int) -> CGSize? {
    guard let base = basePageSize(page: page) else { return nil }
    return CGSize(width: base.width * transformScale, height: base.height * transformScale)
  }

  func basePageSize(page: Int) -> CGSize? {
    guard let doc = document, page >= 1, page <= doc.pageCount,
          let p = doc.page(at: page - 1) else { return nil }
    return p.bounds(for: .mediaBox).size
  }

  func setViewTransform(scale: CGFloat, scrollX: CGFloat, scrollY: CGFloat) {
    transformScale = max(0.25, min(3, scale))
    // scrollX/scrollY applied by host PDFView
  }

  func requestPaint(pages: [Int], quality: String) {
    // PDFKit tiles continuously; host invalidates visible pages.
  }
}
