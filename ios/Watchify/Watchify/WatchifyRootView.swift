import SwiftUI

enum WatchifyAppearance {
    static let paper = Color("WatchifyBackground")
    static let ink = Color(red: 51 / 255, green: 41 / 255, blue: 67 / 255)
    static let panel = Color(red: 241 / 255, green: 234 / 255, blue: 248 / 255)
    static let muted = Color(red: 105 / 255, green: 97 / 255, blue: 111 / 255)
    static let accent = Color("AccentColor")
}

private struct WatchifyPressStyle: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .opacity(configuration.isPressed ? 0.86 : 1)
            .scaleEffect(configuration.isPressed && !reduceMotion ? 0.985 : 1)
            .animation(reduceMotion ? nil : .easeOut(duration: 0.14), value: configuration.isPressed)
    }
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
                    .transition(.identity)
            }

            if session.showsPrivacyShield {
                ZStack {
                    WatchifyAppearance.paper.ignoresSafeArea()
                    VStack(spacing: 12) {
                        wordmark
                        Text("Private collection")
                            .font(.callout)
                            .foregroundStyle(WatchifyAppearance.muted)
                    }
                    .accessibilityElement(children: .combine)
                }
                .transition(.identity)
                .transaction { transaction in
                    // Collection content must be covered immediately when the app leaves the foreground.
                    transaction.animation = nil
                    transaction.disablesAnimations = true
                }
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
                    .padding(.horizontal, 20)
                    .padding(.vertical, 12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(WatchifyAppearance.panel)
                    .accessibilityElement(children: .combine)
                } else if let notice = session.notice {
                    HStack(alignment: .center, spacing: 9) {
                        Text(notice).fixedSize(horizontal: false, vertical: true)
                        Spacer(minLength: 0)
                        Button { session.clearNotice() } label: {
                            Image(systemName: "xmark")
                                .font(.system(size: 13, weight: .semibold))
                                .frame(width: 44, height: 44)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(WatchifyPressStyle())
                        .accessibilityLabel("Dismiss notice")
                    }
                    .font(.footnote)
                    .foregroundStyle(WatchifyAppearance.ink)
                    .padding(.leading, 20)
                    .padding(.trailing, 8)
                    .padding(.vertical, 6)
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
                .font(.system(.title2, design: .default, weight: .semibold))
                .tracking(-0.6)
        }
        .foregroundStyle(WatchifyAppearance.ink)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Watchify")
    }

    private var connectionView: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                wordmark
                Divider()

                if let failure = session.failure {
                    Image(systemName: failure.symbol)
                        .font(.system(size: 28, weight: .regular))
                        .foregroundStyle(WatchifyAppearance.accent)
                        .accessibilityHidden(true)
                    Text(failure.title)
                        .font(.system(.title2, design: .default, weight: .semibold))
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
                    .background(WatchifyAppearance.ink, in: RoundedRectangle(cornerRadius: 8))
                    .buttonStyle(WatchifyPressStyle())
                    .accessibilityHint("Reopens your saved Watchify workspace.")
                } else {
                    Text(session.isOffline ? "A connection is needed." : "Opening your collection")
                        .font(.system(.title2, design: .default, weight: .semibold))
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
            .padding(.horizontal, 20)
            .padding(.vertical, 28)
            .frame(maxWidth: 520, alignment: .leading)
            .frame(maxWidth: .infinity, minHeight: 420, alignment: .center)
        }
        .background(WatchifyAppearance.paper.ignoresSafeArea())
        .accessibilityElement(children: .contain)
    }
}
