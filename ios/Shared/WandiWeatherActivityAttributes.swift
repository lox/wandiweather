import ActivityKit
import Foundation

public struct WandiWeatherActivityAttributes: ActivityAttributes, Sendable {
    public enum EventKind: String, Codable, Sendable, CaseIterable, Identifiable {
        case emergency
        case rain
        case smoke
        case inversion

        public var id: String { rawValue }

        public var title: String {
            switch self {
            case .emergency: return "VicEmergency"
            case .rain:      return "Rain Watch"
            case .smoke:     return "Smoke Watch"
            case .inversion: return "Frost / Inversion"
            }
        }

        public var watchRowTitle: String {
            switch self {
            case .emergency: return "VicEmergency & TFB"
            case .rain:      return "Rain & Storm Watch"
            case .smoke:     return "Smoke Spike (PM2.5)"
            case .inversion: return "Overnight Frost / Inv"
            }
        }

        public var sfSymbol: String {
            switch self {
            case .emergency: return "exclamationmark.triangle.fill"
            case .rain:      return "cloud.rain.fill"
            case .smoke:     return "smoke.fill"
            case .inversion: return "snowflake"
            }
        }

        public var accentHex: String {
            switch self {
            case .emergency: return "#ef4444"
            case .rain:      return "#38bdf8"
            case .smoke:     return "#fb923c"
            case .inversion: return "#818cf8"
            }
        }
    }

    /// Mirrors Go's `apns.ContentState` 1:1 so APNs push-to-start and push-to-update
    /// payloads decode cleanly inside ActivityKit without Apple-epoch Date ambiguity.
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
        public let scaleLabel: String?
        public let scaleFraction: Double?
        public let updatedAtUnix: Int
        public let source: String

        public var updatedDate: Date {
            Date(timeIntervalSince1970: TimeInterval(updatedAtUnix))
        }

        public var isAPNSLive: Bool {
            source == "apns"
        }

        /// Short single-line value for Dynamic Island's compact trailing slot so it never
        /// wraps or overflows even when sharing the island with another Live Activity.
        public var compactTrailingText: String {
            if secondaryMetricLabel == "TFB", secondaryMetricValue.uppercased() == "YES" {
                return "TFB"
            }
            switch primaryMetricValue.lowercased() {
            case "moderate":     return "Mod"
            case "extreme":      return "Ext"
            case "catastrophic": return "Cat"
            default:             return primaryMetricValue
            }
        }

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
            scaleLabel: String? = nil,
            scaleFraction: Double? = nil,
            updatedAtUnix: Int,
            source: String = "local"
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
            self.scaleLabel = scaleLabel
            self.scaleFraction = scaleFraction
            self.updatedAtUnix = updatedAtUnix
            self.source = source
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
    private static let melbourneHourFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(identifier: "Australia/Melbourne")
        f.dateFormat = "ha"
        f.amSymbol = "am"
        f.pmSymbol = "pm"
        return f
    }()

    /// The first forecast hour after this one under 30% rain chance, such as "7am".
    var rainEasingLabel: String? {
        for (idx, pt) in hourly.enumerated() where idx > 0 {
            if (pt.precipChance ?? 0) < 30 {
                return Self.melbourneHourFormatter.string(from: pt.time)
            }
        }
        return nil
    }

    func liveActivityPayload(
        for kind: WandiWeatherActivityAttributes.EventKind,
        source: String = "local"
    ) -> (WandiWeatherActivityAttributes, WandiWeatherActivityAttributes.ContentState) {
        let attrs = WandiWeatherActivityAttributes(location: location, eventKind: kind)
        let unix = Int(updatedAt.timeIntervalSince1970)

        switch kind {
        case .rain:
            // Mirrors the server's rainContentState (internal/apns/payload.go) for
            // pinned activities, without the gauge history the server has.
            let rate = current.precipRate ?? 0
            let total = current.precipToday ?? 0
            let headline: String
            let subtitle: String
            let symbol: String
            var primary = ("Now", "Dry")
            var scaleLabel: String?
            var scaleFraction: Double?
            if current.isRaining || rate > 0 {
                let (word, rainSymbol) = Self.rainIntensity(rate)
                headline = String(format: "%@ rain · %.1f mm/h", word, rate)
                subtitle = rainEasingLabel.map { "Forecast to ease around \($0)" } ?? "No break in the forecast yet"
                symbol = rainSymbol
                primary = ("Rate", String(format: "%.1fmm/h", rate))
            } else if let wet = nextWetWindow, wet.chance > 0 {
                let when = wet.start <= Date() ? "this hour" : "from \(Self.melbourneHourFormatter.string(from: wet.start))"
                let heavy = wet.minMM >= 5
                headline = (heavy ? "Heavy rain " : "Rain likely ") + when
                subtitle = "\(wet.chance)% chance" + (wet.amountDisplay.map { " · \($0.replacingOccurrences(of: "mm", with: " mm")) forecast" } ?? "")
                symbol = heavy ? "cloud.heavyrain.fill" : "cloud.rain.fill"
                primary = ("Chance", "\(wet.chance)%")
                scaleLabel = "Rain chance \(wet.chance)%"
                scaleFraction = min(1.0, max(0.05, Double(wet.chance) / 100.0))
            } else if total > 0 {
                headline = "Rain has stopped"
                subtitle = String(format: "%.1f mm today", total)
                symbol = "cloud.fill"
            } else {
                headline = "No rain forecast"
                subtitle = "Next 12 hours look dry"
                symbol = "cloud.fill"
            }

            return (attrs, .init(
                tempText: formattedTemp,
                headline: headline,
                subtitle: subtitle,
                primaryMetricLabel: primary.0,
                primaryMetricValue: primary.1,
                secondaryMetricLabel: "Today",
                secondaryMetricValue: String(format: "%.1fmm", total),
                sfSymbol: symbol,
                accentHex: kind.accentHex,
                scaleLabel: scaleLabel,
                scaleFraction: scaleFraction,
                updatedAtUnix: unix,
                source: source
            ))

        case .smoke:
            let pm = airQuality?.pm25 ?? 0
            let cat = airQuality?.category ?? "Clear"
            let aqiVal = airQuality?.aqi
            let aqiText = aqiVal.map { "\($0)" } ?? "—"
            let headline = pm >= 25 ? "Smoke rising · close windows" : "Air Quality: \(cat)"
            let subtitle: String
            if let aqiVal {
                subtitle = String(format: "Ecowitt valley · PM2.5 %.0f µg/m³ (AQI %d)", pm.rounded(), aqiVal)
            } else {
                subtitle = String(format: "Ecowitt valley · PM2.5 %.0f µg/m³", pm.rounded())
            }
            let scaleLabel = "AQI \(aqiText) · \(cat)"
            let scaleFraction = aqiVal.map { min(1.0, max(0.05, Double($0) / 200.0)) } ?? min(1.0, max(0.05, pm / 100.0))
            return (attrs, .init(
                tempText: formattedTemp,
                headline: headline,
                subtitle: subtitle,
                primaryMetricLabel: "PM2.5",
                primaryMetricValue: String(format: "%.0f", pm.rounded()),
                secondaryMetricLabel: "AQI",
                secondaryMetricValue: aqiText,
                sfSymbol: kind.sfSymbol,
                accentHex: kind.accentHex,
                scaleLabel: scaleLabel,
                scaleFraction: scaleFraction,
                updatedAtUnix: unix,
                source: source
            ))

        case .emergency:
            if let alert = alerts.first {
                let status = alert.status ?? "Active"
                let sub = alert.headline ?? String(format: "%.0f km away · %@", alert.distanceKM.rounded(), status)
                return (attrs, .init(
                    tempText: formattedTemp,
                    headline: "\(alert.name) · \(alert.location ?? "Nearby")",
                    subtitle: sub,
                    primaryMetricLabel: "Dist",
                    primaryMetricValue: String(format: "%.0fkm", alert.distanceKM.rounded()),
                    secondaryMetricLabel: "Status",
                    secondaryMetricValue: status,
                    sfSymbol: kind.sfSymbol,
                    accentHex: kind.accentHex,
                    scaleLabel: nil,
                    scaleFraction: nil,
                    updatedAtUnix: unix,
                    source: source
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
                scaleLabel: nil,
                scaleFraction: nil,
                updatedAtUnix: unix,
                source: source
            ))

        case .inversion:
            let strength = inversion?.strength ?? 0
            let valley = inversion?.valleyAvg ?? (current.displayTemp ?? 0)
            let upper = inversion?.upperAvg ?? valley
            let upperLabel = inversion?.upperLabel ?? "Upper"
            let upperElev = inversion?.stations?.first(where: { $0.tier == "upper" }).map { Int($0.elevation.rounded()) }

            let headline: String
            if valley <= 2.0 && inversion?.active == true {
                headline = String(format: "Frost risk · Valley %.1f° (+%.1f° inv)", valley, strength)
            } else if valley <= 2.0 {
                headline = String(format: "Frost risk · Valley floor %.1f°C", valley)
            } else if inversion?.active == true {
                headline = String(format: "Valley Inversion +%.1f°C", strength)
            } else {
                headline = String(format: "Valley %.1f° vs %@ %.1f°", valley, upperLabel, upper)
            }

            let subtitle: String
            if let upperElev, upperElev > 0 {
                subtitle = String(format: "Wandi floor %.1f° vs %@ %.1f° (%d m)", valley, upperLabel, upper, upperElev)
            } else {
                subtitle = String(format: "Wandi floor %.1f° vs %@ %.1f°", valley, upperLabel, upper)
            }

            return (attrs, .init(
                tempText: formattedTemp,
                headline: headline,
                subtitle: subtitle,
                primaryMetricLabel: "Valley",
                primaryMetricValue: String(format: "%.1f°", valley),
                secondaryMetricLabel: upperLabel,
                secondaryMetricValue: String(format: "%.1f°", upper),
                sfSymbol: kind.sfSymbol,
                accentHex: kind.accentHex,
                scaleLabel: nil,
                scaleFraction: nil,
                updatedAtUnix: unix,
                source: source
            ))
        }
    }

    /// NWS rain-rate bands, matching the server's rainIntensity.
    static func rainIntensity(_ rateMMH: Double) -> (String, String) {
        if rateMMH >= 7.6 { return ("Heavy", "cloud.heavyrain.fill") }
        if rateMMH >= 2.5 { return ("Moderate", "cloud.rain.fill") }
        return ("Light", "cloud.drizzle.fill")
    }

    /// Whether a watch's trigger still holds, mirroring the server's start rules in
    /// `matchesTrigger`. The app ends an auto-started activity whose trigger has
    /// cleared when the server has stopped updating it.
    func watchConditionActive(
        for kind: WandiWeatherActivityAttributes.EventKind,
        preferences: WatchPreferences,
        now: Date = Date()
    ) -> Bool {
        switch kind {
        case .rain:
            if current.isRaining || (current.precipRate ?? 0) > 0 { return true }
            let horizon = now.addingTimeInterval(3 * 3600)
            return rainWindows.contains { $0.start < horizon && $0.end > now && $0.chance >= 75 && $0.minMM >= 5 }
        case .smoke:
            return airQuality.map { $0.hasWarning || $0.pm25 >= preferences.smokeThresholdPM25 } ?? false
        case .emergency:
            return fireDanger?.totalFireBan == true
                || alerts.contains { $0.distanceKM <= preferences.emergencyRadiusKM }
        case .inversion:
            if preferences.frostMode == "inversion" {
                return inversion?.active == true && (inversion?.strength ?? 0) >= 3
            }
            let valley = current.valleyTemp ?? current.displayTemp
            return valley.map { $0 <= preferences.frostThresholdC } ?? false
        }
    }

    var hasActiveWatchCondition: Bool {
        alerts.contains(where: \.urgent)
            || fireDanger?.totalFireBan == true
            || current.isRaining
            || (nextWetWindow?.chance ?? 0) >= 60
            || airQuality?.hasWarning == true
            || (airQuality?.pm25 ?? 0) >= 25
            || (current.displayTemp ?? 99) <= 2.0
            || inversion?.active == true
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
        if (current.displayTemp ?? 99) <= 2.0 || inversion?.active == true {
            return .inversion
        }
        return .rain
    }
}
