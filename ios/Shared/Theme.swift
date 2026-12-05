import SwiftUI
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
