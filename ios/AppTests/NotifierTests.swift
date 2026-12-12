import XCTest
import UserNotifications
import CloudUpCore
@testable import CloudUp

class NotifierTests: XCTestCase {

    func testContent() {
        let c = Notifier.content(text: "x 3")
        XCTAssertEqual(c.title, Texts.appName)
        XCTAssertEqual(c.body, "x 3")
        XCTAssertNotNil(c.sound)
    }
}
