import Foundation

public final class QueueStore {
    private let file: URL
    private let badFile: URL

    private struct Envelope: Codable {
        var version: Int
        var items: [UploadItem]
    }

    public init(directory: URL) {
        self.file = directory.appendingPathComponent("queue.json")
        self.badFile = directory.appendingPathComponent("queue.bad.json")
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    }

    public func load() -> [UploadItem] {
        guard FileManager.default.fileExists(atPath: file.path) else { return [] }
        guard let data = FileManager.default.contents(atPath: file.path) else {
            quarantine()
            return []
        }
        guard let envelope = try? JSONDecoder().decode(Envelope.self, from: data) else {
            quarantine()
            return []
        }
        return envelope.items
    }

    public func save(_ items: [UploadItem]) throws {
        let data = try JSONEncoder().encode(Envelope(version: 1, items: items))
        try data.write(to: file, options: .atomic)
    }

    private func quarantine() {
        try? FileManager.default.removeItem(at: badFile)
        try? FileManager.default.moveItem(at: file, to: badFile)
    }
}

public final class SettingsStore {
    private let file: URL

    private struct Settings: Codable {
        var sender: String
    }

    public init(directory: URL) {
        self.file = directory.appendingPathComponent("settings.json")
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    }

    public func loadSender() -> String {
        guard let data = FileManager.default.contents(atPath: file.path) else { return "" }
        guard let settings = try? JSONDecoder().decode(Settings.self, from: data) else { return "" }
        return settings.sender
    }

    public func saveSender(_ sender: String) throws {
        let data = try JSONEncoder().encode(Settings(sender: SettingsStore.clean(sender)))
        try data.write(to: file, options: .atomic)
    }

    public static func clean(_ sender: String) -> String {
        let trimmed = sender.trimmingCharacters(in: .whitespacesAndNewlines)
        return String(trimmed.prefix(Limits.senderMaxLength))
    }
}

public enum FileOps {
    public static func makeTail(source: URL, dest: URL, from: Int64, availableBytes: Int64, reserve: Int64, chunk: Int) -> TailResult {
        guard let size = fileSize(source) else { return .ioError }
        guard from >= 0, from <= size else { return .ioError }
        let need = size - from
        if availableBytes < need + reserve { return .noSpace }
        remove(dest)

        var reader: FileHandle?
        var writer: FileHandle?
        defer {
            try? reader?.close()
            try? writer?.close()
        }

        do {
            let readHandle = try FileHandle(forReadingFrom: source)
            reader = readHandle
            try readHandle.seek(toOffset: UInt64(from))
            guard FileManager.default.createFile(atPath: dest.path, contents: nil) else {
                remove(dest)
                return .ioError
            }
            let writeHandle = try FileHandle(forWritingTo: dest)
            writer = writeHandle

            var remaining = need
            while remaining > 0 {
                let wanted = Int(min(Int64(chunk), remaining))
                guard let piece = try readHandle.read(upToCount: wanted), !piece.isEmpty else {
                    remove(dest)
                    return .ioError
                }
                try writeHandle.write(contentsOf: piece)
                remaining -= Int64(piece.count)
            }
            try writeHandle.close()
            writer = nil
        } catch {
            remove(dest)
            return .ioError
        }

        if fileSize(dest) != need {
            remove(dest)
            return .ioError
        }
        return .ok
    }

    public static func fileSize(_ url: URL) -> Int64? {
        guard let attributes = try? FileManager.default.attributesOfItem(atPath: url.path) else { return nil }
        guard let size = attributes[.size] as? NSNumber else { return nil }
        return size.int64Value
    }

    public static func remove(_ url: URL) {
        try? FileManager.default.removeItem(at: url)
    }
}
