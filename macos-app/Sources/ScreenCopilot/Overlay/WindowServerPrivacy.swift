import AppKit
import CoreGraphics

/// Cluely-style capture invisibility: `sharingType = .none` at the WindowServer level.
/// Re-applied after every window operation because AppKit can reset it.
enum WindowServerPrivacy {
    private static let sharingStateNone: Int = 0

    static func apply(to window: NSWindow) {
        window.sharingType = .none
        setWindowServerSharingState(window: window, state: sharingStateNone)
    }

    /// Low-level WindowServer hook used by Zoom/Meet when they respect per-window privacy.
  private static func setWindowServerSharingState(window: NSWindow, state: Int) {
        guard let windowNumber = window.windowNumber as Int? else { return }
        guard let handle = dlopen("/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices", RTLD_LAZY) else {
            return
        }
        defer { dlclose(handle) }

        typealias CGSSetWindowSharingStateFn = @convention(c) (UInt32, Int) -> Void
        guard let symbol = dlsym(handle, "CGSSetWindowSharingState") else { return }
        let fn = unsafeBitCast(symbol, to: CGSSetWindowSharingStateFn.self)
        fn(UInt32(windowNumber), state)
    }
}
