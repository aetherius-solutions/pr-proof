import SwiftUI

struct PriceView: View {
    @State private var loading = true
    @State private var note = ""

    var body: some View {
        VStack(spacing: 24) {
            if loading {
                ProgressView()
            } else {
                Text("Price page").font(.title)
                Text("Total: 300")
                TextField("Note", text: $note).textFieldStyle(.roundedBorder).padding()
            }
        }
        .task {
            try? await Task.sleep(for: .seconds(4))
            loading = false
        }
    }
}
