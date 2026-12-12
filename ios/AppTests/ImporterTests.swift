import XCTest
@testable import CloudUp

final class ImporterTests: XCTestCase {
    private var root: URL!
    private var uploads: URL!

    override func setUpWithError() throws {
        let base = FileManager.default.temporaryDirectory
            .appendingPathComponent("ImporterTests-\(UUID().uuidString)", isDirectory: true)
        root = base
        uploads = base.appendingPathComponent("uploads", isDirectory: true)
        try FileManager.default.createDirectory(at: uploads, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        if let root = root {
            try? FileManager.default.removeItem(at: root)
        }
    }

    func testMoveInMovesAndReturnsSize() throws {
        let temp = root.appendingPathComponent("picked.bin")
        try Data(count: 1234).write(to: temp)

        let size = try Importer.moveIn(temp: temp, id: "A", uploadsDir: uploads)

        XCTAssertEqual(size, 1234)
        let dest = uploads.appendingPathComponent("A.bin")
        XCTAssertTrue(FileManager.default.fileExists(atPath: dest.path))
        let attributes = try FileManager.default.attributesOfItem(atPath: dest.path)
        XCTAssertEqual((attributes[.size] as? NSNumber)?.int64Value, 1234)
        XCTAssertFalse(FileManager.default.fileExists(atPath: temp.path))
    }

    func testMimeForName() {
        XCTAssertEqual(Importer.mimeType(forName: "a.jpg"), "image/jpeg")
        XCTAssertEqual(Importer.mimeType(forName: "a.mp4"), "video/mp4")
        XCTAssertEqual(Importer.mimeType(forName: "a.zzzunknown"), "application/octet-stream")
        XCTAssertEqual(Importer.mimeType(forName: "noext"), "application/octet-stream")
        XCTAssertEqual(Importer.mimeType(forName: ".hidden"), "application/octet-stream")
    }

    func testCleanName() {
        XCTAssertEqual(Importer.cleanName(""), "file")
        XCTAssertEqual(Importer.cleanName("  "), "file")
        XCTAssertEqual(Importer.cleanName("dir/b.txt"), "b.txt")
        XCTAssertEqual(Importer.cleanName(String(repeating: "x", count: 250)).count, 200)
    }
}
