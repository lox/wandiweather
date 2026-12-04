import SwiftUI

struct WatchesTab: View {
    @Bindable var store: WeatherStore
    @State private var previewKind: WandiWeatherActivityAttributes.EventKind?

    private var selectedPreviewKind: WandiWeatherActivityAttributes.EventKind {
        previewKind ?? store.activeActivityKind ?? store.weather.recommendedLiveActivityKind
    }

    var body: some View {
        let palette = store.weather.palette
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    pushStatusBanner(palette: palette)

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
                            watchRow(kind: kind, palette: palette)
                        }
                    }

                    // Lock Screen preview for the currently active / tapped watch
                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            Text("LOCK SCREEN PREVIEW")
                                .font(.caption2.weight(.bold))
                                .tracking(0.6)
                                .foregroundStyle(palette.textMutedColor)
                            Spacer()
                            Text(selectedPreviewKind.title)
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(Color(hex: selectedPreviewKind.accentHex))
                        }
                        let (attrs, state) = store.weather.liveActivityPayload(
                            for: selectedPreviewKind,
                            source: store.apnsServerConfigured == true ? "apns" : "local"
                        )
                        LiveActivityBannerView(
                            attributes: attrs,
                            state: state,
                            showDismissButton: false
                        )
                        .background(Color(hex: "#0f172a"), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 16, style: .continuous)
                                .stroke(Color(hex: "#243042"), lineWidth: 1)
                        )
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
                        Label("Control Center & Action Button: Add 'Refresh WandiWeather'.", systemImage: "switch.2")
                            .font(.caption)
                            .foregroundStyle(palette.textColor)
                        Label("Siri & Shortcuts: Say 'Check Wandiligong weather in WandiWeather'.", systemImage: "sparkles")
                            .font(.caption)
                            .foregroundStyle(palette.textColor)
                    }
                    .padding(14)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(palette.cardColor, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(palette.cardBorderColor, lineWidth: 1))
                }
                .padding(16)
            }
            .background(palette.backgroundColor.ignoresSafeArea())
            .navigationTitle("Watches")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        store.showWidgetsSheet = true
                    } label: {
                        Image(systemName: "square.grid.2x2")
                    }
                    .accessibilityLabel("Widget Gallery")
                }
            }
        }
    }

    @ViewBuilder
    private func pushStatusBanner(palette: WidgetPalette) -> some View {
        let (icon, color, text): (String, Color, String) = {
            if !store.liveActivitiesEnabled {
                return ("exclamationmark.circle.fill", Color(hex: "#f59e0b"), "Live Activities are off in iOS Settings — enable them for auto-pushed watches.")
            }
            if store.apnsServerConfigured == true && store.hasPushToStartToken {
                return ("bolt.badge.checkmark.fill", Color(hex: "#22c55e"), "Auto-push live: server starts, updates every 5m, and ends watches while locked.")
            }
            if store.apnsServerConfigured == false {
                return ("bell.badge.fill", palette.accentColor, "Watch preferences saved. Pin any watch below, or enable automatic alerts when valley conditions trigger.")
            }
            return ("bell.badge.fill", palette.accentColor, "Choose which Wandiligong conditions wake Dynamic Island & Lock Screen automatically.")
        }()

        HStack(alignment: .top, spacing: 8) {
            Image(systemName: icon)
                .font(.caption.weight(.semibold))
                .foregroundStyle(color)
                .padding(.top, 2)
            Text(text)
                .font(.caption)
                .foregroundStyle(palette.textMutedColor)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(palette.cardColor, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .stroke(palette.cardBorderColor, lineWidth: 1)
        )
    }

    private func watchRow(kind: WandiWeatherActivityAttributes.EventKind, palette: WidgetPalette) -> some View {
        let accent = Color(hex: kind.accentHex)
        let isEnabled = Binding<Bool>(
            get: { store.watchPreferences.isEnabled(for: kind) },
            set: { store.toggleWatch(kind, enabled: $0) }
        )
        let isSelected = selectedPreviewKind == kind

        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: kind.sfSymbol)
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(accent)
                    .frame(width: 24)
                Text(kind.watchRowTitle)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(palette.textColor)
                Spacer()
                Toggle("", isOn: isEnabled)
                    .labelsHidden()
                    .tint(accent)
            }

            HStack(spacing: 8) {
                Button {
                    previewKind = kind
                    store.cycleThreshold(for: kind)
                } label: {
                    HStack(spacing: 4) {
                        Text("Trigger:")
                            .foregroundStyle(palette.textMutedColor)
                        Text(store.watchPreferences.thresholdLabel(for: kind))
                            .foregroundStyle(palette.textColor)
                            .monospacedDigit()
                    }
                    .font(.caption.weight(.medium))
                    .padding(.horizontal, 10)
                    .padding(.vertical, 6)
                    .background(palette.backgroundColor, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 8, style: .continuous)
                            .stroke(palette.cardBorderColor, lineWidth: 1)
                    )
                }
                .buttonStyle(.plain)

                Spacer()

                Button(store.activeActivityKind == kind ? "Pinned" : "Pin now") {
                    previewKind = kind
                    Task { await store.startLiveActivity(kind: kind) }
                }
                .font(.caption.weight(.semibold))
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(
                    store.activeActivityKind == kind ? accent.opacity(0.22) : palette.backgroundColor,
                    in: RoundedRectangle(cornerRadius: 8, style: .continuous)
                )
                .foregroundStyle(store.activeActivityKind == kind ? accent : palette.textColor)
                .overlay(
                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                        .stroke(store.activeActivityKind == kind ? accent.opacity(0.5) : palette.cardBorderColor, lineWidth: 1)
                )
                .buttonStyle(.plain)
            }
        }
        .padding(13)
        .background(palette.cardColor, in: RoundedRectangle(cornerRadius: 15, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 15, style: .continuous)
                .stroke(isSelected ? accent.opacity(0.55) : palette.cardBorderColor, lineWidth: 1)
        )
        .contentShape(RoundedRectangle(cornerRadius: 15, style: .continuous))
        .onTapGesture {
            previewKind = kind
        }
    }
}
