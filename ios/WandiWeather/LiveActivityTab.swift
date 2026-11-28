import SwiftUI

struct LiveActivityTab: View {
    @Bindable var store: WeatherStore

    var body: some View {
        let palette = store.weather.palette
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("DYNAMIC ISLAND & LOCK SCREEN")
                            .font(.caption2.weight(.bold))
                            .tracking(0.6)
                            .foregroundStyle(palette.textMutedColor)
                        Text("Start an event-driven Live Activity to track Wandiligong rain, smoke, valley inversions, or VicEmergency alerts across Dynamic Island, Lock Screen, StandBy, Apple Watch Smart Stack, and Mac menu bar.")
                            .font(.subheadline)
                            .foregroundStyle(palette.textColor)
                    }

                    if let active = store.activeActivityKind {
                        HStack {
                            Label("\(active.title) is live", systemImage: active.sfSymbol)
                                .font(.subheadline.weight(.bold))
                                .foregroundStyle(.white)
                            Spacer()
                            Button("End") {
                                Task { await store.endAllLiveActivities() }
                            }
                            .font(.caption.weight(.bold))
                            .padding(.horizontal, 12)
                            .padding(.vertical, 6)
                            .background(.white.opacity(0.2), in: Capsule())
                            .foregroundStyle(.white)
                        }
                        .padding(14)
                        .background(Color(hex: active.accentHex), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                    }

                    VStack(spacing: 10) {
                        ForEach(WandiWeatherActivityAttributes.EventKind.allCases) { kind in
                            let (attrs, state) = store.weather.liveActivityPayload(for: kind)
                            VStack(alignment: .leading, spacing: 10) {
                                HStack {
                                    Label(kind.title, systemImage: kind.sfSymbol)
                                        .font(.headline.weight(.bold))
                                        .foregroundStyle(Color(hex: kind.accentHex))
                                    Spacer()
                                    if kind == store.weather.recommendedLiveActivityKind {
                                        Text("RECOMMENDED")
                                            .font(.system(size: 9, weight: .bold))
                                            .padding(.horizontal, 7)
                                            .padding(.vertical, 3)
                                            .background(Color(hex: kind.accentHex).opacity(0.18), in: Capsule())
                                            .foregroundStyle(Color(hex: kind.accentHex))
                                    }
                                    Button(store.activeActivityKind == kind ? "Restart" : "Start Live") {
                                        Task { await store.startLiveActivity(kind: kind) }
                                    }
                                    .buttonStyle(.borderedProminent)
                                    .tint(Color(hex: kind.accentHex))
                                    .controlSize(.small)
                                }

                                // Live preview of the Lock Screen / Watch Smart Stack banner
                                LiveActivityBannerView(attributes: attrs, state: state)
                                    .background(Color(hex: "#0f172a"), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                            }
                            .padding(14)
                            .background(palette.cardColor, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 16, style: .continuous)
                                    .stroke(palette.cardBorderColor, lineWidth: 1)
                            )
                        }
                    }

                    if let status = store.statusMessage {
                        Text(status)
                            .font(.caption)
                            .foregroundStyle(palette.textMutedColor)
                            .padding(.horizontal, 4)
                    }

                    VStack(alignment: .leading, spacing: 6) {
                        Text("ALSO INCLUDED")
                            .font(.caption2.weight(.bold))
                            .tracking(0.6)
                            .foregroundStyle(palette.textMutedColor)
                        Label("Control Center & Action Button: Add 'Refresh WandiWeather' control.", systemImage: "switch.2")
                            .font(.caption)
                            .foregroundStyle(palette.textColor)
                        Label("Siri & Shortcuts: Say 'Check Wandiligong weather in WandiWeather'.", systemImage: "sparkles")
                            .font(.caption)
                            .foregroundStyle(palette.textColor)
                    }
                    .padding(14)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(palette.cardColor, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(palette.cardBorderColor, lineWidth: 1))
                }
                .padding(16)
            }
            .background(palette.backgroundColor.ignoresSafeArea())
            .navigationTitle("Live Activities")
            .navigationBarTitleDisplayMode(.inline)
        }
    }
}
