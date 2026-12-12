import UIKit

final class AppDelegate: NSObject, UIApplicationDelegate {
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
