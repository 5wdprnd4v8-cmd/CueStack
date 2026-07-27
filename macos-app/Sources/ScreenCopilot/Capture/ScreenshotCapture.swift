import AppKit
import CoreGraphics
import CoreVideo
import CryptoKit
import Foundation
import ScreenCaptureKit

struct DisplayInfo: Codable {
    let id: UInt32
    let index: Int
    let label: String
    let primary: Bool
    let width: Int
    let height: Int
}

struct ScreenshotPayload: Codable {
    let data: String
    let mimeType: String
    let width: Int
    let height: Int
    let displayId: UInt32
    let displayLabel: String
    let byteLength: Int
}

@MainActor
enum ScreenshotCapture {
    static func listDisplays() -> [DisplayInfo] {
        NSScreen.screens.enumerated().map { index, screen in
            DisplayInfo(
                id: displayID(for: screen),
                index: index,
                label: screen.localizedName,
                primary: screen == NSScreen.main,
                width: Int(screen.frame.width),
                height: Int(screen.frame.height)
            )
        }
    }

    static func capture(displayId: UInt32?, hideWindows: [NSWindow] = []) async throws -> ScreenshotPayload {
        requestScreenCaptureAccessIfNeeded()

        let hiddenWindows = orderOutWindows(hideWindows)
        defer { restoreWindows(hiddenWindows) }

        let screen = resolveScreen(displayId: displayId)
        let displayID = displayID(for: screen)

        await Task.yield()
        try await Task.sleep(nanoseconds: 200_000_000)

        let image = try await captureDisplayImage(displayID: displayID, excludeWindows: hiddenWindows)

        let bitmap = NSBitmapImageRep(cgImage: image)
        guard let png = bitmap.representation(using: NSBitmapImageRep.FileType.png, properties: [:]) else {
            throw CaptureError.screenshotFailed("Failed to encode PNG")
        }

        if png.count < 1024 {
            throw CaptureError.screenshotFailed(
                "Screenshot was blank. Enable Screen Recording for Screen Copilot in System Settings → Privacy & Security → Screen Recording."
            )
        }

        let displayIndex = NSScreen.screens.firstIndex(of: screen) ?? 0
        return ScreenshotPayload(
            data: png.base64EncodedString(),
            mimeType: "image/png",
            width: image.width,
            height: image.height,
            displayId: displayID,
            displayLabel: screen.localizedName.isEmpty ? "Display \(displayIndex + 1)" : screen.localizedName,
            byteLength: png.count
        )
    }

    static func hash(_ payload: ScreenshotPayload) -> String {
        hashText(payload.data)
    }

    nonisolated static func hasScreenCaptureAccess() -> Bool {
        CGPreflightScreenCaptureAccess()
    }

    nonisolated static func requestScreenCaptureAccessIfNeeded() {
        guard !CGPreflightScreenCaptureAccess() else { return }
        _ = CGRequestScreenCaptureAccess()
    }

    private static func displayID(for screen: NSScreen) -> UInt32 {
        if let number = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber {
            return number.uint32Value
        }
        return UInt32(CGMainDisplayID())
    }

    private static func resolveScreen(displayId: UInt32?) -> NSScreen {
        let screens = NSScreen.screens
        if screens.isEmpty {
            return NSScreen.main ?? screens[0]
        }

        if let displayId {
            if let match = screens.first(where: { displayID(for: $0) == displayId }) {
                return match
            }
            // Support legacy saved values that store a 0-based screen index.
            if displayId < UInt32(screens.count) {
                return screens[Int(displayId)]
            }
        }

        return NSScreen.main ?? screens[0]
    }

    private static func orderOutWindows(_ windows: [NSWindow]) -> [NSWindow] {
        let visible = windows.filter(\.isVisible)
        for window in visible {
            window.orderOut(nil)
        }
        return visible
    }

    private static func restoreWindows(_ windows: [NSWindow]) {
        for window in windows {
            window.orderFrontRegardless()
            if let panel = window as? CaptureProtectedPanel {
                panel.applyCaptureProtection()
            }
        }
    }

    private static func captureDisplayImage(
        displayID: CGDirectDisplayID,
        excludeWindows: [NSWindow]
    ) async throws -> CGImage {
        if #available(macOS 14.0, *) {
            return try await captureWithScreenCaptureKit(
                displayID: displayID,
                excludeWindows: excludeWindows
            )
        }

        guard let image = await Task.detached(priority: .userInitiated, operation: {
            CGDisplayCreateImage(displayID)
        }).value else {
            throw CaptureError.screenshotFailed(
                "Could not capture display. Grant Screen Recording permission in System Settings."
            )
        }
        return image
    }

    @available(macOS 14.0, *)
    private static func captureWithScreenCaptureKit(
        displayID: CGDirectDisplayID,
        excludeWindows: [NSWindow]
    ) async throws -> CGImage {
        let shareable = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        guard let display = shareable.displays.first(where: { $0.displayID == displayID })
            ?? shareable.displays.first else {
            throw CaptureError.screenshotFailed("No display available for screenshot capture.")
        }

        let excludedWindowIDs = Set(excludeWindows.map { CGWindowID($0.windowNumber) })
        let excluded = shareable.windows.filter { excludedWindowIDs.contains($0.windowID) }
        let filter = SCContentFilter(display: display, excludingWindows: excluded)

        let config = SCStreamConfiguration()
        config.width = display.width
        config.height = display.height
        config.pixelFormat = kCVPixelFormatType_32BGRA
        config.showsCursor = true

        return try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
    }
}

enum CaptureError: LocalizedError {
    case screenshotFailed(String)
    case browserModeActive

    var errorDescription: String? {
        switch self {
        case .screenshotFailed(let message):
            return message
        case .browserModeActive:
            return "Screenshot capture is disabled while browser mode is active."
        }
    }
}

func hashText(_ text: String) -> String {
    let sample = String(text.prefix(4000)) + String(text.suffix(4000))
    let digest = SHA256.hash(data: Data(sample.utf8))
    return digest.map { String(format: "%02x", $0) }.joined().prefix(16).description
}
