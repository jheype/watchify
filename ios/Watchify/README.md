# Watchify for iPhone

Watchify is a collector portfolio with a SwiftUI shell and a shared WebKit interface. Debug opens a device-local collection and an offline demonstration marketplace. Photo reviews and live shared offers use the local test service when requested. Release opens the hosted Watchify account and its private Supabase workspace.

## Run locally on a Mac

1. Connect your iPhone to your Mac and open `ios/Watchify/Watchify.xcodeproj` in Xcode 26 or later.
2. Select **Watchify** and your iPhone as the destination. Choose your Apple team under **Signing & Capabilities**, then press **⌘R**. The default Run configuration is Debug.
3. Open **Watchify Local**, the cream icon with a dark green W. The Commerce interface opens **Your collection**, with a compact valuation, search and a photographic watch box. The existing Debug identifier, `com.jheype.watchify.local`, retains previously saved local watches. You can also select an iPhone simulator.
4. First launch seeds three watches. Add a reference, change its condition or attach a photo under **Edit watch**, then close and reopen the app. Collection, photos, costs, follows, alerts, currency and display name are saved in a protected file on that device.
5. Open **Analytics** from the collection shortcuts or **Account** to compare the collection with the index, drill into a brand or share a valuation PDF. **Export CSV** is below the watches on Home. **Account → Restore sample collection** restores the test holdings after confirmation. The in-app weekly digest and its email preview use the bundled market snapshot.

The eight catalogue references, historical prices, regional comparisons, liquidity and alert examples are illustrative and dated. The portfolio, charts, exports and **Buy → Demo** work offline. Choose **Live** to use the test marketplace, or **Analyse condition** to request a photo review through the local test service. Uninstalling the local app removes its saved test data.

To exercise hosted accounts in a Debug build, add `-watchify-cloud` under **Edit Scheme → Run → Arguments** and relaunch from Xcode. Release always uses the hosted service. Local data stays separate from the account workspace.

## Commerce interface

The four iPhone tabs are **Collection**, **Buy**, **Add** and **Account**. Each inner screen has a **Back** button in the fixed top bar. It returns to the previous in-app page and restores the list's scroll position, with a safe destination when a screen is opened directly. Market, Analytics and Alerts remain available through the collection shortcuts, account destinations and alert button. The shared Commerce design covers watch details, photo assessment, publication and offer sheets, forms, market data, analytics, alerts, account recovery and the native loading, offline and retry states.

The current refinement gives Commerce a more distinctive identity: a dark aubergine collection summary, amber offer buttons, lilac discovery surfaces and mint condition/status cues. Collection and Buy use restrained editorial headings; product names and numerical values use a clean display font with system fallbacks, while forms and supporting text remain system-first. Photographs keep their original colour on white surfaces. Actual condition, set, year and available-photo labels provide visual cues without adding unsupported ratings, verification or sale claims.

The compact floating iPhone tab bar uses a solid aubergine selected state; every tab retains a 52px minimum hit height. Panels have 20px corners and photographs 18px corners. Controls remain at least 44px, input text stays at 16px and the bottom content reserve continues to include the safe area. The colour and typographic hierarchy continues through the numbered Add form, market, analytics, alerts and account destinations.

Route changes retain the outgoing visual while the new page settles over roughly 300ms, with direction-aware movement for going forward and back. Mobile dialogs open as bottom sheets and have a short visual exit; the real dialog closes and returns focus immediately. Buttons, switches and notifications have restrained feedback; search, currency and period changes do not replay the page entrance. iOS **Settings → Accessibility → Motion → Reduce Motion** disables this movement. Interrupted navigation, keyboard use and backgrounding clear transition visuals. The privacy screen covers the collection immediately when the app leaves the foreground.

`src/commerce-ui.css` and `src/commerce-motion.css` are loaded after the existing shared styles. The Debug bundle derives its resources from `index.html`, and the Xcode input/output lists include both stylesheets. The iOS workflow compares the bundled files with source and exercises the actual WebKit screens, offline edits and native exports. A hosted Release account picks up the shared interface when the web source is deployed; rebuilding the native shell alone does not deploy the hosted site.

## Explore the offline marketplace

**Buy** starts in **Demo** in the local iPhone build. Browse the bundled watch listings, search or filter by brand and price, inspect a piece and choose **Simulate offer**. **Sent offers** shows the simulated result. This flow needs no Mac, network connection, contact email or dealer account.

Submariner, Santos, Speedmaster and GMT-Master II demo listings each have three bundled reference photographs. Swipe horizontally, use the 44px pagination controls, or use the keyboard arrow keys to change the view. The count and selected control follow the visible photograph. These images are explicitly labelled **Reference photos · Demo**; live listings continue to show only the photograph supplied for that listing. Their reference-image provenance remains in `assets/sources.json`.

Every demonstration listing and proposal is labelled. Demo proposals are kept only for the current app session; **Reset demo** clears them, and reopening the app starts a fresh demonstration. Demo listings never enter the personal collection or the live marketplace, and simulated proposals never reach sellers or Talia. Choose **Live** explicitly to test the real local offer workflow described below.

## Test photo reviews and live offers

The collection, its photographs and demonstration listings work on the phone immediately. For **Live** offers and photo analysis, use Node 22.12 or later on the Mac and run `npm ci` from the repository.

- **Physical iPhone** — run `npm run iphone` and keep the terminal open. Join the same Wi-Fi on both devices. On the phone, tap the account icon, **Settings → Connect Mac**, and paste the temporary code from the terminal. Allow the local network prompt. If the Mac has several network interfaces, choose its Wi-Fi address with `npm run iphone -- --lan-address 192.168.1.20`, substituting its actual private IPv4 address. Restarting the service generates a new code.
- **Simulator** — run `npm start`. The app reaches the loopback service directly.
- **Second collector** — open `http://127.0.0.1:3000` in a separate browser profile on the Mac. Local offers are kept under `watchify/offers-db` in your user configuration directory.

1. In **Add a watch**, choose a reference and attach a photograph. **Analyse condition** sends the selected photo to the vision provider. Configure `OPENAI_API_KEY` and an available `OPENAI_VISION_MODEL` in the server's local `.env`, or use the server's existing authorised ChatGPT connection. Review the observations, choose the grade, declare any known polishing and save. Replacing or removing a photograph clears its assessment.
2. Select **Buy → Live**, then open the saved piece and choose **List for offers**. Add a personal photograph if the piece only has a catalogue image. Choose Watchify collectors, Talia dealers or both, enter a GBP asking price and supply the contact email for an agreed handover. Saving a watch in the collection alone keeps it private.
3. In the second collector account, open **Buy**, find the watch and submit a GBP offer. The owner can accept or decline under **Buy → My listings**. An acceptance reserves the piece, closes competing offers and reveals the two parties' contact emails to each other. Payment and delivery are arranged directly.
4. To test a real dealer session in your **local Talia CRM**, run its backend and sign in with full Exchange access. Configure the same random `WATCHIFY_DEALER_TOKEN` (at least 32 characters) on both servers and set the CRM backend's `WATCHIFY_DEALER_URL=http://127.0.0.1:3000/api/dealer-market`. Restart both. Run the CRM web frontend on a different port. Under **Exchange → Feed → Watchify collector watches**, bid on a piece shared with dealers and check the result in **Sent offers**.

The physical iPhone uses pinned TLS to the paired Mac. This listener accepts the collector endpoint only. The dealer endpoint remains on loopback. Hosted Watchify uses its existing Supabase Auth and the `20261203153000_collector_offers.sql` migration. Set `WATCHIFY_SUPABASE_SERVICE_KEY`, the vision provider key and the dealer connector token only in the Watchify server environment. The CRM receives only its dealer connector token. Each deployment has its own data and credentials.

## Hosted account mode

| Area | Source of truth |
| --- | --- |
| Sign-in and account access | The existing Watchify Supabase Auth project |
| Collection, optional purchase data, follows, alerts and preferences | The authenticated user's existing private cloud workspace |
| Design, navigation and Analytics calculations | The same deployed Watchify interface |
| Market catalogue and estimates | The same illustrative dataset used by the website |
| Photographs | The web upload pipeline, using the iPhone's system file/photo chooser |
| Valuation PDF and collection exports | The existing web generator, handed to the native share sheet |

Changes appear on another signed-in surface after the first device has saved and the receiving surface has refreshed its cloud workspace. Visible sessions check every **15 seconds**, and again when returning to the foreground, regaining focus or reconnecting. An active form, upload, export or unsaved edit defers incoming changes. Conflicting revisions retain the local copy for explicit recovery. No background task has been added that can promise updates while iOS suspends the app.

## Native project layout

- `Watchify/`: Swift source, app assets, `Info.plist` and `PrivacyInfo.xcprivacy`.
- `WatchifyTests/`: policy and boundary tests for the native navigation/export code.
- `Watchify.xcodeproj/`: checked-in Xcode project with a shared **Watchify** scheme.
- `DISTRIBUTION.md`: signed device build and TestFlight steps.

The Xcode project uses synchronised source folders: new Swift files in the app/test directories automatically join their matching target. `Info.plist` is excluded from copied resources and is processed as the app's property list. All frameworks are supplied by the iOS SDK.

## Native boundaries

In hosted mode, top-level web content is restricted to the canonical Watchify origin. The Debug local view permits only its bundled entry point and uses an ephemeral WebKit data store. Its separate native workspace file is written atomically and checked against the expected revision. App-bound domains and navigation checks work together; Supabase is reached by the website as an API subresource. App Transport Security remains at its HTTPS defaults, with no arbitrary-load exceptions. External destinations do not inherit the trusted app bridge.

The native download handler accepts the explicit export protocol from the selected trusted main frame. It validates names, supported content types, message sizes and file content before presenting a system share sheet. PDF and CSV exports are limited to 8 MiB; the Watchify recovery JSON envelope is limited to 32 MiB. It receives an export only when the user requests one; credentials and session tokens are not passed to Swift. Native export files use protected temporary storage and are removed when sharing finishes or is cancelled, with leftovers cleared on the next launch.

Password recovery opens the fixed Watchify recovery page in the iPhone's browser, where the user can request and follow the email link in the same browser context. The native recovery message carries neither an email address nor a token or arbitrary URL. After resetting the password, return to the app and sign in normally. WebKit's persistent app session and Safari's browser session are separate.

The system's normal file chooser supports photograph selection. Camera/photo purpose strings are present so an intentional camera or library action has an explanation. The app does not request unrelated location, microphone, tracking or notification permissions.

## Build verification

The workflow in `.github/workflows/watchify-ios.yml` is prepared to run on the official GitHub `macos-15` image with **Xcode 26.3** explicitly selected. It validates property lists, builds and runs the native policy, local storage and offline WebKit integration tests on an available iOS 26 iPhone simulator, compiles a Release app against the device SDK without signing, and retains the test result bundle and simulator app. Official actions are pinned to immutable commits; the job has read-only repository permissions and no signing secrets.

The **Watchify-Simulator.zip** CI artifact is a simulator build. It is not an IPA and cannot be installed on a physical iPhone or shared through TestFlight. A workflow file being present does not establish a successful build: inspect the exact commit's Actions result before claiming compilation or device testing.

This repository may be edited from Linux, but an Apple SDK/Xcode build must run on macOS. Linux syntax or metadata checks are not a substitute for a successful Xcode build.

## Privacy and distribution

`PrivacyInfo.xcprivacy` describes the current hosted account/workspace fields used for app functionality: account name, email, user ID, optional photos, recorded purchases, collection asset information and user notes. These fields are linked to the account; tracking is not declared. The native shell has no advertising or analytics SDK and does not directly call required-reason APIs. Revisit the manifest if the Swift code, hosted data collection or SDKs change. App Store Connect privacy answers and a real privacy-policy URL still need to reflect the complete deployed service, including its infrastructure.

`ITSAppUsesNonExemptEncryption` is `NO` for the present app's platform-provided HTTPS/TLS use. Reassess this setting if custom encryption or additional libraries are introduced.

TestFlight requires a signed build and access to the owner's Apple Developer/App Store Connect account. Those credentials and a distribution profile are not part of this repository. See [DISTRIBUTION.md](DISTRIBUTION.md) for the concrete handoff. The source project is not evidence of an Apple-approved build or an available TestFlight invitation.

### Primary references

- [Apple: WKWebView](https://developer.apple.com/documentation/webkit/wkwebview)
- [WebKit: app-bound domains and hybrid apps](https://webkit.org/blog/10882/app-bound-domains/)
- [Apple: file upload panel behaviour on iOS](https://developer.apple.com/documentation/webkit/wkuidelegate/webview(_:runopenpanelwith:initiatedbyframe:completionhandler:))
- [Apple: current App Store Connect SDK requirements](https://developer.apple.com/news/upcoming-requirements/?id=04282026a)
- [Official GitHub macOS 15 runner software](https://github.com/actions/runner-images/blob/main/images/macos/macos-15-Readme.md)
- [Apple: privacy manifest data categories](https://developer.apple.com/documentation/bundleresources/app-privacy-configuration/nsprivacycollecteddatatypes/nsprivacycollecteddatatype)
- [Apple: export-compliance property list key](https://developer.apple.com/documentation/bundleresources/information-property-list/itsappusesnonexemptencryption)
