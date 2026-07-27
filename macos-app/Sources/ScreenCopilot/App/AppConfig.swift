import AppKit
import Foundation

enum AppConfig {
    static let appName = "Page Notes"
    static let bridgeURL = "http://127.0.0.1:3847"
    static let runtimeURL = "http://127.0.0.1:3848"
    static let debounceMs = 10_000
    static let pollIntervalMs = 10_000
    static let backgroundOpacity = 55
    static let hideFromScreenShare = true
    static let overlayWidth: CGFloat = 420
    static let overlayHeight: CGFloat = 820
    static let overlayMargin: CGFloat = 24
    static let minCaptureGapMs = 5_000
    static let overlayMinWidth: CGFloat = 320
    static let overlayMinHeight: CGFloat = 400
    static let overlayNudgeStep: CGFloat = 100

    static let hotkeys: [String: String] = [
        "toggle": "Meta+Backslash",
        "run": "Meta+Shift+O",
        "passthrough": "Meta+Shift+Backslash",
        "focus": "Meta+Shift+F",
        "moveLeft": "Meta+Shift+A",
        "moveRight": "Meta+Shift+D",
        "moveUp": "Meta+Shift+W",
        "moveDown": "Meta+Shift+S",
        "shrinkWidth": "Meta+ArrowLeft",
        "growWidth": "Meta+ArrowRight",
        "shrinkHeight": "Meta+ArrowUp",
        "growHeight": "Meta+ArrowDown",
        "snapLeft": "Meta+Shift+ArrowLeft",
        "snapRight": "Meta+Shift+ArrowRight",
        "snapUp": "Meta+Shift+ArrowUp",
        "snapDown": "Meta+Shift+ArrowDown",
        "codePrev": "Meta+Alt+ArrowLeft",
        "codeNext": "Meta+Alt+ArrowRight",
        "tabPrev": "Meta+Shift+<",
        "tabNext": "Meta+Shift+>",
    ]

    static let excludeNames = [appName, "Electron"]
    static let excludeBundles = ["com.github.Electron", "com.interviewcopilot.ScreenCopilot"]
}
