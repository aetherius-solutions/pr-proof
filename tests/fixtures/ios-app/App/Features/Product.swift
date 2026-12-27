import SwiftUI

struct ProductView: View {
    let id: String
    var body: some View {
        VStack {
            Image("hero")
            PriceLabel(cents: 100)
            NavigationLink(value: Route.reviews(id)) { Text("Reviews") }
        }
    }
}

struct ReviewsView: View {
    let id: String
    var body: some View {
        List { RatingStars(count: 3) }
    }
}
