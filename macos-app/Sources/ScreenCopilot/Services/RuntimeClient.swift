import Foundation

@MainActor
final class RuntimeClient {
    static let shared = RuntimeClient()
    private let baseURL = URL(string: AppConfig.runtimeURL)!
    private let encoder = JSONEncoder()
    private var eventTask: Task<Void, Never>?

    var onBroadcast: (([String: Any]) -> Void)?

    func startEventStream() {
        eventTask?.cancel()
        eventTask = Task {
            while !Task.isCancelled {
                do {
                    try await consumeEvents()
                } catch {
                    try? await Task.sleep(nanoseconds: 2_000_000_000)
                }
            }
        }
    }

    private func consumeEvents() async throws {
        var request = URLRequest(url: baseURL.appendingPathComponent("events"))
        request.timeoutInterval = .infinity
        let (bytes, response) = try await URLSession.shared.bytes(for: request)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
            throw URLError(.badServerResponse)
        }

        for try await line in bytes.lines {
            guard line.hasPrefix("data: ") else { continue }
            let jsonText = String(line.dropFirst(6))
            guard let data = jsonText.data(using: .utf8),
                  let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                continue
            }
            await MainActor.run {
                self.onBroadcast?(object)
            }
        }
    }

    func postCapture(_ capture: CaptureBundle) async throws {
        try await postJSON(path: "capture", object: ["capture": captureDictionary(capture)])
    }

    func postCaptureChange(
        capture: CaptureBundle,
        triggeredBy: String,
        isDelta: Bool
    ) async throws {
        try await postJSON(
            path: "capture-change",
            object: [
                "capture": captureDictionary(capture),
                "triggeredBy": triggeredBy,
                "isDelta": isDelta,
                "contentHash": capture.contentHash,
            ]
        )
    }

    func runtimeMessage(_ message: [String: Any]) async throws -> [String: Any] {
        let data = try JSONSerialization.data(withJSONObject: message)
        var request = URLRequest(url: baseURL.appendingPathComponent("runtime-message"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = data
        let (responseData, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse else {
            throw URLError(.badServerResponse)
        }
        guard let object = try JSONSerialization.jsonObject(with: responseData) as? [String: Any] else {
            throw URLError(.cannotParseResponse)
        }
        if http.statusCode >= 400 {
            throw NSError(
                domain: "RuntimeClient",
                code: http.statusCode,
                userInfo: [NSLocalizedDescriptionKey: object["error"] as? String ?? "Request failed"]
            )
        }
        return object
    }

    func listDisplays() -> [DisplayInfo] {
        ScreenshotCapture.listDisplays()
    }

    private func captureDictionary(_ capture: CaptureBundle) throws -> [String: Any] {
        let data = try encoder.encode(capture)
        guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw URLError(.cannotParseResponse)
        }
        return object
    }

    private func postJSON(path: String, object: [String: Any]) async throws {
        let data = try JSONSerialization.data(withJSONObject: object)
        var request = URLRequest(url: baseURL.appendingPathComponent(path))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = data
        let (_, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
            throw URLError(.badServerResponse)
        }
    }
}
