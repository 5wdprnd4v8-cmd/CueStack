import Foundation

final class RuntimeProcess {
    private var process: Process?
    private var stderrPipe: Pipe?
    private let serverDirectory: URL
    private let runtimePort: Int

    init() {
        runtimePort = Self.parseRuntimePort(from: AppConfig.runtimeURL)
        serverDirectory = Self.resolveServerDirectory()
    }

    func start() throws {
        guard process == nil else { return }
        terminateProcessesListeningOnRuntimePort()

        let runtimeScript = serverDirectory.appendingPathComponent("runtime-server.mjs")
        guard FileManager.default.fileExists(atPath: runtimeScript.path) else {
            throw NSError(
                domain: "RuntimeProcess",
                code: 1,
                userInfo: [
                    NSLocalizedDescriptionKey:
                        "Missing runtime server at \(runtimeScript.path). Rebuild the app in Xcode (⌘B).",
                ]
            )
        }

        let node = findNodeExecutable()
        guard FileManager.default.isExecutableFile(atPath: node) else {
            throw NSError(
                domain: "RuntimeProcess",
                code: 2,
                userInfo: [
                    NSLocalizedDescriptionKey:
                        "Node.js was not found. Install it with `brew install node` and restart \(AppConfig.appName).",
                ]
            )
        }

        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: node)
        proc.arguments = [runtimeScript.path]
        proc.currentDirectoryURL = serverDirectory
        var env = ProcessInfo.processInfo.environment
        env["HRC_RUNTIME_BUILD_ID"] = String(ProcessInfo.processInfo.processIdentifier)
        proc.environment = env
        proc.standardOutput = FileHandle.nullDevice

        let pipe = Pipe()
        proc.standardError = pipe
        stderrPipe = pipe
        pipe.fileHandleForReading.readabilityHandler = { handle in
            let data = handle.availableData
            guard !data.isEmpty, let text = String(data: data, encoding: .utf8) else { return }
            for line in text.split(whereSeparator: \.isNewline) {
                let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
                if !trimmed.isEmpty {
                    NSLog("Runtime server: %@", trimmed)
                }
            }
        }

        try proc.run()
        process = proc
    }

    func waitUntilReady(timeoutSeconds: TimeInterval = 30) async throws {
        let expectedBuildID = String(ProcessInfo.processInfo.processIdentifier)
        let deadline = Date().addingTimeInterval(timeoutSeconds)
        while Date() < deadline {
            if let process, !process.isRunning {
                throw NSError(
                    domain: "RuntimeProcess",
                    code: 3,
                    userInfo: [
                        NSLocalizedDescriptionKey:
                            "Runtime server exited before it was ready. Open Console.app and filter for “Runtime server” to see the error.",
                    ]
                )
            }
            if await healthCheck(expectedBuildID: expectedBuildID) {
                return
            }
            try await Task.sleep(nanoseconds: 250_000_000)
        }
        throw NSError(
            domain: "RuntimeProcess",
            code: 4,
            userInfo: [
                NSLocalizedDescriptionKey:
                    "Timed out waiting for the runtime server on \(AppConfig.runtimeURL). Quit any other Page Notes instances, then reopen the app.",
            ]
        )
    }

    func stop() {
        stderrPipe?.fileHandleForReading.readabilityHandler = nil
        process?.terminate()
        process = nil
        stderrPipe = nil
        terminateProcessesListeningOnRuntimePort()
    }

    private func healthCheck(expectedBuildID: String) async -> Bool {
        guard let url = URL(string: "\(AppConfig.runtimeURL)/health") else { return false }
        var request = URLRequest(url: url)
        request.timeoutInterval = 1
        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            guard (response as? HTTPURLResponse)?.statusCode == 200,
                  let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  object["ok"] as? Bool == true else {
                return false
            }
            let buildID = object["buildId"] as? String
            return buildID == expectedBuildID
        } catch {
            return false
        }
    }

    private func terminateProcessesListeningOnRuntimePort() {
        let task = Process()
        let pipe = Pipe()
        task.executableURL = URL(fileURLWithPath: "/usr/sbin/lsof")
        task.arguments = ["-ti", "tcp:\(runtimePort)"]
        task.standardOutput = pipe
        task.standardError = Pipe()
        try? task.run()
        task.waitUntilExit()

        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        guard let output = String(data: data, encoding: .utf8) else { return }
        let ownPID = ProcessInfo.processInfo.processIdentifier
        for line in output.split(whereSeparator: \.isNewline) {
            let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
            guard let pid = Int32(trimmed), pid != ownPID else { continue }
            kill(pid, SIGTERM)
        }
        usleep(200_000)
    }

    private static func resolveServerDirectory() -> URL {
        let bundleRoot = Bundle.main.bundleURL
            .appendingPathComponent("Contents/Resources/server", isDirectory: true)

        var devRoot = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 {
            devRoot.deleteLastPathComponent()
        }
        devRoot.appendPathComponent("server", isDirectory: true)

        if FileManager.default.fileExists(atPath: devRoot.appendingPathComponent("runtime-server.mjs").path) {
            NSLog("RuntimeProcess: using dev server at %@", devRoot.path)
            return devRoot
        }
        if FileManager.default.fileExists(atPath: bundleRoot.appendingPathComponent("runtime-server.mjs").path) {
            NSLog("RuntimeProcess: using bundled server at %@", bundleRoot.path)
            return bundleRoot
        }
        NSLog("RuntimeProcess: falling back to dev server path %@", devRoot.path)
        return devRoot
    }

    private static func parseRuntimePort(from urlString: String) -> Int {
        guard let url = URL(string: urlString), let port = url.port else { return 3848 }
        return port
    }

    private func findNodeExecutable() -> String {
        let candidates = [
            ProcessInfo.processInfo.environment["NODE_PATH"],
            "/opt/homebrew/bin/node",
            "/usr/local/bin/node",
            "/usr/bin/node",
        ].compactMap { $0 }

        for candidate in candidates where FileManager.default.isExecutableFile(atPath: candidate) {
            return candidate
        }

        let which = Process()
        let pipe = Pipe()
        which.executableURL = URL(fileURLWithPath: "/usr/bin/which")
        which.arguments = ["node"]
        which.standardOutput = pipe
        try? which.run()
        which.waitUntilExit()
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        if let path = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines),
           !path.isEmpty {
            return path
        }
        return "/usr/local/bin/node"
    }
}
