import Foundation

public enum Limits: Equatable {
    public static let maxFileBytes: Int64 = 5_368_709_120
    public static let maxPick = 100
    public static let parallelUploads = 3
    public static let parallelForeground = 3
    public static let startAttempts = 3
    public static let recoverTryLimit = 5
    public static let sessionRestartLimit = 3
    public static let networkRetrySeconds: Int64 = 10
    public static let diskReserveBytes: Int64 = 209_715_200
    public static let tailCopyChunk = 4_194_304
    public static let resourceTimeoutSeconds = 604_800
    public static let senderMaxLength = 40
    public static let nameMaxLength = 200
    public static let nonRetryableErrors: Set<String> =
        ["import_interrupted", "import_failed", "disk_full", "too_big", "file_missing"]
}

public enum ItemState: String, Codable {
    case importing
    case queued
    case uploading
    case done
    case failed
}

public struct UploadItem: Codable, Equatable {
    public var id: String
    public var name: String
    public var mime: String
    public var size: Int64
    public var sender: String
    public var state: ItemState
    public var uploadUrl: String
    public var offset: Int64
    public var attempt: Int
    public var sent: Int64
    public var error: String
    public var tries: Int
    public var restarts: Int
    public var lastNext: Int64
    public var nextTryAt: Int64
    public var localFile: String
    public var tailFile: String
    public var createdAt: Int64

    public init(
        id: String,
        name: String,
        mime: String,
        size: Int64,
        sender: String,
        state: ItemState,
        uploadUrl: String,
        offset: Int64,
        attempt: Int,
        sent: Int64,
        error: String,
        tries: Int,
        restarts: Int,
        lastNext: Int64,
        nextTryAt: Int64,
        localFile: String,
        tailFile: String,
        createdAt: Int64
    ) {
        self.id = id
        self.name = name
        self.mime = mime
        self.size = size
        self.sender = sender
        self.state = state
        self.uploadUrl = uploadUrl
        self.offset = offset
        self.attempt = attempt
        self.sent = sent
        self.error = error
        self.tries = tries
        self.restarts = restarts
        self.lastNext = lastNext
        self.nextTryAt = nextTryAt
        self.localFile = localFile
        self.tailFile = tailFile
        self.createdAt = createdAt
    }

    public var percent: Int {
        guard size > 0 else { return 0 }
        let raw = sent * 100 / size
        return Int(min(max(raw, 0), 100))
    }
}

public enum UploadTag: Equatable {
    public static func make(id: String, attempt: Int) -> String {
        "\(id)#\(attempt)"
    }

    public static func parse(_ tag: String) -> (id: String, attempt: Int)? {
        guard let hash = tag.lastIndex(of: "#") else { return nil }
        let id = String(tag[tag.startIndex..<hash])
        let attemptText = String(tag[tag.index(after: hash)...])
        guard !id.isEmpty, let attempt = Int(attemptText) else { return nil }
        return (id: id, attempt: attempt)
    }
}

public struct HTTPRequest: Equatable {
    public var method: String
    public var url: String
    public var headers: [String: String]
    public var body: Data

    public init(method: String, url: String, headers: [String: String], body: Data) {
        self.method = method
        self.url = url
        self.headers = headers
        self.body = body
    }
}

public struct HTTPResponse: Equatable {
    public var status: Int
    public var headers: [String: String]
    public var body: Data

    public init(status: Int, headers: [String: String], body: Data) {
        self.status = status
        self.headers = headers
        self.body = body
    }
}

public enum TransportResult: Equatable {
    case response(HTTPResponse)
    case networkError
}

public enum StartResult: Equatable {
    case ok(uploadUrl: String)
    case transient(code: String)
    case permanent(code: String)
    case network
}

public enum StatusResult: Equatable {
    case complete
    case resume(next: Int64)
    case gone
    case transient(code: String)
    case network
}

public enum TaskOutcome: Equatable {
    case http(status: Int)
    case network
    case cancelled
    case fileMissing
    case other
}

public enum TailResult: Equatable {
    case ok
    case noSpace
    case ioError
}

public enum Event: Equatable {
    case launched
    case reconciled(liveTags: [String])
    case importBegan(id: String, name: String, sender: String)
    case importFinished(id: String, name: String, mime: String, size: Int64)
    case importFailed(id: String, code: String)
    case startResult(id: String, result: StartResult)
    case progress(tag: String, bytesSent: Int64)
    case taskFinished(tag: String, outcome: TaskOutcome)
    case statusResult(id: String, result: StatusResult)
    case tailResult(id: String, next: Int64, result: TailResult)
    case retryTapped(id: String)
    case removeTapped(id: String)
    case clearDoneTapped
    case tick
}

public enum Effect: Equatable {
    case persist
    case callStart(id: String, fileName: String, mimeType: String, size: Int64, sender: String)
    case beginPut(tag: String, url: String, file: String, offset: Int64, total: Int64, mime: String)
    case queryStatus(id: String, url: String, total: Int64)
    case makeTail(id: String, source: String, dest: String, from: Int64)
    case cancelTask(tag: String)
    case deleteFiles(names: [String])
    case allFinished(done: Int, failed: Int)
}
