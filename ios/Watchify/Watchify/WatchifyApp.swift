import SwiftUI

@main
@MainActor
struct WatchifyApp: App {
    var body: some Scene {
        WindowGroup {
            WatchifyRootView()
                .preferredColorScheme(.light)
                .tint(WatchifyAppearance.accent)
        }
    }
}
