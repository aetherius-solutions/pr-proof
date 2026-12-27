import SwiftUI

@main
struct ProofApp: App {
    var body: some Scene { WindowGroup { MenuView() } }
}

struct MenuView: View {
    var body: some View {
        NavigationStack {
            List {
                NavigationLink("Open price") { PriceView() }
                NavigationLink("Open help") { HelpView() }
                NavigationLink("Open order") { OrderView() }
                NavigationLink("Open secret") { SecretView() }
            }
            .navigationTitle("Menu")
        }
    }
}
