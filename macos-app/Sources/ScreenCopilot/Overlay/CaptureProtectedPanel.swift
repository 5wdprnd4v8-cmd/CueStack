import AppKit

/// Borderless always-on-top panel excluded from all screen capture pipelines.
final class CaptureProtectedPanel: NSPanel {
    init(contentRect: NSRect) {
        super.init(
            contentRect: contentRect,
            styleMask: [.borderless, .resizable, .fullSizeContentView, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        isReleasedWhenClosed = false
        configurePanel()
        installProtectionObservers()
    }

    private func configurePanel() {
        title = AppConfig.appName
        isFloatingPanel = true
        becomesKeyOnlyIfNeeded = true
        hidesOnDeactivate = false
        worksWhenModal = true
        isMovableByWindowBackground = false
        isOpaque = false
        backgroundColor = .clear
        hasShadow = false
        titlebarAppearsTransparent = true
        titleVisibility = .hidden
        level = .screenSaver
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        minSize = NSSize(width: 320, height: 400)
        contentResizeIncrements = NSSize(width: 1, height: 1)
        acceptsMouseMovedEvents = true
        applyCaptureProtection()
    }

    func applyCaptureProtection() {
        WindowServerPrivacy.apply(to: self)
    }

    override var canBecomeKey: Bool { true }

    override var canBecomeMain: Bool { false }

    override func orderFrontRegardless() {
        applyCaptureProtection()
        super.orderFrontRegardless()
    }

    override func makeKeyAndOrderFront(_ sender: Any?) {
        applyCaptureProtection()
        super.makeKeyAndOrderFront(sender)
    }

    override func setFrame(_ frameRect: NSRect, display flag: Bool) {
        super.setFrame(frameRect, display: flag)
        applyCaptureProtection()
    }

    override func setFrameOrigin(_ point: NSPoint) {
        super.setFrameOrigin(point)
        applyCaptureProtection()
    }

    private func installProtectionObservers() {
        let center = NotificationCenter.default
        let names: [Notification.Name] = [
            NSWindow.didBecomeKeyNotification,
            NSWindow.didResignKeyNotification,
            NSWindow.didMoveNotification,
            NSWindow.didResizeNotification,
            NSWindow.didChangeOcclusionStateNotification,
            NSWindow.didChangeScreenNotification,
        ]
        for name in names {
            center.addObserver(forName: name, object: self, queue: .main) { [weak self] _ in
                self?.applyCaptureProtection()
            }
        }
    }
}
