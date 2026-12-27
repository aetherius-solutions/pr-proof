import SwiftUI

struct ProductRow: View {
    let product: Product
    var body: some View {
        HStack {
            Text(product.name)
            PriceLabel(cents: product.cents)
        }
    }
}

struct PriceLabel: View {
    let cents: Int
    var body: some View {
        Text(PriceFormatter.string(cents)).foregroundStyle(Color.brandBlue)
    }
}

struct RatingStars: View {
    let count: Int
    var body: some View { Text(String(repeating: "*", count: count)) }
}

struct PrimaryButton: View {
    let title: String
    var body: some View {
        Text(title).background(Theme.accent)
    }
}

struct UnusedBadge: View {
    var body: some View { Text("unused") }
}

extension View {
    func cardStyle() -> some View {
        padding(12).background(.white)
    }
}

enum PriceFormatter {
    static func string(_ cents: Int) -> String {
        "$\(cents / 100)"
    }
}

#Preview {
    PrimaryButton(title: "Preview")
}
