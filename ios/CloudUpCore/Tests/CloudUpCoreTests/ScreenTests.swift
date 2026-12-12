import XCTest
@testable import CloudUpCore

final class ScreenTests: XCTestCase {

    private func item(
        id: String = "A-1",
        name: String = "a b.jpg",
        size: Int64 = 1000,
        sent: Int64 = 0,
        state: ItemState = .queued,
        error: String = ""
    ) -> UploadItem {
        UploadItem(
            id: id,
            name: name,
            mime: "image/jpeg",
            size: size,
            sender: "",
            state: state,
            uploadUrl: "",
            offset: 0,
            attempt: 0,
            sent: sent,
            error: error,
            tries: 0,
            restarts: 0,
            lastNext: -1,
            nextTryAt: 0,
            localFile: id + ".bin",
            tailFile: "",
            createdAt: 0
        )
    }

    func testStatusTexts() {
        let state = ScreenModel.make(items: [
            item(id: "1", state: .importing),
            item(id: "2", state: .queued),
            item(id: "3", state: .uploading, sent: 250),
            item(id: "4", state: .done)
        ])
        XCTAssertEqual(state.rows[0].status, Texts.importing)
        XCTAssertEqual(state.rows[1].status, Texts.queued)
        XCTAssertEqual(state.rows[2].status, Texts.uploading(percent: 25))
        XCTAssertEqual(state.rows[3].status, Texts.done)
        for row in state.rows {
            XCTAssertEqual(row.detail, "")
        }
    }

    func testNoNetworkText() {
        let state = ScreenModel.make(items: [
            item(id: "1", state: .queued, error: "no_network"),
            item(id: "2", state: .uploading, error: "no_network")
        ])
        XCTAssertEqual(state.rows[0].status, Texts.noNetwork)
        XCTAssertEqual(state.rows[1].status, Texts.noNetwork)
        XCTAssertTrue(state.rows[1].showProgress)
    }

    func testErrorMessages() {
        XCTAssertEqual(ScreenModel.errorMessage("no_network"), Texts.noNetwork)
        XCTAssertEqual(ScreenModel.errorMessage("start:bad_size"), Texts.errStart(code: "start:bad_size"))
        XCTAssertEqual(ScreenModel.errorMessage("disk_full"), Texts.errDiskFull)
        XCTAssertEqual(ScreenModel.errorMessage("no_space"), Texts.errDiskFull)
        XCTAssertEqual(ScreenModel.errorMessage("too_big"), Texts.errTooBig)
        XCTAssertEqual(ScreenModel.errorMessage("import_failed"), Texts.errImport)
        XCTAssertEqual(ScreenModel.errorMessage("import_interrupted"), Texts.errImport)
        XCTAssertEqual(ScreenModel.errorMessage("file_missing"), Texts.errImport)
        XCTAssertEqual(ScreenModel.errorMessage("stalled"), Texts.errOther(code: "stalled"))
        XCTAssertEqual(ScreenModel.errorMessage("status:http_500"), Texts.errOther(code: "status:http_500"))
    }

    func testFailedRows() {
        let state = ScreenModel.make(items: [
            item(id: "1", state: .failed, error: "stalled"),
            item(id: "2", state: .failed, error: "disk_full")
        ])
        XCTAssertEqual(state.rows[0].status, Texts.failedRetry)
        XCTAssertTrue(state.rows[0].canRetry)
        XCTAssertEqual(state.rows[0].detail, Texts.errOther(code: "stalled"))
        XCTAssertEqual(state.rows[1].status, Texts.failedNoRetry)
        XCTAssertFalse(state.rows[1].canRetry)
        XCTAssertEqual(state.rows[1].detail, Texts.errDiskFull)
    }

    func testSummaryAndClear() {
        let empty = ScreenModel.make(items: [])
        XCTAssertEqual(empty.summary, "")
        XCTAssertFalse(empty.canClearDone)

        let some = ScreenModel.make(items: [
            item(id: "1", state: .done),
            item(id: "2", state: .queued),
            item(id: "3", state: .queued)
        ])
        XCTAssertEqual(some.summary, Texts.summary(done: 1, total: 3))
        XCTAssertTrue(some.canClearDone)

        let none = ScreenModel.make(items: [
            item(id: "1", state: .queued),
            item(id: "2", state: .queued)
        ])
        XCTAssertEqual(none.summary, Texts.summary(done: 0, total: 2))
        XCTAssertFalse(none.canClearDone)
    }

    func testBannerPreparing() {
        let state = ScreenModel.make(items: [
            item(id: "1", state: .importing),
            item(id: "2", state: .queued),
            item(id: "3", state: .queued),
            item(id: "4", state: .uploading)
        ])
        XCTAssertEqual(state.banner, Texts.bannerPreparing(n: 3))
        XCTAssertEqual(state.hint, Texts.hintNoSwipe)
    }

    func testBannerSafe() {
        let state = ScreenModel.make(items: [
            item(id: "1", state: .uploading),
            item(id: "2", state: .uploading),
            item(id: "3", state: .done)
        ])
        XCTAssertEqual(state.banner, Texts.bannerSafe)
        XCTAssertEqual(state.hint, Texts.hintNoSwipe)
    }

    func testBannerEmptyWhenIdle() {
        let state = ScreenModel.make(items: [
            item(id: "1", state: .done),
            item(id: "2", state: .failed, error: "stalled")
        ])
        XCTAssertEqual(state.banner, "")
        XCTAssertEqual(state.hint, "")
    }

    func testFinishedText() {
        XCTAssertEqual(ScreenModel.finishedText(done: 3, failed: 0), Texts.finished(done: 3))
        XCTAssertEqual(ScreenModel.finishedText(done: 3, failed: 2), Texts.finishedWithFailed(done: 3, failed: 2))
        XCTAssertEqual(ScreenModel.finishedText(done: 0, failed: 1), Texts.finishedWithFailed(done: 0, failed: 1))
    }

    func testRowBasics() {
        let state = ScreenModel.make(items: [
            item(id: "1", name: "one.bin", state: .importing),
            item(id: "2", name: "two.bin", state: .queued),
            item(id: "3", name: "three.bin", state: .uploading, sent: 999),
            item(id: "4", name: "four.bin", state: .done),
            item(id: "5", name: "five.bin", state: .failed, error: "stalled")
        ])
        XCTAssertEqual(state.rows.map { $0.id }, ["1", "2", "3", "4", "5"])
        XCTAssertEqual(state.rows.map { $0.name }, ["one.bin", "two.bin", "three.bin", "four.bin", "five.bin"])
        XCTAssertEqual(state.rows[2].percent, 99)
        XCTAssertFalse(state.rows[0].showProgress)
        XCTAssertFalse(state.rows[1].showProgress)
        XCTAssertFalse(state.rows[3].showProgress)
        XCTAssertFalse(state.rows[4].showProgress)
    }
}
