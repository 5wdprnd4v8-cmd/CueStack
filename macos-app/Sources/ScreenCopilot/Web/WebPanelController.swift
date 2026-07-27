import AppKit
import WebKit

@MainActor
final class WebPanelController: NSViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    weak var overlayController: OverlayController?
    weak var windowForDrag: NSWindow?
    var onRuntimeBroadcast: (([String: Any]) -> Void)?
    var onCaptureModeChanged: ((String) -> Void)?

    private(set) var webView: FocusableWebView!

    override func loadView() {
        let config = WKWebViewConfiguration()
        let controller = WKUserContentController()
        controller.add(self, name: "nativeBridge")
        controller.addUserScript(makeBridgeScript())
        config.userContentController = controller
        config.preferences.setValue(true, forKey: "developerExtrasEnabled")

        webView = FocusableWebView(frame: .zero, configuration: config)
        webView.setValue(false, forKey: "drawsBackground")
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.autoresizingMask = [.width, .height]
        view = webView
    }

    override func viewDidLoad() {
        super.viewDidLoad()
    }

    func loadPanelWhenReady() {
        loadPanel()
    }

    func setBackgroundOpacity(_ alpha: CGFloat) {
        let percent = Int(alpha * 100)
        webView.evaluateJavaScript("document.documentElement.style.setProperty('--panel-bg-alpha', '\(alpha)');")
        webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('set-opacity', { detail: \(percent) }));")
    }

    func broadcast(_ message: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: message),
              let json = String(data: data, encoding: .utf8) else { return }
        webView.evaluateJavaScript("window.__nativeBroadcast && window.__nativeBroadcast(\(json));")
    }

    func performManualRun() async -> [String: Any] {
        broadcast(["type": "STATUS", "status": "thinking"])

        do {
            let settings = try? await RuntimeClient.shared.runtimeMessage(["type": "GET_STATE"])
            let mode = (settings?["settings"] as? [String: Any])?["captureMode"] as? String ?? "screenshot"
            if mode == "browser" {
                return try await RuntimeClient.shared.runtimeMessage(["type": "MANUAL_RUN"])
            }
            let captureService = AppServices.captureService
            let capture = try await captureService.buildCapture(forAnalysis: true)
            logCaptureSummary(capture, context: "MANUAL_RUN")
            try await RuntimeClient.shared.postCapture(capture)
            return try await RuntimeClient.shared.runtimeMessage(["type": "MANUAL_RUN"])
        } catch {
            NSLog("WebPanel MANUAL_RUN failed: %@", error.localizedDescription)
            broadcast(["type": "ERROR", "message": error.localizedDescription])
            return ["ok": false, "error": error.localizedDescription]
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        bindWindowDragRegions()
        syncPassThroughState()
    }

    private func syncPassThroughState() {
        let enabled = overlayController?.isPassThrough ?? false
        broadcast(["type": "PASS_THROUGH_CHANGED", "passThrough": enabled])
    }

    @discardableResult
    func togglePassThrough() -> Bool {
        let enabled = !(overlayController?.isPassThrough ?? false)
        overlayController?.setPassThrough(enabled)
        broadcast(["type": "PASS_THROUGH_CHANGED", "passThrough": enabled])
        return enabled
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        NSLog("WebPanel load failed: \(error.localizedDescription)")
        loadFallbackHTML()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        NSLog("WebPanel provisional load failed: \(error.localizedDescription)")
        loadFallbackHTML()
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping () -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.runModal()
        completionHandler()
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (Bool) -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        completionHandler(alert.runModal() == .alertFirstButtonReturn)
    }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        guard message.name == "nativeBridge",
              let body = message.body as? [String: Any],
              let channel = body["channel"] as? String else { return }

        if channel == "windowDrag" {
            overlayController?.beginInteractiveDrag()
            return
        }

        if channel == "focusWindow" {
            NSApp.activate(ignoringOtherApps: true)
            windowForDrag?.makeKeyAndOrderFront(nil)
            return
        }

        Task { @MainActor in
            await handleBridgeMessage(channel: channel, body: body)
        }
    }

    private func handleBridgeMessage(channel: String, body: [String: Any]) async {
        switch channel {
        case "runtimeMessage":
            guard let payload = body["payload"] as? [String: Any] else { return }
            applyRuntimeSideEffects(payload)
            do {
                var result = try await RuntimeClient.shared.runtimeMessage(payload)
                if payload["type"] as? String == "GET_DISPLAYS" {
                    result["displays"] = RuntimeClient.shared.listDisplays().map(displayPayload)
                }
                if payload["type"] as? String == "SET_CAPTURE_MODE", result["ok"] as? Bool == true {
                    let mode = (result["captureMode"] as? String)
                        ?? (payload["captureMode"] as? String)
                        ?? "screenshot"
                    applyCaptureModeSideEffects(mode)
                }
                if payload["type"] as? String == "SET_INTERVIEW_MODE",
                   result["ok"] as? Bool == true,
                   let interviewMode = result["interviewMode"] as? String {
                    overlayController?.applyInterviewModeLayout(interviewMode)
                }
                reply(body: body, result: result)
            } catch {
                reply(body: body, result: ["ok": false, "error": error.localizedDescription])
            }
        case "panelAction":
            guard let action = body["payload"] as? [String: Any],
                  let type = action["type"] as? String else { return }
            await handlePanelAction(type: type, action: action, body: body)
        case "listDisplays":
            let displays = RuntimeClient.shared.listDisplays().map(displayPayload)
            reply(body: body, result: ["ok": true, "displays": displays])
        default:
            break
        }
    }

    private func displayPayload(_ display: DisplayInfo) -> [String: Any] {
        [
            "id": display.id,
            "index": display.index,
            "label": display.label,
            "primary": display.primary,
            "size": ["width": display.width, "height": display.height],
            "bounds": ["width": display.width, "height": display.height],
        ]
    }

    private func handlePanelAction(type: String, action: [String: Any], body: [String: Any]) async {
        switch type {
        case "TOGGLE_OVERLAY":
            overlayController?.toggleOverlay()
            reply(body: body, result: ["ok": true])
        case "TOGGLE_PASS_THROUGH":
            let enabled = togglePassThrough()
            reply(body: body, result: ["ok": true, "passThrough": enabled])
        case "SET_BACKGROUND_OPACITY":
            if let opacity = action["opacity"] as? Int {
                overlayController?.setOpacity(opacity)
                _ = try? await RuntimeClient.shared.runtimeMessage([
                    "type": "SET_BACKGROUND_OPACITY",
                    "opacity": opacity,
                ])
            }
            reply(body: body, result: ["ok": true])
        case "MANUAL_RUN", "MANUAL_REFRESH":
            let result = await performManualRun()
            reply(body: body, result: result)
        case "FOLLOW_UP":
            do {
                let result = try await RuntimeClient.shared.runtimeMessage([
                    "type": "FOLLOW_UP",
                    "payload": ["prompt": action["prompt"] ?? ""],
                ])
                reply(body: body, result: result)
            } catch let error {
                reply(body: body, result: ["ok": false, "error": error.localizedDescription])
            }
        default:
            let result = try? await RuntimeClient.shared.runtimeMessage(action)
            reply(body: body, result: result ?? ["ok": false])
        }
    }

    private func applyRuntimeSideEffects(_ payload: [String: Any]) {
        guard let type = payload["type"] as? String else { return }
        let captureService = AppServices.captureService
        switch type {
        case "SET_DISPLAY_ID":
            captureService.displayId = Self.parseDisplayId(payload["displayId"])
        default:
            break
        }
    }

    private func applyCaptureModeSideEffects(_ mode: String) {
        let normalized = mode == "browser" ? "browser" : "screenshot"
        AppServices.captureService.captureMode = normalized
        onCaptureModeChanged?(normalized)
    }

    private static func parseDisplayId(_ value: Any?) -> UInt32? {
        guard let value else { return nil }
        if value is NSNull { return nil }
        if let number = value as? NSNumber { return number.uint32Value }
        if let number = value as? UInt32 { return number }
        if let number = value as? Int, number >= 0 { return UInt32(number) }
        if let text = value as? String, let number = UInt32(text) { return number }
        return nil
    }

    private func logCaptureSummary(_ capture: CaptureBundle, context: String) {
        NSLog(
            "%@ capture: display=%@ bytes=%d",
            context,
            capture.screenshot?.displayLabel ?? "?",
            capture.screenshot?.byteLength ?? 0
        )
    }

    private func reply(body: [String: Any], result: [String: Any]) {
        guard let callbackId = body["callbackId"] as? String,
              let data = try? JSONSerialization.data(withJSONObject: result),
              let json = String(data: data, encoding: .utf8) else {
            NSLog("WebPanel: failed to serialize bridge reply")
            return
        }
        webView.evaluateJavaScript("window.__nativeReply('\(callbackId)', \(json));")
    }

    private func loadPanel() {
        guard let (indexURL, readAccessURL) = resolvePanelURLs() else {
            NSLog("WebPanel: could not find index.html in bundle or source tree")
            loadFallbackHTML()
            return
        }

        var components = URLComponents(url: indexURL, resolvingAgainstBaseURL: false)
        components?.queryItems = [
            URLQueryItem(name: "embedded", value: "1"),
            URLQueryItem(name: "opacity", value: String(AppConfig.backgroundOpacity)),
        ]
        let loadURL = components?.url ?? indexURL
        NSLog("WebPanel: loading \(loadURL.path)")
        webView.loadFileURL(loadURL, allowingReadAccessTo: readAccessURL)
    }

    private func resolvePanelURLs() -> (URL, URL)? {
        let candidates: [(URL, URL)] = [
            bundleWebUI(),
            sourceTreeWebUI(),
        ].compactMap { $0 }

        return candidates.first
    }

    private func bundleWebUI() -> (URL, URL)? {
        if let index = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "WebUI"),
           let base = Bundle.main.resourceURL?.appendingPathComponent("WebUI", isDirectory: true) {
            return (index, base)
        }
        if let index = Bundle.main.url(forResource: "index", withExtension: "html"),
           let base = Bundle.main.resourceURL {
            return (index, base)
        }
        return nil
    }

    private func sourceTreeWebUI() -> (URL, URL)? {
        let execURL = Bundle.main.bundleURL
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
        let devRoots = [
            execURL.appendingPathComponent("Resources/WebUI", isDirectory: true),
            URL(fileURLWithPath: #filePath)
                .deletingLastPathComponent()
                .deletingLastPathComponent()
                .deletingLastPathComponent()
                .deletingLastPathComponent()
                .appendingPathComponent("Resources/WebUI", isDirectory: true),
        ]
        for base in devRoots {
            let index = base.appendingPathComponent("index.html")
            if FileManager.default.fileExists(atPath: index.path) {
                return (index, base)
            }
        }
        return nil
    }

    private func bindWindowDragRegions() {
        webView.evaluateJavaScript(
            """
            (function() {
              function bindDrag(el) {
                if (!el || el.dataset.nativeDragBound) return;
                el.dataset.nativeDragBound = '1';
                el.addEventListener('mousedown', function(e) {
                  if (e.button !== 0) return;
                  e.preventDefault();
                  window.webkit.messageHandlers.nativeBridge.postMessage({ channel: 'windowDrag' });
                });
              }
              document.querySelectorAll('.drag-handle').forEach(bindDrag);
              var header = document.querySelector('.panel-header');
              if (header) {
                header.addEventListener('mousedown', function(e) {
                  if (e.button !== 0) return;
                  if (e.target.closest('button, input, select, textarea, a, .btn, .source-tab, .tab, label')) return;
                  e.preventDefault();
                  window.webkit.messageHandlers.nativeBridge.postMessage({ channel: 'windowDrag' });
                });
              }
              document.addEventListener('focusin', function(e) {
                if (e.target && e.target.matches && e.target.matches('input, textarea, select, [contenteditable="true"]')) {
                  window.webkit.messageHandlers.nativeBridge.postMessage({ channel: 'focusWindow' });
                }
              }, true);
            })();
            """
        )
    }

    private func loadFallbackHTML() {
        let html = """
        <!DOCTYPE html><html><head><meta charset="utf-8">
        <style>
          body { margin:0; font:14px -apple-system,sans-serif; background:rgba(18,18,31,0.92); color:#eee; padding:24px; }
          h1 { font-size:18px; margin:0 0 8px; }
          p { opacity:0.8; line-height:1.5; }
        </style></head><body>
          <h1>Page Notes</h1>
          <p>Panel UI failed to load. Rebuild the app in Xcode (⌘B) so WebUI files are copied into the bundle.</p>
          <p>Look for the ⬡ icon in the menu bar. Use ⌘\\ to toggle this overlay.</p>
        </body></html>
        """
        webView.loadHTMLString(html, baseURL: nil)
    }

    private func makeBridgeScript() -> WKUserScript {
        let source = """
        (function() {
          let callbackCounter = 0;
          const callbacks = {};

          window.__nativeReply = function(id, result) {
            const cb = callbacks[id];
            delete callbacks[id];
            if (cb) cb(result);
          };

          window.__nativeBroadcast = function(message) {
            if (window.__broadcastHandler) window.__broadcastHandler(message);
          };

          function invoke(channel, payload) {
            return new Promise((resolve) => {
              const callbackId = 'cb_' + (++callbackCounter);
              callbacks[callbackId] = resolve;
              window.webkit.messageHandlers.nativeBridge.postMessage({
                channel,
                payload,
                callbackId
              });
            });
          }

          window.electronAPI = {
            runtimeMessage: (message) => invoke('runtimeMessage', message),
            panelAction: (action) => invoke('panelAction', action),
            listDisplays: () => invoke('listDisplays', {}),
            onRuntimeBroadcast: (callback) => {
              window.__broadcastHandler = callback;
              return () => { window.__broadcastHandler = null; };
            },
            onSetOpacity: (callback) => {
              window.addEventListener('set-opacity', (event) => callback(event.detail));
              return () => window.removeEventListener('set-opacity', callback);
            }
          };

          window.chrome = {
            runtime: {
              sendMessage: (message, callback) => {
                invoke('runtimeMessage', message).then((result) => {
                  if (typeof callback === 'function') callback(result);
                });
                return true;
              },
              onMessage: {
                addListener: (callback) => { window.__broadcastHandler = callback; },
                removeListener: () => { window.__broadcastHandler = null; }
              }
            }
          };

          function bindWindowDrag() {
            function bindDrag(el) {
              if (!el || el.dataset.nativeDragBound) return;
              el.dataset.nativeDragBound = '1';
              el.addEventListener('mousedown', function(e) {
                if (e.button !== 0) return;
                e.preventDefault();
                window.webkit.messageHandlers.nativeBridge.postMessage({ channel: 'windowDrag' });
              });
            }
            document.querySelectorAll('.drag-handle').forEach(bindDrag);
            var header = document.querySelector('.panel-header');
            if (header) {
              header.addEventListener('mousedown', function(e) {
                if (e.button !== 0) return;
                if (e.target.closest('button, input, select, textarea, a, .btn, .source-tab, .tab, label')) return;
                e.preventDefault();
                window.webkit.messageHandlers.nativeBridge.postMessage({ channel: 'windowDrag' });
              });
            }
            document.addEventListener('focusin', function(e) {
              if (e.target && e.target.matches && e.target.matches('input, textarea, select, [contenteditable="true"]')) {
                window.webkit.messageHandlers.nativeBridge.postMessage({ channel: 'focusWindow' });
              }
            }, true);
          }
          if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', bindWindowDrag);
          } else {
            bindWindowDrag();
          }
        })();
        """
        return WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true)
    }
}
