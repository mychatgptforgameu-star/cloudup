import XCTest
@testable import CloudUpCore

final class WireTests: XCTestCase {

    func resp(_ status: Int, _ body: String = "", _ headers: [String: String] = [:]) -> TransportResult {
        .response(HTTPResponse(status: status, headers: headers, body: Data(body.utf8)))
    }

    func testStartRequestShape() throws {
        let request = StartAPI.request(endpoint: "https://e.example/exec", fileName: "a b.jpg", mimeType: "image/jpeg", size: 123, sender: "S")
        XCTAssertEqual(request.method, "POST")
        XCTAssertEqual(request.url, "https://e.example/exec")
        XCTAssertEqual(request.headers, ["Content-Type": "text/plain;charset=utf-8"])
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: request.body) as? [String: Any])
        XCTAssertEqual(Set(object.keys), Set(["action", "fileName", "mimeType", "size", "sender"]))
        XCTAssertEqual(object["action"] as? String, "start")
        XCTAssertEqual(object["fileName"] as? String, "a b.jpg")
        XCTAssertEqual(object["mimeType"] as? String, "image/jpeg")
        XCTAssertEqual((object["size"] as? NSNumber)?.int64Value, 123)
        XCTAssertEqual(object["sender"] as? String, "S")

        let big = StartAPI.request(endpoint: "https://e.example/exec", fileName: "a b.jpg", mimeType: "image/jpeg", size: 5_368_709_120, sender: "S")
        let text = String(decoding: big.body, as: UTF8.self)
        XCTAssertTrue(text.contains("5368709120"))
        XCTAssertFalse(text.contains("e+"))
        XCTAssertFalse(text.contains("5368709120.0"))
    }

    func testStartOk() {
        XCTAssertEqual(
            StartAPI.parse(resp(200, #"{"ok":true,"uploadUrl":"https://u.example/s1","folder":"x"}"#)),
            .ok(uploadUrl: "https://u.example/s1")
        )
    }

    func testStartHtmlIsTransientBadResponse() {
        XCTAssertEqual(StartAPI.parse(resp(200, "<html>nope</html>")), .transient(code: "bad_response"))
    }

    func testStartHttp500Transient() {
        XCTAssertEqual(StartAPI.parse(resp(500)), .transient(code: "http_500"))
    }

    func testStartHttp429Transient() {
        XCTAssertEqual(StartAPI.parse(resp(429)), .transient(code: "http_429"))
    }

    func testStartHttp404Permanent() {
        XCTAssertEqual(StartAPI.parse(resp(404)), .permanent(code: "http_404"))
    }

    func testStartBadSizePermanent() {
        XCTAssertEqual(StartAPI.parse(resp(200, #"{"ok":false,"error":"bad_size"}"#)), .permanent(code: "bad_size"))
    }

    func testStartServerTransient() {
        XCTAssertEqual(StartAPI.parse(resp(200, #"{"ok":false,"error":"server"}"#)), .transient(code: "server"))
    }

    func testStartOkWithoutUrlIsBadResponse() {
        XCTAssertEqual(StartAPI.parse(resp(200, #"{"ok":true}"#)), .transient(code: "bad_response"))
    }

    func testStartNetwork() {
        XCTAssertEqual(StartAPI.parse(.networkError), .network)
    }

    func testStartNonHttpsUrlIsBadResponse() {
        XCTAssertEqual(
            StartAPI.parse(resp(200, #"{"ok":true,"uploadUrl":"http://u.example/s1"}"#)),
            .transient(code: "bad_response")
        )
    }

    func testPutHeadersWhole() {
        XCTAssertEqual(
            DriveWire.putHeaders(offset: 0, total: 1024, mime: "image/jpeg"),
            ["Content-Type": "image/jpeg", "Content-Range": "bytes 0-1023/1024"]
        )
    }

    func testPutHeadersTail() {
        XCTAssertEqual(
            DriveWire.putHeaders(offset: 8388608, total: 25165824, mime: "video/mp4")["Content-Range"],
            "bytes 8388608-25165823/25165824"
        )
    }

    func testPutHeadersZero() {
        XCTAssertEqual(
            DriveWire.putHeaders(offset: 0, total: 0, mime: "text/plain")["Content-Range"],
            "bytes */0"
        )
    }

    func testStatusRequestShape() {
        let request = DriveWire.statusRequest(url: "https://u.example/s1", total: 1000)
        XCTAssertEqual(request.method, "PUT")
        XCTAssertEqual(request.url, "https://u.example/s1")
        XCTAssertEqual(request.headers, ["Content-Range": "bytes */1000"])
        XCTAssertTrue(request.body.isEmpty)
    }

    func testParseStatusComplete() {
        XCTAssertEqual(DriveWire.parseStatus(resp(200)), .complete)
        XCTAssertEqual(DriveWire.parseStatus(resp(201)), .complete)
    }

    func testParseStatusResumeWithRange() {
        XCTAssertEqual(
            DriveWire.parseStatus(resp(308, "", ["range": "bytes=0-8388607"])),
            .resume(next: 8388608)
        )
    }

    func testParseStatusResumeNoRange() {
        XCTAssertEqual(DriveWire.parseStatus(resp(308)), .resume(next: 0))
    }

    func testParseStatusGone() {
        XCTAssertEqual(DriveWire.parseStatus(resp(404)), .gone)
        XCTAssertEqual(DriveWire.parseStatus(resp(410)), .gone)
    }

    func testParseStatusTransient() {
        XCTAssertEqual(DriveWire.parseStatus(resp(500)), .transient(code: "http_500"))
        XCTAssertEqual(DriveWire.parseStatus(resp(403)), .transient(code: "http_403"))
    }

    func testParseStatusNetwork() {
        XCTAssertEqual(DriveWire.parseStatus(.networkError), .network)
    }

    func testParseRangeNextMalformed() {
        XCTAssertEqual(DriveWire.parseRangeNext(nil), 0)
        XCTAssertEqual(DriveWire.parseRangeNext(""), 0)
        XCTAssertEqual(DriveWire.parseRangeNext("   "), 0)
        XCTAssertEqual(DriveWire.parseRangeNext("bytes=abc"), 0)
        XCTAssertEqual(DriveWire.parseRangeNext("bytes=0-0"), 1)
        XCTAssertEqual(DriveWire.parseRangeNext("bytes=0-99 "), 100)
    }
}
