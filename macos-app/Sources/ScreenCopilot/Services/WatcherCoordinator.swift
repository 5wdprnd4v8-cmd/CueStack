import Foundation

@MainActor
final class WatcherCoordinator {
    private let captureService: CaptureService
    private var pollTimer: Timer?
    private var debounceTimer: Timer?
    private var countdownTimer: Timer?
    private var lastObservedHash = ""
    private var lastCaptureAt: TimeInterval = 0
    private var captureInProgress = false
    private var pollIntervalMs = AppConfig.pollIntervalMs
    private var debounceMs = AppConfig.debounceMs
    private var paused = true
    private var lastErrorMessage: String?
    private var lastErrorAt: TimeInterval = 0

    init(captureService: CaptureService) {
        self.captureService = captureService
    }

    func updateIntervals(pollMs: Int, debounceMs: Int) {
        self.pollIntervalMs = pollMs
        self.debounceMs = debounceMs
        if !paused {
            restart()
        }
    }

    func setPaused(_ value: Bool) {
        paused = value
        if paused {
            stop()
        } else {
            restart()
        }
    }

    func resetObservedHash() {
        lastObservedHash = ""
    }

    func restart() {
        stop()
        guard !paused else { return }
        pollTimer = Timer.scheduledTimer(withTimeInterval: TimeInterval(pollIntervalMs) / 1000.0, repeats: true) { [weak self] _ in
            Task { @MainActor in await self?.poll() }
        }
    }

    func stop() {
        pollTimer?.invalidate()
        debounceTimer?.invalidate()
        countdownTimer?.invalidate()
        pollTimer = nil
        debounceTimer = nil
        countdownTimer = nil
    }

    private func poll() async {
        guard captureService.captureMode != "browser" else { return }
        guard !captureInProgress else { return }
        let now = Date().timeIntervalSince1970
        if now - lastCaptureAt < TimeInterval(AppConfig.minCaptureGapMs) / 1000.0 { return }

        captureInProgress = true
        lastCaptureAt = now
        defer { captureInProgress = false }

        do {
            let capture = try await captureService.buildCapture(forAnalysis: false)
            try await RuntimeClient.shared.postCapture(capture)
            guard capture.contentHash != lastObservedHash else { return }
            lastObservedHash = capture.contentHash
            scheduleSync(capture: capture)
        } catch {
            reportError("Screenshot poll failed", error)
        }
    }

    private func scheduleSync(capture: CaptureBundle) {
        debounceTimer?.invalidate()
        countdownTimer?.invalidate()

        let totalSeconds = max(1, debounceMs / 1000)
        var secondsLeft = totalSeconds
        countdownTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] timer in
            guard self != nil else {
                timer.invalidate()
                return
            }
            let remaining = secondsLeft
            Task { @MainActor in
                _ = try? await RuntimeClient.shared.runtimeMessage([
                    "type": "DEBOUNCE_TICK",
                    "active": true,
                    "secondsLeft": remaining,
                    "total": totalSeconds,
                ])
            }
            secondsLeft -= 1
            if secondsLeft < 0 {
                timer.invalidate()
                Task { @MainActor in
                    _ = try? await RuntimeClient.shared.runtimeMessage([
                        "type": "DEBOUNCE_TICK",
                        "active": false,
                        "secondsLeft": 0,
                        "total": totalSeconds,
                    ])
                }
            }
        }

        debounceTimer = Timer.scheduledTimer(withTimeInterval: TimeInterval(debounceMs) / 1000.0, repeats: false) { [weak self] _ in
            Task { @MainActor in await self?.sync(capture: capture) }
        }
    }

    private func sync(capture: CaptureBundle) async {
        guard captureService.captureMode != "browser" else { return }
        countdownTimer?.invalidate()
        do {
            let analysisCapture = try await captureService.buildCapture(forAnalysis: true)
            try await RuntimeClient.shared.postCaptureChange(
                capture: analysisCapture,
                triggeredBy: "auto",
                isDelta: false
            )
            lastObservedHash = analysisCapture.contentHash
        } catch {
            reportError("Analysis sync failed", error)
        }
    }

    private func reportError(_ context: String, _ error: Error) {
        let message = "\(context): \(error.localizedDescription)"
        let now = Date().timeIntervalSince1970
        if message == lastErrorMessage, now - lastErrorAt < 30 {
            return
        }
        lastErrorMessage = message
        lastErrorAt = now
        RuntimeClient.shared.onBroadcast?(["type": "ERROR", "message": message])
        if !paused {
            RuntimeClient.shared.onBroadcast?(["type": "STATUS", "status": "watching"])
        }
    }
}
