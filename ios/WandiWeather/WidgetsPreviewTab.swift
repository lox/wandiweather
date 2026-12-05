import SwiftUI

struct WidgetsPreviewTab: View {
    @Bindable var store: WeatherStore
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let palette = store.weather.palette
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    Text("Live previews of every WandiWeather widget for your Home Screen, Lock Screen, and StandBy.")
                        .font(.caption)
                        .foregroundStyle(palette.textMutedColor)

                    // Medium Interactive Widget
                    sectionLabel("HOME SCREEN · MEDIUM (INTERACTIVE)", palette: palette)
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
                    .shadow(color: .black.opacity(0.16), radius: 10, y: 4)

                    // Small + Lock Screen side-by-side
                    sectionLabel("SMALL (HOME / STANDBY / CARPLAY) & LOCK SCREEN", palette: palette)
                    HStack(alignment: .top, spacing: 14) {
                        SmallWidgetContentView(snapshot: store.snapshot)
                            .frame(width: 160, height: 160)
                            .background {
                                WatercolorBackdropView(
                                    imageData: store.snapshot.watercolorImageData,
                                    palette: palette,
                                    scrimOpacity: 0.50
                                )
                            }
                            .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
                            .shadow(color: .black.opacity(0.16), radius: 10, y: 4)

                        VStack(alignment: .leading, spacing: 10) {
                            LockScreenRectangularView(response: store.weather)
                                .padding(10)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(Color(hex: "#111827"), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                                .foregroundStyle(.white)
                                .environment(\.colorScheme, .dark)

                            HStack(spacing: 10) {
                                LockScreenCircularView(response: store.weather)
                                    .frame(width: 58, height: 58)
                                    .background(Color(hex: "#111827"), in: Circle())
                                    .foregroundStyle(.white)
                                    .environment(\.colorScheme, .dark)

                                LockScreenUVCircularView(response: store.weather)
                                    .frame(width: 58, height: 58)
                                    .background(Color(hex: "#111827"), in: Circle())
                                    .foregroundStyle(.white)
                                    .environment(\.colorScheme, .dark)
                            }

                            VStack(alignment: .leading, spacing: 2) {
                                Text("LOCK INLINE")
                                    .font(.system(size: 9, weight: .bold))
                                    .foregroundStyle(palette.textMutedColor)
                                Text(store.weather.inlineLockScreenText)
                                    .font(.caption2.weight(.semibold))
                                    .foregroundStyle(palette.textColor)
                                    .lineLimit(2)
                            }
                        }
                    }

                    // Large Widget
                    sectionLabel("HOME SCREEN · LARGE POSTCARD", palette: palette)
                    LargeWidgetContentView(snapshot: store.snapshot)
                        .frame(height: 344)
                        .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 24, style: .continuous)
                                .stroke(palette.cardBorderColor, lineWidth: 1)
                        )
                        .shadow(color: .black.opacity(0.14), radius: 10, y: 4)
                }
                .padding(16)
            }
            .background(palette.backgroundColor.ignoresSafeArea())
            .navigationTitle("Widget Gallery")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }
                }
            }
        }
    }

    private func sectionLabel(_ text: String, palette: WidgetPalette) -> some View {
        Text(text)
            .font(.caption2.weight(.bold))
            .tracking(0.6)
            .foregroundStyle(palette.textMutedColor)
    }
}
