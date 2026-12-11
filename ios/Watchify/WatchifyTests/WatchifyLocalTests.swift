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
        print("Watchify UI timed out: " + name)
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
        func shareSheetIsReady() -> Bool {
            guard let sheet = controller.presentedViewController as? UIActivityViewController,
                  let view = sheet.viewIfLoaded else { return false }
            // UIKit assigns presentedViewController before its animated presentation ends.
            // Cancel only after the same visible state a person can interact with.
            return !sheet.isBeingPresented && !sheet.isBeingDismissed &&
                sheet.transitionCoordinator == nil && view.window === window &&
                !view.isHidden && view.bounds.width > 0 && view.bounds.height > 0
        }
        try await waitUntil("three locally seeded watches") {
            try await js("document.querySelectorAll('.pf-piece').length === 3 && WatchifyNative.available()")
        }
        try await waitUntil("offline reference photographs") {
            try await js("[...document.querySelectorAll('.pf-piece-photo img')].every(img => img.complete && img.naturalWidth > 0)")
        }
        let accountReachable = try await js("""
            (() => {
                const link = document.querySelector('.pf-top-tools .pf-avatar');
                const rect = link?.getBoundingClientRect();
                return link?.getAttribute('href') === '#settings' &&
                    rect.width >= 44 && rect.height >= 44 && rect.top >= 0 && rect.bottom <= innerHeight;
            })()
            """)
        XCTAssertTrue(accountReachable, "Account must have a visible 44pt target in the iPhone header")
        let mobileNavigation = try await js("""
            (() => {
                const links = [...document.querySelectorAll('.pf-mobile-nav a')];
                const targets = ['#portfolio', '#buy', '#add', '#settings'];
                const labels = ['Collection', 'Buy', 'Add', 'Account'];
                return links.length === targets.length && links.every((link, index) => {
                    const rect = link.getBoundingClientRect();
                    return link.getAttribute('href') === targets[index] &&
                        link.textContent.trim() === labels[index] && rect.width >= 44 && rect.height >= 44 &&
                        rect.top >= 0 && rect.bottom <= innerHeight + 1;
                });
            })()
            """)
        XCTAssertTrue(mobileNavigation, "The four primary Commerce tabs must be visible and reachable")
        func waitForVisualStability(_ name: String) async throws {
            try await waitUntil(name + " transition") {
                try await js("!document.querySelector('.commerce-motion-layer[data-commerce-snapshot]') && !document.getAnimations().some(animation => animation.playState === 'running' && Number.isFinite(animation.effect?.getComputedTiming().endTime))")
            }
        }
        func assertMobileLayout(_ name: String) async throws {
            // Content mounts before the transition and scroll restoration settle.
            // Measure the same final visual state used for the screenshots.
            try await waitForVisualStability(name)
            let visible = try await js("""
                (() => {
                    const heading = document.querySelector('#main > .pf-page h1');
                    const rect = heading?.getBoundingClientRect();
                    return rect && rect.width > 0 && rect.height > 0 && rect.top >= 0 &&
                        rect.bottom < innerHeight && getComputedStyle(heading).visibility === 'visible';
                })()
                """)
            XCTAssertTrue(visible, "\(name) must display its page heading on the iPhone")
            let fits = try await js("document.scrollingElement.scrollWidth <= document.documentElement.clientWidth + 1")
            XCTAssertTrue(fits, "\(name) must not cause document-level horizontal scrolling")
        }
        func followLink(_ selector: String, to route: String, showing content: String) async throws {
            let clicked = try await js("""
                (() => {
                    const link = document.querySelector("\(selector)");
                    if (!link) return false;
                    link.scrollIntoView({block: 'center'});
                    const rect = link.getBoundingClientRect();
                    if (rect.width <= 0 || rect.height <= 0) return false;
                    link.click();
                    return true;
                })()
                """)
            XCTAssertTrue(clicked, "A visible link must open \(route)")
            try await waitUntil(route + " content") {
                try await js("location.hash === '\(route)' && !!document.querySelector('\(content)')")
            }
        }
        func attachScreen(_ name: String) async throws {
            try await waitForVisualStability(name)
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
            document.querySelector('.commerce-collection .commerce-collection-summary') !== null &&
            getComputedStyle(document.body).backgroundColor === 'rgb(255, 255, 255)' &&
            document.querySelector('.dial-grid img').getBoundingClientRect().top < innerHeight
            """)
        XCTAssertTrue(newHome, "The installed application must open the white Commerce collection with its watches visible")
        try await assertMobileLayout("Collection")
        try await attachScreen("Watchify collection")
        let homeURL = try XCTUnwrap(web.url)
        XCTAssertTrue(homeURL.isFileURL)
        // Open an actual collection card from a scrolled list. Back must use the
        // previous in-app entry, not guess a parent route or discard its position.
        _ = try await js("""
            (() => {
                const card = document.querySelector('.pf-piece');
                card.scrollIntoView({block: 'center', behavior: 'instant'});
                window.watchifyCollectionScroll = scrollY;
                window.watchifyCollectionHash = location.hash;
                window.watchifySelectedCard = card.getAttribute('href');
                card.click();
                return true;
            })()
            """)
        try await waitUntil("collection card detail") {
            try await js("location.hash === window.watchifySelectedCard && !!document.querySelector('.pf-detail-name')")
        }
        let topBack = try await js("""
            (() => {
                const back = document.querySelector('#header [data-pf-action="nav-back"]');
                const rect = back?.getBoundingClientRect();
                return rect && rect.width >= 44 && rect.height >= 44 && rect.top >= 0 &&
                    rect.bottom < 100 && back.getAttribute('aria-label').includes('Back');
            })()
            """)
        XCTAssertTrue(topBack, "An inner screen must expose a visible 44pt Back control in the top bar")
        try await attachScreen("Watchify Back navigation")
        print("Watchify UI: returning from watch detail to the original collection URL and scroll position")
        _ = try await js("document.querySelector('#header [data-pf-action=\"nav-back\"]').click(); true")
        try await waitUntil("Back restores the previous collection position") {
            try await js("location.hash === window.watchifyCollectionHash && document.querySelectorAll('.pf-piece').length === 3 && Math.abs(scrollY - window.watchifyCollectionScroll) < 3")
        }
        _ = try await js("scrollTo({top: 0, behavior: 'instant'}); true")
        _ = try await js("location.hash='add/black-bay'; true")
        try await waitUntil("add form") { try await js("!!document.querySelector('#pf-add-submit')") }
        try await assertMobileLayout("Add watch")
        try await attachScreen("Watchify add")
        _ = try await js("document.querySelector('#pf-add-submit').click(); true")
        try await waitUntil("saved watch") { try await js("location.hash === '#collection/pc-4' && !!document.querySelector('.pf-detail-name')") }
        try await assertMobileLayout("Watch detail")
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
        print("Watchify UI: requesting PDF share")
        _ = try await js("document.querySelector('[data-pf-action=\"valuation-report\"]').click(); true")
        try await waitUntil("visible native PDF share sheet") { shareSheetIsReady() }
        // Cancelling a share must leave the collection usable for the next export.
        print("Watchify UI: PDF share presented; cancelling")
        _ = try await js("WatchifyNative.cancelDownloads(); true")
        try await waitUntil("share sheet dismissal") { controller.presentedViewController == nil && controller.transitionCoordinator == nil }
        print("Watchify UI: PDF share dismissed")
        _ = try await js("location.hash='portfolio'; true")
        try await waitUntil("CSV export") { try await js("!!document.querySelector('[data-pf-action=\"export\"]')") }
        print("Watchify UI: requesting CSV share")
        _ = try await js("document.querySelector('[data-pf-action=\"export\"]').click(); true")
        try await waitUntil("visible native CSV share sheet") { shareSheetIsReady() }
        print("Watchify UI: CSV share presented; cancelling")
        _ = try await js("WatchifyNative.cancelDownloads(); true")
        try await waitUntil("CSV share sheet dismissal") { controller.presentedViewController == nil && controller.transitionCoordinator == nil }
        print("Watchify UI: CSV share dismissed; reopening the local collection")
        _ = try await js("window.previousLocalPage = true; true")
        session.openInitialPage()
        try await waitUntil("reopened four-watch collection") {
            try await js("!window.previousLocalPage && document.querySelectorAll('.pf-piece').length === 4")
        }
        print("Watchify UI: four saved watches reopened; testing Buy with its transports disabled")
        let offlineGuard = try await js("""
            (() => {
                const handler = window.webkit.messageHandlers.watchifyCollectorService;
                const originalSend = handler.postMessage;
                const originalFetch = window.fetch;
                window.watchifyDemoRequests = 0;
                const unavailable = () => {
                    window.watchifyDemoRequests++;
                    return Promise.reject(new Error('No Mac or network is available in this demo test.'));
                };
                handler.postMessage = unavailable;
                window.fetch = unavailable;
                window.restoreWatchifyTransports = () => {
                    handler.postMessage = originalSend;
                    window.fetch = originalFetch;
                };
                return window.webkit.messageHandlers.watchifyCollectorService.postMessage === unavailable;
            })()
            """)
        XCTAssertTrue(offlineGuard, "The demo test must disable the real collector transport")
        try await followLink(".pf-mobile-nav a[href='#buy']", to: "#buy", showing: ".co-marketplace")
        try await waitUntil("offline demo listings and bundled photographs") {
            try await js("""
                document.querySelector('.co-marketplace')?.dataset.marketMode === 'demo' &&
                document.querySelectorAll('#co-feed .co-listing[data-demo="true"]').length >= 6 &&
                [...document.querySelectorAll('#co-feed .co-open-photo img')].every(img => img.complete && img.naturalWidth > 0)
                """)
        }
        try await assertMobileLayout("Buy")
        let firstBuyPriceVisible = try await js("""
            (() => {
                const price = document.querySelector('#co-feed .co-listing .co-asking strong')?.getBoundingClientRect();
                const navigation = document.querySelector('.pf-mobile-nav')?.getBoundingClientRect();
                return !!price && !!navigation && price.width > 0 && price.height > 0 &&
                    price.top >= 0 && price.bottom <= navigation.top - 4;
            })()
            """)
        XCTAssertTrue(firstBuyPriceVisible, "Buy must show the first watch's asking price above the navigation dock without scrolling")
        try await attachScreen("Watchify Buy")
        _ = try await js("document.querySelector('[data-offer-action=\"filter-brand\"][data-brand=\"Rolex\"]').click(); true")
        try await waitUntil("offline brand filtering") {
            try await js("document.querySelectorAll('#co-feed .co-listing').length > 0 && [...document.querySelectorAll('#co-feed .co-ident-text .pf-micro')].every(item => item.textContent.trim() === 'Rolex')")
        }
        _ = try await js("document.querySelector('#co-feed .co-open-photo').click(); true")
        try await waitUntil("demo listing details") {
            try await js("""
                (() => {
                    const photos = [...document.querySelectorAll('#modal[open] .co-gallery-slide .co-inspect-photo')];
                    return !!document.querySelector('#modal[open] #co-reference-gallery') &&
                        photos.length === 3 && photos.every(img => img.complete && img.naturalWidth > 0);
                })()
                """)
        }
        try await attachScreen("Watchify Demo listing")
        _ = try await js("document.querySelector('#modal .co-gallery-pagination button[data-gallery-index=\"1\"]').click(); true")
        try await waitUntil("offline gallery second photograph") {
            try await js("""
                (() => {
                    const gallery = document.querySelector('#co-reference-gallery');
                    const slides = gallery?.querySelectorAll('.co-gallery-slide');
                    const selected = document.querySelector('#modal .co-gallery-pagination button[data-gallery-index="1"]');
                    return slides?.length === 3 && selected?.getAttribute('aria-current') === 'true' &&
                        document.querySelector('#modal .co-gallery-count')?.textContent.trim() === '2 / 3' &&
                        Math.abs(gallery.scrollLeft - (slides[1].offsetLeft - slides[0].offsetLeft)) < 2;
                })()
                """)
        }
        try await attachScreen("Watchify Demo gallery")
        _ = try await js("document.querySelector('#modal .co-gallery-pagination button[data-gallery-index=\"0\"]').click(); true")
        try await waitUntil("offline gallery first photograph restored") {
            try await js("""
                document.querySelector('#modal .co-gallery-pagination button[data-gallery-index="0"]')?.getAttribute('aria-current') === 'true' &&
                document.querySelector('#modal .co-gallery-count')?.textContent.trim() === '1 / 3' &&
                Math.abs(document.querySelector('#co-reference-gallery').scrollLeft) < 2
                """)
        }
        _ = try await js("document.querySelector('#modal [data-offer-action=\"bid\"]').click(); true")
        try await waitUntil("demo offer form") {
            try await js("!!document.querySelector('#co-action-form[data-market-mode=\"demo\"]')")
        }
        let noContactRequired = try await js("!document.querySelector('#co-action-form [name=contact]')")
        XCTAssertTrue(noContactRequired, "A simulated offer must not request a real contact email")
        _ = try await js("document.querySelector('#co-action-form [name=amount]').value='9900'; document.querySelector('#co-action-form').requestSubmit(); true")
        try await waitUntil("simulated offer completed") { try await js("!document.getElementById('modal').open") }
        try await followLink(".co-tabs a[href='#buy/sent']", to: "#buy/sent", showing: ".co-marketplace")
        try await waitUntil("simulated offer visible in Sent offers") {
            try await js("!!document.querySelector('#co-feed .co-listing[data-demo=\"true\"] .co-demo-result')")
        }
        try await attachScreen("Watchify Demo offer")
        let stayedOffline = try await js("window.watchifyDemoRequests === 0")
        XCTAssertTrue(stayedOffline, "Browsing, filtering, changing reference photos and simulating offers must work without the Mac or network")
        _ = try await js("window.restoreWatchifyTransports(); true")
        if ProcessInfo.processInfo.environment["WATCHIFY_REQUIRE_TEST_SERVER"] == "1" {
            _ = try await js("document.querySelector('#co-market-mode [data-mode=\"live\"]').click(); true")
            try await waitUntil("live marketplace selected") {
                try await js("document.querySelector('.co-marketplace')?.dataset.marketMode === 'live'")
            }
            try await followLink(".co-tabs a[href='#buy/browse']", to: "#buy/browse", showing: ".co-marketplace")
            try await waitUntil("live collector feed response") {
                try await js("!!document.querySelector('#co-feed .co-feed-toolbar') && !document.querySelector('#co-feed [aria-busy=true]') && !document.querySelector('#co-feed [data-offer-action=refresh]').disabled")
            }
            let feedLoaded = try await js("!document.querySelector('#co-feed [role=alert]') && !document.querySelector('#co-feed [data-demo=\"true\"]')")
            XCTAssertTrue(feedLoaded, "Live remains a separate, working marketplace and must not contain demo listings")
        }
        try await followLink(".pf-mobile-nav a[href='#settings']", to: "#settings", showing: "#pf-profile-form")
        try await assertMobileLayout("Account")
        try await attachScreen("Watchify Account")
        for (route, content, name) in [
            ("market", ".pf-market-page", "Market"),
            ("analytics", ".an-page", "Analytics"),
            ("alerts", ".pf-alerts-page", "Alerts")
        ] {
            if route != "market" {
                try await followLink(".pf-mobile-nav a[href='#settings']", to: "#settings", showing: "#pf-profile-form")
            }
            try await followLink(".commerce-account-links a[href='#\(route)']", to: "#\(route)", showing: content)
            try await assertMobileLayout(name)
            try await attachScreen("Watchify " + name)
        }
        try await followLink(".pf-mobile-nav a[href='#add']", to: "#add", showing: "#pf-add-submit")
        try await waitUntil("visible photo assessment entry point") {
            try await js("!!document.getElementById('co-review-controls') && document.getElementById('pf-watch-photo').closest('details') === null")
        }
        try await assertMobileLayout("Add watch")
        try await followLink(".pf-mobile-nav a[href='#portfolio']", to: "#portfolio", showing: ".commerce-collection")
        try await waitUntil("four watches after navigating the Commerce tabs") {
            try await js("document.querySelectorAll('.pf-piece').length === 4")
        }
        let stored = try await session.localWorkspace.read()
        XCTAssertTrue(stored?.payload.contains("LOCAL-QA") == true)
    }
}
#endif
