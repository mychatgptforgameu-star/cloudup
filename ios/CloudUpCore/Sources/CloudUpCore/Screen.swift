import Foundation

public struct RowModel: Equatable {
    public var id: String
    public var name: String
    public var status: String
    public var detail: String
    public var percent: Int
    public var showProgress: Bool
    public var canRetry: Bool

    public init(
        id: String,
        name: String,
        status: String,
        detail: String,
        percent: Int,
        showProgress: Bool,
        canRetry: Bool
    ) {
        self.id = id
        self.name = name
        self.status = status
        self.detail = detail
        self.percent = percent
        self.showProgress = showProgress
        self.canRetry = canRetry
    }
}

public struct ScreenState: Equatable {
    public var rows: [RowModel]
    public var summary: String
    public var canClearDone: Bool
    public var banner: String
    public var hint: String

    public init(rows: [RowModel], summary: String, canClearDone: Bool, banner: String, hint: String) {
        self.rows = rows
        self.summary = summary
        self.canClearDone = canClearDone
        self.banner = banner
        self.hint = hint
    }
}

public enum ScreenModel {
    public static func make(items: [UploadItem]) -> ScreenState {
        var rows: [RowModel] = []
        rows.reserveCapacity(items.count)
        var done = 0
        var preparing = 0
        var uploading = 0
        var active = 0
        for item in items {
            var status = ""
            var detail = ""
            var showProgress = false
            var canRetry = false
            switch item.state {
            case .importing:
                status = Texts.importing
                preparing += 1
                active += 1
            case .queued:
                if item.error == "no_network" {
                    status = Texts.noNetwork
                } else {
                    status = Texts.queued
                }
                preparing += 1
                active += 1
            case .uploading:
                if item.error == "no_network" {
                    status = Texts.noNetwork
                } else {
                    status = Texts.uploading(percent: item.percent)
                }
                showProgress = true
                uploading += 1
                active += 1
            case .done:
                status = Texts.done
                done += 1
            case .failed:
                detail = errorMessage(item.error)
                if Limits.nonRetryableErrors.contains(item.error) {
                    status = Texts.failedNoRetry
                } else {
                    status = Texts.failedRetry
                    canRetry = true
                }
            }
            let row = RowModel(
                id: item.id,
                name: item.name,
                status: status,
                detail: detail,
                percent: item.percent,
                showProgress: showProgress,
                canRetry: canRetry
            )
            rows.append(row)
        }
        var summary = ""
        if !items.isEmpty {
            summary = Texts.summary(done: done, total: items.count)
        }
        var banner = ""
        if preparing > 0 {
            banner = Texts.bannerPreparing(n: preparing)
        } else if uploading > 0 {
            banner = Texts.bannerSafe
        }
        var hint = ""
        if active > 0 {
            hint = Texts.hintNoSwipe
        }
        return ScreenState(
            rows: rows,
            summary: summary,
            canClearDone: done > 0,
            banner: banner,
            hint: hint
        )
    }

    public static func errorMessage(_ code: String) -> String {
        if code == "no_network" {
            return Texts.noNetwork
        }
        if code.hasPrefix("start:") {
            return Texts.errStart(code: code)
        }
        if code == "disk_full" || code == "no_space" {
            return Texts.errDiskFull
        }
        if code == "too_big" {
            return Texts.errTooBig
        }
        if code == "import_failed" || code == "import_interrupted" || code == "file_missing" {
            return Texts.errImport
        }
        return Texts.errOther(code: code)
    }

    public static func finishedText(done: Int, failed: Int) -> String {
        if failed > 0 {
            return Texts.finishedWithFailed(done: done, failed: failed)
        }
        return Texts.finished(done: done)
    }
}

public enum Texts {
    public static let appName = "อัปขึ้นคลาวด์"
    public static let subtitle = "ส่งรูป วิดีโอ และไฟล์ เข้า Google Drive ไม่ต้องล็อกอิน"
    public static let senderLabel = "ชื่อผู้ส่ง (ไม่บังคับ)"
    public static let pickMedia = "เลือกรูปและวิดีโอ"
    public static let pickFiles = "เลือกไฟล์อื่น"
    public static func summary(done: Int, total: Int) -> String {
        "ส่งแล้ว \(done) จาก \(total) ไฟล์"
    }
    public static let clearDone = "ล้างรายการที่เสร็จแล้ว"
    public static let queued = "รอคิว"
    public static func uploading(percent: Int) -> String {
        "กำลังส่ง \(percent)%"
    }
    public static let done = "เสร็จแล้ว"
    public static let failedRetry = "ไม่สำเร็จ — แตะเพื่อลองใหม่"
    public static let noNetwork = "ไม่มีอินเทอร์เน็ต รอส่งต่ออัตโนมัติ"
    public static func errStart(code: String) -> String {
        "เซิร์ฟเวอร์ไม่รับไฟล์ (\(code))"
    }
    public static func errOther(code: String) -> String {
        "ส่งไม่สำเร็จ (\(code))"
    }
    public static func finished(done: Int) -> String {
        "ส่งเสร็จ \(done) ไฟล์"
    }
    public static func finishedWithFailed(done: Int, failed: Int) -> String {
        "ส่งเสร็จ \(done) ไฟล์ · ไม่สำเร็จ \(failed)"
    }
    public static let viewFiles = "ดูไฟล์"
    public static let importing = "กำลังเตรียมไฟล์"
    public static let failedNoRetry = "ไม่สำเร็จ — เลือกไฟล์ใหม่อีกครั้ง"
    public static let errDiskFull = "พื้นที่ในเครื่องไม่พอ"
    public static let errTooBig = "ไฟล์ใหญ่เกิน 5 GB"
    public static let errImport = "เตรียมไฟล์ไม่สำเร็จ"
    public static func bannerPreparing(n: Int) -> String {
        "กำลังเตรียม \(n) ไฟล์ — เปิดแอปค้างไว้ก่อน"
    }
    public static let bannerSafe = "ล็อกจอหรือออกจากแอปได้ ระบบจะส่งต่อจนเสร็จ"
    public static let hintNoSwipe = "อย่าปัดแอปทิ้ง การส่งจะหยุดจนกว่าจะเปิดแอปอีกครั้ง"
    public static let remove = "ลบ"
    public static let diagTitle = "บันทึกการทำงาน"
    public static let copy = "คัดลอก"
}
