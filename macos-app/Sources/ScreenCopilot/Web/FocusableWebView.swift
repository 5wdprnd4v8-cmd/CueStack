import AppKit
import WebKit

/// Web view that accepts clicks without making the overlay key (browser keeps apparent focus).
/// Input fields request key window via the native `focusWindow` bridge on focusin.
final class FocusableWebView: WKWebView {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool {
        true
    }

    override var acceptsFirstResponder: Bool {
        true
    }
}
