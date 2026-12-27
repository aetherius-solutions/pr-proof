import SwiftUI

enum Route: Hashable {
    case product(String)
    case reviews(String)
    case help
}

struct HomeView: View {
    @StateObject private var model = HomeModel()
    @State private var showFilter = false

    var body: some View {
        NavigationStack {
            List(model.products) { product in
                NavigationLink(value: Route.product(product.id)) {
                    ProductRow(product: product)
                }
            }
            .navigationTitle("Shop")
            .toolbar { Button("Filter") { showFilter = true } }
            .navigationDestination(for: Route.self) { route in
                switch route {
                case .product(let id):
                    ProductView(id: id)
                case .reviews(let id):
                    ReviewsView(id: id)
                case .help:
                    HelpView()
                }
            }
            .sheet(isPresented: $showFilter) {
                FilterView()
            }
        }
    }
}

final class HomeModel: ObservableObject {
    @Published var products: [Product] = []
    private let api = ShopAPI()

    func load() async {
        products = await api.fetchProducts()
        Analytics.track("home_loaded")
    }
}

struct FilterView: View {
    var body: some View {
        Form { Text("filter.title") }
    }
}

struct HelpView: View {
    var body: some View { Text("Help") }
}
