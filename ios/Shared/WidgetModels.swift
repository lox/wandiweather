import Foundation

public struct WidgetResponse: Codable, Sendable, Equatable {
    public let location: String
    public let updatedAt: Date
    public let condition: WidgetCondition
    public let palette: WidgetPalette
    public let imageURL: String
    public let current: WidgetCurrent
    public let today: WidgetToday?
    public let inversion: WidgetInversion?
    public let airQuality: WidgetAirQuality?
    public let fireDanger: WidgetFireDanger?
    public let alerts: [WidgetAlert]
    public let hourly: [HourlyForecastPoint]
    public var history: [TemperatureReading]?
    public var historyGapSeconds: TimeInterval?
    public let daily: [WidgetDailyDay]
    public let moon: WidgetMoon?

    enum CodingKeys: String, CodingKey {
        case location
        case updatedAt = "updated_at"
        case condition
        case palette
        case imageURL = "image_url"
        case current
        case today
        case inversion
        case airQuality = "air_quality"
        case fireDanger = "fire_danger"
        case alerts
        case hourly
        case history
        case historyGapSeconds = "history_gap_seconds"
        case daily
        case moon
    }
}

public struct TemperatureReading: Codable, Sendable, Equatable {
    public let time: Date
    public let temp: Double
}

public struct WidgetCondition: Codable, Sendable, Equatable {
    public let key: String
    public let base: String
    public let timeOfDay: String
    public let smoke: String
    public let label: String
    public let isNight: Bool
    public let sfSymbol: String

    enum CodingKeys: String, CodingKey {
        case key, base, smoke, label
        case timeOfDay = "time_of_day"
        case isNight = "is_night"
        case sfSymbol = "sf_symbol"
    }
}

public struct WidgetPalette: Codable, Sendable, Equatable {
    public let background: String
    public let card: String
    public let cardBorder: String
    public let text: String
    public let textMuted: String
    public let accent: String
    public let accentAlt: String

    enum CodingKeys: String, CodingKey {
        case background, card, text, accent
        case cardBorder = "card_border"
        case textMuted = "text_muted"
        case accentAlt = "accent_alt"
    }

    public static let alpineDay = WidgetPalette(
        background: "#edf2f7",
        card: "#fcfdff",
        cardBorder: "#d2dce8",
        text: "#162030",
        textMuted: "#506278",
        accent: "#1d63b8",
        accentAlt: "#c2562d"
    )
}

public struct WidgetCurrent: Codable, Sendable, Equatable {
    public let temp: Double?
    public let valleyTemp: Double?
    public let feelsLike: Double?
    public let tempChangeRate: Double?
    public let humidity: Int?
    public let dewpoint: Double?
    public let pressure: Double?
    public let windSpeed: Double?
    public let windGust: Double?
    public let windDir: String?
    public let uv: Double?
    public let uvValidUntil: Date?
    public let precipRate: Double?
    public let precipToday: Double?
    public let isRaining: Bool

    enum CodingKeys: String, CodingKey {
        case temp, humidity, dewpoint, pressure, uv
        case valleyTemp = "valley_temp"
        case feelsLike = "feels_like"
        case tempChangeRate = "temp_change_rate"
        case windSpeed = "wind_speed"
        case windGust = "wind_gust"
        case windDir = "wind_dir"
        case uvValidUntil = "uv_valid_until"
        case precipRate = "precip_rate"
        case precipToday = "precip_today"
        case isRaining = "is_raining"
    }

    public var displayTemp: Double? { temp ?? valleyTemp }
}

public struct WidgetToday: Codable, Sendable, Equatable {
    public let forecastMin: Double?
    public let forecastMax: Double?
    public let observedMin: Double?
    public let observedMax: Double?
    public let observedMinTime: String?
    public let observedMaxTime: String?
    public let observedMaxUV: Double?
    public let observedMaxUVTime: String?
    public let forecastUVMax: Double?
    public let uvPeakTime: Date?
    public let uvCategory: String?
    public let uvStartTime: Date?
    public let uvEndTime: Date?
    public let precipChance: Int
    public let precipDisplay: String?
    public let narrative: String?
    public let nowcastApplied: Bool
    public let rain7d: Double?
    public let rain30d: Double?

    enum CodingKeys: String, CodingKey {
        case narrative
        case forecastMin = "forecast_min"
        case forecastMax = "forecast_max"
        case observedMin = "observed_min"
        case observedMax = "observed_max"
        case observedMinTime = "observed_min_time"
        case observedMaxTime = "observed_max_time"
        case observedMaxUV = "observed_max_uv"
        case observedMaxUVTime = "observed_max_uv_time"
        case forecastUVMax = "forecast_uv_max"
        case uvPeakTime = "uv_peak_time"
        case uvCategory = "uv_category"
        case uvStartTime = "uv_start_time"
        case uvEndTime = "uv_end_time"
        case precipChance = "precip_chance"
        case precipDisplay = "precip_display"
        case nowcastApplied = "nowcast_applied"
        case rain7d = "rain_7d"
        case rain30d = "rain_30d"
    }
}

public struct WidgetInversion: Codable, Sendable, Equatable {
    public let active: Bool
    public let strength: Double
    public let valleyAvg: Double
    public let midAvg: Double
    public let upperAvg: Double
    public let stations: [WidgetStation]?

    enum CodingKeys: String, CodingKey {
        case active, strength, stations
        case valleyAvg = "valley_avg"
        case midAvg = "mid_avg"
        case upperAvg = "upper_avg"
    }
}

public struct WidgetStation: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let elevation: Double
    public let tier: String
    public let temp: Double?
}

public struct WidgetAirQuality: Codable, Sendable, Equatable {
    public let pm25: Double
    public let aqi: Int?
    public let category: String
    public let categoryClass: String
    public let hasWarning: Bool
    public let observedAt: Date

    enum CodingKeys: String, CodingKey {
        case pm25, aqi, category
        case categoryClass = "category_class"
        case hasWarning = "has_warning"
        case observedAt = "observed_at"
    }
}

public struct WidgetFireDanger: Codable, Sendable, Equatable {
    public let rating: String
    public let cssClass: String
    public let totalFireBan: Bool
    public let district: String

    enum CodingKeys: String, CodingKey {
        case rating, district
        case cssClass = "css_class"
        case totalFireBan = "total_fire_ban"
    }

    public var isElevated: Bool {
        totalFireBan || ["HIGH", "EXTREME", "CATASTROPHIC"].contains(rating.uppercased())
    }

    public var displayRating: String {
        rating.replacingOccurrences(of: "_", with: " ").capitalized
    }
}

public struct WidgetAlert: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let category: String
    public let subCategory: String?
    public let status: String?
    public let location: String?
    public let distanceKM: Double
    public let severity: Int
    public let urgent: Bool
    public let headline: String?
    public let url: String?

    enum CodingKeys: String, CodingKey {
        case id, name, category, status, location, severity, urgent, headline, url
        case subCategory = "sub_category"
        case distanceKM = "distance_km"
    }

    public var displayTitle: String {
        let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmedName.isEmpty { return trimmedName }
        if let sub = subCategory?.trimmingCharacters(in: .whitespacesAndNewlines), !sub.isEmpty {
            return sub
        }
        return category.isEmpty ? "Local Incident" : category
    }
}

public enum WandiClock {
    public static let melbourneTimeZone = TimeZone(identifier: "Australia/Melbourne") ?? .current
    static let calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = melbourneTimeZone
        return calendar
    }()

    private static let hourStyle: Date.FormatStyle = {
        var style = Date.FormatStyle.dateTime.hour(.defaultDigits(amPM: .abbreviated))
        style.timeZone = melbourneTimeZone
        return style
    }()

    private static let timeStyle: Date.FormatStyle = {
        var style = Date.FormatStyle.dateTime.hour(.defaultDigits(amPM: .abbreviated)).minute()
        style.timeZone = melbourneTimeZone
        return style
    }()

    private static let lockDateStyle: Date.FormatStyle = {
        var style = Date.FormatStyle.dateTime.weekday(.wide).day().month(.wide)
        style.timeZone = melbourneTimeZone
        return style
    }()

    private static let lockTimeStyle: Date.FormatStyle = {
        var style = Date.FormatStyle.dateTime.hour(.defaultDigits(amPM: .omitted)).minute()
        style.timeZone = melbourneTimeZone
        return style
    }()

    public static func hourLabel(_ date: Date) -> String {
        date.formatted(hourStyle)
    }

    public static func shortTime(_ date: Date) -> String {
        date.formatted(timeStyle)
    }

    public static func lockScreenDate(_ date: Date) -> String {
        date.formatted(lockDateStyle)
    }

    public static func lockScreenTime(_ date: Date) -> String {
        date.formatted(lockTimeStyle)
    }
}

public struct HourlyForecastPoint: Codable, Sendable, Equatable, Identifiable {
    public let time: Date
    public let isNight: Bool
    public let temp: Double?
    public let feelsLike: Double?
    public let dewpoint: Double?
    public let humidity: Int?
    public let uv: Double?
    public let precipChance: Int?
    public let precipMin: Double?
    public let precipMax: Double?
    public let precipWindowHours: Int?
    public let precipWindowEnd: Date?
    public let windSpeed: Double?
    public let windGust: Double?
    public let windDir: String?

    public var id: Date { time }

    enum CodingKeys: String, CodingKey {
        case time, temp, dewpoint, humidity, uv
        case isNight = "is_night"
        case feelsLike = "feels_like"
        case precipChance = "precip_chance"
        case precipMin = "precip_min"
        case precipMax = "precip_max"
        case precipWindowHours = "precip_window_hours"
        case precipWindowEnd = "precip_window_end"
        case windSpeed = "wind_speed"
        case windGust = "wind_gust"
        case windDir = "wind_dir"
    }
}

public struct WidgetDailyDay: Codable, Sendable, Equatable, Identifiable {
    public var condition: String?
    public var sfSymbol: String?
    public let date: String
    public let dayName: String
    public let dateStr: String
    public let isToday: Bool
    public let tempMin: Double?
    public let tempMax: Double?
    public let precipChance: Int?
    public let precipDisplay: String?
    public let narrative: String?
    public let uvMax: Double?
    public let uvCategory: String?

    public var id: String { date }

    public var rainLabel: String {
        var parts: [String] = []
        if let precipChance { parts.append("\(precipChance)% rain") }
        if let amount = precipDisplay, !amount.isEmpty {
            parts.append(amount.replacingOccurrences(of: " ?mm$", with: " mm", options: .regularExpression))
        }
        return parts.isEmpty ? "Rain unavailable" : parts.joined(separator: " · ")
    }

    enum CodingKeys: String, CodingKey {
        case date, narrative, condition
        case sfSymbol = "sf_symbol"
        case dayName = "day_name"
        case dateStr = "date_str"
        case isToday = "is_today"
        case tempMin = "temp_min"
        case tempMax = "temp_max"
        case precipChance = "precip_chance"
        case precipDisplay = "precip_display"
        case uvMax = "uv_max"
        case uvCategory = "uv_category"
    }
}

public struct WidgetMoon: Codable, Sendable, Equatable {
    public let phase: String
    public let illumination: Int
    public let emoji: String
}

// MARK: - Derived View Helpers

public struct StatusPill: Identifiable, Sendable, Equatable {
    public enum Tone: Sendable, Equatable {
        case emergency, warning, rain, uvLow, uvModerate, uvHigh, uvVeryHigh, uvExtreme, inversion, info
    }

    public let id: String
    public let icon: String
    public let text: String
    public let tone: Tone
}

/// Australian UV Index risk categories (ARPANSA / Bureau of Meteorology standard).
public enum UVCategory: String, Sendable, Equatable {
    case low
    case moderate
    case high
    case veryHigh
    case extreme

    public static func forIndex(_ uv: Double) -> UVCategory {
        let rounded = max(0, Int(uv.rounded()))
        switch rounded {
        case 0...2:  return .low
        case 3...5:  return .moderate
        case 6...7:  return .high
        case 8...10: return .veryHigh
        default:     return .extreme
        }
    }

    public var label: String {
        switch self {
        case .low:      return "Low"
        case .moderate: return "Moderate"
        case .high:     return "High"
        case .veryHigh: return "Very High"
        case .extreme:  return "Extreme"
        }
    }

    public var pillTone: StatusPill.Tone {
        switch self {
        case .low:      return .uvLow
        case .moderate: return .uvModerate
        case .high:     return .uvHigh
        case .veryHigh: return .uvVeryHigh
        case .extreme:  return .uvExtreme
        }
    }
}

public struct UVSummary: Sendable, Equatable {
    public static let scaleMax: Double = 11.0

    public let liveUV: Double?
    public let isNight: Bool
    public let isStale: Bool

    public var badgeLabel: String {
        if isStale { return "UV stale" }
        return liveUV == nil ? "No UV data" : "UV now"
    }

    public var roundedIndex: Int? {
        liveUV.map { Int($0.rounded()) }
    }

    public var displayValue: String {
        roundedIndex.map(String.init) ?? "—"
    }

    public var gaugeValue: Double {
        min(Self.scaleMax, liveUV ?? 0)
    }

    public var category: UVCategory? {
        liveUV.map(UVCategory.forIndex)
    }

    /// Compact inline label (e.g. "UV: 8") shown during daytime when UV is available.
    public var compactLabel: String? {
        guard !isNight, let rounded = roundedIndex else { return nil }
        return "UV: \(rounded)"
    }
}

public struct RainWindowSummary: Identifiable, Sendable, Equatable {
    public var id: Date { end }
    public let start: Date
    public let end: Date
    public let chance: Int?
    public let minMM: Double?
    public let maxMM: Double?

    public var isWet: Bool { (chance ?? 0) >= 20 || amountDisplay != nil }

    public var summary: String {
        [chance.map { "\($0)%" }, amountDisplay].compactMap { $0 }.joined(separator: " · ")
    }

    public var amountDisplay: String? {
        guard let amount = maxMM ?? minMM, amount >= 0.05 else { return nil }
        let format = FloatingPointFormatStyle<Double>.number.precision(.fractionLength(0...1))
        if let minMM, minMM != amount {
            return "\(minMM.formatted(format))–\(amount.formatted(format))mm"
        }
        return "\(amount.formatted(format))mm"
    }
}

public struct ElevationTierSummary: Identifiable, Sendable, Equatable {
    public let id: String
    public let title: String
    public let shortTitle: String
    public let elevationLabel: String?
    public let temp: Double
    public let isInversionEndpoint: Bool
}

public extension WidgetInversion {
    private func preferredStations(tiers: Set<String>) -> [WidgetStation] {
        let matching = (stations ?? []).filter { tiers.contains($0.tier) }
        let reporting = matching.filter { $0.temp != nil }
        return reporting.isEmpty ? matching : reporting
    }

    private static func elevationLabel(for stations: [WidgetStation]) -> String? {
        let elevations = stations.map(\.elevation).filter { $0 > 0 }
        guard let minElev = elevations.min(), let maxElev = elevations.max() else { return nil }
        if minElev == maxElev {
            return "\(Int(minElev.rounded()))m"
        }
        let avg = elevations.reduce(0, +) / Double(elevations.count)
        return "~\(Int(avg.rounded()))m"
    }

    var upperLabel: String {
        let upper = preferredStations(tiers: ["upper"])
        if upper.count == 1 {
            let trimmed = upper[0].name.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty { return trimmed }
        }
        return "Upper"
    }

    var elevationTiers: [ElevationTierSummary] {
        let valleyStations = preferredStations(tiers: ["valley_floor", "local"])
        let midStations = (stations ?? []).filter { $0.tier == "mid_slope" && $0.temp != nil }
        let upperStations = preferredStations(tiers: ["upper"])

        var tiers = [
            ElevationTierSummary(
                id: "valley_floor",
                title: "Valley Floor",
                shortTitle: "Valley",
                elevationLabel: Self.elevationLabel(for: valleyStations),
                temp: valleyAvg,
                isInversionEndpoint: true
            )
        ]

        if !midStations.isEmpty {
            tiers.append(ElevationTierSummary(
                id: "mid_slope",
                title: "Mid-Slope",
                shortTitle: "Mid-Slope",
                elevationLabel: Self.elevationLabel(for: midStations),
                temp: midAvg,
                isInversionEndpoint: false
            ))
        }

        let upperTitle = upperLabel
        tiers.append(ElevationTierSummary(
            id: "upper",
            title: upperTitle,
            shortTitle: upperTitle,
            elevationLabel: Self.elevationLabel(for: upperStations),
            temp: upperAvg,
            isInversionEndpoint: true
        ))

        return tiers
    }
}

public extension WidgetResponse {
    var formattedTemp: String {
        guard let t = current.displayTemp else { return "--°" }
        return "\(Int(t.rounded()))°"
    }

    var formattedTempPrecise: String {
        guard let t = current.displayTemp else { return "--°" }
        return String(format: "%.1f°", t)
    }

    var highLowText: String? {
        let lo = today?.forecastMin ?? today?.observedMin
        let hi = today?.forecastMax ?? today?.observedMax
        guard let lo, let hi else { return nil }
        return "L:\(Int(lo.rounded()))°  H:\(Int(hi.rounded()))°"
    }

    var highLowWithUVText: String? {
        let parts = [highLowText, uvSummary.compactLabel].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: "  ")
    }

    var trendArrow: String? {
        guard let rate = current.tempChangeRate else { return nil }
        if rate >= 0.4 { return "↗" }
        if rate <= -0.4 { return "↘" }
        return "→"
    }

    var rainWindows: [RainWindowSummary] {
        let groups = Dictionary(grouping: hourly) { point in
            point.precipWindowEnd ?? point.time.addingTimeInterval(3600)
        }
        return groups.map { end, points in
            // The API trims elapsed hours but keeps the full window's total.
            let start = points.map { point in
                guard let until = point.precipWindowEnd, let hours = point.precipWindowHours else { return point.time }
                return until.addingTimeInterval(-Double(hours) * 3600)
            }.min()!
            return RainWindowSummary(start: start, end: end,
                                     chance: points.compactMap(\.precipChance).max(),
                                     minMM: points.compactMap(\.precipMin).max(),
                                     maxMM: points.compactMap(\.precipMax).max())
        }.sorted { $0.start < $1.start }
    }

    var nextWetWindow: RainWindowSummary? {
        rainWindows.first { ($0.chance ?? 0) >= 25 || $0.amountDisplay != nil }
    }

    var uvSummary: UVSummary { uvSummary(at: .now) }

    // Older cached responses have only the primary station's observation time.
    var uvValidUntil: Date? {
        current.uvValidUntil ?? current.uv.map { _ in updatedAt.addingTimeInterval(3600) }
    }

    func uvSummary(at date: Date) -> UVSummary {
        let stale = uvValidUntil.map { date > $0 || current.uv == nil } ?? false
        let liveUV = stale ? nil : current.uv.map { max(0, $0) }
        let isNight = condition.isNight && (liveUV ?? 0) < 0.5
        return UVSummary(liveUV: liveUV, isNight: isNight, isStale: stale)
    }

    /// The Valley screen shows urgent warnings in their own card, so its hero
    /// pills leave them out; widgets keep them through `statusPills`.
    func dashboardPills(at date: Date) -> [StatusPill] {
        var pills = statusPills.filter { !$0.id.hasPrefix("alert-") }
        let uv = uvSummary(at: date)
        guard !uv.isNight else { return pills }
        let reading: String
        if let index = uv.roundedIndex, let category = uv.category {
            reading = "\(index) · \(category.label)"
        } else {
            reading = uv.isStale ? "stale" : "unavailable"
        }
        pills.append(StatusPill(id: "uv", icon: "sun.max.fill", text: "UV now \(reading)", tone: uv.category?.pillTone ?? .info))
        let localDay = date.formatted(Date.ISO8601FormatStyle(timeZone: WandiClock.melbourneTimeZone).year().month().day())
        if let peak = today?.forecastUVMax, daily.contains(where: { $0.isToday && $0.date == localDay }) {
            let category = UVCategory.forIndex(peak)
            let time = today?.uvPeakTime.map { " around \(WandiClock.hourLabel($0).lowercased())" } ?? ""
            pills.append(StatusPill(id: "uv-peak", icon: "sun.max", text: "UV forecast peak \(Int(peak.rounded())) · \(category.label)\(time)", tone: category.pillTone))
        }
        return pills
    }

    var statusPills: [StatusPill] {
        var pills: [StatusPill] = []
        if let urgent = alerts.first(where: \.urgent) {
            pills.append(StatusPill(
                id: "alert-\(urgent.id)",
                icon: "exclamationmark.triangle.fill",
                text: "\(urgent.name) · \(Int(urgent.distanceKM.rounded()))km",
                tone: .emergency
            ))
        }
        if let fd = fireDanger, fd.isElevated {
            let label = fd.totalFireBan ? "TFB · \(fd.displayRating)" : "Fire: \(fd.displayRating)"
            pills.append(StatusPill(
                id: "fire",
                icon: "flame.fill",
                text: label,
                tone: fd.totalFireBan ? .emergency : .warning
            ))
        }
        if current.isRaining, let rate = current.precipRate {
            pills.append(StatusPill(
                id: "rain",
                icon: "cloud.rain.fill",
                text: String(format: "%.1f mm/h", rate),
                tone: .rain
            ))
        }
        if let aq = airQuality, aq.hasWarning || aq.pm25 >= 15 {
            pills.append(StatusPill(
                id: "aq",
                icon: "aqi.medium",
                text: String(format: "PM2.5 %.0f · %@", aq.pm25, aq.category),
                tone: aq.hasWarning ? .warning : .info
            ))
        }
        if let inv = inversion, inv.active {
            pills.append(StatusPill(
                id: "inv",
                icon: "arrow.up.and.down.text.horizontal",
                text: String(format: "Inversion +%.1f°", inv.strength),
                tone: .inversion
            ))
        }
        return pills
    }

    var inlineLockScreenText: String {
        var parts = ["\(formattedTemp) Wandi"]
        if let pill = statusPills.first {
            parts.append(pill.text)
        } else if let wet = nextWetWindow {
            parts.append("\(wet.summary) rain")
        } else if let uvLabel = uvSummary.compactLabel {
            parts.append(uvLabel)
        } else {
            parts.append(condition.label)
        }
        return parts.joined(separator: " · ")
    }

    static var sample: WidgetResponse {
        let now = Date()
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = WandiClock.melbourneTimeZone
        let baseHour = cal.date(bySettingHour: cal.component(.hour, from: now), minute: 0, second: 0, of: now) ?? now
        let uvStart = cal.date(bySettingHour: 8, minute: 40, second: 0, of: now)
        let uvEnd = cal.date(bySettingHour: 17, minute: 20, second: 0, of: now)
        let temps: [Double] = [8.4, 10.2, 12.6, 15.1, 17.4, 18.8, 19.2, 18.1, 16.0, 13.8, 11.9, 10.4]
        let uvs: [Double] = [5, 7, 9, 11, 10, 8, 5, 3, 1, 0, 0, 0]
        let chances: [Int] = [10, 10, 10, 20, 20, 20, 65, 65, 65, 40, 40, 40]
        let hourly: [HourlyForecastPoint] = (0..<12).map { idx in
            let t = baseHour.addingTimeInterval(Double(idx) * 3600)
            let blockEnd = baseHour.addingTimeInterval(Double(((idx / 3) + 1) * 3) * 3600)
            let wet = chances[idx] >= 50
            return HourlyForecastPoint(
                time: t,
                isNight: idx >= 9,
                temp: temps[idx],
                feelsLike: temps[idx] - 0.8,
                dewpoint: 6.2,
                humidity: 68,
                uv: uvs[idx],
                precipChance: chances[idx],
                precipMin: wet ? 2.0 : 0,
                precipMax: wet ? 6.0 : 0,
                precipWindowHours: 3,
                precipWindowEnd: blockEnd,
                windSpeed: 11.0,
                windGust: 20.0,
                windDir: "NW"
            )
        }

        return WidgetResponse(
            location: "Wandiligong",
            updatedAt: now.addingTimeInterval(-180),
            condition: WidgetCondition(
                key: "partly_cloudy_day_clear",
                base: "partly_cloudy",
                timeOfDay: "day",
                smoke: "clear",
                label: "Partly Cloudy",
                isNight: false,
                sfSymbol: "cloud.sun.fill"
            ),
            palette: .alpineDay,
            imageURL: "/weather-image?w=640&format=jpg&k=partly_cloudy_day_clear",
            current: WidgetCurrent(
                temp: 8.4,
                valleyTemp: 8.6,
                feelsLike: 7.4,
                tempChangeRate: 1.3,
                humidity: 82,
                dewpoint: 5.5,
                pressure: 1018.4,
                windSpeed: 7.2,
                windGust: 14.8,
                windDir: "NW",
                uv: 5.2,
                uvValidUntil: nil,
                precipRate: nil,
                precipToday: 0.8,
                isRaining: false
            ),
            today: WidgetToday(
                forecastMin: 5.2,
                forecastMax: 19.4,
                observedMin: 4.8,
                observedMax: 10.2,
                observedMinTime: "6:18 AM",
                observedMaxTime: "10:12 AM",
                observedMaxUV: 5.4,
                observedMaxUVTime: "10:10 AM",
                forecastUVMax: 11,
                uvPeakTime: nil,
                uvCategory: "extreme",
                uvStartTime: uvStart,
                uvEndTime: uvEnd,
                precipChance: 65,
                precipDisplay: "2–6 mm",
                narrative: "Cool valley morning with an early inversion, afternoon showers developing after 3 pm.",
                nowcastApplied: true,
                rain7d: 18.4,
                rain30d: 74.2
            ),
            inversion: WidgetInversion(
                active: true,
                strength: 4.0,
                valleyAvg: 8.5,
                midAvg: 0,
                upperAvg: 11.8,
                stations: [
                    WidgetStation(id: "IWANDI25", name: "Wandiligong (Primary)", elevation: 386, tier: "valley_floor", temp: 8.4),
                    WidgetStation(id: "IBRIGH180", name: "Bright", elevation: 313, tier: "valley_floor", temp: 8.6),
                    WidgetStation(id: "ISMOKO2", name: "Smoko", elevation: 464, tier: "upper", temp: 11.8),
                    WidgetStation(id: "IWANDI23", name: "Wandiligong (WH26)", elevation: 386, tier: "reference", temp: 9.8)
                ]
            ),
            airQuality: WidgetAirQuality(
                pm25: 6.4,
                aqi: 26,
                category: "Good",
                categoryClass: "good",
                hasWarning: false,
                observedAt: now.addingTimeInterval(-300)
            ),
            fireDanger: WidgetFireDanger(
                rating: "MODERATE",
                cssClass: "fdr-moderate",
                totalFireBan: false,
                district: "North East"
            ),
            alerts: [],
            hourly: hourly,
            daily: [
                WidgetDailyDay(date: "2026-11-28", dayName: "Today", dateStr: "Nov 28", isToday: true, tempMin: 5, tempMax: 19, precipChance: 65, precipDisplay: "2–6 mm", narrative: "Afternoon showers", uvMax: 11, uvCategory: "extreme"),
                WidgetDailyDay(date: "2026-11-29", dayName: "Sun", dateStr: "Nov 29", isToday: false, tempMin: 7, tempMax: 23, precipChance: 15, precipDisplay: nil, narrative: "Mostly sunny", uvMax: 12, uvCategory: "extreme"),
                WidgetDailyDay(date: "2026-11-30", dayName: "Mon", dateStr: "Nov 30", isToday: false, tempMin: 9, tempMax: 26, precipChance: 10, precipDisplay: nil, narrative: "Warm & clear", uvMax: 12, uvCategory: "extreme"),
                WidgetDailyDay(date: "2026-12-01", dayName: "Tue", dateStr: "Dec 1", isToday: false, tempMin: 11, tempMax: 21, precipChance: 80, precipDisplay: "8–15 mm", narrative: "Rain & storms", uvMax: 7, uvCategory: "high"),
                WidgetDailyDay(date: "2026-12-02", dayName: "Wed", dateStr: "Dec 2", isToday: false, tempMin: 6, tempMax: 18, precipChance: 30, precipDisplay: "1–3 mm", narrative: "Clearing showers", uvMax: nil, uvCategory: nil)
            ],
            moon: WidgetMoon(phase: "Waxing Gibbous", illumination: 74, emoji: "🌔")
        )
    }
}
