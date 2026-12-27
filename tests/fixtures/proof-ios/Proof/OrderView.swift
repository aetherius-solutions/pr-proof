import SwiftUI

struct OrderView: View {
    var body: some View {
        VStack(spacing: 24) {
            Text("Order page").font(.title)
            Text("Items: \(count("3"))")
        }
    }

    private func count(_ text: String) -> Int {
        guard let n = Int(text) else { fatalError("not a number: \(text)") }
        return n
    }
}
