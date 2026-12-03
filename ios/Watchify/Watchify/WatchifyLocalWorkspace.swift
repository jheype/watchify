#if DEBUG
import Foundation

/// Only the exact, bundled main document may access this device-only workspace.
enum WatchifyLocalDocument {
    static let url = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "WatchifyLocal")

    static func matches(_ url: URL?, entry: URL? = Self.url) -> Bool {
        guard let url, let entry, url.isFileURL,
              let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.host?.isEmpty != false, parts.user == nil, parts.password == nil,
              parts.port == nil, parts.query == nil else { return false }
        return url.standardizedFileURL.path == entry.standardizedFileURL.path
    }
}

actor WatchifyLocalWorkspace {
    struct Record: Codable {
        let revision: UUID
        let payload: String
    }

    enum Failure: Error { case conflict, tooLarge, invalid }
    static let shared = WatchifyLocalWorkspace(directory: FileManager.default
        .urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("WatchifyLocal", isDirectory: true))
    private let directory: URL
    private var file: URL { directory.appendingPathComponent("collection.json") }

    init(directory: URL) { self.directory = directory }

    func collectorCredential() throws -> String {
        let file = directory.appendingPathComponent("collector-key")
        do { return try String(contentsOf: file, encoding: .utf8) }
        catch let error as CocoaError where error.code == .fileReadNoSuchFile {
            let key = "wk_local_" + (UUID().uuidString + UUID().uuidString).replacingOccurrences(of: "-", with: "").lowercased()
            try prepareDirectory()
            try Data(key.utf8).write(to: file, options: [.atomic, .completeFileProtection])
            return key
        }
    }

    private var macFile: URL { directory.appendingPathComponent("paired-mac") }

    func pairing() throws -> WatchifyMacPairing? {
        do { return WatchifyMacPairing(try String(contentsOf: macFile, encoding: .utf8)) }
        catch let error as CocoaError where error.code == .fileReadNoSuchFile { return nil }
    }

    func storePairing(_ code: String?) throws {
        if let code {
            guard WatchifyMacPairing(code) != nil else { throw Failure.invalid }
            try prepareDirectory()
            try Data(code.utf8).write(to: macFile, options: [.atomic, .completeFileProtection])
        } else {
            do { try FileManager.default.removeItem(at: macFile) }
            catch let error as CocoaError where error.code == .fileNoSuchFile { }
        }
    }

    func read() throws -> Record? {
        do {
            return try JSONDecoder().decode(Record.self, from: Data(contentsOf: file))
        } catch let error as CocoaError where error.code == .fileReadNoSuchFile {
            return nil
        }
    }

    private func prepareDirectory() throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true,
            attributes: [.protectionKey: FileProtectionType.complete])
        var excluded = URLResourceValues()
        excluded.isExcludedFromBackup = true
        var localDirectory = directory
        try localDirectory.setResourceValues(excluded)
    }

    func save(_ payload: String, replacing revision: UUID?) throws -> UUID {
        guard payload.utf8.count <= 32 * 1024 * 1024 else { throw Failure.tooLarge }
        guard try read()?.revision == revision else { throw Failure.conflict }
        guard let fields = try JSONSerialization.jsonObject(with: Data(payload.utf8)) as? [String: Any],
              fields["version"] as? Int == 1, fields["portfolio"] is [String: Any],
              fields["nickname"] is String, fields["currency"] is String else { throw Failure.invalid }
        try prepareDirectory()
        let next = Record(revision: UUID(), payload: payload)
        try JSONEncoder().encode(next).write(to: file, options: [.atomic, .completeFileProtection])
        return next.revision
    }
}
#endif
