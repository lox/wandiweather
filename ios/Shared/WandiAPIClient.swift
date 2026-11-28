import Foundation
import UIKit

public struct WandiSnapshot: Sendable {
    public let response: WidgetResponse
    public let watercolorImageData: Data?
    public let isFallback: Bool

    public init(response: WidgetResponse, watercolorImageData: Data?, isFallback: Bool = false) {
        self.response = response
        self.watercolorImageData = watercolorImageData
        self.isFallback = isFallback
    }
}

public actor WandiAPIClient {
    public static let shared = WandiAPIClient()

    private let session: URLSession
    private let decoder: JSONDecoder

    public init(session: URLSession? = nil) {
        if let session {
            self.session = session
        } else {
            let cfg = URLSessionConfiguration.default
            cfg.timeoutIntervalForRequest = 12
            cfg.timeoutIntervalForResource = 20
            self.session = URLSession(configuration: cfg)
        }
        self.decoder = WandiAPIClient.makeDecoder()
    }

    public static func makeDecoder() -> JSONDecoder {
        let dec = JSONDecoder()
        dec.dateDecodingStrategy = .custom { decoder in
            let container = try decoder.singleValueContainer()
            let raw = try container.decode(String.self)
            let isoFrac = ISO8601DateFormatter()
            isoFrac.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            if let date = isoFrac.date(from: raw) {
                return date
            }
            let iso = ISO8601DateFormatter()
            iso.formatOptions = [.withInternetDateTime]
            if let date = iso.date(from: raw) {
                return date
            }
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Invalid ISO8601 date: \(raw)")
        }
        return dec
    }

    public func fetchSnapshot(baseURL: URL = WidgetSharedStore.baseURL, hourlyHours: Int = 24) async -> WandiSnapshot {
        do {
            let response = try await fetchWidgetResponse(baseURL: baseURL, hourlyHours: hourlyHours)
            saveCachedResponse(response)
            let imageData = await fetchWatercolorImage(baseURL: baseURL, response: response)
            return WandiSnapshot(response: response, watercolorImageData: imageData, isFallback: false)
        } catch {
            if let cached = loadCachedResponse() {
                let imageData = loadCachedImage(forKey: cached.condition.key)
                return WandiSnapshot(response: cached, watercolorImageData: imageData, isFallback: true)
            }
            return WandiSnapshot(response: .sample, watercolorImageData: nil, isFallback: true)
        }
    }

    public func fetchWidgetResponse(baseURL: URL, hourlyHours: Int = 24) async throws -> WidgetResponse {
        var components = URLComponents(url: baseURL.appendingPathComponent("api/widget"), resolvingAgainstBaseURL: false)!
        components.queryItems = [URLQueryItem(name: "hours", value: "\(hourlyHours)")]

        let (data, httpResp) = try await session.data(from: components.url!)
        if let status = (httpResp as? HTTPURLResponse)?.statusCode {
            if status == 200 {
                return try decoder.decode(WidgetResponse.self, from: data)
            }
            // Graceful fallback for servers that haven't deployed /api/widget yet.
            if status == 404 {
                return try await fetchLegacyComposite(baseURL: baseURL, hourlyHours: hourlyHours)
            }
            throw URLError(.badServerResponse)
        }
        return try decoder.decode(WidgetResponse.self, from: data)
    }

    private func fetchWatercolorImage(baseURL: URL, response: WidgetResponse) async -> Data? {
        let cacheKey = response.condition.key
        if let cached = loadCachedImage(forKey: cacheKey) {
            return cached
        }

        let imageURL: URL
        if let rel = URL(string: response.imageURL, relativeTo: baseURL)?.absoluteURL {
            imageURL = rel
        } else {
            imageURL = baseURL.appendingPathComponent("weather-image")
        }

        do {
            let (data, resp) = try await session.data(from: imageURL)
            guard (resp as? HTTPURLResponse)?.statusCode == 200 else { return nil }
            let downscaled = Self.downsampleForWidget(data: data, maxWidth: 640) ?? data
            saveCachedImage(downscaled, forKey: cacheKey)
            return downscaled
        } catch {
            return loadAnyCachedImage()
        }
    }

    /// Ensures image bitmaps stay safely below WidgetKit's memory & pixel-area caps
    /// even when falling back to a full 1536x1024 PNG.
    public static func downsampleForWidget(data: Data, maxWidth: CGFloat) -> Data? {
        guard let image = UIImage(data: data) else { return nil }
        let pixelWidth = image.size.width * image.scale
        let pixelHeight = image.size.height * image.scale
        guard pixelWidth > 0, pixelHeight > 0 else { return nil }
        if pixelWidth <= maxWidth {
            return image.jpegData(compressionQuality: 0.85) ?? data
        }
        let targetW = maxWidth
        let targetH = (pixelHeight * targetW / pixelWidth).rounded()
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: targetW, height: targetH), format: format)
        let scaled = renderer.image { _ in
            image.draw(in: CGRect(x: 0, y: 0, width: targetW, height: targetH))
        }
        return scaled.jpegData(compressionQuality: 0.84)
    }

    // MARK: - Legacy API Fallback (/api/current + /api/hourly + /api/forecast)

    private func fetchLegacyComposite(baseURL: URL, hourlyHours: Int) async throws -> WidgetResponse {
        async let currentReq = session.data(from: baseURL.appendingPathComponent("api/current"))
        var hourlyComps = URLComponents(url: baseURL.appendingPathComponent("api/hourly"), resolvingAgainstBaseURL: false)!
        hourlyComps.queryItems = [URLQueryItem(name: "hours", value: "\(hourlyHours)")]
        async let hourlyReq = session.data(from: hourlyComps.url!)
        async let forecastReq = session.data(from: baseURL.appendingPathComponent("api/forecast"))

        let (currentData, _) = try await currentReq
        let current = try decoder.decode(LegacyCurrentResponse.self, from: currentData)

        let hourly: [HourlyForecastPoint]
        if let (hData, _) = try? await hourlyReq,
           let parsed = try? decoder.decode(LegacyHourlyResponse.self, from: hData) {
            hourly = parsed.hours
        } else {
            hourly = []
        }

        let daily: [WidgetDailyDay]
        if let (fData, _) = try? await forecastReq,
           let parsed = try? decoder.decode(LegacyForecastResponse.self, from: fData) {
            daily = parsed.days.prefix(5).map { d in
                WidgetDailyDay(
                    date: d.dateStr,
                    dayName: d.dayName,
                    dateStr: d.dateStr,
                    isToday: d.isToday,
                    tempMin: d.displayMin ?? d.wu?.tempMin?.floatValue ?? d.bom?.tempMin?.floatValue,
                    tempMax: d.displayMax ?? d.bom?.tempMax?.floatValue ?? d.wu?.tempMax?.floatValue,
                    precipChance: d.wu?.precipChance?.intValue ?? d.bom?.precipChance?.intValue,
                    precipDisplay: d.precipDisplay,
                    narrative: d.generatedNarrative
                )
            }
        } else {
            daily = []
        }

        let isNight = Self.isLikelyNightInMelbourne()
        let isRaining = (current.primary?.precipRate?.floatValue ?? 0) > 0
        let pm25 = current.airQuality?.pm25 ?? 0
        let hasAirWarn = ["poor", "unhealthy", "severe", "hazardous"].contains(current.airQuality?.categoryClass ?? "")
        let label = Self.shortLabel(from: current.todayForecast?.narrative) ?? (isRaining ? "Raining" : (isNight ? "Clear Night" : "Wandiligong"))
        let symbol = Self.inferSFSymbol(label: label, isRaining: isRaining, hasAirWarn: hasAirWarn, isNight: isNight)
        let condKey = "\(isRaining ? "light_rain" : "partly_cloudy")_\(isNight ? "night" : "day")_clear"

        let stations: [WidgetStation] = (current.allStations ?? []).map { sr in
            WidgetStation(
                id: sr.station.stationID,
                name: sr.station.name,
                elevation: sr.station.elevation,
                tier: sr.station.elevationTier,
                temp: sr.obs?.temp?.floatValue
            )
        }

        return WidgetResponse(
            location: "Wandiligong",
            updatedAt: current.lastUpdated ?? Date(),
            condition: WidgetCondition(
                key: condKey,
                base: isRaining ? "light_rain" : "partly_cloudy",
                timeOfDay: isNight ? "night" : "day",
                smoke: pm25 > 35 ? "smoke" : "clear",
                label: label,
                isNight: isNight,
                sfSymbol: symbol
            ),
            palette: isNight ? .alpineNight : .alpineDay,
            imageURL: "/weather-image",
            current: WidgetCurrent(
                temp: current.primary?.temp?.floatValue ?? current.valleyTemp,
                valleyTemp: current.valleyTemp,
                feelsLike: current.feelsLike,
                tempChangeRate: current.tempChangeRate,
                humidity: current.primary?.humidity?.intValue,
                dewpoint: current.primary?.dewpoint?.floatValue,
                pressure: current.primary?.pressure?.floatValue,
                windSpeed: current.primary?.windSpeed?.floatValue,
                windGust: current.primary?.windGust?.floatValue,
                windDir: current.primary?.windDir?.intValue.map(Self.compassDirection),
                precipRate: isRaining ? current.primary?.precipRate?.floatValue : nil,
                precipToday: current.todayStats?.hasRain == true ? current.todayStats?.rainTotal : current.primary?.precipTotal?.floatValue,
                isRaining: isRaining
            ),
            today: WidgetToday(
                forecastMin: current.todayForecast?.tempMin,
                forecastMax: current.todayForecast?.tempMax,
                observedMin: current.todayStats?.minTempValid == true ? current.todayStats?.minTemp : nil,
                observedMax: current.todayStats?.maxTempValid == true ? current.todayStats?.maxTemp : nil,
                observedMinTime: current.todayStats?.minTempTime,
                observedMaxTime: current.todayStats?.maxTempTime,
                precipChance: current.todayForecast?.precipChance ?? 0,
                precipDisplay: current.todayForecast?.precipDisplay,
                narrative: current.todayForecast?.narrative,
                nowcastApplied: current.todayForecast?.nowcastApplied ?? false,
                rain7d: current.rainHistory?.week,
                rain30d: current.rainHistory?.month
            ),
            inversion: current.inversion.map {
                WidgetInversion(
                    active: $0.active,
                    strength: $0.strength,
                    valleyAvg: $0.valleyAvg,
                    midAvg: $0.midAvg,
                    upperAvg: $0.upperAvg,
                    stations: stations
                )
            },
            airQuality: current.airQuality.map {
                WidgetAirQuality(
                    pm25: $0.pm25,
                    aqi: $0.hasRealTimeAQI ? $0.realTimeAQI : nil,
                    category: $0.category,
                    categoryClass: $0.categoryClass,
                    hasWarning: hasAirWarn,
                    observedAt: $0.observedAt
                )
            },
            fireDanger: current.fireDanger.map {
                WidgetFireDanger(
                    rating: $0.rating,
                    cssClass: "fdr-\($0.rating.lowercased())",
                    totalFireBan: $0.totalFireBan,
                    district: $0.district
                )
            },
            alerts: (current.alerts ?? []).map {
                WidgetAlert(
                    id: $0.id,
                    name: $0.name,
                    category: $0.category,
                    subCategory: $0.subCategory,
                    status: $0.status,
                    location: $0.location,
                    distanceKM: $0.distance,
                    severity: $0.severity,
                    urgent: $0.severity <= 1,
                    headline: $0.headline,
                    url: $0.url
                )
            },
            hourly: hourly,
            daily: daily,
            moon: current.moon.map {
                WidgetMoon(phase: $0.phase, illumination: $0.illumination, emoji: $0.emoji)
            }
        )
    }

    private static func isLikelyNightInMelbourne() -> Bool {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "Australia/Melbourne") ?? .current
        let hour = cal.component(.hour, from: Date())
        return hour < 6 || hour >= 20
    }

    private static func shortLabel(from narrative: String?) -> String? {
        guard let raw = narrative?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else { return nil }
        let first = raw.split(separator: ".").first.map(String.init) ?? raw
        return first.count <= 28 ? first : nil
    }

    private static func inferSFSymbol(label: String, isRaining: Bool, hasAirWarn: Bool, isNight: Bool) -> String {
        let lower = label.lowercased()
        if lower.contains("thunder") || lower.contains("storm") {
            return "cloud.bolt.rain.fill"
        }
        if isRaining || lower.contains("rain") || lower.contains("shower") {
            return "cloud.rain.fill"
        }
        if hasAirWarn || lower.contains("smoke") {
            return "smoke.fill"
        }
        if lower.contains("fog") || lower.contains("mist") {
            return "cloud.fog.fill"
        }
        if lower.contains("frost") || lower.contains("snow") {
            return "snowflake"
        }
        if lower.contains("overcast") || lower.contains("mostly cloudy") {
            return "cloud.fill"
        }
        if lower.contains("cloud") {
            return isNight ? "cloud.moon.fill" : "cloud.sun.fill"
        }
        return isNight ? "moon.stars.fill" : "sun.max.fill"
    }

    private static func compassDirection(_ deg: Int) -> String {
        let dirs = ["N","NNE","NE","ENE","E","ESE","SE","SSE","S","SSW","SW","WSW","W","WNW","NW","NNW"]
        let norm = ((deg % 360) + 360) % 360
        let idx = Int((Double(norm) + 11.25) / 22.5) % 16
        return dirs[idx]
    }

    // MARK: - Local Cache

    private func ensureCacheDir() -> URL {
        let dir = WidgetSharedStore.cacheDirectory
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    private func saveCachedResponse(_ response: WidgetResponse) {
        let url = ensureCacheDir().appendingPathComponent("widget_snapshot.json")
        let enc = JSONEncoder()
        enc.dateEncodingStrategy = .iso8601
        if let data = try? enc.encode(response) {
            try? data.write(to: url, options: .atomic)
        }
    }

    private func loadCachedResponse() -> WidgetResponse? {
        let url = ensureCacheDir().appendingPathComponent("widget_snapshot.json")
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? decoder.decode(WidgetResponse.self, from: data)
    }

    private func saveCachedImage(_ data: Data, forKey key: String) {
        let safe = key.replacingOccurrences(of: "/", with: "_")
        let url = ensureCacheDir().appendingPathComponent("watercolor_\(safe).jpg")
        try? data.write(to: url, options: .atomic)
    }

    private func loadCachedImage(forKey key: String) -> Data? {
        let safe = key.replacingOccurrences(of: "/", with: "_")
        let url = ensureCacheDir().appendingPathComponent("watercolor_\(safe).jpg")
        return try? Data(contentsOf: url)
    }

    private func loadAnyCachedImage() -> Data? {
        let dir = ensureCacheDir()
        guard let files = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil) else {
            return nil
        }
        return files.first(where: { $0.lastPathComponent.hasPrefix("watercolor_") }).flatMap { try? Data(contentsOf: $0) }
    }
}

// MARK: - Legacy API Decoding Structs

private struct SQLNullFloat: Decodable {
    let Float64: Double
    let Valid: Bool
    var floatValue: Double? { Valid ? Float64 : nil }
}

private struct SQLNullInt: Decodable {
    let Int64: Int
    let Valid: Bool
    var intValue: Int? { Valid ? Int64 : nil }
}

private struct LegacyObservation: Decodable {
    let Temp: SQLNullFloat?
    let Humidity: SQLNullInt?
    let Dewpoint: SQLNullFloat?
    let Pressure: SQLNullFloat?
    let WindSpeed: SQLNullFloat?
    let WindGust: SQLNullFloat?
    let WindDir: SQLNullInt?
    let PrecipRate: SQLNullFloat?
    let PrecipTotal: SQLNullFloat?

    var temp: SQLNullFloat? { Temp }
    var humidity: SQLNullInt? { Humidity }
    var dewpoint: SQLNullFloat? { Dewpoint }
    var pressure: SQLNullFloat? { Pressure }
    var windSpeed: SQLNullFloat? { WindSpeed }
    var windGust: SQLNullFloat? { WindGust }
    var windDir: SQLNullInt? { WindDir }
    var precipRate: SQLNullFloat? { PrecipRate }
    var precipTotal: SQLNullFloat? { PrecipTotal }
}

private struct LegacyStation: Decodable {
    let StationID: String
    let Name: String
    let Elevation: Double
    let ElevationTier: String
    var stationID: String { StationID }
    var name: String { Name }
    var elevation: Double { Elevation }
    var elevationTier: String { ElevationTier }
}

private struct LegacyStationReading: Decodable {
    let Station: LegacyStation
    let Obs: LegacyObservation?
    var station: LegacyStation { Station }
    var obs: LegacyObservation? { Obs }
}

private struct LegacyCurrentResponse: Decodable {
    struct InversionPayload: Decodable {
        let Active: Bool
        let Strength: Double
        let ValleyAvg: Double
        let MidAvg: Double
        let UpperAvg: Double
        var active: Bool { Active }
        var strength: Double { Strength }
        var valleyAvg: Double { ValleyAvg }
        var midAvg: Double { MidAvg }
        var upperAvg: Double { UpperAvg }
    }
    struct TodayForecastPayload: Decodable {
        let TempMax: Double
        let TempMin: Double
        let NowcastApplied: Bool
        let PrecipChance: Int
        let PrecipDisplay: String
        let Narrative: String
        var tempMax: Double { TempMax }
        var tempMin: Double { TempMin }
        var nowcastApplied: Bool { NowcastApplied }
        var precipChance: Int { PrecipChance }
        var precipDisplay: String { PrecipDisplay }
        var narrative: String { Narrative }
    }
    struct TodayStatsPayload: Decodable {
        let MinTemp: Double
        let MaxTemp: Double
        let MinTempValid: Bool
        let MaxTempValid: Bool
        let MinTempTime: String
        let MaxTempTime: String
        let RainTotal: Double
        let HasRain: Bool
        var minTemp: Double { MinTemp }
        var maxTemp: Double { MaxTemp }
        var minTempValid: Bool { MinTempValid }
        var maxTempValid: Bool { MaxTempValid }
        var minTempTime: String { MinTempTime }
        var maxTempTime: String { MaxTempTime }
        var rainTotal: Double { RainTotal }
        var hasRain: Bool { HasRain }
    }
    struct RainHistoryPayload: Decodable {
        let Week: Double
        let Month: Double
        var week: Double { Week }
        var month: Double { Month }
    }
    struct AirQualityPayload: Decodable {
        let ObservedAt: Date
        let PM25: Double
        let RealTimeAQI: Int
        let HasRealTimeAQI: Bool
        let Category: String
        let CategoryClass: String
        var observedAt: Date { ObservedAt }
        var pm25: Double { PM25 }
        var realTimeAQI: Int { RealTimeAQI }
        var hasRealTimeAQI: Bool { HasRealTimeAQI }
        var category: String { Category }
        var categoryClass: String { CategoryClass }
    }
    struct FireDangerPayload: Decodable {
        let Rating: String
        let TotalFireBan: Bool
        let District: String
        var rating: String { Rating }
        var totalFireBan: Bool { TotalFireBan }
        var district: String { District }
    }
    struct AlertPayload: Decodable {
        let ID: String
        let Category: String
        let SubCategory: String?
        let Name: String
        let Status: String?
        let Location: String?
        let Distance: Double
        let Severity: Int
        let Headline: String?
        let URL: String?
        var id: String { ID }
        var category: String { Category }
        var subCategory: String? { SubCategory }
        var name: String { Name }
        var status: String? { Status }
        var location: String? { Location }
        var distance: Double { Distance }
        var severity: Int { Severity }
        var headline: String? { Headline }
        var url: String? { URL }
    }
    struct MoonPayload: Decodable {
        let Phase: String
        let Illumination: Int
        let Emoji: String
        var phase: String { Phase }
        var illumination: Int { Illumination }
        var emoji: String { Emoji }
    }

    let Primary: LegacyObservation?
    let ValleyTemp: Double?
    let TempChangeRate: Double?
    let FeelsLike: Double?
    let AllStations: [LegacyStationReading]?
    let Inversion: InversionPayload?
    let TodayForecast: TodayForecastPayload?
    let TodayStats: TodayStatsPayload?
    let RainHistory: RainHistoryPayload?
    let AirQuality: AirQualityPayload?
    let LastUpdated: Date?
    let Moon: MoonPayload?
    let Alerts: [AlertPayload]?
    let FireDanger: FireDangerPayload?

    var primary: LegacyObservation? { Primary }
    var valleyTemp: Double? { ValleyTemp }
    var tempChangeRate: Double? { TempChangeRate }
    var feelsLike: Double? { FeelsLike }
    var allStations: [LegacyStationReading]? { AllStations }
    var inversion: InversionPayload? { Inversion }
    var todayForecast: TodayForecastPayload? { TodayForecast }
    var todayStats: TodayStatsPayload? { TodayStats }
    var rainHistory: RainHistoryPayload? { RainHistory }
    var airQuality: AirQualityPayload? { AirQuality }
    var lastUpdated: Date? { LastUpdated }
    var moon: MoonPayload? { Moon }
    var alerts: [AlertPayload]? { Alerts }
    var fireDanger: FireDangerPayload? { FireDanger }
}

private struct LegacyHourlyResponse: Decodable {
    let hours: [HourlyForecastPoint]
}

private struct LegacyForecastResponse: Decodable {
    struct ForecastItem: Decodable {
        let TempMax: SQLNullFloat?
        let TempMin: SQLNullFloat?
        let PrecipChance: SQLNullInt?
        var tempMax: SQLNullFloat? { TempMax }
        var tempMin: SQLNullFloat? { TempMin }
        var precipChance: SQLNullInt? { PrecipChance }
    }
    struct Day: Decodable {
        let DayName: String
        let DateStr: String
        let IsToday: Bool
        let WU: ForecastItem?
        let BOM: ForecastItem?
        let display_max: Double?
        let display_min: Double?
        let generated_narrative: String?
        let precip_display: String?

        var dayName: String { DayName }
        var dateStr: String { DateStr }
        var isToday: Bool { IsToday }
        var wu: ForecastItem? { WU }
        var bom: ForecastItem? { BOM }
        var displayMax: Double? { display_max }
        var displayMin: Double? { display_min }
        var generatedNarrative: String? { generated_narrative }
        var precipDisplay: String? { precip_display }
    }
    let Days: [Day]
    var days: [Day] { Days }
}
