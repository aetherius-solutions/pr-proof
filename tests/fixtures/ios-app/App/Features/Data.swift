import Foundation

struct Product: Identifiable {
    let id: String
    let name: String
    let cents: Int
}

struct ShopAPI {
    func fetchProducts() async -> [Product] {
        await request("products")
    }
    func deleteAccount() async {
        _ = await request("delete")
    }
    private func request(_ path: String) async -> [Product] { [] }
}

enum Analytics {
    static func track(_ event: String) {
        print(event)
    }
}

enum DeepLinkHandler {
    static func handle(_ url: URL) {}
}
