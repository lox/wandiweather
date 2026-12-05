import SwiftUI
import UIKit
import WidgetKit

public extension Color {
    init(hex: String) {
        let (r, g, b) = Self.rgbComponents(from: hex)
        self.init(.sRGB, red: r, green: g, blue: b, opacity: 1.0)
    }

    static func rgbComponents(from hex: String) -> (Double, Double, Double) {
        let cleaned = hex.trimmingCharacters(in: CharacterSet.alphanumerics.inverted)
        var int: UInt64 = 0
        Scanner(string: cleaned).scanHexInt64(&int)
        let r, g, b: UInt64
        switch cleaned.count {
        case 6:
            (r, g, b) = ((int >> 16) & 0xFF, (int >> 8) & 0xFF, int & 0xFF)
        default:
            (r, g, b) = (24, 34, 48)
        }
        return (Double(r) / 255.0, Double(g) / 255.0, Double(b) / 255.0)
    }
}

public extension WidgetPalette {
    var backgroundColor: Color { Color(hex: background) }
    var cardColor: Color { Color(hex: card) }
    var cardBorderColor: Color { Color(hex: cardBorder) }
    var textColor: Color { Color(hex: text) }
    var textMutedColor: Color { Color(hex: textMuted) }
    var accentColor: Color { Color(hex: accent) }
    var accentAltColor: Color { Color(hex: accentAlt) }

    /// Determines dark vs light surface polarity directly from the palette background's
    /// relative luminance so dark dawn/dusk palettes (e.g. `hot_dusk`, `clear_warm_dawn`)
    /// always pair with dark chrome and light text even when `condition.isNight` is false.
    var isDarkSurface: Bool {
        let (r, g, b) = Color.rgbComponents(from: background)
        let luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
        return luminance < 0.45
    }
}

public extension StatusPill.Tone {
    var backgroundColor: Color {
        switch self {
        case .emergency:  return Color(hex: "#b91c1c")
        case .warning:    return Color(hex: "#c2410c")
        case .rain:       return Color(hex: "#1d63b8")
        case .uvLow:      return Color(hex: "#16a34a")
        case .uvModerate: return Color(hex: "#ca8a04")
        case .uvHigh:     return Color(hex: "#ea580c")
        case .uvVeryHigh: return Color(hex: "#dc2626")
        case .uvExtreme:  return Color(hex: "#9333ea")
        case .inversion:  return Color(hex: "#4338ca")
        case .info:       return Color(hex: "#0f766e")
        }
    }
}

public extension UVCategory {
    static var spectrumGradient: Gradient {
        Gradient(colors: [
            Color(hex: "#22c55e"), // Low (0-2)
            Color(hex: "#eab308"), // Moderate (3-5)
            Color(hex: "#f97316"), // High (6-7)
            Color(hex: "#ef4444"), // Very High (8-10)
            Color(hex: "#a855f7")  // Extreme (11+)
        ])
    }
}

public extension Image {
    @ViewBuilder
    func wandiAccentedDesaturated() -> some View {
        if #available(iOS 26.0, *) {
            self.widgetAccentedRenderingMode(.desaturated)
        } else {
            self
        }
    }
}

// MARK: - Atmospheric Canvas Surface Tokens & Helpers

public struct AtmosphericTheme: Sendable {
    public let palette: WidgetPalette
    public let isDark: Bool

    public init(palette: WidgetPalette) {
        self.palette = palette
        self.isDark = palette.isDarkSurface
    }

    public var colorScheme: ColorScheme { isDark ? .dark : .light }
    public var primaryText: Color { isDark ? Color(hex: "#f8fafc") : palette.textColor }
    public var secondaryText: Color { isDark ? Color.white.opacity(0.68) : palette.textMutedColor }
    public var hairline: Color { isDark ? Color.white.opacity(0.12) : palette.textColor.opacity(0.10) }
    public var trackFill: Color { isDark ? Color.white.opacity(0.15) : palette.textColor.opacity(0.10) }
    public var glassTint: Color { isDark ? palette.cardColor.opacity(0.46) : Color.white.opacity(0.58) }
    public var rimTop: Color { isDark ? Color.white.opacity(0.24) : Color.white.opacity(0.92) }
    public var rimBottom: Color { isDark ? Color.white.opacity(0.05) : palette.textColor.opacity(0.08) }
    public var stickyBarTint: Color { isDark ? palette.backgroundColor.opacity(0.76) : palette.backgroundColor.opacity(0.80) }
}

/// Full-bleed Wandiligong watercolor valley backdrop that dissolves seamlessly into
/// the palette's atmospheric canvas and subtly blurs/scales as content scrolls.
public struct AtmosphericCanvasBackdrop: View {
    public let imageData: Data?
    public let theme: AtmosphericTheme
    public var scrollProgress: CGFloat = 0
    public var ambientBlur: CGFloat = 0

    public init(
        imageData: Data?,
        theme: AtmosphericTheme,
        scrollProgress: CGFloat = 0,
        ambientBlur: CGFloat = 0
    ) {
        self.imageData = imageData
        self.theme = theme
        self.scrollProgress = scrollProgress
        self.ambientBlur = ambientBlur
    }

    public var body: some View {
        let clamped = min(1, max(0, scrollProgress))
        let blurRadius = ambientBlur + clamped * 12
        let scale = 1.0 + clamped * 0.06 + (ambientBlur > 0 ? 0.05 : 0)

        GeometryReader { geo in
            let artHeight = max(420, geo.size.height * 0.56)
            ZStack(alignment: .top) {
                theme.palette.backgroundColor

                Group {
                    if let imageData, let uiImage = UIImage(data: imageData) {
                        Image(uiImage: uiImage)
                            .resizable()
                            .aspectRatio(contentMode: .fill)
                    } else {
                        LinearGradient(
                            colors: [
                                theme.palette.accentColor.opacity(theme.isDark ? 0.45 : 0.65),
                                theme.palette.backgroundColor
                            ],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                    }
                }
                .frame(width: geo.size.width, height: artHeight)
                .scaleEffect(scale, anchor: .top)
                .blur(radius: blurRadius)
                .clipped()

                // Sky legibility scrim + soft dissolve into the atmospheric canvas
                LinearGradient(
                    stops: [
                        .init(color: Color.black.opacity(theme.isDark ? 0.34 : 0.24), location: 0.00),
                        .init(color: Color.black.opacity(theme.isDark ? 0.16 : 0.14), location: 0.22),
                        .init(color: Color.black.opacity(theme.isDark ? 0.30 : 0.28), location: 0.36),
                        .init(color: theme.palette.backgroundColor.opacity(0.86), location: 0.50),
                        .init(color: theme.palette.backgroundColor, location: 0.62)
                    ],
                    startPoint: .top,
                    endPoint: .bottom
                )
            }
        }
        .ignoresSafeArea()
    }
}

/// Liquid Glass-style translucent card surface with a specular top hairline rim.
public struct AtmosphericGlassCardModifier: ViewModifier {
    let theme: AtmosphericTheme
    let cornerRadius: CGFloat
    let accentBorder: Color?

    public func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
        content
            .background {
                ZStack {
                    shape.fill(.ultraThinMaterial)
                    shape.fill(theme.glassTint)
                }
            }
            .overlay {
                if let accentBorder {
                    shape.strokeBorder(accentBorder.opacity(0.55), lineWidth: 1)
                } else {
                    shape.strokeBorder(
                        LinearGradient(
                            colors: [theme.rimTop, theme.rimBottom],
                            startPoint: .top,
                            endPoint: .bottom
                        ),
                        lineWidth: 0.75
                    )
                }
            }
            .shadow(color: Color.black.opacity(theme.isDark ? 0.20 : 0.07), radius: 14, y: 6)
    }
}

public extension View {
    func atmosphericGlassCard(
        theme: AtmosphericTheme,
        cornerRadius: CGFloat = 22,
        accentBorder: Color? = nil
    ) -> some View {
        modifier(AtmosphericGlassCardModifier(theme: theme, cornerRadius: cornerRadius, accentBorder: accentBorder))
    }
}

/// Circular translucent glass button for floating toolbars over watercolor artwork.
public struct AtmosphericGlassCircleButton: View {
    let systemImage: String
    let accessibilityLabel: String
    let isLightBar: Bool
    let isSpinning: Bool
    let action: () -> Void

    public init(
        systemImage: String,
        accessibilityLabel: String,
        isLightBar: Bool = false,
        isSpinning: Bool = false,
        action: @escaping () -> Void
    ) {
        self.systemImage = systemImage
        self.accessibilityLabel = accessibilityLabel
        self.isLightBar = isLightBar
        self.isSpinning = isSpinning
        self.action = action
    }

    public var body: some View {
        Button(action: action) {
            Group {
                if isSpinning {
                    ProgressView()
                        .controlSize(.small)
                        .tint(isLightBar ? Color(hex: "#162030") : .white)
                } else {
                    Image(systemName: systemImage)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(isLightBar ? Color(hex: "#162030") : .white)
                }
            }
            .frame(width: 36, height: 36)
            .background {
                ZStack {
                    Circle().fill(.ultraThinMaterial)
                    Circle().fill(isLightBar ? Color.white.opacity(0.55) : Color.black.opacity(0.26))
                }
            }
            .overlay {
                Circle().strokeBorder(
                    isLightBar ? Color.black.opacity(0.08) : Color.white.opacity(0.28),
                    lineWidth: 0.75
                )
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(accessibilityLabel)
    }
}

// MARK: - Instrument Math Helpers

public enum CompassDirection {
    /// Converts 16-point compass abbreviations (e.g. "E", "NW", "SSE") into clockwise degrees from North.
    public static func degrees(for label: String?) -> Double? {
        guard let raw = label?.trimmingCharacters(in: .whitespacesAndNewlines).uppercased(), !raw.isEmpty else {
            return nil
        }
        let table: [String: Double] = [
            "N": 0, "NNE": 22.5, "NE": 45, "ENE": 67.5,
            "E": 90, "ESE": 112.5, "SE": 135, "SSE": 157.5,
            "S": 180, "SSW": 202.5, "SW": 225, "WSW": 247.5,
            "W": 270, "WNW": 292.5, "NW": 315, "NNW": 337.5
        ]
        return table[raw]
    }
}

public enum AirQualityScale {
    /// Maps PM2.5 (µg/m³) onto a 0...1 gauge position calibrated to Australian air-quality bands
    /// (Good <12, Fair 12–25, Poor 25–50, Very Poor 50–100+).
    public static func normalizedPosition(pm25: Double) -> Double {
        let clamped = max(0, pm25)
        switch clamped {
        case ..<12:
            return (clamped / 12.0) * 0.25
        case ..<25:
            return 0.25 + ((clamped - 12.0) / 13.0) * 0.25
        case ..<50:
            return 0.50 + ((clamped - 25.0) / 25.0) * 0.25
        default:
            return min(1.0, 0.75 + ((clamped - 50.0) / 50.0) * 0.25)
        }
    }

    public static func indicatorColor(pm25: Double) -> Color {
        switch pm25 {
        case ..<12: return Color(hex: "#22c55e")
        case ..<25: return Color(hex: "#eab308")
        case ..<50: return Color(hex: "#f97316")
        default:    return Color(hex: "#ef4444")
        }
    }
}
