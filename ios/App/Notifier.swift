import Foundation
import UserNotifications
import CloudUpCore

/// The visible result of a background upload: one local notification when all
/// uploads finished while the app was not active (DESIGN.md D13, 4.6).
final class Notifier: Notifying {

    private let center: UNUserNotificationCenter

    init(center: UNUserNotificationCenter = .current()) {
        self.center = center
    }

    func requestPermission() {
        center.requestAuthorization(options: [.alert, .sound]) { _, _ in }
    }

    static func content(text: String) -> UNMutableNotificationContent {
        let content = UNMutableNotificationContent()
        content.title = Texts.appName
        content.body = text
        content.sound = .default
        return content
    }

    func notifyFinished(text: String) {
        // The fixed identifier makes a newer "finished" replace the older one;
        // a nil trigger delivers at once.
        let request = UNNotificationRequest(identifier: "cloudup.finished", content: Notifier.content(text: text), trigger: nil)
        center.add(request, withCompletionHandler: nil)
    }
}
