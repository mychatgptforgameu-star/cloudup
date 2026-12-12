import XCTest
@testable import CloudUpCore

final class ContractsTests: XCTestCase {

    private func item(
        id: String = "A-1",
        name: String = "a b.jpg",
        mime: String = "image/jpeg",
        size: Int64 = 5_368_709_120,
        sender: String = "S",
        sent: Int64 = 450
    ) -> UploadItem {
        UploadItem(
            id: id,
            name: name,
            mime: mime,
            size: size,
            sender: sender,
            state: .uploading,
            uploadUrl: "https://u.example/s1",
            offset: 400,
            attempt: 2,
            sent: sent,
            error: "put:http_503",
            tries: 1,
            restarts: 1,
            lastNext: 400,
            nextTryAt: 99,
            localFile: "A-1.bin",
            tailFile: "A-1.tail",
            createdAt: 50
        )
    }

    func testItemCodableRoundTrip() throws {
        let original = item()
        let data = try JSONEncoder().encode(original)
        let decoded = try JSONDecoder().decode(UploadItem.self, from: data)
        XCTAssertEqual(decoded, original)
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        XCTAssertEqual(object["state"] as? String, "uploading")
        XCTAssertEqual((object["size"] as? NSNumber)?.int64Value, 5_368_709_120)
    }

    func testPercent() {
        XCTAssertEqual(item(size: 0, sent: 0).percent, 0)
        XCTAssertEqual(item(size: 200, sent: 50).percent, 25)
        XCTAssertEqual(item(size: 200, sent: 300).percent, 100)
        XCTAssertEqual(item(size: 3, sent: 1).percent, 33)
        XCTAssertEqual(item(size: 200, sent: -5).percent, 0)
    }

    func testTagRoundTrip() {
        XCTAssertEqual(UploadTag.make(id: "AB-1", attempt: 3), "AB-1#3")
        let parsed = UploadTag.parse("AB-1#3")
        XCTAssertEqual(parsed?.id, "AB-1")
        XCTAssertEqual(parsed?.attempt, 3)
        let multi = UploadTag.parse("a#b#2")
        XCTAssertEqual(multi?.id, "a#b")
        XCTAssertEqual(multi?.attempt, 2)
        XCTAssertNil(UploadTag.parse("nohash"))
        XCTAssertNil(UploadTag.parse("x#y"))
        XCTAssertNil(UploadTag.parse("#5"))
    }

    func testLimits() {
        XCTAssertEqual(Limits.maxFileBytes, 5_368_709_120)
        XCTAssertEqual(Limits.maxPick, 100)
        XCTAssertEqual(Limits.parallelUploads, 3)
        XCTAssertEqual(Limits.parallelForeground, 3)
        XCTAssertEqual(Limits.startAttempts, 3)
        XCTAssertEqual(Limits.recoverTryLimit, 5)
        XCTAssertEqual(Limits.sessionRestartLimit, 3)
        XCTAssertEqual(Limits.networkRetrySeconds, 10)
        XCTAssertEqual(Limits.diskReserveBytes, 209_715_200)
        XCTAssertEqual(Limits.tailCopyChunk, 4_194_304)
        XCTAssertEqual(Limits.resourceTimeoutSeconds, 604_800)
        XCTAssertEqual(Limits.senderMaxLength, 40)
        XCTAssertEqual(Limits.nameMaxLength, 200)
        XCTAssertEqual(Limits.nonRetryableErrors.count, 5)
        XCTAssertTrue(Limits.nonRetryableErrors.contains("disk_full"))
    }

    func testItemStateRawValues() {
        let pairs: [(ItemState, String)] = [
            (.importing, "importing"),
            (.queued, "queued"),
            (.uploading, "uploading"),
            (.done, "done"),
            (.failed, "failed")
        ]
        for (value, expected) in pairs {
            XCTAssertEqual(value.rawValue, expected)
        }
    }
}
