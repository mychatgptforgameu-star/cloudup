import Foundation
import UniformTypeIdentifiers
import CloudUpCore

enum Importer {
    /// Moves a picked temporary file into the uploads folder and returns its size.
    static func moveIn(temp: URL, id: String, uploadsDir: URL) throws -> Int64 {
        let fileManager = FileManager.default
        let dest = uploadsDir.appendingPathComponent("\(id).bin")
        FileOps.remove(dest)
        do {
            try fileManager.moveItem(at: temp, to: dest)
        } catch {
            try fileManager.copyItem(at: temp, to: dest)
        }
        guard let size = FileOps.fileSize(dest) else {
            throw CocoaError(.fileReadUnknown)
        }
        return size
    }

    /// MIME type from the file name's extension; unknown or missing -> generic binary.
    static func mimeType(forName name: String) -> String {
        guard let dot = name.lastIndex(of: "."), dot != name.startIndex else {
            return "application/octet-stream"
        }
        let ext = String(name[name.index(after: dot)...])
        return UTType(filenameExtension: ext)?.preferredMIMEType ?? "application/octet-stream"
    }

    /// Last path component, trimmed; empty -> "file"; at most 200 Characters.
    static func cleanName(_ raw: String) -> String {
        let last = raw.components(separatedBy: "/").last ?? ""
        let trimmed = last.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return "file" }
        return String(trimmed.prefix(Limits.nameMaxLength))
    }
}

/// Moves picked items into the uploads folder one by one (at most 2 at a time) and
/// reports every item to the engine through the sink. All bookkeeping runs on the main queue.
final class ImportCoordinator {
    private static let maxParallel = 2

    private let sink: EventSink
    private let freeSpace: () -> Int64
    private var waiting: [Job] = []
    private var running = 0

    private struct Job {
        let id: String
        let provider: NSItemProvider?
        let url: URL?
    }

    init(sink: EventSink, freeSpace: @escaping () -> Int64) {
        self.sink = sink
        self.freeSpace = freeSpace
    }

    func importPhotos(_ providers: [NSItemProvider]) {
        guard !providers.isEmpty else { return }
        let picked = Array(providers.prefix(Limits.maxPick))
        DispatchQueue.main.async {
            let jobs = picked.map { provider -> Job in
                let id = UUID().uuidString
                let name = Importer.cleanName(provider.suggestedName ?? "")
                self.sink.send(.importBegan(id: id, name: name, sender: self.sink.currentSender))
                return Job(id: id, provider: provider, url: nil)
            }
            self.waiting.append(contentsOf: jobs)
            self.pump()
        }
    }

    func importFiles(_ urls: [URL]) {
        guard !urls.isEmpty else { return }
        let picked = Array(urls.prefix(Limits.maxPick))
        DispatchQueue.main.async {
            let jobs = picked.map { url -> Job in
                let id = UUID().uuidString
                let name = Importer.cleanName(url.lastPathComponent)
                self.sink.send(.importBegan(id: id, name: name, sender: self.sink.currentSender))
                return Job(id: id, provider: nil, url: url)
            }
            self.waiting.append(contentsOf: jobs)
            self.pump()
        }
    }

    private func pump() {
        while running < Self.maxParallel, !waiting.isEmpty {
            let job = waiting.removeFirst()
            running += 1
            begin(job)
        }
    }

    /// Design section 7 steps 2..4 for one item.
    private func begin(_ job: Job) {
        if freeSpace() < Limits.diskReserveBytes {
            finish(id: job.id, failure: "disk_full")
            return
        }
        if let provider = job.provider {
            let typeIdentifier = provider.registeredTypeIdentifiers.first ?? "public.data"
            _ = provider.loadFileRepresentation(forTypeIdentifier: typeIdentifier) { url, _ in
                guard let url = url else {
                    DispatchQueue.main.async { self.finish(id: job.id, failure: "import_failed") }
                    return
                }
                let size: Int64
                do {
                    size = try Importer.moveIn(temp: url, id: job.id, uploadsDir: self.sink.uploadsDirectory)
                } catch {
                    DispatchQueue.main.async { self.finish(id: job.id, failure: "import_failed") }
                    return
                }
                let name = Importer.cleanName(url.lastPathComponent)
                let mime = Importer.mimeType(forName: name)
                DispatchQueue.main.async {
                    self.finish(id: job.id, name: name, mime: mime, size: size)
                }
            }
            return
        }
        guard let url = job.url else {
            finish(id: job.id, failure: "import_failed")
            return
        }
        let size: Int64
        do {
            size = try Importer.moveIn(temp: url, id: job.id, uploadsDir: sink.uploadsDirectory)
        } catch {
            finish(id: job.id, failure: "import_failed")
            return
        }
        let name = Importer.cleanName(url.lastPathComponent)
        let mime = Importer.mimeType(forName: name)
        finish(id: job.id, name: name, mime: mime, size: size)
    }

    private func finish(id: String, failure: String) {
        sink.send(.importFailed(id: id, code: failure))
        completeOne()
    }

    private func finish(id: String, name: String, mime: String, size: Int64) {
        if sink.hasItem(id: id) {
            sink.send(.importFinished(id: id, name: name, mime: mime, size: size))
        } else {
            FileOps.remove(sink.uploadsDirectory.appendingPathComponent("\(id).bin"))
        }
        completeOne()
    }

    private func completeOne() {
        running -= 1
        pump()
    }
}
