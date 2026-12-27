// Runs inside the simulator as a UI test and does what the script asks: read the
// screen, tap, type, swipe. It connects to the script on this Mac, nowhere else.
import XCTest

final class Runner: XCTestCase {
    // A failed lookup is an answer for the script, not a reason to stop.
    override func record(_ issue: XCTIssue) {}

    private let home = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    private var app: XCUIApplication?
    private var pending = Data()

    func testServe() throws {
        continueAfterFailure = true
        let env = ProcessInfo.processInfo.environment
        guard let port = UInt16(env["PRPROOF_PORT"] ?? ""), let token = env["PRPROOF_TOKEN"] else { return }
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        var a = sockaddr_in()
        a.sin_family = sa_family_t(AF_INET); a.sin_port = port.bigEndian; a.sin_addr.s_addr = inet_addr("127.0.0.1")
        let ok = withUnsafePointer(to: &a) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) } }
        guard ok == 0 else { return }
        send(fd, ["token": token])
        while let line = read(fd) {
            guard let m = try? JSONSerialization.jsonObject(with: line) as? [String: Any] else { continue }
            var out: [String: Any] = [:]
            do { out = try answer(m) } catch { out = ["error": String(describing: error).prefix(300).description] }
            out["id"] = m["id"]
            send(fd, out)
        }
        close(fd)
    }

    private func send(_ fd: Int32, _ o: [String: Any]) {
        guard var d = try? JSONSerialization.data(withJSONObject: o) else { return }
        d.append(10)
        d.withUnsafeBytes { p in var at = 0; while at < p.count { let n = write(fd, p.baseAddress! + at, p.count - at); if n <= 0 { return }; at += n } }
    }

    private func read(_ fd: Int32) -> Data? {
        while true {
            if let i = pending.firstIndex(of: 10) { let l = Data(pending[pending.startIndex..<i]); pending = Data(pending[(i + 1)...]); return l }
            var b = [UInt8](repeating: 0, count: 65536)
            let n = Darwin.read(fd, &b, b.count)
            if n <= 0 { return nil }
            pending.append(contentsOf: b[0..<n])
        }
    }

    // Points are measured from the home screen app: it is always idle, so a tap does
    // not wait for the app under test to stop animating.
    private func at(_ m: [String: Any], _ x: String, _ y: String) -> XCUICoordinate {
        home.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: m[x] as? Double ?? 0, dy: m[y] as? Double ?? 0))
    }

    private func answer(_ m: [String: Any]) throws -> [String: Any] {
        switch m["cmd"] as? String {
        case "app":
            app = XCUIApplication(bundleIdentifier: m["bundle"] as? String ?? "")
            return [:]
        case "size":
            let f = home.frame
            return ["w": f.width, "h": f.height, "scale": XCUIScreen.main.screenshot().image.scale]
        case "tree":
            guard let app else { return ["nodes": []] }
            // An open system question covers the app, so report it instead.
            let alert = home.alerts.firstMatch
            if alert.exists { return ["nodes": flat(try alert.snapshot()), "alert": true] }
            return ["nodes": flat(try app.snapshot())]
        case "state": return ["front": app?.state == .runningForeground]
        case "tap": at(m, "x", "y").tap(); return [:]
        case "drag":
            at(m, "x", "y").press(forDuration: m["hold"] as? Double ?? 0.05, thenDragTo: at(m, "x2", "y2"), withVelocity: .default, thenHoldForDuration: 0.1)
            return [:]
        case "type":
            guard let app, app.keyboards.firstMatch.waitForExistence(timeout: 3) else { return ["error": "no text field is selected"] }
            app.typeText(m["text"] as? String ?? "")
            return [:]
        case "keyboard": return ["shown": app?.keyboards.firstMatch.exists ?? false]
        default: return ["error": "unknown command"]
        }
    }

    private func flat(_ s: XCUIElementSnapshot) -> [[String: Any]] {
        var out: [[String: Any]] = [], stack: [XCUIElementSnapshot] = [s]
        while let n = stack.popLast() {
            let f = n.frame
            if f.width.isFinite, f.height.isFinite, f.minX.isFinite, f.minY.isFinite {
                out.append(["type": n.elementType.rawValue, "label": n.label, "id": n.identifier, "value": (n.value as? String) ?? "", "hint": n.placeholderValue ?? "",
                            "x": f.minX, "y": f.minY, "w": f.width, "h": f.height])
            }
            stack.append(contentsOf: n.children.reversed())
        }
        return out
    }
}
