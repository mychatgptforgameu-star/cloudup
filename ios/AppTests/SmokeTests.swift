import XCTest
import CloudUpCore
@testable import CloudUp

class SmokeTests: XCTestCase {
    func testConfigValues() {
        XCTAssertTrue(AppConfig.uploadEndpoint.hasPrefix("https://"))
        XCTAssertTrue(AppConfig.uploadEndpoint.hasSuffix("/exec"))
        XCTAssertTrue(AppConfig.filesPageURL.hasPrefix("https://"))
        XCTAssertTrue(AppConfig.filesPageURL.hasSuffix("#files"))
        XCTAssertEqual(AppConfig.backgroundSessionIdentifier, "th.cloudup.app.bg")
        XCTAssertEqual(AppConfig.bundleIdentifier, "th.cloudup.app")
    }

    func testCoreLinked() {
        XCTAssertEqual(Limits.parallelUploads, 3)
        XCTAssertEqual(UploadTag.make(id: "A", attempt: 1), "A#1")
    }
}
