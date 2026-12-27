import UIKit
import SwiftUI

class BaseViewController: UIViewController {
    func applyStyle() { view.backgroundColor = .white }
}

final class OrdersViewController: BaseViewController {
    var coordinator: OrdersCoordinator?
    private let badge = StatusBadge()
    override func viewDidLoad() {
        super.viewDidLoad()
        view.addSubview(badge)
    }
    @objc func openTapped() { coordinator?.showOrder(id: "1") }
}

final class OrderDetailViewController: BaseViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        title = NSLocalizedString("order.title", comment: "")
    }
}

final class StatusBadge: UIView {
    let label = UILabel()
}

final class OrdersCoordinator {
    let nav: UINavigationController
    init(nav: UINavigationController) { self.nav = nav }

    func start() {
        let list = OrdersViewController()
        nav.setViewControllers([list], animated: false)
    }
    func showOrder(id: String) {
        nav.pushViewController(OrderDetailViewController(), animated: true)
    }
    func showInvoice() {
        nav.present(UIHostingController(rootView: InvoiceView()), animated: true)
    }
}

struct InvoiceView: View {
    var body: some View { Text("Invoice") }
}

final class TermsViewController: UIViewController {}
