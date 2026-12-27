import SwiftUI

struct LoginView: View {
    var body: some View { PrimaryButton(title: "Log in") }
}

struct CartView: View {
    var body: some View {
        VStack {
            PriceLabel(cents: 300)
            PrimaryButton(title: "Check out")
        }
    }
}

struct ProfileView: View {
    @State private var editing = false
    var body: some View {
        VStack {
            Text("profile.greeting")
            Button("Edit") { editing = true }
        }
        .fullScreenCover(isPresented: $editing) { EditProfileView() }
    }
}

struct EditProfileView: View {
    var body: some View { Text("Edit").cardStyle() }
}

final class Session: ObservableObject {
    @Published var isLoggedIn = false
}
