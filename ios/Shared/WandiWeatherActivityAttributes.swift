import ActivityKit
import Foundation

public struct WandiWeatherActivityAttributes: ActivityAttributes, Sendable {
    public enum EventKind: String, Codable, Sendable, CaseIterable, Identifiable {
        case rain
        case smoke
        case emergency
        case inversion

        public var id: String { rawValue }

        public var title: String {
            switch self {
            case .rain:      return "Rain Watch"
            case .smoke:     return "Smoke Watch"
            case .emergency: return "VicEmergency"
            case .inversion: return "Valley Inversion"
            }
        }

        public var sfSymbol: String {
            switch self {
            case .rain:      return "cloud.rain.fill"
            case .smoke:     return "smoke.fill"
            case .emergency: return "exclamationmark.triangle.fill"
            case .inversion: return "arrow.up.and.down.text.horizontal"
            }
        }

        public var accentHex: String {
            switch self {
            case .rain:      return "#38bdf8"
            case .smoke:     return "#fb923c"
            case .emergency: return "#ef4444"
            case .inversion: return "#818cf8"
            }
        }
    }

    public struct ContentState: Codable, Hashable, Sendable {
        public let tempText: String
        public let headline: String
        public let subtitle: String
        public let primaryMetricLabel: String
        public let primaryMetricValue: String
        public let secondaryMetricLabel: String
        public let secondaryMetricValue: String
        public let sfSymbol: String
        public let accentHex: String
        public let progress: Double
        public let updatedAt: Date

        public init(
            tempText: String,
            headline: String,
            subtitle: String,
            primaryMetricLabel: String,
            primaryMetricValue: String,
            secondaryMetricLabel: String,
            secondaryMetricValue: String,
            sfSymbol: String,
            accentHex: String,
            progress: Double,
            updatedAt: Date
        ) {
            self.tempText = tempText
            self.headline = headline
            self.subtitle = subtitle
            self.primaryMetricLabel = primaryMetricLabel
            self.primaryMetricValue = primaryMetricValue
            self.secondaryMetricLabel = secondaryMetricLabel
            self.secondaryMetricValue = secondaryMetricValue
            self.sfSymbol = sfSymbol
            self.accentHex = accentHex
            self.progress = progress
            self.updatedAt = updatedAt
        }
    }

    public let location: String
    public let eventKind: EventKind

    public init(location: String = "Wandiligong", eventKind: EventKind) {
        self.location = location
        self.eventKind = eventKind
    }
}

public extension WidgetResponse {
    func liveActivityPayload(for kind: WandiWeatherActivityAttributes.EventKind) -> (WandiWeatherActivityAttributes, WandiWeatherActivityAttributes.ContentState) {
        let attrs = WandiWeatherActivityAttributes(location: location, eventKind: kind)
        switch kind {
        case .rain:
            let rate = current.precipRate ?? 0
            let total = current.precipToday ?? 0
            let wet = nextWetWindow
            let headline = current.isRaining
                ? String(format: "Raining %.1f mm/h in Wandi", rate)
                : (wet.map { "\($0.chance)% rain window ahead" } ?? "Watching rain radar")
            let subtitle = wet?.amountDisplay.map { "3h forecast: \($0) · \(today?.precipDisplay ?? "BOM")" }
                ?? (today?.narrative ?? "Wandiligong valley rainfall")
            return (attrs, .init(
                tempText: formattedTemp,
                headline: headline,
                subtitle: subtitle,
                primaryMetricLabel: current.isRaining ? "Rate" : "Chance",
                primaryMetricValue: current.isRaining ? String(format: "%.1fmm/h", rate) : "\(wet?.chance ?? (today?.precipChance ?? 0))%",
                secondaryMetricLabel: "Today",
                secondaryMetricValue: String(format: "%.1fmm", total),
                sfSymbol: kind.sfSymbol,
                accentHex: kind.accentHex,
                progress: min(1.0, max(0.12, Double(wet?.chance ?? (current.isRaining ? 90 : 25)) / 100.0)),
                updatedAt: updatedAt
            ))

        case .smoke:
            let pm = airQuality?.pm25 ?? 0
            let cat = airQuality?.category ?? "Clear"
            let aqiText = airQuality?.aqi.map { "\($0)" } ?? "—"
            return (attrs, .init(
                tempText: formattedTemp,
                headline: "Air Quality: \(cat)",
                subtitle: String(format: "Ecowitt valley sensor · PM2.5 %.1f µg/m³", pm),
                primaryMetricLabel: "PM2.5",
                primaryMetricValue: String(format: "%.0f", pm),
                secondaryMetricLabel: "AQI",
                secondaryMetricValue: aqiText,
                sfSymbol: kind.sfSymbol,
                accentHex: kind.accentHex,
                progress: min(1.0, max(0.08, pm / 100.0)),
                updatedAt: updatedAt
            ))

        case .emergency:
            if let alert = alerts.first {
                return (attrs, .init(
                    tempText: formattedTemp,
                    headline: "\(alert.name) · \(alert.location ?? "Nearby")",
                    subtitle: alert.headline ?? "\(alert.category) — \(alert.status ?? "Active")",
                    primaryMetricLabel: "Dist",
                    primaryMetricValue: String(format: "%.0fkm", alert.distanceKM),
                    secondaryMetricLabel: "Status",
                    secondaryMetricValue: alert.status ?? "Active",
                    sfSymbol: kind.sfSymbol,
                    accentHex: kind.accentHex,
                    progress: alert.urgent ? 0.92 : 0.55,
                    updatedAt: updatedAt
                ))
            }
            let fd = fireDanger
            return (attrs, .init(
                tempText: formattedTemp,
                headline: (fd?.totalFireBan == true ? "Total Fire Ban · " : "Fire Danger: ") + (fd?.displayRating ?? "Moderate"),
                subtitle: "\(fd?.district ?? "North East") district · No urgent VicEmergency alerts",
                primaryMetricLabel: "Rating",
                primaryMetricValue: fd?.displayRating ?? "Mod",
                secondaryMetricLabel: "TFB",
                secondaryMetricValue: (fd?.totalFireBan == true) ? "YES" : "No",
                sfSymbol: "flame.fill",
                accentHex: kind.accentHex,
                progress: (fd?.totalFireBan == true) ? 0.9 : 0.4,
                updatedAt: updatedAt
            ))

        case .inversion:
            let strength = inversion?.strength ?? 0
            let valley = inversion?.valleyAvg ?? (current.displayTemp ?? 0)
            let upper = inversion?.upperAvg ?? valley
            let upperLabel = inversion?.upperLabel ?? "Upper"
            return (attrs, .init(
                tempText: formattedTemp,
                headline: inversion?.active == true
                    ? String(format: "Valley Inversion +%.1f°C", strength)
                    : "Elevation Profile Live",
                subtitle: String(format: "Valley %.1f° vs %@ %.1f°", valley, upperLabel, upper),
                primaryMetricLabel: "Valley",
                primaryMetricValue: String(format: "%.1f°", valley),
                secondaryMetricLabel: "Upper",
                secondaryMetricValue: String(format: "%.1f°", upper),
                sfSymbol: kind.sfSymbol,
                accentHex: kind.accentHex,
                progress: min(1.0, max(0.15, (strength + 2.0) / 8.0)),
                updatedAt: updatedAt
            ))
        }
    }

    var recommendedLiveActivityKind: WandiWeatherActivityAttributes.EventKind {
        if alerts.contains(where: \.urgent) || fireDanger?.totalFireBan == true {
            return .emergency
        }
        if current.isRaining || (nextWetWindow?.chance ?? 0) >= 50 {
            return .rain
        }
        if airQuality?.hasWarning == true || (airQuality?.pm25 ?? 0) >= 25 {
            return .smoke
        }
        if inversion?.active == true {
            return .inversion
        }
        return .rain
    }
}
