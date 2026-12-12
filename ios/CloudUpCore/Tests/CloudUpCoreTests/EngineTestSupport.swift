import Foundation
@testable import CloudUpCore

enum Fx {
    static let U1 = "https://u.example/s1"
    static let U2 = "https://u.example/s2"
    static let U3 = "https://u.example/s3"

    static func up(_ id: String = "A", _ change: (inout UploadItem) -> Void = { _ in }) -> UploadItem {
        var item = UploadItem(
            id: id,
            name: "\(id.lowercased()).jpg",
            mime: "image/jpeg",
            size: 1000,
            sender: "S",
            state: .uploading,
            uploadUrl: U1,
            offset: 0,
            attempt: 1,
            sent: 0,
            error: "",
            tries: 0,
            restarts: 0,
            lastNext: -1,
            nextTryAt: 0,
            localFile: "\(id).bin",
            tailFile: "",
            createdAt: 50
        )
        change(&item)
        return item
    }

    static func item(_ engine: UploadEngine, _ id: String) -> UploadItem? {
        for item in engine.items where item.id == id {
            return item
        }
        return nil
    }
}
