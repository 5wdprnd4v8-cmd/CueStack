import AppKit
import WebKit

struct ResizeEdges: OptionSet {
    let rawValue: Int
    static let left = ResizeEdges(rawValue: 1 << 0)
    static let right = ResizeEdges(rawValue: 1 << 1)
    static let top = ResizeEdges(rawValue: 1 << 2)
    static let bottom = ResizeEdges(rawValue: 1 << 3)
}

/// Hosts the WKWebView and handles native edge resize for the borderless panel.
final class OverlayContainerView: NSView {
    let webView: FocusableWebView
    private let edgeInset: CGFloat = 10
    private var activeEdges: ResizeEdges = []
    private var dragStartFrame: NSRect = .zero
    private var dragStartScreenPoint: NSPoint = .zero

    weak var panel: NSPanel?

    init(webView: FocusableWebView, panel: NSPanel) {
        self.webView = webView
        self.panel = panel
        super.init(frame: .zero)
        webView.autoresizingMask = [.width, .height]
        addSubview(webView)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func layout() {
        super.layout()
        webView.frame = bounds
    }

    override func hitTest(_ point: NSPoint) -> NSView? {
        if !bounds.contains(point) { return nil }
        if !edges(at: point).isEmpty { return self }
        return webView.hitTest(convert(point, to: webView))
    }

    override func mouseDown(with event: NSEvent) {
        let point = convert(event.locationInWindow, from: nil)
        activeEdges = edges(at: point)
        guard !activeEdges.isEmpty else {
            super.mouseDown(with: event)
            return
        }
        dragStartFrame = panel?.frame ?? .zero
        dragStartScreenPoint = NSEvent.mouseLocation
    }

    override func mouseDragged(with event: NSEvent) {
        guard !activeEdges.isEmpty, let panel else {
            super.mouseDragged(with: event)
            return
        }

        let current = NSEvent.mouseLocation
        let dx = current.x - dragStartScreenPoint.x
        let dy = current.y - dragStartScreenPoint.y
        let minSize = panel.minSize
        var frame = dragStartFrame

        if activeEdges.contains(.right) {
            frame.size.width = max(minSize.width, dragStartFrame.width + dx)
        }
        if activeEdges.contains(.left) {
            let newWidth = max(minSize.width, dragStartFrame.width - dx)
            frame.origin.x = dragStartFrame.origin.x + (dragStartFrame.width - newWidth)
            frame.size.width = newWidth
        }
        if activeEdges.contains(.top) {
            frame.size.height = max(minSize.height, dragStartFrame.height + dy)
        }
        if activeEdges.contains(.bottom) {
            frame.size.height = max(minSize.height, dragStartFrame.height - dy)
        }

        panel.setFrame(frame, display: true)
        (panel as? CaptureProtectedPanel)?.applyCaptureProtection()
    }

    override func mouseUp(with event: NSEvent) {
        activeEdges = []
        super.mouseUp(with: event)
    }

    override func resetCursorRects() {
        super.resetCursorRects()
    }

    private func edges(at point: NSPoint) -> ResizeEdges {
        var result: ResizeEdges = []
        let inset = edgeInset
        let w = bounds.width
        let h = bounds.height

        if point.x <= inset { result.insert(.left) }
        if point.x >= w - inset { result.insert(.right) }
        if point.y >= h - inset { result.insert(.top) }
        if point.y <= inset { result.insert(.bottom) }
        return result
    }
}
