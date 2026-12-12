import Foundation

/// Pure, synchronous event -> effects reducer for the upload queue.
/// Not thread-safe: the owner calls it from one queue (the main queue).
public final class UploadEngine {
    public private(set) var items: [UploadItem]

    private var inFlightStart: Set<String> = []
    private var inFlightStatus: Set<String> = []
    private var inFlightTail: Set<String> = []
    private var live: Set<String> = []
    private var reconciled = false

    public init(items: [UploadItem]) {
        self.items = items
    }

    public var hasForegroundWork: Bool {
        !inFlightStart.isEmpty || !inFlightStatus.isEmpty || !inFlightTail.isEmpty
    }

    public func handle(_ event: Event, now: Int64) -> [Effect] {
        if case .progress(let tagText, let bytesSent) = event {
            applyProgress(tag: tagText, bytesSent: bytesSent)
            return []
        }
        let before = items
        let activeBefore = activeCount(items)
        var effects: [Effect] = []
        transition(event, now: now, effects: &effects)
        pump(now: now, effects: &effects)
        var result: [Effect] = []
        if items != before {
            result.append(.persist)
        }
        result.append(contentsOf: effects)
        if activeBefore > 0 && activeCount(items) == 0 {
            let done = count(state: .done)
            let failed = count(state: .failed)
            if done + failed > 0 {
                result.append(.allFinished(done: done, failed: failed))
            }
        }
        return result
    }

    // MARK: - Transitions (T1..T14 of DESIGN.md section 5)

    private func transition(_ event: Event, now: Int64, effects: inout [Effect]) {
        switch event {
        case .launched:
            var names: [String] = []
            for index in items.indices where items[index].state == .importing {
                items[index].state = .failed
                items[index].error = "import_interrupted"
                names.append(items[index].localFile)
            }
            if !names.isEmpty {
                effects.append(.deleteFiles(names: names))
            }

        case .reconciled(let liveTags):
            reconciled = true
            live.removeAll()
            for tagText in liveTags {
                if let id = currentId(tag: tagText) {
                    live.insert(id)
                } else {
                    effects.append(.cancelTask(tag: tagText))
                }
            }

        case .importBegan(let id, let name, let sender):
            guard indexOf(id) == nil else { return }
            items.append(UploadItem(
                id: id,
                name: name,
                mime: "application/octet-stream",
                size: 0,
                sender: sender,
                state: .importing,
                uploadUrl: "",
                offset: 0,
                attempt: 0,
                sent: 0,
                error: "",
                tries: 0,
                restarts: 0,
                lastNext: -1,
                nextTryAt: 0,
                localFile: "\(id).bin",
                tailFile: "",
                createdAt: now
            ))

        case .importFinished(let id, let name, let mime, let size):
            guard let index = indexOf(id), items[index].state == .importing else { return }
            items[index].name = name
            items[index].mime = mime
            items[index].size = size
            if size > Limits.maxFileBytes {
                items[index].state = .failed
                items[index].error = "too_big"
                effects.append(.deleteFiles(names: [items[index].localFile]))
            } else {
                items[index].state = .queued
            }

        case .importFailed(let id, let code):
            guard let index = indexOf(id), items[index].state == .importing else { return }
            items[index].state = .failed
            items[index].error = code
            effects.append(.deleteFiles(names: [items[index].localFile]))

        case .startResult(let id, let result):
            guard let index = indexOf(id), items[index].state == .queued,
                  inFlightStart.contains(id) else { return }
            inFlightStart.remove(id)
            switch result {
            case .ok(let uploadUrl):
                items[index].state = .uploading
                items[index].uploadUrl = uploadUrl
                items[index].offset = 0
                items[index].sent = 0
                items[index].error = ""
                items[index].tries = 0
                items[index].lastNext = -1
                items[index].attempt += 1
                live.insert(id)
                effects.append(.beginPut(
                    tag: tag(for: items[index]),
                    url: uploadUrl,
                    file: items[index].localFile,
                    offset: 0,
                    total: items[index].size,
                    mime: items[index].mime
                ))
            case .transient(let code):
                items[index].tries += 1
                if items[index].tries >= Limits.startAttempts {
                    items[index].state = .failed
                    items[index].error = "start:\(code)"
                } else {
                    items[index].nextTryAt = now + backoff(tries: items[index].tries)
                }
            case .permanent(let code):
                items[index].state = .failed
                items[index].error = "start:\(code)"
            case .network:
                items[index].error = "no_network"
                items[index].nextTryAt = now + Limits.networkRetrySeconds
            }

        case .progress:
            // Handled before the switch.
            break

        case .taskFinished(let tagText, let outcome):
            guard let parsed = UploadTag.parse(tagText), let index = indexOf(parsed.id) else { return }
            if isSuccess(outcome) && items[index].state == .uploading {
                done(at: index, stale: !isCurrent(tagText), effects: &effects)
                return
            }
            if !isCurrent(tagText) { return }
            live.remove(parsed.id)
            switch outcome {
            case .fileMissing:
                items[index].state = .failed
                items[index].error = "file_missing"
            case .http(let status):
                items[index].nextTryAt = 0
                items[index].error = "put:http_\(status)"
            case .network:
                items[index].nextTryAt = 0
                items[index].error = "no_network"
            case .cancelled:
                items[index].nextTryAt = 0
                items[index].error = "put:cancelled"
            case .other:
                items[index].nextTryAt = 0
                items[index].error = "put:other"
            }

        case .statusResult(let id, let result):
            guard let index = indexOf(id), items[index].state == .uploading,
                  inFlightStatus.contains(id) else { return }
            inFlightStatus.remove(id)
            switch result {
            case .complete:
                done(at: index, stale: false, effects: &effects)
            case .resume(let rawNext):
                let n = max(0, rawNext)
                if n <= items[index].lastNext {
                    items[index].tries += 1
                } else {
                    items[index].tries = 0
                }
                items[index].lastNext = n
                if items[index].tries >= Limits.recoverTryLimit {
                    items[index].state = .failed
                    items[index].error = "stalled"
                } else if n == 0 {
                    if !items[index].tailFile.isEmpty {
                        effects.append(.deleteFiles(names: [items[index].tailFile]))
                        items[index].tailFile = ""
                    }
                    items[index].attempt += 1
                    items[index].offset = 0
                    items[index].sent = 0
                    items[index].error = ""
                    live.insert(id)
                    effects.append(.beginPut(
                        tag: tag(for: items[index]),
                        url: items[index].uploadUrl,
                        file: items[index].localFile,
                        offset: 0,
                        total: items[index].size,
                        mime: items[index].mime
                    ))
                } else if n >= items[index].size {
                    restart(at: index, code: "session_lost", effects: &effects)
                } else {
                    inFlightTail.insert(id)
                    items[index].sent = n
                    items[index].error = ""
                    effects.append(.makeTail(
                        id: id,
                        source: items[index].localFile,
                        dest: "\(id).tail",
                        from: n
                    ))
                }
            case .gone:
                restart(at: index, code: "session_lost", effects: &effects)
            case .transient(let code):
                items[index].tries += 1
                if items[index].tries >= Limits.recoverTryLimit {
                    items[index].state = .failed
                    items[index].error = "status:\(code)"
                } else {
                    items[index].nextTryAt = now + min(60, statusBackoff(tries: items[index].tries))
                }
            case .network:
                items[index].error = "no_network"
                items[index].nextTryAt = now + Limits.networkRetrySeconds
            }

        case .tailResult(let id, let next, let result):
            guard let index = indexOf(id), items[index].state == .uploading,
                  inFlightTail.contains(id) else { return }
            inFlightTail.remove(id)
            switch result {
            case .ok:
                items[index].tailFile = "\(id).tail"
                items[index].attempt += 1
                items[index].offset = next
                items[index].sent = next
                items[index].error = ""
                live.insert(id)
                effects.append(.beginPut(
                    tag: tag(for: items[index]),
                    url: items[index].uploadUrl,
                    file: items[index].tailFile,
                    offset: next,
                    total: items[index].size,
                    mime: items[index].mime
                ))
            case .noSpace:
                restart(at: index, code: "no_space", effects: &effects)
            case .ioError:
                restart(at: index, code: "tail_io", effects: &effects)
            }

        case .retryTapped(let id):
            guard let index = indexOf(id), items[index].state == .failed,
                  !Limits.nonRetryableErrors.contains(items[index].error) else { return }
            items[index].tries = 0
            items[index].restarts = 0
            items[index].lastNext = -1
            items[index].nextTryAt = 0
            items[index].error = ""
            if items[index].uploadUrl.isEmpty {
                items[index].state = .queued
            } else {
                items[index].state = .uploading
            }

        case .removeTapped(let id):
            guard let index = indexOf(id) else { return }
            if live.contains(id) {
                effects.append(.cancelTask(tag: tag(for: items[index])))
            }
            if items[index].state != .done {
                effects.append(.deleteFiles(names: files(of: items[index])))
            }
            live.remove(id)
            inFlightStart.remove(id)
            inFlightStatus.remove(id)
            inFlightTail.remove(id)
            items.remove(at: index)

        case .clearDoneTapped:
            items.removeAll { $0.state == .done }

        case .tick:
            break
        }
    }

    // MARK: - Effects helpers

    private func done(at index: Int, stale: Bool, effects: inout [Effect]) {
        var item = items[index]
        if stale && live.contains(item.id) {
            effects.append(.cancelTask(tag: tag(for: item)))
        }
        effects.append(.deleteFiles(names: files(of: item)))
        item.state = .done
        item.sent = item.size
        item.error = ""
        item.tailFile = ""
        items[index] = item
        live.remove(item.id)
        inFlightStatus.remove(item.id)
        inFlightTail.remove(item.id)
    }

    private func restart(at index: Int, code: String, effects: inout [Effect]) {
        items[index].restarts += 1
        if !items[index].tailFile.isEmpty {
            effects.append(.deleteFiles(names: [items[index].tailFile]))
            items[index].tailFile = ""
        }
        if items[index].restarts >= Limits.sessionRestartLimit {
            items[index].state = .failed
            items[index].error = code
        } else {
            items[index].state = .queued
            items[index].uploadUrl = ""
            items[index].offset = 0
            items[index].sent = 0
            items[index].tries = 0
            items[index].lastNext = -1
            items[index].nextTryAt = 0
            items[index].error = ""
        }
    }

    private func applyProgress(tag tagText: String, bytesSent: Int64) {
        guard let id = currentId(tag: tagText), let index = indexOf(id) else { return }
        let candidate = items[index].offset + max(0, bytesSent)
        items[index].sent = min(items[index].size, candidate)
    }

    // MARK: - Pump

    private func pump(now: Int64, effects: inout [Effect]) {
        let ordered = items.indices.sorted { lhs, rhs in
            if items[lhs].createdAt != items[rhs].createdAt {
                return items[lhs].createdAt < items[rhs].createdAt
            }
            return items[lhs].id < items[rhs].id
        }
        // Step 1: start calls.
        for index in ordered {
            if inFlightStart.count >= Limits.parallelForeground { break }
            let item = items[index]
            if item.state == .queued && !inFlightStart.contains(item.id) && item.nextTryAt <= now {
                inFlightStart.insert(item.id)
                effects.append(.callStart(
                    id: item.id,
                    fileName: item.name,
                    mimeType: item.mime,
                    size: item.size,
                    sender: item.sender
                ))
            }
        }
        // Step 2: status queries, only once reconciled.
        guard reconciled else { return }
        for index in ordered {
            if inFlightStatus.count + inFlightTail.count >= Limits.parallelForeground { break }
            let item = items[index]
            if item.state == .uploading && !live.contains(item.id)
                && !inFlightStatus.contains(item.id) && !inFlightTail.contains(item.id)
                && item.nextTryAt <= now {
                inFlightStatus.insert(item.id)
                effects.append(.queryStatus(id: item.id, url: item.uploadUrl, total: item.size))
            }
        }
    }

    // MARK: - Small lookups

    private func indexOf(_ id: String) -> Int? {
        for index in items.indices where items[index].id == id {
            return index
        }
        return nil
    }

    private func currentId(tag tagText: String) -> String? {
        guard let parsed = UploadTag.parse(tagText), let index = indexOf(parsed.id) else { return nil }
        guard items[index].state == .uploading, items[index].attempt == parsed.attempt else { return nil }
        return parsed.id
    }

    private func isCurrent(_ tagText: String) -> Bool {
        currentId(tag: tagText) != nil
    }

    private func tag(for item: UploadItem) -> String {
        UploadTag.make(id: item.id, attempt: item.attempt)
    }

    private func files(of item: UploadItem) -> [String] {
        if item.tailFile.isEmpty { return [item.localFile] }
        return [item.localFile, item.tailFile]
    }

    private func isSuccess(_ outcome: TaskOutcome) -> Bool {
        if case .http(let status) = outcome {
            return status == 200 || status == 201
        }
        return false
    }

    private func activeCount(_ list: [UploadItem]) -> Int {
        var total = 0
        for item in list {
            if item.state == .importing || item.state == .queued || item.state == .uploading {
                total += 1
            }
        }
        return total
    }

    private func count(state: ItemState) -> Int {
        var total = 0
        for item in items where item.state == state {
            total += 1
        }
        return total
    }

    private func backoff(tries: Int) -> Int64 {
        Int64(2) * (Int64(1) << (tries - 1))
    }

    private func statusBackoff(tries: Int) -> Int64 {
        Int64(5) * (Int64(1) << (tries - 1))
    }
}
