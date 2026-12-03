#if DEBUG
import UIKit
import WebKit
import XCTest
@testable import Watchify

final class WatchifyLocalTests: XCTestCase {
    private let sample = #"{"version":1,"currency":"GBP","nickname":"Collector","portfolio":{}}"#

    func testSimulatorCanReadTheLocalOfferBook() async throws {
        // Collection-only tests can also run on a Mac without the optional service.
        let root = URL(string: "http://127.0.0.1:3000/api/session")!
        do {
            let (_, reply) = try await URLSession.shared.data(from: root)
            guard (reply as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        } catch {
            if ProcessInfo.processInfo.environment["WATCHIFY_REQUIRE_TEST_SERVER"] == "1" { throw error }
            throw XCTSkip("Start the local Watchify service to exercise the simulator connection.")
        }
        let body = Data(#"{"action":"browse","data":{}}"#.utf8)
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let key = try await WatchifyLocalWorkspace(directory: folder).collectorCredential()
        let data = try await WatchifyLocalService.send(body: body, credential: key)
        let result = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        XCTAssertNotNil(result["items"] as? [Any])
        XCTAssertNil(result["error"])
    }

    func testPhoneCanVerifyItsPairedMacAndFetchTheCollectorFeed() async throws {
        let env = ProcessInfo.processInfo.environment
        guard let code = env["WATCHIFY_TEST_PAIR_CODE"] else {
            if env["WATCHIFY_REQUIRE_TEST_SERVER"] == "1" { XCTFail("Missing TLS bridge pairing code"); return }
            throw XCTSkip("Start the local TLS bridge to exercise the phone connection.")
        }
        let pairing = try XCTUnwrap(WatchifyMacPairing(code))
        try await WatchifyLocalService.verify(pairing)
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let workspace = WatchifyLocalWorkspace(directory: folder)
        try await workspace.storePairing(code)
        let reopened = try await WatchifyLocalWorkspace(directory: folder).pairing()
        XCTAssertEqual(reopened?.host, pairing.host)
        let identity = try await workspace.collectorCredential()
        let body = Data(#"{"action":"browse","data":{}}"#.utf8)
        let data = try await WatchifyLocalService.send(body: body, credential: identity, pairing: reopened)
        let result = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        XCTAssertNotNil(result["items"] as? [Any])
        let invalid = try XCTUnwrap(WatchifyMacPairing(code.replacingOccurrences(of: pairing.fingerprint, with: String(repeating:"0",count:64))))
        do { try await WatchifyLocalService.verify(invalid); XCTFail("The wrong certificate pin was accepted") } catch { }
        try await workspace.storePairing(nil)
        let forgotten = try await workspace.pairing()
        XCTAssertNil(forgotten)
        XCTAssertNil(WatchifyMacPairing(code.replacingOccurrences(of: pairing.host, with: "example.com")))
    }

    func testCollectorIdentityIsPrivateToEachLocalWorkspaceAndSurvivesReopening() async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let one = folder.appendingPathComponent("one"), two = folder.appendingPathComponent("two")
        let first = try await WatchifyLocalWorkspace(directory: one).collectorCredential()
        let reopened = try await WatchifyLocalWorkspace(directory: one).collectorCredential()
        let other = try await WatchifyLocalWorkspace(directory: two).collectorCredential()
        XCTAssertEqual(first, reopened)
        XCTAssertNotEqual(first, other)
        XCTAssertNotNil(first.range(of: "^wk_local_[a-f0-9]{64}$", options: .regularExpression))
    }

    func testLocalFileIsAtomicAndRejectsStaleRevisions() async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let store = WatchifyLocalWorkspace(directory: folder)
        let initial = try await store.read()
        XCTAssertNil(initial)
        let first = try await store.save(sample, replacing: nil)
        do {
            _ = try await store.save(sample, replacing: nil)
            XCTFail("A stale writer replaced a newer file")
        } catch WatchifyLocalWorkspace.Failure.conflict { }
        let reopened = try await WatchifyLocalWorkspace(directory: folder).read()
        XCTAssertEqual(reopened?.revision, first)
        XCTAssertEqual(reopened?.payload, sample)
    }

    func testLocalOnlyTrustsItsBundledEntryPoint() throws {
        let page = try XCTUnwrap(WatchifyLocalDocument.url)
        XCTAssertTrue(WatchifyLocalDocument.matches(page))
        XCTAssertTrue(WatchifyLocalDocument.matches(URL(string: page.absoluteString + "#settings")))
        XCTAssertFalse(WatchifyLocalDocument.matches(page.deletingLastPathComponent().appendingPathComponent("other.html")))
        XCTAssertFalse(WatchifyLocalDocument.matches(URL(string: page.absoluteString + "?source=web")))
        XCTAssertFalse(WatchifyLocalDocument.matches(WatchifyNavigationPolicy.homeURL))
    }

    @MainActor
    private func waitUntil(_ name: String, _ predicate: () async throws -> Bool) async throws {
        for _ in 0..<150 {
            if (try? await predicate()) == true { return }
            try await Task.sleep(nanoseconds: 100_000_000)
        }
        throw NSError(domain: "Watchify.LocalTests", code: 1,
                      userInfo: [NSLocalizedDescriptionKey: "Timed out waiting for " + name])
    }

    @MainActor
    func testBundledCollectorCanEditExportAndReopenOffline() async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let session = WatchifyWebSession()
        session.localWorkspace = WatchifyLocalWorkspace(directory: folder)
        let controller = WatchifyWebContainerController(session: session)
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let previousWindow = scene.windows.first(where: { $0.isKeyWindow })
        let window = UIWindow(windowScene: scene)
        window.rootViewController = controller
        window.makeKeyAndVisible()
        defer { window.isHidden = true; previousWindow?.makeKeyAndVisible(); session.detach() }
        controller.loadViewIfNeeded()
        let web = try XCTUnwrap(controller.view.subviews.compactMap { $0 as? WKWebView }.first)
        func js(_ source: String) async throws -> Bool {
            try await web.evaluateJavaScript(source) as? Bool == true
        }
        try await waitUntil("three locally seeded watches") {
            try await js("document.querySelectorAll('.pf-piece').length === 3 && WatchifyNative.available()")
        }
        try await waitUntil("offline reference photographs") {
            try await js("[...document.querySelectorAll('.pf-piece-photo img')].every(img => img.complete && img.naturalWidth > 0)")
        }
        let accountReachable = try await js("document.querySelector('.pf-top-tools .pf-avatar').getBoundingClientRect().height >= 40")
        XCTAssertTrue(accountReachable, "Settings must be reachable from the iPhone header")
        func attachScreen(_ name: String) async throws {
            let config = WKSnapshotConfiguration()
            config.afterScreenUpdates = true
            let image: UIImage = try await withCheckedThrowingContinuation { continuation in
                web.takeSnapshot(with: config) { image, error in
                    if let image { continuation.resume(returning: image) }
                    else { continuation.resume(throwing: error ?? URLError(.cannotDecodeContentData)) }
                }
            }
            let screenshot = XCTAttachment(image: image)
            screenshot.name = name
            screenshot.lifetime = .keepAlways
            add(screenshot)
        }
        let newHome = try await js("""
            document.querySelector('.dial-grid') !== null &&
            getComputedStyle(document.body).backgroundColor === 'rgb(247, 245, 238)' &&
            document.querySelector('.dial-grid img').getBoundingClientRect().top < innerHeight
            """)
        XCTAssertTrue(newHome, "The installed application must open the light photographic collection")
        try await attachScreen("Watchify collection")
        let homeURL = try XCTUnwrap(web.url)
        XCTAssertTrue(homeURL.isFileURL)
        _ = try await js("location.hash='add/black-bay'; true")
        try await waitUntil("add form") { try await js("!!document.querySelector('#pf-add-submit')") }
        try await attachScreen("Watchify add")
        _ = try await js("document.querySelector('#pf-add-submit').click(); true")
        try await waitUntil("saved watch") { try await js("location.hash === '#collection/pc-4' && !!document.querySelector('.pf-detail-name')") }
        try await attachScreen("Watchify watch")
        _ = try await js("document.querySelector('[href=\"#edit/pc-4\"]').click(); true")
        try await waitUntil("edit form") { try await js("!!document.querySelector('#pf-watch-serial')") }
        _ = try await js("""
            document.querySelector('#pf-watch-serial').value='LOCAL-QA';
            document.querySelector('#pf-add-submit').click(); true
            """)
        try await waitUntil("saved serial") { try await js("document.querySelector('main').innerText.includes('LOCAL-QA')") }
        _ = try await js("location.hash='analytics'; true")
        try await waitUntil("valuation") { try await js("!!document.querySelector('[data-pf-action=\"valuation-report\"]')") }
        _ = try await js("document.querySelector('[data-pf-action=\"valuation-report\"]').click(); true")
        try await waitUntil("native PDF share sheet") { controller.presentedViewController is UIActivityViewController }
        // Cancelling a share must leave the collection usable for the next export.
        _ = try await js("WatchifyNative.cancelDownloads(); true")
        try await waitUntil("share sheet dismissal") { controller.presentedViewController == nil }
        _ = try await js("location.hash='portfolio'; true")
        try await waitUntil("CSV export") { try await js("!!document.querySelector('[data-pf-action=\"export\"]')") }
        _ = try await js("document.querySelector('[data-pf-action=\"export\"]').click(); true")
        try await waitUntil("native CSV share sheet") { controller.presentedViewController is UIActivityViewController }
        _ = try await js("WatchifyNative.cancelDownloads(); true")
        _ = try await js("window.previousLocalPage = true; true")
        session.openInitialPage()
        try await waitUntil("reopened four-watch collection") {
            try await js("!window.previousLocalPage && document.querySelectorAll('.pf-piece').length === 4")
        }
        _ = try await js("location.hash='buy'; true")
        try await waitUntil("Buy and the collector service bridge") {
            try await js("!!document.getElementById('co-filter') && !!window.webkit.messageHandlers.watchifyCollectorService")
        }
        _ = try await js("location.hash='add/santos'; true")
        try await waitUntil("visible photo assessment entry point") {
            try await js("!!document.getElementById('co-review-controls') && document.getElementById('pf-watch-photo').closest('details') === null")
        }
        let stored = try await session.localWorkspace.read()
        XCTAssertTrue(stored?.payload.contains("LOCAL-QA") == true)
    }
}
#endif
