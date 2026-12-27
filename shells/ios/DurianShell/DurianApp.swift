import SwiftUI

@main
struct DurianApp: App {
    var body: some Scene {
        WindowGroup {
            ZStack {
                Color(red: 1.0, green: 249.0 / 255.0, blue: 230.0 / 255.0)
                    .ignoresSafeArea()
                DurianWebShell()
                    .ignoresSafeArea()
            }
            .preferredColorScheme(.light)
        }
    }
}
