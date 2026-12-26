import SwiftUI

struct WidgetsPreviewTab: View {
    @Bindable var store: WeatherStore
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let w = store.weather
        let palette = w.palette
        let theme = AtmosphericTheme(palette: palette)

        NavigationStack {
            ZStack {
                AtmosphericCanvasBackdrop(
                    imageData: store.snapshot.watercolorImageData,
                    theme: theme,
                    scrollProgress: 0.35,
                    ambientBlur: 14
                )

                ScrollView {
                    VStack(alignment: .leading, spacing: 18) {
                        headerBar(theme: theme)

                        // Realistic Home Screen preview frame (Interactive Medium + Small beside app icon grid)
                        VStack(alignment: .leading, spacing: 12) {
                            Label("Home Screen", systemImage: "apps.iphone")
                                .font(.footnote.weight(.semibold))
                                .foregroundStyle(theme.secondaryText)

                            MediumWidgetContentView(
                                snapshot: store.snapshot,
                                mode: store.previewWidgetMode,
                                interactive: false,
                                onSelectMode: { store.setWidgetMode($0) }
                            )
                            .frame(height: 162)
                            .background {
                                WatercolorBackdropView(
                                    imageData: store.snapshot.watercolorImageData,
                                    palette: palette,
                                    scrimOpacity: 0.56
                                )
                            }
                            .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
                            .shadow(color: .black.opacity(0.22), radius: 12, y: 5)

                            HStack(alignment: .center, spacing: 14) {
                                SmallWidgetContentView(snapshot: store.snapshot)
                                    .frame(width: 156, height: 156)
                                    .background {
                                        WatercolorBackdropView(
                                            imageData: store.snapshot.watercolorImageData,
                                            palette: palette,
                                            scrimOpacity: 0.50
                                        )
                                    }
                                    .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
                                    .shadow(color: .black.opacity(0.22), radius: 12, y: 5)

                                Spacer(minLength: 4)

                                // Subtle 2x2 iOS squircle icon grid for Home Screen scale context
                                homeScreenIconGrid(theme: theme)

                                Spacer(minLength: 4)
                            }
                        }
                        .padding(14)
                        .atmosphericGlassCard(theme: theme, cornerRadius: 26)

                        // Realistic Lock Screen wallpaper preview frame
                        VStack(alignment: .leading, spacing: 10) {
                            Label("Lock Screen & StandBy", systemImage: "lock.iphone")
                                .font(.footnote.weight(.semibold))
                                .foregroundStyle(theme.secondaryText)
                                .padding(.horizontal, 4)

                            lockScreenWidgetFrame(w: w, palette: palette)
                        }

                        // Large Watercolor Postcard Widget
                        VStack(alignment: .leading, spacing: 10) {
                            Label("Large Postcard", systemImage: "rectangle.portrait")
                                .font(.footnote.weight(.semibold))
                                .foregroundStyle(theme.secondaryText)
                                .padding(.horizontal, 4)

                            LargeWidgetContentView(snapshot: store.snapshot)
                                .frame(height: 344)
                                .clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous))
                                .overlay(
                                    RoundedRectangle(cornerRadius: 26, style: .continuous)
                                        .strokeBorder(theme.rimTop.opacity(0.6), lineWidth: 0.75)
                                )
                                .shadow(color: .black.opacity(0.22), radius: 14, y: 6)
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 14)
                    .padding(.bottom, 28)
                }
            }
            .toolbar(.hidden, for: .navigationBar)
        }
    }

    private func headerBar(theme: AtmosphericTheme) -> some View {
        HStack(alignment: .top, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Widgets")
                    .font(.title2.weight(.bold))
                    .foregroundStyle(.white)
                    .shadow(color: .black.opacity(0.28), radius: 6, y: 2)
                Text("Tap Hourly, Valley, or 3-Day inside the medium widget to preview modes.")
                    .font(.caption)
                    .foregroundStyle(.white.opacity(0.84))
            }
            Spacer(minLength: 6)
            Button("Done") { dismiss() }
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.white)
                .padding(.horizontal, 14)
                .padding(.vertical, 7)
                .background(Color.black.opacity(0.32), in: Capsule())
                .overlay(Capsule().strokeBorder(.white.opacity(0.26), lineWidth: 0.75))
                .buttonStyle(.plain)
        }
    }

    private func homeScreenIconGrid(theme: AtmosphericTheme) -> some View {
        let icons: [(String, Color)] = [
            ("calendar", Color(hex: "#3b82f6")),
            ("map.fill", Color(hex: "#22c55e")),
            ("camera.fill", Color(hex: "#f97316")),
            ("music.note", Color(hex: "#a855f7"))
        ]
        let cols = [GridItem(.fixed(50), spacing: 14), GridItem(.fixed(50), spacing: 14)]
        return LazyVGrid(columns: cols, spacing: 14) {
            ForEach(icons, id: \.0) { symbol, color in
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .fill(color.opacity(theme.isDark ? 0.30 : 0.22))
                    .frame(width: 50, height: 50)
                    .overlay(
                        Image(systemName: symbol)
                            .font(.system(size: 18, weight: .medium))
                            .foregroundStyle(.white.opacity(theme.isDark ? 0.55 : 0.75))
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .strokeBorder(.white.opacity(0.28), lineWidth: 0.75)
                    )
            }
        }
        .accessibilityHidden(true)
    }

    private func lockScreenWidgetFrame(w: WidgetResponse, palette: WidgetPalette) -> some View {
        ZStack {
            WatercolorBackdropView(
                imageData: store.snapshot.watercolorImageData,
                palette: palette,
                scrimOpacity: 0.48
            )

            VStack(spacing: 10) {
                Text(w.inlineLockScreenText)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.white.opacity(0.92))
                    .lineLimit(1)

                Text(WandiClock.lockScreenTime(w.updatedAt))
                    .font(.system(size: 46, weight: .bold, design: .rounded))
                    .monospacedDigit()
                    .foregroundStyle(.white)
                    .shadow(color: .black.opacity(0.30), radius: 6, y: 2)

                HStack(spacing: 10) {
                    LockScreenCircularView(response: w)
                        .frame(width: 58, height: 58)
                        .background(.ultraThinMaterial, in: Circle())
                        .environment(\.colorScheme, .dark)
                        .foregroundStyle(.white)

                    LockScreenUVCircularView(uv: w.uvSummary)
                        .frame(width: 58, height: 58)
                        .background(.ultraThinMaterial, in: Circle())
                        .environment(\.colorScheme, .dark)
                        .foregroundStyle(.white)

                    LockScreenRectangularView(response: w)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 9)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                        .environment(\.colorScheme, .dark)
                        .foregroundStyle(.white)
                }
            }
            .padding(16)
        }
        .clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 26, style: .continuous)
                .strokeBorder(.white.opacity(0.24), lineWidth: 0.75)
        )
        .shadow(color: .black.opacity(0.22), radius: 14, y: 6)
    }
}
