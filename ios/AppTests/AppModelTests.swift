import XCTest
import Foundation
import CloudUpCore
@testable import CloudUp

final class FakeTransport: ForegroundTransport {
    var requests: [HTTPRequest] = []
    var pending: [(TransportResult) -> Void] = []
    var autoAnswer: ((HTTPRequest) -> TransportResult)?

    func send(_ request: HTTPRequest, completion: @escaping (TransportResult) -> Void) {
        requests.append(request)
        if let autoAnswer = autoAnswer {
            completion(autoAnswer(request))
        } else {
            pending.append(completion)
        }
    }

    func answer(_ index: Int, _ result: TransportResult) {
        pending[index](result)
    }
}

final class FakeUploader: BackgroundUploading {
    var onProgress: ((_ tag: String, _ bytesSent: Int64) -> Void)?
    var onFinished: ((_ tag: String, _ outcome: TaskOutcome) -> Void)?
    var begun: [(tag: String, url: URL, file: URL, headers: [String: String])] = []
    var cancelled: [String] = []
    var liveTagsValue: [String] = []
    var finishOnBegin: TaskOutcome?

    func begin(tag: String, url: URL, file: URL, headers: [String: String]) {
        begun.append((tag: tag, url: url, file: file, headers: headers))
        if let finishOnBegin = finishOnBegin {
            onFinished?(tag, finishOnBegin)
        }
    }

    func cancel(tag: String) {
        cancelled.append(tag)
    }

    func liveTags(completion: @escaping ([String]) -> Void) {
        completion(liveTagsValue)
    }
}

@MainActor
final class AppModelTests: XCTestCase {
    private var dirs: [URL] = []
    private var transport: FakeTransport!
    private var uploader: FakeUploader!

    override func setUp() {
        super.setUp()
        dirs = []
        transport = FakeTransport()
        uploader = FakeUploader()
    }

    override func tearDown() {
        for dir in dirs {
            try? FileManager.default.removeItem(at: dir)
        }
        super.tearDown()
    }

    private func tempDir() -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("AppModelTests-\(UUID().uuidString)")
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        dirs.append(url)
        return url
    }

    private func makeModel(dir: URL) -> AppModel {
        AppModel(
            directory: dir,
            endpoint: "https://e.example/exec",
            transport: transport,
            uploader: uploader,
            notifier: nil,
            clock: { 100 },
            freeSpace: { 10_000_000_000 },
            isAppActive: { true }
        )
    }

    private var okStartBody: Data {
        Data(#"{"ok":true,"uploadUrl":"https://u.example/s1"}"#.utf8)
    }

    func testEnqueueToDone() throws {
        let dir = tempDir()
        let model = makeModel(dir: dir)
        model.start()
        let uploads = dir.appendingPathComponent("uploads")
        try Data(repeating: 7, count: 1000).write(to: uploads.appendingPathComponent("A.bin"))

        model.send(.importBegan(id: "A", name: "a.jpg", sender: "S"))
        model.send(.importFinished(id: "A", name: "a.jpg", mime: "image/jpeg", size: 1000))

        XCTAssertEqual(transport.requests.count, 1)
        let request = try XCTUnwrap(transport.requests.first)
        XCTAssertEqual(request.method, "POST")
        XCTAssertEqual(request.url, "https://e.example/exec")

        transport.answer(0, .response(HTTPResponse(status: 200, headers: [:], body: okStartBody)))

        XCTAssertEqual(uploader.begun.count, 1)
        let begun = try XCTUnwrap(uploader.begun.first)
        XCTAssertEqual(begun.tag, "A#1")
        XCTAssertEqual(begun.file.lastPathComponent, "A.bin")
        XCTAssertEqual(begun.headers["Content-Range"], "bytes 0-999/1000")

        uploader.onFinished?("A#1", .http(status: 200))

        XCTAssertEqual(model.screen.rows.first?.status, Texts.done)
        XCTAssertFalse(FileManager.default.fileExists(atPath: uploads.appendingPathComponent("A.bin").path))
        let saved = QueueStore(directory: dir).load()
        XCTAssertEqual(saved.first?.state, .done)
    }

    func testRelaunchQueriesStatus() throws {
        let dir = tempDir()
        let item = UploadItem(
            id: "A",
            name: "a.jpg",
            mime: "image/jpeg",
            size: 1000,
            sender: "S",
            state: .uploading,
            uploadUrl: "https://u.example/s1",
            offset: 0,
            attempt: 1,
            sent: 0,
            error: "",
            tries: 0,
            restarts: 0,
            lastNext: -1,
            nextTryAt: 0,
            localFile: "A.bin",
            tailFile: "",
            createdAt: 50
        )
        try QueueStore(directory: dir).save([item])
        uploader.liveTagsValue = []

        let model = makeModel(dir: dir)
        model.start()

        let last = try XCTUnwrap(transport.requests.last)
        XCTAssertEqual(last.method, "PUT")
        XCTAssertEqual(last.headers["Content-Range"], "bytes */1000")
    }

    func testMissingFileFailsItem() throws {
        let dir = tempDir()
        let model = makeModel(dir: dir)
        model.start()

        model.send(.importBegan(id: "A", name: "a.jpg", sender: "S"))
        model.send(.importFinished(id: "A", name: "a.jpg", mime: "image/jpeg", size: 1000))
        transport.answer(0, .response(HTTPResponse(status: 200, headers: [:], body: okStartBody)))

        XCTAssertTrue(uploader.begun.isEmpty)
        let saved = QueueStore(directory: dir).load()
        XCTAssertEqual(saved.first?.state, .failed)
        XCTAssertEqual(saved.first?.error, "file_missing")
    }

    func testSynchronousCallbacksKeepOrder() throws {
        let dir = tempDir()
        transport.autoAnswer = { _ in
            .response(HTTPResponse(status: 200, headers: [:], body: Data(#"{"ok":true,"uploadUrl":"https://u.example/s1"}"#.utf8)))
        }
        uploader.finishOnBegin = .http(status: 200)

        let model = makeModel(dir: dir)
        model.start()
        let uploads = dir.appendingPathComponent("uploads")
        try Data(repeating: 3, count: 1000).write(to: uploads.appendingPathComponent("A.bin"))

        model.send(.importBegan(id: "A", name: "a.jpg", sender: "S"))
        model.send(.importFinished(id: "A", name: "a.jpg", mime: "image/jpeg", size: 1000))

        XCTAssertEqual(model.screen.rows.first?.status, Texts.done)
        XCTAssertEqual(model.screen.summary, Texts.summary(done: 1, total: 1))
    }

    func testSenderPersisted() throws {
        let dir = tempDir()
        let model = makeModel(dir: dir)

        model.sender = "  Som  "

        XCTAssertEqual(SettingsStore(directory: dir).loadSender(), "Som")
        XCTAssertEqual(model.currentSender, "Som")
    }
}
