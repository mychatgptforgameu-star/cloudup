import Foundation
import UIKit
import CloudUpCore

/// Process-wide wiring of the real dependencies (DESIGN.md 6): created by the app delegate,
/// so it also lives when iOS launches the app in the background with no screen at all.
@MainActor
enum Live {
    static let directory: URL = {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return base.appendingPathComponent("CloudUp", isDirectory: true)
    }()

    static let notifier = Notifier()

    // The closures are written inside this main-actor type so they are main-actor closures.
    static let model = AppModel(
        directory: directory,
        endpoint: AppConfig.uploadEndpoint,
        transport: ForegroundHTTP(),
        uploader: BackgroundUploader.shared,
        notifier: notifier,
        clock: { Int64(Date().timeIntervalSince1970) },
        freeSpace: { Live.freeSpace() },
        isAppActive: { UIApplication.shared.applicationState == .active }
    )

    static let importer = ImportCoordinator(sink: model, freeSpace: { Live.freeSpace() })

    private static var started = false

    static func freeSpace() -> Int64 {
        let values = try? directory.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
        guard let available = values?.volumeAvailableCapacityForImportantUsage else {
            return Int64.max
        }
        return available
    }

    /// First call only. The stored background completion handler is called once, then cleared.
    static func start() {
        guard !started else { return }
        started = true
        model.start()
        // onEventsDelivered is a plain () -> Void; hop onto the main actor for the model call.
        BackgroundUploader.shared.onEventsDelivered = {
            Task { @MainActor in
                Live.model.whenIdle(timeout: 20) {
                    let handler = BackgroundUploader.shared.backgroundCompletionHandler
                    BackgroundUploader.shared.backgroundCompletionHandler = nil
                    handler?()
                }
            }
        }
    }

    /// A short grace after the app leaves the screen; ended exactly once.
    static func enteredBackground() {
        let task = GraceTask()
        task.id = UIApplication.shared.beginBackgroundTask(withName: "cloudup-idle") {
            Live.endGrace(task)
        }
        model.whenIdle(timeout: 25) {
            Live.endGrace(task)
        }
    }

    private static func endGrace(_ task: GraceTask) {
        guard task.id != .invalid else { return }
        UIApplication.shared.endBackgroundTask(task.id)
        task.id = .invalid
    }
}

/// Holds the grace task id so both end paths see the same value.
final class GraceTask {
    var id = UIBackgroundTaskIdentifier.invalid
}
