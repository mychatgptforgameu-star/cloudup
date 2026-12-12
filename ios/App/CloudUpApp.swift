import SwiftUI

@main
struct CloudUpApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            MainScreen(
                model: Live.model,
                importer: Live.importer,
                notifier: Live.notifier,
                filesURL: AppConfig.filesPageURL
            )
            .onChange(of: scenePhase) { phase in
                if phase == .active {
                    Live.model.appBecameActive()
                }
                if phase == .background {
                    Live.enteredBackground()
                }
            }
        }
    }
}
