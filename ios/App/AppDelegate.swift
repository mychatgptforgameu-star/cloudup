import UIKit

final class AppDelegate: NSObject, UIApplicationDelegate {
    // SwiftUI builds the app from CloudUpApp; the model must start even when iOS launched
    // the app in the background with no scene (DESIGN.md 6), so it starts here.
    @MainActor
    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        Live.start()
        return true
    }

    func application(_ application: UIApplication,
                     handleEventsForBackgroundURLSession identifier: String,
                     completionHandler: @escaping () -> Void) {
        if identifier == AppConfig.backgroundSessionIdentifier {
            BackgroundUploader.shared.backgroundCompletionHandler = completionHandler
        } else {
            completionHandler()
        }
    }
}
