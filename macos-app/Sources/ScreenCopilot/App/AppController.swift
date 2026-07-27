import AppKit

@MainActor
final class AppController: NSObject, NSApplicationDelegate {
    private let runtimeProcess = RuntimeProcess()
    private let captureService = AppServices.captureService
    private let hotkeys = HotkeyService()
    private var registeredHotkeys = AppConfig.hotkeys
    private var localKeyMonitor: Any?
    private var webPanel: WebPanelController!
    private var overlay: OverlayController!
    private var watcher: WatcherCoordinator!
    private var statusItem: NSStatusItem?

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory)

        setupMenuBar()
        setupOverlay()
        setupHotkeys()
        installLocalHotkeyMonitor()

        Task { @MainActor in
            await self.startRuntimeAndPanel()
            self.overlay.showOverlay()
            NSApp.activate(ignoringOtherApps: true)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
                self?.requestPermissionsIfNeeded()
            }
        }
    }

    private func startRuntimeAndPanel() async {
        do {
            try runtimeProcess.start()
            RuntimeClient.shared.startEventStream()
            try await runtimeProcess.waitUntilReady()
            webPanel.loadPanelWhenReady()
            await loadSavedSettings()
        } catch {
            showAlert("Runtime server failed to start", error.localizedDescription)
            webPanel.loadPanelWhenReady()
        }
    }

    private func loadSavedSettings() async {
        guard let response = try? await RuntimeClient.shared.runtimeMessage(["type": "GET_STATE"]),
              response["ok"] as? Bool == true,
              let settings = response["settings"] as? [String: Any] else {
            return
        }
        applySyncSettings(settings)
        if let hotkeys = settings["hotkeys"] as? [String: Any] {
            registerHotkeys(hotkeys)
        }
    }

    private func applySyncSettings(_ settings: [String: Any]) {
        if let mode = settings["captureMode"] as? String {
            captureService.captureMode = mode
        }
        captureService.displayId = Self.parseDisplayId(settings["displayId"])
    }

    private static func parseDisplayId(_ value: Any?) -> UInt32? {
        guard let value else { return nil }
        if let number = value as? NSNumber {
            return number.uint32Value
        }
        if let number = value as? UInt32 {
            return number
        }
        if let number = value as? Int, number >= 0 {
            return UInt32(number)
        }
        return nil
    }

    private static func normalizeHotkeyCombo(_ combo: String) -> String {
        let parts = combo.split(separator: "+").map { String($0).trimmingCharacters(in: .whitespaces) }
        var modifiers: [String] = []
        var key = ""
        for part in parts {
            switch part.lowercased() {
            case "meta", "command", "cmd":
                modifiers.append("Meta")
            case "shift":
                modifiers.append("Shift")
            case "alt", "option":
                modifiers.append("Alt")
            case "ctrl", "control":
                modifiers.append("Ctrl")
            default:
                key = part
            }
        }
        modifiers.sort()
        return modifiers.isEmpty ? key : "\(modifiers.joined(separator: "+"))+\(key)"
    }

    private func registerHotkeys(_ hotkeys: [String: Any]) {
        var merged = AppConfig.hotkeys
        for (key, value) in hotkeys {
            guard let combo = value as? String, !combo.isEmpty else { continue }
            merged[key] = combo
        }

        if let refresh = merged.removeValue(forKey: "refresh"), merged["run"] == nil {
            merged["run"] = refresh
        }

        let panelKeys = ["codePrev", "codeNext"]
        for panelKey in panelKeys {
            if let combo = hotkeys[panelKey] as? String, !combo.isEmpty {
                merged[panelKey] = combo
            }
        }

        let panelCombos = Set(
            panelKeys.compactMap { merged[$0] }.map { Self.normalizeHotkeyCombo($0) }
        )
        for layoutKey in ["shrinkWidth", "growWidth", "shrinkHeight", "growHeight"] {
            guard let combo = merged[layoutKey] else { continue }
            if panelCombos.contains(Self.normalizeHotkeyCombo(combo)) {
                merged.removeValue(forKey: layoutKey)
            }
        }

        registeredHotkeys = merged
        self.hotkeys.register(defaults: merged)
        installLocalHotkeyMonitor()
    }

    private func installLocalHotkeyMonitor() {
        if let localKeyMonitor {
            NSEvent.removeMonitor(localKeyMonitor)
            self.localKeyMonitor = nil
        }

        localKeyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self, NSApp.isActive, event.window === self.overlay.window else { return event }
            guard let action = self.hotkeys.action(for: event, in: self.registeredHotkeys) else {
                return event
            }
            Task { @MainActor in
                self.handlePanelHotkey(action)
            }
            return nil
        }
    }

    private func handlePanelHotkey(_ action: String) {
        switch action {
        case "run":
            Task { @MainActor in
                _ = await webPanel.performManualRun()
            }
        case "focus", "codePrev", "codeNext", "tabPrev", "tabNext":
            webPanel.broadcast(["type": "HOTKEY_ACTION", "action": action])
        default:
            break
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        watcher.stop()
        runtimeProcess.stop()
        if let localKeyMonitor {
            NSEvent.removeMonitor(localKeyMonitor)
        }
        hotkeys.unregisterAll()
    }

    private func setupMenuBar() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        statusItem?.button?.title = "⬡"
        let menu = NSMenu()
        menu.addItem(NSMenuItem(title: "Screen Copilot — overlay active", action: nil, keyEquivalent: ""))
        menu.addItem(.separator())
        menu.addItem(NSMenuItem(title: "Show / Hide Overlay (⌘\\)", action: #selector(toggleOverlay), keyEquivalent: ""))
        menu.addItem(NSMenuItem(title: "Pause / Resume", action: #selector(togglePause), keyEquivalent: ""))
        menu.addItem(.separator())
        menu.addItem(NSMenuItem(title: "Quit Screen Copilot", action: #selector(quit), keyEquivalent: "q"))
        statusItem?.menu = menu
    }

    private func setupOverlay() {
        webPanel = WebPanelController()
        overlay = OverlayController(webController: webPanel)
        webPanel.overlayController = overlay
        captureService.overlayWindow = overlay.window

        watcher = WatcherCoordinator(captureService: captureService)

        RuntimeClient.shared.onBroadcast = { [weak self] message in
            self?.webPanel.broadcast(message)
            if message["type"] as? String == "PAUSED_CHANGED" {
                self?.watcher.setPaused(message["paused"] as? Bool ?? true)
            }
            if message["type"] as? String == "SYNC_SETTINGS_CHANGED" {
                let poll = message["pollIntervalMs"] as? Int ?? AppConfig.pollIntervalMs
                let debounce = message["debounceMs"] as? Int ?? AppConfig.debounceMs
                self?.watcher.updateIntervals(pollMs: poll, debounceMs: debounce)
                if let settings = message as? [String: Any] {
                    self?.applySyncSettings(settings)
                }
                if let hotkeys = message["hotkeys"] as? [String: Any] {
                    self?.registerHotkeys(hotkeys)
                }
            }
            if message["type"] as? String == "SET_BACKGROUND_OPACITY",
               let opacity = message["backgroundOpacity"] as? Int {
                self?.overlay.setOpacity(opacity)
            }
        }
    }

    private func setupHotkeys() {
        hotkeys.onAction = { [weak self] action in
            Task { @MainActor in
                self?.handleHotkey(action)
            }
        }
        hotkeys.register()
    }

    private func handleHotkey(_ action: String) {
        switch action {
        case "toggle":
            overlay.toggleOverlay()
        case "pause":
            Task { @MainActor in
                let state = try? await RuntimeClient.shared.runtimeMessage(["type": "GET_STATE"])
                let paused = !(state?["paused"] as? Bool ?? true)
                _ = try? await RuntimeClient.shared.runtimeMessage(["type": "SET_PAUSED", "paused": paused])
            }
        case "run", "refresh":
            Task { @MainActor in
                _ = await webPanel.performManualRun()
            }
        case "passthrough":
            webPanel.togglePassThrough()
        case "moveLeft":
            overlay.nudgeWindow(dx: -AppConfig.overlayNudgeStep, dy: 0)
        case "moveRight":
            overlay.nudgeWindow(dx: AppConfig.overlayNudgeStep, dy: 0)
        case "moveUp":
            overlay.nudgeWindow(dx: 0, dy: AppConfig.overlayNudgeStep)
        case "moveDown":
            overlay.nudgeWindow(dx: 0, dy: -AppConfig.overlayNudgeStep)
        case "shrinkWidth":
            overlay.adjustWidth(delta: -AppConfig.overlayNudgeStep)
        case "growWidth":
            overlay.adjustWidth(delta: AppConfig.overlayNudgeStep)
        case "shrinkHeight":
            overlay.adjustHeight(delta: -AppConfig.overlayNudgeStep)
        case "growHeight":
            overlay.adjustHeight(delta: AppConfig.overlayNudgeStep)
        case "snapLeft":
            overlay.snapOverlay(.left)
        case "snapRight":
            overlay.snapOverlay(.right)
        case "snapUp":
            overlay.snapOverlay(.up)
        case "snapDown":
            overlay.snapOverlay(.down)
        case "focus", "codePrev", "codeNext", "tabPrev", "tabNext":
            handlePanelHotkey(action)
        default:
            break
        }
    }

    private func requestPermissionsIfNeeded() {
        ScreenshotCapture.requestScreenCaptureAccessIfNeeded()
        if !CGPreflightScreenCaptureAccess() {
            showAlert(
                "Screen Recording permission",
                "Enable Screen Copilot in System Settings → Privacy & Security → Screen Recording. Without it, screenshots will be blank."
            )
        }
    }

    private func showAlert(_ title: String, _ message: String) {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = message
        alert.runModal()
    }

    @objc private func toggleOverlay() {
        overlay.toggleOverlay()
    }

    @objc private func togglePause() {
        handleHotkey("pause")
    }

    @objc private func quit() {
        NSApp.terminate(nil)
    }
}
