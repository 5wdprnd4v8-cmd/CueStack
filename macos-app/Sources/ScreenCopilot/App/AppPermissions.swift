import Foundation

enum AppPermissions {
    private static var didRequestScreenRecording = false
    private static var didShowScreenRecordingAlert = false

    static func hasScreenRecording() -> Bool {
        ScreenshotCapture.hasScreenCaptureAccess()
    }

    static func statusPayload() -> [String: Any] {
        [
            "type": "PERMISSIONS_STATUS",
            "hasScreenRecording": hasScreenRecording(),
        ]
    }

    @MainActor
    static func checkAtLaunch(captureMode: String, showAlert: (String, String) -> Void) {
        guard captureMode != "browser" else { return }
        guard !hasScreenRecording() else { return }

        requestScreenRecordingIfNeeded()
        guard !hasScreenRecording(), !didShowScreenRecordingAlert else { return }

        didShowScreenRecordingAlert = true
        showAlert(
            "Screen Recording permission",
            "Enable \(AppConfig.appName) in System Settings → Privacy & Security → Screen Recording. Without it, screenshots will be blank."
        )
    }

    static func requestScreenRecordingIfNeeded() {
        guard !hasScreenRecording() else { return }
        guard !didRequestScreenRecording else { return }
        didRequestScreenRecording = true
        ScreenshotCapture.requestScreenCaptureAccessIfNeeded()
    }
}
