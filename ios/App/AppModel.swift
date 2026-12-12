import Foundation
import Combine
import CloudUpCore

/// Runs `UploadEngine` on the main queue: every event goes through a FIFO drain,
/// every effect becomes exactly one seam call, and the screen state is republished
/// after each event. A callback arriving inside an effect can therefore never
/// reorder the engine's state. There is no debugger on this machine, so every
/// event and its effects also go to the diagnostics record, with upload URLs
/// replaced by the placeholder `<url>`.
@MainActor
final class AppModel: ObservableObject, EventSink {
    @Published private(set) var screen: ScreenState
    @Published var sender: String {
        didSet {
            try? settings.saveSender(sender)
        }
    }

    private let directory: URL
    private let uploadsDir: URL
    private let endpoint: String
    private let transport: ForegroundTransport
    private let uploader: BackgroundUploading
    private let notifier: Notifying?
    private let clock: () -> Int64
    private let freeSpace: () -> Int64
    private let isAppActive: () -> Bool
    private let queueStore: QueueStore
    private let settings: SettingsStore
    private let engine: UploadEngine
    private let diag: DiagLog

    private var fifo: [Event] = []
    private var draining = false
    private var started = false
    private var timer: Timer?
    private var lastFlushAt: Int64 = 0
    private var lastProgressRefresh: TimeInterval = 0

    init(
        directory: URL,
        endpoint: String,
        transport: ForegroundTransport,
        uploader: BackgroundUploading,
        notifier: Notifying?,
        clock: @escaping () -> Int64,
        freeSpace: @escaping () -> Int64,
        isAppActive: @escaping () -> Bool
    ) {
        self.directory = directory
        self.uploadsDir = directory.appendingPathComponent("uploads")
        self.endpoint = endpoint
        self.transport = transport
        self.uploader = uploader
        self.notifier = notifier
        self.clock = clock
        self.freeSpace = freeSpace
        self.isAppActive = isAppActive

        let manager = FileManager.default
        try? manager.createDirectory(at: directory, withIntermediateDirectories: true)
        try? manager.createDirectory(at: self.uploadsDir, withIntermediateDirectories: true)

        let queueStore = QueueStore(directory: directory)
        let settings = SettingsStore(directory: directory)
        self.queueStore = queueStore
        self.settings = settings
        self.diag = DiagLog(file: directory.appendingPathComponent("diag.txt"))
        let engine = UploadEngine(items: queueStore.load())
        self.engine = engine
        self.sender = settings.loadSender()
        self.screen = ScreenModel.make(items: engine.items)

        prepareStorage()
    }

    deinit {
        timer?.invalidate()
    }

    // MARK: - EventSink

    func hasItem(id: String) -> Bool {
        engine.items.contains { $0.id == id }
    }

    var uploadsDirectory: URL {
        uploadsDir
    }

    var currentSender: String {
        SettingsStore.clean(sender)
    }

    // MARK: - Lifecycle

    func start() {
        guard !started else { return }
        started = true
        uploader.onProgress = { [weak self] tag, bytesSent in
            self?.send(.progress(tag: tag, bytesSent: bytesSent))
        }
        uploader.onFinished = { [weak self] tag, outcome in
            self?.send(.taskFinished(tag: tag, outcome: outcome))
        }
        send(.launched)
        uploader.liveTags { [weak self] liveTags in
            self?.send(.reconciled(liveTags: liveTags))
        }
        let timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            Task { @MainActor in
                self?.send(.tick)
            }
        }
        self.timer = timer
    }

    func appBecameActive() {
        uploader.liveTags { [weak self] liveTags in
            self?.send(.reconciled(liveTags: liveTags))
        }
    }

    var diagText: String {
        diag.text
    }

    func whenIdle(timeout: Double, _ done: @escaping () -> Void) {
        let deadline = Date().addingTimeInterval(timeout)
        var finished = false
        var poll: (() -> Void)?
        poll = { [weak self] in
            guard !finished else { return }
            if self?.engine.hasForegroundWork == false || Date() >= deadline {
                finished = true
                done()
                return
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                poll?()
            }
        }
        poll?()
    }

    // MARK: - Drain

    func send(_ event: Event) {
        fifo.append(event)
        if draining { return }
        draining = true
        var index = 0
        while index < fifo.count {
            let current = fifo[index]
            index += 1
            let effects = engine.handle(current, now: clock())
            if shouldLog(current, effects: effects) {
                diag.add(diagLine(current, effects: effects))
            }
            for effect in effects {
                run(effect)
            }
            refreshScreen(for: current)
        }
        fifo.removeAll()
        draining = false
        let now = clock()
        if now - lastFlushAt >= 5 {
            lastFlushAt = now
            diag.flush()
        }
    }

    private func shouldLog(_ event: Event, effects: [Effect]) -> Bool {
        if case .progress = event { return false }
        if case .tick = event, effects.isEmpty { return false }
        return true
    }

    private func diagLine(_ event: Event, effects: [Effect]) -> String {
        redact("\(clock()) \(String(describing: event)) -> \(String(describing: effects))")
    }

    private func redact(_ text: String) -> String {
        var result = ""
        var rest = Substring(text)
        while let found = rest.range(of: "https://") {
            result += String(rest[..<found.lowerBound])
            var tail = rest[found.lowerBound...]
            var end = tail.startIndex
            while end < tail.endIndex {
                let character = tail[end]
                if character == "\"" || character == "," || character == ")" || character == " " {
                    break
                }
                end = tail.index(after: end)
            }
            result += "<url>"
            tail = tail[end...]
            rest = tail
        }
        result += String(rest)
        return result
    }

    private func refreshScreen(for event: Event) {
        if case .progress = event {
            let now = Date().timeIntervalSinceReferenceDate
            guard now - lastProgressRefresh >= 0.25 else { return }
            lastProgressRefresh = now
        }
        screen = ScreenModel.make(items: engine.items)
    }

    // MARK: - Effects

    private func run(_ effect: Effect) {
        switch effect {
        case .persist:
            do {
                try queueStore.save(engine.items)
            } catch {
                diag.add("\(clock()) persist_error \(error)")
            }

        case let .callStart(id, fileName, mimeType, size, eventSender):
            let request = StartAPI.request(
                endpoint: endpoint,
                fileName: fileName,
                mimeType: mimeType,
                size: size,
                sender: eventSender
            )
            transport.send(request) { [weak self] result in
                self?.send(.startResult(id: id, result: StartAPI.parse(result)))
            }

        case let .beginPut(tag, url, file, offset, total, mime):
            guard let putURL = URL(string: url) else {
                send(.taskFinished(tag: tag, outcome: .fileMissing))
                return
            }
            let fileURL = uploadsDir.appendingPathComponent(file)
            guard FileManager.default.fileExists(atPath: fileURL.path) else {
                send(.taskFinished(tag: tag, outcome: .fileMissing))
                return
            }
            let headers = DriveWire.putHeaders(offset: offset, total: total, mime: mime)
            uploader.begin(tag: tag, url: putURL, file: fileURL, headers: headers)

        case let .queryStatus(id, url, total):
            let request = DriveWire.statusRequest(url: url, total: total)
            transport.send(request) { [weak self] result in
                self?.send(.statusResult(id: id, result: DriveWire.parseStatus(result)))
            }

        case let .makeTail(id, source, dest, from):
            let sourceURL = uploadsDir.appendingPathComponent(source)
            let destURL = uploadsDir.appendingPathComponent(dest)
            let available = freeSpace()
            DispatchQueue.global(qos: .utility).async { [weak self] in
                let result = FileOps.makeTail(
                    source: sourceURL,
                    dest: destURL,
                    from: from,
                    availableBytes: available,
                    reserve: Limits.diskReserveBytes,
                    chunk: Limits.tailCopyChunk
                )
                DispatchQueue.main.async {
                    self?.send(.tailResult(id: id, next: from, result: result))
                }
            }

        case let .cancelTask(tag):
            uploader.cancel(tag: tag)

        case let .deleteFiles(names):
            // Only plain file names inside the uploads folder; never a path.
            for name in names where !name.isEmpty && !name.contains("/") && !name.contains("..") {
                FileOps.remove(uploadsDir.appendingPathComponent(name))
            }

        case let .allFinished(done, failed):
            diag.flush()
            lastFlushAt = clock()
            if !isAppActive() {
                notifier?.notifyFinished(text: ScreenModel.finishedText(done: done, failed: failed))
            }
        }
    }

    // MARK: - Storage preparation

    private func prepareStorage() {
        var dir = directory
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        do {
            try dir.setResourceValues(values)
        } catch {
            diag.add("\(clock()) backup_exclusion_failed \(error)")
        }
        setProtection(directory)
        setProtection(uploadsDir)
    }

    private func setProtection(_ url: URL) {
        do {
            try FileManager.default.setAttributes(
                [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
                ofItemAtPath: url.path
            )
        } catch {
            diag.add("\(clock()) protection_failed \(url.lastPathComponent) \(error)")
        }
    }
}
