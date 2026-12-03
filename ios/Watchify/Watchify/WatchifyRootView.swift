import SwiftUI

enum WatchifyAppearance {
    static let paper = Color("WatchifyBackground")
    static let ink = Color(red: 24 / 255, green: 41 / 255, blue: 35 / 255)
    static let panel = Color(red: 232 / 255, green: 235 / 255, blue: 222 / 255)
    static let muted = Color(red: 79 / 255, green: 92 / 255, blue: 80 / 255)
    static let accent = Color("AccentColor")
}

@MainActor
struct WatchifyRootView: View {
    @StateObject private var session = WatchifyWebSession()
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        ZStack {
            WatchifyAppearance.paper.ignoresSafeArea()
            WatchifyWebView(session: session)
                .ignoresSafeArea(.container, edges: .bottom)
                .accessibilityHidden(session.blocksContent || session.showsPrivacyShield)

            if session.blocksContent {
                connectionView
                    .transition(.opacity)
            }

            if session.showsPrivacyShield {
                WatchifyAppearance.paper.ignoresSafeArea()
                VStack(spacing: 12) {
                    wordmark
                    Text("Private collection")
                        .font(.callout)
                        .foregroundStyle(WatchifyAppearance.muted)
                }
                .accessibilityElement(children: .combine)
            }
        }
        .safeAreaInset(edge: .top, spacing: 0) {
            if !session.blocksContent && !session.showsPrivacyShield {
                if session.isOffline {
                    HStack(alignment: .top, spacing: 9) {
                        Image(systemName: "wifi.slash")
                        Text("Offline. Keep Watchify open until your changes are saved.")
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .font(.footnote)
                    .foregroundStyle(WatchifyAppearance.ink)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(WatchifyAppearance.panel)
                    .accessibilityElement(children: .combine)
                } else if let notice = session.notice {
                    HStack(alignment: .top, spacing: 9) {
                        Text(notice).fixedSize(horizontal: false, vertical: true)
                        Spacer(minLength: 0)
                        Button { session.clearNotice() } label: {
                            Image(systemName: "xmark")
                        }
                        .accessibilityLabel("Dismiss notice")
                        .padding(4)
                    }
                    .font(.footnote)
                    .foregroundStyle(WatchifyAppearance.ink)
                    .padding(12)
                    .background(WatchifyAppearance.panel)
                }
            }
        }
        .onAppear { session.handleScenePhase(scenePhase) }
        .onChange(of: scenePhase) { _, phase in session.handleScenePhase(phase) }
    }

    private var wordmark: some View {
        HStack(spacing: 8) {
            Canvas { context, size in
                let w = size.width, h = size.height
                var path = Path()
                path.move(to: CGPoint(x: w * 0.05, y: h * 0.30))
                path.addLine(to: CGPoint(x: w * 0.27, y: h * 0.83))
                path.addLine(to: CGPoint(x: w * 0.50, y: h * 0.40))
                path.addLine(to: CGPoint(x: w * 0.73, y: h * 0.83))
                path.addLine(to: CGPoint(x: w * 0.95, y: h * 0.30))
                path.move(to: CGPoint(x: w * 0.50, y: h * 0.07))
                path.addLine(to: CGPoint(x: w * 0.50, y: h * 0.19))
                context.stroke(path, with: .color(WatchifyAppearance.accent), lineWidth: 2.5)
            }
            .frame(width: 32, height: 32)
            Text("Watchify")
                .font(.system(.title, design: .default, weight: .semibold))
                .tracking(-1.5)
        }
        .foregroundStyle(WatchifyAppearance.ink)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Watchify")
    }

    private var connectionView: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                wordmark
                Divider()

                if let failure = session.failure {
                    Image(systemName: failure.symbol)
                        .font(.system(size: 30, weight: .light))
                        .foregroundStyle(WatchifyAppearance.accent)
                        .accessibilityHidden(true)
                    Text(failure.title)
                        .font(.system(.largeTitle, design: .default, weight: .semibold))
                        .foregroundStyle(WatchifyAppearance.ink)
                    Text(session.isLocal ? "Reopen the collection saved on this iPhone." : failure.message)
                        .font(.body)
                        .lineSpacing(5)
                        .foregroundStyle(WatchifyAppearance.muted)
                    Button(action: session.retry) {
                        Text(failure.retryLabel)
                            .font(.body.weight(.semibold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 15)
                    }
                    .foregroundStyle(WatchifyAppearance.paper)
                    .background(WatchifyAppearance.ink, in: RoundedRectangle(cornerRadius: 7))
                    .accessibilityHint("Reopens your saved Watchify workspace.")
                } else {
                    Text(session.isLocal ? "Opening your collection" : session.isOffline ? "A connection is needed." : "Opening your collection")
                        .font(.system(.largeTitle, design: .default, weight: .semibold))
                        .foregroundStyle(WatchifyAppearance.ink)
                    Text(session.isLocal ? "Reading the collection saved on this iPhone." : session.isOffline
                         ? "Connect to the internet to open your Watchify account."
                         : "Opening your private Watchify workspace.")
                        .font(.body)
                        .foregroundStyle(WatchifyAppearance.muted)
                    ProgressView()
                        .tint(WatchifyAppearance.accent)
                        .accessibilityLabel("Opening Watchify")
                }
            }
            .padding(28)
            .frame(maxWidth: 520, alignment: .leading)
            .frame(maxWidth: .infinity, minHeight: 420, alignment: .center)
        }
        .background(WatchifyAppearance.paper.ignoresSafeArea())
        .accessibilityElement(children: .contain)
    }
}
