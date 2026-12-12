import XCTest
import SwiftUI
import UIKit
import CloudUpCore
@testable import CloudUp

@MainActor
final class MainScreenTests: XCTestCase {
    func testScreenBuilds() throws {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("MainScreenTests-\(UUID().uuidString)")
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        let done = makeItem(id: "A", state: .done, error: "")
        let failed = makeItem(id: "B", state: .failed, error: "start:bad_size")
        try QueueStore(directory: dir).save([done, failed])

        let model = AppModel(
            directory: dir,
            endpoint: "https://e.example/exec",
            transport: FakeTransport(),
            uploader: FakeUploader(),
            notifier: nil,
            clock: { 100 },
            freeSpace: { 10_000_000_000 },
            isAppActive: { true }
        )
        let host = UIHostingController(
            rootView: MainScreen(
                model: model,
                importer: nil,
                notifier: nil,
                filesURL: "https://x.example/#files"
            )
        )
        host.loadViewIfNeeded()
        host.view.frame = CGRect(x: 0, y: 0, width: 390, height: 844)
        host.view.layoutIfNeeded()

        XCTAssertEqual(model.screen.rows.count, 2)
        XCTAssertEqual(model.screen.rows[1].canRetry, true)
        XCTAssertEqual(host.view.bounds.width, 390)
    }

    private func makeItem(id: String, state: ItemState, error: String) -> UploadItem {
        UploadItem(
            id: id,
            name: "\(id.lowercased()).jpg",
            mime: "image/jpeg",
            size: 1000,
            sender: "S",
            state: state,
            uploadUrl: "",
            offset: 0,
            attempt: 0,
            sent: 0,
            error: error,
            tries: 0,
            restarts: 0,
            lastNext: -1,
            nextTryAt: 0,
            localFile: "\(id).bin",
            tailFile: "",
            createdAt: 50
        )
    }
}
