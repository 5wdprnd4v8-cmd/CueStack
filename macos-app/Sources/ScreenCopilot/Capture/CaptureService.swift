import AppKit
import Foundation

struct CaptureBundle: Codable {
    let captureMode: String
    let screenshot: ScreenshotPayload?
    let contentHash: String
}

@MainActor
final class CaptureService {
    var displayId: UInt32?
    var captureMode = "screenshot"
    weak var overlayWindow: NSWindow?
    weak var popoutWindow: NSWindow?

    func buildCapture(forAnalysis: Bool) async throws -> CaptureBundle {
        guard captureMode != "browser" else {
            throw CaptureError.browserModeActive
        }
        let hide = forAnalysis ? windowsToHide() : []
        let screenshot = try await ScreenshotCapture.capture(
            displayId: displayId,
            hideWindows: hide
        )
        return CaptureBundle(
            captureMode: "screenshot",
            screenshot: screenshot,
            contentHash: ScreenshotCapture.hash(screenshot)
        )
    }

    private func windowsToHide() -> [NSWindow] {
        [overlayWindow, popoutWindow].compactMap { $0 }
    }
}
