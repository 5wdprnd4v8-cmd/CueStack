import AppKit
import WebKit

final class OverlayController: NSWindowController {
    private let webController: WebPanelController
    private let containerView: OverlayContainerView
    private(set) var isPassThrough = false

    init(webController: WebPanelController) {
        self.webController = webController
        let screen = NSScreen.main ?? NSScreen.screens[0]
        let frame = screen.visibleFrame
        let rect = NSRect(
            x: frame.maxX - AppConfig.overlayWidth - AppConfig.overlayMargin,
            y: frame.maxY - AppConfig.overlayHeight - AppConfig.overlayMargin,
            width: AppConfig.overlayWidth,
            height: min(AppConfig.overlayHeight, frame.height - AppConfig.overlayMargin * 2)
        )
        let panel = CaptureProtectedPanel(contentRect: rect)
        _ = webController.view
        let container = OverlayContainerView(webView: webController.webView, panel: panel)
        container.frame = NSRect(origin: .zero, size: rect.size)
        container.autoresizingMask = [.width, .height]
        self.containerView = container
        super.init(window: panel)
        panel.contentView = container
        panel.delegate = self
        webController.windowForDrag = panel
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func showOverlay() {
        guard let panel = window as? CaptureProtectedPanel else { return }
        panel.applyCaptureProtection()
        NSApp.activate(ignoringOtherApps: true)
        panel.orderFrontRegardless()
    }

    func hideOverlay() {
        window?.orderOut(nil)
    }

    func toggleOverlay() {
        if window?.isVisible == true {
            hideOverlay()
        } else {
            showOverlay()
        }
    }

    func setPassThrough(_ enabled: Bool) {
        isPassThrough = enabled
        window?.ignoresMouseEvents = enabled
        window?.orderFrontRegardless()
    }

    func setOpacity(_ percent: Int) {
        let clamped = max(5, min(100, percent))
        let alpha = CGFloat(clamped) / 100.0
        webController.setBackgroundOpacity(alpha)
    }

    func nudgeWindow(dx: CGFloat, dy: CGFloat) {
        guard let window else { return }
        var frame = window.frame
        frame.origin.x += dx
        frame.origin.y += dy
        window.setFrame(constrainFrame(frame), display: true)
    }

    func beginInteractiveDrag() {
        guard let window else { return }
        if dragMonitor != nil { return }

        let startMouse = NSEvent.mouseLocation
        let startFrame = window.frame

        dragMonitor = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDragged, .leftMouseUp]) {
            [weak self] event in
            guard let self, let window = self.window else { return event }

            switch event.type {
            case .leftMouseUp:
                if let monitor = self.dragMonitor {
                    NSEvent.removeMonitor(monitor)
                    self.dragMonitor = nil
                }
                (window as? CaptureProtectedPanel)?.applyCaptureProtection()
                return event
            case .leftMouseDragged:
                let current = NSEvent.mouseLocation
                var frame = startFrame
                frame.origin.x = startFrame.origin.x + (current.x - startMouse.x)
                frame.origin.y = startFrame.origin.y + (current.y - startMouse.y)
                window.setFrame(self.constrainFrame(frame), display: true)
                (window as? CaptureProtectedPanel)?.applyCaptureProtection()
                return nil
            default:
                return event
            }
        }
    }

    private var dragMonitor: Any?

    func adjustWidth(delta: CGFloat) {
        guard let window else { return }
        var frame = window.frame
        frame.size.width = max(AppConfig.overlayMinWidth, frame.width + delta)
        window.setFrame(constrainFrame(frame), display: true)
    }

    func adjustHeight(delta: CGFloat) {
        guard let window else { return }
        var frame = window.frame
        let top = frame.maxY
        let newHeight = max(AppConfig.overlayMinHeight, frame.height + delta)
        frame.size.height = newHeight
        frame.origin.y = top - newHeight
        window.setFrame(constrainFrame(frame), display: true)
    }

    enum SnapDirection {
        case left, right, up, down
    }

    private enum SnapHorizontal {
        case none, left, right
    }

    private enum SnapVertical {
        case none, top, bottom
    }

    private enum SnapAxis {
        case none, horizontal, vertical
    }

    private var snapHorizontal: SnapHorizontal = .none
    private var snapVertical: SnapVertical = .none
    private var lastSnapAxis: SnapAxis = .none

    /// Snaps the overlay to a screen region, window-manager style.
    /// A single direction fills that edge spanning the full perpendicular side
    /// (left → left band full height, up → top band full width). Alternating
    /// axes combines into a corner (left then up → top-left quadrant). Pressing
    /// the same axis again (up then down) starts a fresh single-edge snap.
    func snapOverlay(_ direction: SnapDirection) {
        guard let window else { return }

        let isHorizontal = (direction == .left || direction == .right)
        let currentAxis: SnapAxis = isHorizontal ? .horizontal : .vertical
        let combine = lastSnapAxis != .none && lastSnapAxis != currentAxis

        if isHorizontal {
            snapHorizontal = (direction == .left) ? .left : .right
            if !combine { snapVertical = .none }
        } else {
            snapVertical = (direction == .up) ? .top : .bottom
            if !combine { snapHorizontal = .none }
        }
        lastSnapAxis = currentAxis

        let screen = window.screen?.visibleFrame
            ?? NSScreen.main?.visibleFrame
            ?? unionVisibleBounds()

        let hasHorizontal = snapHorizontal != .none
        let hasVertical = snapVertical != .none

        let width: CGFloat
        let height: CGFloat
        if hasHorizontal && hasVertical {
            width = screen.width / 2
            height = screen.height / 2
        } else if hasHorizontal {
            width = screen.width / 4
            height = screen.height
        } else {
            width = screen.width
            height = screen.height / 4
        }

        var x = screen.minX
        switch snapHorizontal {
        case .left, .none: x = screen.minX
        case .right: x = screen.maxX - width
        }

        var y = screen.minY
        switch snapVertical {
        case .bottom, .none: y = screen.minY
        case .top: y = screen.maxY - height
        }

        let target = NSRect(x: x, y: y, width: width, height: height)
        window.setFrame(constrainFrame(target), display: true)
        (window as? CaptureProtectedPanel)?.applyCaptureProtection()
    }

    func applyInterviewModeLayout(_ mode: String) {
        guard let window else { return }
        let normalized = mode == "system_design" ? "system_design" : "coding"
        let screen = window.screen?.visibleFrame ?? NSScreen.main?.visibleFrame ?? .zero
        let margin = AppConfig.overlayMargin
        let target: NSRect

        if normalized == "system_design" {
            let width = max(AppConfig.overlayMinWidth, screen.width - margin * 2)
            let height = max(
                AppConfig.overlayMinHeight,
                (screen.height - margin * 2) / 2
            )
            target = NSRect(
                x: screen.minX + margin,
                y: screen.minY + margin,
                width: width,
                height: height
            )
        } else {
            let width = AppConfig.overlayWidth
            let height = min(AppConfig.overlayHeight, screen.height - margin * 2)
            target = NSRect(
                x: screen.maxX - width - margin,
                y: screen.maxY - height - margin,
                width: width,
                height: height
            )
        }

        window.setFrame(constrainFrame(target), display: true)
        (window as? CaptureProtectedPanel)?.applyCaptureProtection()
    }

    private func unionVisibleBounds() -> NSRect {
        NSScreen.screens
            .map(\.visibleFrame)
            .reduce(.zero) { partial, frame in
                partial.isEmpty ? frame : partial.union(frame)
            }
    }

    private func visibleFrameForPositioning(_ frame: NSRect) -> NSRect {
        let center = NSPoint(x: frame.midX, y: frame.midY)
        if let screen = NSScreen.screens.first(where: { $0.visibleFrame.contains(center) }) {
            return screen.visibleFrame
        }
        if let windowScreen = window?.screen?.visibleFrame {
            return windowScreen
        }
        return NSScreen.main?.visibleFrame ?? unionVisibleBounds()
    }

    private func constrainFrame(_ frame: NSRect) -> NSRect {
        let union = unionVisibleBounds()
        guard union.width > 0, union.height > 0 else { return frame }

        let screen = visibleFrameForPositioning(frame)
        var next = frame
        next.size.width = max(AppConfig.overlayMinWidth, min(next.width, screen.width))
        next.size.height = max(AppConfig.overlayMinHeight, min(next.height, screen.height))
        next.origin.x = max(union.minX, min(next.origin.x, union.maxX - next.width))
        next.origin.y = max(union.minY, min(next.origin.y, union.maxY - next.height))
        return next
    }
}

extension OverlayController: NSWindowDelegate {
    func windowDidBecomeKey(_ notification: Notification) {
        (window as? CaptureProtectedPanel)?.applyCaptureProtection()
        window?.makeFirstResponder(containerView.webView)
    }

    func windowDidMove(_ notification: Notification) {
        (window as? CaptureProtectedPanel)?.applyCaptureProtection()
    }

    func windowDidResize(_ notification: Notification) {
        (window as? CaptureProtectedPanel)?.applyCaptureProtection()
    }
}
