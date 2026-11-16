// brainspace-pdf: prints a web page into a PDF, the way the study sheet was printed in Chromium before: A4,
// backgrounds included, and a footer with a text on the left and "page / pages" on the right. Used for
// printing decks (src/main/handlers.ts).
//
//   brainspace-pdf <page.html> <out.pdf> <footer text>
//
// WebKit lays out and paginates the page (its print styles, page breaks), then the footer is drawn into
// each page's bottom margin. Exits with 0, or prints the error and exits with 1.
//
// Page numbers: an element with `data-page-of="<mark>"` gets the page on which the text `<mark>` is printed, for
// the table of contents on the cover. The page is printed once to find the marks (in elements with
// `data-page-mark`), then loaded again, the numbers filled in and the marks removed, and printed. Both take up the
// same room (print.css), so the second print is laid out like the first.

import AppKit
import PDFKit
import WebKit

let args = CommandLine.arguments
guard args.count == 4 else {
  FileHandle.standardError.write("usage: brainspace-pdf <page.html> <out.pdf> <footer text>\n".data(using: .utf8)!)
  exit(2)
}
let page = URL(fileURLWithPath: args[1])
let out = URL(fileURLWithPath: args[2])
let footer = args[3]

func fail(_ message: String) -> Never {
  FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
  exit(1)
}

// A4 in points. The page margins come from the page's @page rule (print.css: 10mm 11mm 13mm); the footer is
// drawn into the bottom one.
let mm: CGFloat = 72 / 25.4
let paper = NSSize(width: 210 * mm, height: 297 * mm)
let margins = NSEdgeInsets(top: 10 * mm, left: 11 * mm, bottom: 13 * mm, right: 11 * mm)

// WebKit lays a page out 1.25 times as wide as the paper and shrinks it to fit, and makes a CSS pixel a point;
// Chromium makes it 1/96 inch (0.75 pt). So it prints on paper this much larger than A4, where a CSS pixel ends
// up as 0.75 pt once each page is scaled down to A4, and mm in the styles are mm on paper.
let scale: CGFloat = 1 / (0.75 * 1.25)

/** Copies the PDF at `from` to `to`, with the footer drawn on every page. */
func addFooter(from: URL, to: URL) {
  guard let source = CGPDFDocument(from as CFURL), let context = CGContext(to as CFURL, mediaBox: nil, nil) else {
    fail("could not open the printed PDF")
  }
  let pages = source.numberOfPages
  let font = NSFont.systemFont(ofSize: 6)
  let attributes: [NSAttributedString.Key: Any] = [
    .font: font,
    .foregroundColor: NSColor(srgbRed: 0x9b / 255, green: 0x8f / 255, blue: 0xb5 / 255, alpha: 1),
  ]
  for number in 1...max(pages, 1) {
    guard let sourcePage = source.page(at: number) else { continue }
    var box = CGRect(origin: .zero, size: paper)
    context.beginPage(mediaBox: &box)
    context.saveGState()
    context.scaleBy(x: 1 / scale, y: 1 / scale)
    context.drawPDFPage(sourcePage)
    context.restoreGState()
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: false)
    let y = box.minY + margins.bottom / 2 - font.capHeight / 2
    NSAttributedString(string: footer, attributes: attributes).draw(at: NSPoint(x: box.minX + margins.left, y: y))
    let count = NSAttributedString(string: "\(number) / \(pages)", attributes: attributes)
    count.draw(at: NSPoint(x: box.maxX - margins.right - count.size().width, y: y))
    NSGraphicsContext.restoreGraphicsState()
    context.endPage()
  }
  context.closePDF()
}

final class Printer: NSObject, WKNavigationDelegate {
  let window: NSWindow
  let view: WKWebView
  let printed = FileManager.default.temporaryDirectory.appendingPathComponent("brainspace-\(UUID().uuidString).pdf")
  /** The page of each mark, once the first print found them; the page is then loaded again and printed with them. */
  var pages: [String: Int]? = nil

  override init() {
    // WebKit only prints a view that is in a window; this one is never shown
    let frame = NSRect(x: 0, y: 0, width: paper.width, height: paper.height)
    view = WKWebView(frame: frame, configuration: WKWebViewConfiguration())
    window = NSWindow(contentRect: frame, styleMask: [.borderless], backing: .buffered, defer: true)
    super.init()
    window.contentView = view
    view.navigationDelegate = self
    view.loadFileURL(page, allowingReadAccessTo: page.deletingLastPathComponent())
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    // images are in the page already (data: URLs); wait for them to decode and for the fonts
    webView.evaluateJavaScript("Promise.all([document.fonts.ready, ...[...document.images].map((i) => i.decode().catch(() => {}))]).then(() => true)") { _, _ in
      guard let pages = self.pages else {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { self.print() }
        return
      }
      let json = String(data: try! JSONSerialization.data(withJSONObject: pages), encoding: .utf8)!
      let script = """
        (() => {
          const pages = \(json);
          for (const e of document.querySelectorAll('[data-page-of]')) if (pages[e.dataset.pageOf]) e.textContent = 'p. ' + pages[e.dataset.pageOf];
          for (const e of document.querySelectorAll('[data-page-mark]')) e.textContent = '';
          return true;
        })()
        """
      webView.evaluateJavaScript(script) { _, _ in
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { self.print() }
      }
    }
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    fail(error.localizedDescription)
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    fail(error.localizedDescription)
  }

  func print() {
    let info = NSPrintInfo()
    info.paperSize = NSSize(width: paper.width * scale, height: paper.height * scale)
    info.topMargin = 0
    info.bottomMargin = 0
    info.leftMargin = 0
    info.rightMargin = 0
    info.horizontalPagination = .fit
    info.verticalPagination = .automatic
    info.isHorizontallyCentered = false
    info.isVerticallyCentered = false
    info.jobDisposition = .save
    info.dictionary()[NSPrintInfo.AttributeKey.jobSavingURL] = printed
    let operation = view.printOperation(with: info)
    operation.showsPrintPanel = false
    operation.showsProgressPanel = false
    // WKWebView prints blank pages with run(); runModal lays it out first
    operation.view?.frame = view.bounds
    operation.runModal(for: window, delegate: self, didRun: #selector(done(_:success:contextInfo:)), contextInfo: nil)
  }

  @objc func done(_ operation: NSPrintOperation, success: Bool, contextInfo: UnsafeMutableRawPointer?) {
    guard success else { fail("printing failed") }
    if pages != nil { return finish() }
    // after the print operation has ended: WebKit cannot run scripts from inside it
    DispatchQueue.main.async {
      self.view.evaluateJavaScript("[...document.querySelectorAll('[data-page-of]')].map((e) => e.dataset.pageOf)") { result, _ in
        self.findPages(result as? [String] ?? [])
      }
    }
  }

  /**
   * Finds the page of each mark in the first print, then loads the page again to print it with the numbers and
   * without the marks: a page printed a second time in the same view is laid out wrongly.
   */
  func findPages(_ marks: [String]) {
    // no table of contents: the page has no marks either (PrintDialog.tsx)
    if marks.isEmpty { return finish() }
    var found: [String: Int] = [:]
    if let document = PDFDocument(url: printed) {
      for mark in marks {
        // a mark near a page's edge can also be drawn on the page before; the heading is on the last one
        let matches = document.findString(mark, withOptions: []).flatMap { $0.pages }.map { document.index(for: $0) }
        if let last = matches.max() { found[mark] = last + 1 }
      }
    }
    // the pages found, for tests (src/main/__tests__/pdfHelper.test.ts); the app ignores the output
    if let json = try? JSONSerialization.data(withJSONObject: found, options: [.sortedKeys]) {
      FileHandle.standardOutput.write(Data("pages ".utf8) + json + Data("\n".utf8))
    }
    // printed again also when none was found: the second print is the one without the marks
    pages = found
    try? FileManager.default.removeItem(at: printed)
    view.loadFileURL(page, allowingReadAccessTo: page.deletingLastPathComponent())
  }

  func finish() {
    addFooter(from: printed, to: out)
    try? FileManager.default.removeItem(at: printed)
    exit(0)
  }
}

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let printer = Printer()
app.run()
