import SwiftUI

struct WatchesTab: View {
    @Bindable var store: WeatherStore
    @State private var previewKind: WandiWeatherActivityAttributes.EventKind?

    private var selectedPreviewKind: WandiWeatherActivityAttributes.EventKind {
        previewKind ?? store.activeActivityKind ?? store.weather.recommendedLiveActivityKind
    }

    var body: some View {
        let w = store.weather
        let palette = w.palette
        let theme = AtmosphericTheme(palette: palette)

        NavigationStack {
            ZStack {
                AtmosphericCanvasBackdrop(
                    imageData: store.snapshot.watercolorImageData,
                    theme: theme,
                    scrollProgress: 0.25,
                    ambientBlur: 10
                )

                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        headerBar(theme: theme)

                        if let active = store.activeActivityKind {
                            HStack(spacing: 10) {
                                Image(systemName: active.sfSymbol)
                                    .font(.subheadline.weight(.bold))
                                    .foregroundStyle(.white)
                                Text("\(active.title) is live in Dynamic Island")
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(.white)
                                Spacer(minLength: 4)
                                Button("End") {
                                    Task { await store.endAllLiveActivities() }
                                }
                                .font(.caption.weight(.bold))
                                .padding(.horizontal, 12)
                                .padding(.vertical, 6)
                                .background(.white.opacity(0.22), in: Capsule())
                                .foregroundStyle(.white)
                                .buttonStyle(.plain)
                            }
                            .padding(14)
                            .background(
                                Color(hex: active.accentHex).opacity(0.90),
                                in: RoundedRectangle(cornerRadius: 20, style: .continuous)
                            )
                            .overlay(
                                RoundedRectangle(cornerRadius: 20, style: .continuous)
                                    .strokeBorder(.white.opacity(0.28), lineWidth: 0.75)
                            )
                        }

                        // Wallpaper-framed Lock Screen preview
                        lockScreenPreviewCard(w: w, theme: theme)

                        // Unified Liquid Glass grouped watch list
                        VStack(spacing: 0) {
                            ForEach(Array(WandiWeatherActivityAttributes.EventKind.allCases.enumerated()), id: \.element.id) { idx, kind in
                                if idx > 0 {
                                    Rectangle()
                                        .fill(theme.hairline)
                                        .frame(height: 0.5)
                                        .padding(.leading, 56)
                                }
                                watchRow(kind: kind, theme: theme)
                            }
                        }
                        .atmosphericGlassCard(theme: theme)

                        pushStatusBanner(theme: theme)

                        if let status = store.statusMessage {
                            Text(status)
                                .font(.caption)
                                .foregroundStyle(theme.secondaryText)
                                .padding(.horizontal, 6)
                        }

                        VStack(alignment: .leading, spacing: 8) {
                            Label("Also Included", systemImage: "sparkles")
                                .font(.footnote.weight(.semibold))
                                .foregroundStyle(theme.secondaryText)
                            Label("Control Center & Action Button: Add 'Refresh WandiWeather'.", systemImage: "switch.2")
                                .font(.caption)
                                .foregroundStyle(theme.primaryText)
                            Label("Siri & Shortcuts: Say 'Check Wandiligong weather in WandiWeather'.", systemImage: "mic.fill")
                                .font(.caption)
                                .foregroundStyle(theme.primaryText)
                        }
                        .padding(16)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .atmosphericGlassCard(theme: theme)
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 8)
                    .padding(.bottom, 76)
                }
            }
            .toolbar(.hidden, for: .navigationBar)
        }
    }

    // MARK: - Header

    private func headerBar(theme: AtmosphericTheme) -> some View {
        HStack(alignment: .center) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Watches")
                    .font(.largeTitle.weight(.bold))
                    .foregroundStyle(.white)
                    .shadow(color: .black.opacity(0.28), radius: 6, y: 2)
                Text("Live Activities for Dynamic Island & Lock Screen")
                    .font(.caption)
                    .foregroundStyle(.white.opacity(0.84))
                    .shadow(color: .black.opacity(0.25), radius: 4, y: 1)
            }
            Spacer(minLength: 8)
            AtmosphericGlassCircleButton(
                systemImage: "square.grid.2x2",
                accessibilityLabel: "Widget Gallery"
            ) {
                store.showWidgetsSheet = true
            }
        }
        .padding(.bottom, 2)
    }

    // MARK: - Wallpaper-Framed Lock Screen Preview

    private func lockScreenPreviewCard(w: WidgetResponse, theme: AtmosphericTheme) -> some View {
        let (attrs, state) = w.liveActivityPayload(
            for: selectedPreviewKind,
            source: store.apnsServerConfigured == true ? "apns" : "local"
        )

        return ZStack {
            WatercolorBackdropView(
                imageData: store.snapshot.watercolorImageData,
                palette: w.palette,
                scrimOpacity: 0.44
            )

            VStack(spacing: 10) {
                VStack(spacing: 2) {
                    Text(WandiClock.lockScreenDate(w.updatedAt))
                        .font(.caption.weight(.medium))
                        .foregroundStyle(.white.opacity(0.88))
                    Text(WandiClock.lockScreenTime(w.updatedAt))
                        .font(.system(size: 40, weight: .bold, design: .rounded))
                        .monospacedDigit()
                        .foregroundStyle(.white)
                        .shadow(color: .black.opacity(0.30), radius: 6, y: 2)
                }
                .padding(.top, 6)

                LiveActivityBannerView(
                    attributes: attrs,
                    state: state,
                    showDismissButton: false
                )
                .background(
                    Color(hex: "#0f172a").opacity(0.86),
                    in: RoundedRectangle(cornerRadius: 20, style: .continuous)
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 20, style: .continuous)
                        .strokeBorder(.white.opacity(0.16), lineWidth: 0.75)
                )
            }
            .padding(14)
        }
        .clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 26, style: .continuous)
                .strokeBorder(.white.opacity(0.24), lineWidth: 0.75)
        )
        .shadow(color: .black.opacity(0.24), radius: 16, y: 8)
    }

    // MARK: - Grouped Watch Row

    private func watchRow(kind: WandiWeatherActivityAttributes.EventKind, theme: AtmosphericTheme) -> some View {
        let accent = Color(hex: kind.accentHex)
        let isEnabled = Binding<Bool>(
            get: { store.watchPreferences.isEnabled(for: kind) },
            set: { store.toggleWatch(kind, enabled: $0) }
        )
        let isSelected = selectedPreviewKind == kind
        let isPinned = store.activeActivityKind == kind

        return HStack(spacing: 12) {
            Image(systemName: kind.sfSymbol)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: 30, height: 30)
                .background(accent, in: RoundedRectangle(cornerRadius: 8, style: .continuous))

            VStack(alignment: .leading, spacing: 3) {
                Text(kind.watchRowTitle)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(theme.primaryText)

                HStack(spacing: 8) {
                    Button {
                        withAnimation(.snappy) { previewKind = kind }
                        store.cycleThreshold(for: kind)
                    } label: {
                        HStack(spacing: 3) {
                            Text(store.watchPreferences.thresholdLabel(for: kind))
                                .monospacedDigit()
                            Image(systemName: "chevron.down")
                                .font(.system(size: 9, weight: .bold))
                        }
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(theme.palette.accentColor)
                    }
                    .buttonStyle(.plain)

                    Text("·")
                        .font(.caption)
                        .foregroundStyle(theme.secondaryText)

                    Button {
                        withAnimation(.snappy) { previewKind = kind }
                        Task { await store.startLiveActivity(kind: kind) }
                    } label: {
                        Text(isPinned ? "Pinned live" : "Pin now")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(isPinned ? accent : theme.secondaryText)
                    }
                    .buttonStyle(.plain)
                }
            }

            Spacer(minLength: 4)

            Toggle("", isOn: isEnabled)
                .labelsHidden()
                .tint(accent)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 13)
        .background(isSelected ? accent.opacity(theme.isDark ? 0.12 : 0.08) : .clear)
        .contentShape(Rectangle())
        .onTapGesture {
            withAnimation(.snappy(duration: 0.2)) {
                previewKind = kind
            }
        }
    }

    // MARK: - Push Status Notice

    @ViewBuilder
    private func pushStatusBanner(theme: AtmosphericTheme) -> some View {
        let (icon, color, text): (String, Color, String) = {
            if !store.liveActivitiesEnabled {
                return ("exclamationmark.circle.fill", Color(hex: "#f59e0b"), "Live Activities are off in iOS Settings — enable them for auto-pushed watches.")
            }
            if store.apnsServerConfigured == true && store.hasPushToStartToken {
                return ("bolt.badge.checkmark.fill", Color(hex: "#22c55e"), "Auto-push live: server starts, updates every 5m, and ends watches while locked.")
            }
            if store.apnsServerConfigured == false {
                return ("bell.badge.fill", theme.palette.accentColor, "Watch preferences saved. Pin any watch above, or enable automatic alerts when valley conditions trigger.")
            }
            return ("bell.badge.fill", theme.palette.accentColor, "Choose which Wandiligong conditions wake Dynamic Island & Lock Screen automatically.")
        }()

        HStack(alignment: .top, spacing: 10) {
            Image(systemName: icon)
                .font(.caption.weight(.semibold))
                .foregroundStyle(color)
                .padding(.top, 2)
            Text(text)
                .font(.caption)
                .foregroundStyle(theme.secondaryText)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .atmosphericGlassCard(theme: theme, cornerRadius: 18)
    }
}
