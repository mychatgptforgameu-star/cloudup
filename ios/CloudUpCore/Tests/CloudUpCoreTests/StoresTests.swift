import XCTest
@testable import CloudUpCore

final class StoresTests: XCTestCase {

    private var dir: URL!

    override func setUpWithError() throws {
        try super.setUpWithError()
        dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: dir)
        dir = nil
        try super.tearDownWithError()
    }

    private var queuePath: URL {
        dir.appendingPathComponent("queue.json")
    }

    private func item(_ number: Int) -> UploadItem {
        UploadItem(
            id: "id-\(number)",
            name: "name \(number).bin",
            mime: number == 1 ? "image/jpeg" : "video/mp4",
            size: Int64(number) * 1000,
            sender: "sender-\(number)",
            state: number == 1 ? .queued : .uploading,
            uploadUrl: "https://u.example/\(number)",
            offset: Int64(number),
            attempt: number,
            sent: Int64(number) * 10,
            error: number == 2 ? "put:http_503" : "",
            tries: number,
            restarts: number * 2,
            lastNext: Int64(number * 3),
            nextTryAt: Int64(number * 4),
            localFile: "id-\(number).bin",
            tailFile: "id-\(number).tail",
            createdAt: Int64(number * 5)
        )
    }

    private func write(_ url: URL, bytes: Int) throws {
        var data = Data(count: bytes)
        data.withUnsafeMutableBytes { buffer in
            guard let base = buffer.baseAddress?.assumingMemoryBound(to: UInt8.self) else { return }
            for index in 0..<bytes {
                base[index] = UInt8(index % 251)
            }
        }
        try data.write(to: url)
    }

    func testLoadMissingReturnsEmpty() {
        let store = QueueStore(directory: dir)
        XCTAssertEqual(store.load(), [])
    }

    func testSaveLoadRoundTrip() throws {
        let store = QueueStore(directory: dir)
        let items = [item(1), item(2)]
        try store.save(items)
        XCTAssertEqual(store.load(), items)
    }

    func testCorruptFileQuarantined() throws {
        let store = QueueStore(directory: dir)
        try Data("not json".utf8).write(to: queuePath)
        XCTAssertEqual(store.load(), [])
        XCTAssertTrue(FileManager.default.fileExists(atPath: dir.appendingPathComponent("queue.bad.json").path))
        XCTAssertFalse(FileManager.default.fileExists(atPath: queuePath.path))
    }

    func testSaveWritesVersion1() throws {
        let store = QueueStore(directory: dir)
        try store.save([item(1), item(2)])
        let data = try Data(contentsOf: queuePath)
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        XCTAssertEqual((object["version"] as? NSNumber)?.intValue, 1)
        let list = try XCTUnwrap(object["items"] as? [Any])
        XCTAssertEqual(list.count, 2)
    }

    func testSenderRoundTripAndClean() throws {
        let store = SettingsStore(directory: dir)
        try store.saveSender("  Som  ")
        XCTAssertEqual(store.loadSender(), "Som")
        XCTAssertEqual(SettingsStore.clean(String(repeating: "x", count: 50)).count, 40)
        XCTAssertEqual(SettingsStore.clean("\n a b \n"), "a b")
    }

    func testSenderMissingIsEmpty() {
        let store = SettingsStore(directory: dir)
        XCTAssertEqual(store.loadSender(), "")
    }

    func testMakeTailOk() throws {
        let source = dir.appendingPathComponent("source.bin")
        let dest = dir.appendingPathComponent("dest.tail")
        try write(source, bytes: 1_000_003)
        let result = FileOps.makeTail(source: source, dest: dest, from: 3, availableBytes: 10_000_000_000, reserve: 209_715_200, chunk: 65536)
        XCTAssertEqual(result, .ok)
        let original = try Data(contentsOf: source)
        XCTAssertEqual(try Data(contentsOf: dest), original.subdata(in: 3..<original.count))
        XCTAssertEqual(FileOps.fileSize(dest), 1_000_000)
    }

    func testMakeTailNoSpace() throws {
        let source = dir.appendingPathComponent("source.bin")
        let dest = dir.appendingPathComponent("dest.tail")
        try write(source, bytes: 1000)
        let result = FileOps.makeTail(source: source, dest: dest, from: 400, availableBytes: 699, reserve: 100, chunk: 65536)
        XCTAssertEqual(result, .noSpace)
        XCTAssertFalse(FileManager.default.fileExists(atPath: dest.path))
    }

    func testMakeTailExactSpaceOk() throws {
        let source = dir.appendingPathComponent("source.bin")
        let dest = dir.appendingPathComponent("dest.tail")
        try write(source, bytes: 1000)
        let result = FileOps.makeTail(source: source, dest: dest, from: 400, availableBytes: 700, reserve: 100, chunk: 65536)
        XCTAssertEqual(result, .ok)
        XCTAssertEqual(FileOps.fileSize(dest), 600)
    }

    func testMakeTailFromBeyondEndIsIoError() throws {
        let source = dir.appendingPathComponent("source.bin")
        let dest = dir.appendingPathComponent("dest.tail")
        try write(source, bytes: 1000)
        XCTAssertEqual(FileOps.makeTail(source: source, dest: dest, from: 1001, availableBytes: 10_000_000, reserve: 100, chunk: 65536), .ioError)
        XCTAssertEqual(FileOps.makeTail(source: source, dest: dest, from: -1, availableBytes: 10_000_000, reserve: 100, chunk: 65536), .ioError)
    }

    func testMakeTailMissingSourceIsIoError() {
        let source = dir.appendingPathComponent("missing.bin")
        let dest = dir.appendingPathComponent("dest.tail")
        XCTAssertEqual(FileOps.makeTail(source: source, dest: dest, from: 0, availableBytes: 10_000_000, reserve: 100, chunk: 65536), .ioError)
        XCTAssertFalse(FileManager.default.fileExists(atPath: dest.path))
    }

    func testMakeTailReplacesExistingDest() throws {
        let source = dir.appendingPathComponent("source.bin")
        let dest = dir.appendingPathComponent("dest.tail")
        try write(source, bytes: 1000)
        try write(dest, bytes: 5000)
        let result = FileOps.makeTail(source: source, dest: dest, from: 400, availableBytes: 10_000_000, reserve: 100, chunk: 65536)
        XCTAssertEqual(result, .ok)
        XCTAssertEqual(FileOps.fileSize(dest), 600)
    }

    func testMakeTailFromEqualsSizeGivesEmptyFile() throws {
        let source = dir.appendingPathComponent("source.bin")
        let dest = dir.appendingPathComponent("dest.tail")
        try write(source, bytes: 1000)
        let result = FileOps.makeTail(source: source, dest: dest, from: 1000, availableBytes: 10_000_000, reserve: 100, chunk: 65536)
        XCTAssertEqual(result, .ok)
        XCTAssertTrue(FileManager.default.fileExists(atPath: dest.path))
        XCTAssertEqual(FileOps.fileSize(dest), 0)
    }

    func testRemoveAndFileSize() throws {
        let missing = dir.appendingPathComponent("missing.bin")
        XCTAssertNil(FileOps.fileSize(missing))
        FileOps.remove(missing)
        let existing = dir.appendingPathComponent("existing.bin")
        try write(existing, bytes: 1000)
        XCTAssertEqual(FileOps.fileSize(existing), 1000)
        FileOps.remove(existing)
        XCTAssertNil(FileOps.fileSize(existing))
    }
}
