import Foundation
import XCTest
@testable import WandiWeather

final class WandiWeatherTests: XCTestCase {
    func testDailyRainDoesNotAssumeMissingMeansDry() throws {
        let json = """
        [
          {"date":"2026-12-23","day_name":"Wed","date_str":"Dec 23","is_today":true,"precip_chance":0},
          {"date":"2026-12-24","day_name":"Thu","date_str":"Dec 24","is_today":false},
          {"date":"2026-12-25","day_name":"Fri","date_str":"Dec 25","is_today":false,"precip_display":"2–5mm"},
          {"date":"2026-12-26","day_name":"Sat","date_str":"Dec 26","is_today":false,"precip_chance":7,"precip_display":"1 mm","condition":"Showers","sf_symbol":"cloud.rain.fill"}
        ]
        """
        let days = try JSONDecoder().decode([WidgetDailyDay].self, from: Data(json.utf8))
        XCTAssertEqual(days.map(\.rainLabel), ["0% rain", "Rain unavailable", "2–5 mm", "7% rain · 1 mm"])
        XCTAssertNil(days[0].condition)
        XCTAssertEqual(days[3].sfSymbol, "cloud.rain.fill")
    }

    func testDecodesGoWidgetJSONPayload() throws {
        let json = """
        {
          "location": "Wandiligong",
          "updated_at": "2026-11-28T10:05:00+11:00",
          "condition": {
            "key": "light_rain_day_clear",
            "base": "light_rain",
            "time_of_day": "day",
            "smoke": "clear",
            "label": "Light Rain",
            "is_night": false,
            "sf_symbol": "cloud.rain.fill"
          },
          "palette": {
            "background": "#eaeff4",
            "card": "#fafcfe",
            "card_border": "#d0dce8",
            "text": "#161f2a",
            "text_muted": "#4d5f72",
            "accent": "#1d63b8",
            "accent_alt": "#b45309"
          },
          "image_url": "/weather-image?w=640&format=jpg&k=light_rain_day_clear",
          "current": {
            "temp": 12.4,
            "valley_temp": 12.6,
            "feels_like": 11.1,
            "temp_change_rate": -0.8,
            "humidity": 89,
            "wind_speed": 14.0,
            "wind_dir": "NW",
            "precip_rate": 2.2,
            "precip_today": 6.4,
            "is_raining": true
          },
          "inversion": {
            "active": true,
            "strength": 3.4,
            "valley_avg": 12.5,
            "mid_avg": 0,
            "upper_avg": 15.4,
            "stations": [
              { "id": "IWANDI25", "name": "Wandiligong (Primary)", "elevation": 386, "tier": "valley_floor", "temp": 12.5 },
              { "id": "ISMOKO2", "name": "Smoko", "elevation": 464, "tier": "upper", "temp": 15.4 },
              { "id": "IWANDI23", "name": "Wandiligong (WH26)", "elevation": 386, "tier": "reference", "temp": 15.1 }
            ]
          },
          "air_quality": {
            "pm25": 42.0,
            "aqi": 117,
            "category": "Poor",
            "category_class": "poor",
            "has_warning": true,
            "observed_at": "2026-11-28T10:02:00.123+11:00"
          },
          "fire_danger": {
            "rating": "HIGH",
            "css_class": "fdr-high",
            "total_fire_ban": true,
            "district": "North East"
          },
          "alerts": [
            {
              "id": "vic-1",
              "name": "Watch & Act",
              "category": "Fire",
              "status": "Going",
              "location": "Bright",
              "distance_km": 6.4,
              "severity": 1,
              "urgent": true,
              "headline": "Bushfire near Bright",
              "url": "https://emergency.vic.gov.au/respond/"
            }
          ],
          "hourly": [
            {
              "time": "2026-11-28T11:00:00+11:00",
              "is_night": false,
              "temp": 13.0,
              "precip_chance": 70,
              "precip_min": 2.0,
              "precip_max": 5.0,
              "precip_window_hours": 3,
              "precip_window_end": "2026-11-28T14:00:00+11:00"
            },
            {
              "time": "2026-11-28T12:00:00+11:00",
              "is_night": false,
              "temp": 14.0,
              "precip_chance": 70,
              "precip_min": 2.0,
              "precip_max": 5.0,
              "precip_window_hours": 3,
              "precip_window_end": "2026-11-28T14:00:00+11:00"
            }
          ],
          "daily": []
        }
        """

        let decoder = WandiAPIClient.makeDecoder()
        let decoded = try decoder.decode(WidgetResponse.self, from: Data(json.utf8))

        XCTAssertEqual(decoded.location, "Wandiligong")
        XCTAssertEqual(decoded.formattedTemp, "12°")
        XCTAssertEqual(decoded.trendArrow, "↘")
        XCTAssertEqual(decoded.rainWindows.count, 1)
        XCTAssertEqual(decoded.rainWindows.first?.amountDisplay, "2–5mm")

        // Urgent VicEmergency alerts take top pill priority.
        XCTAssertEqual(decoded.statusPills.first?.tone, .emergency)
        // The Valley screen shows the warning in its own card, not again in the hero pills.
        XCTAssertFalse(decoded.dashboardPills(at: decoded.updatedAt).contains { $0.id.hasPrefix("alert-") })
        XCTAssertEqual(decoded.inversion?.elevationTiers.map(\.id), ["valley_floor", "upper"])
        XCTAssertEqual(decoded.inversion?.elevationTiers.first?.elevationLabel, "386m")
        XCTAssertEqual(decoded.inversion?.elevationTiers.last?.title, "Smoko")
        XCTAssertEqual(decoded.inversion?.elevationTiers.last?.elevationLabel, "464m")
    }

    func testSampleWidgetHasExpectedRainWindowsAndInversion() {
        let sample = WidgetResponse.sample
        XCTAssertEqual(sample.rainWindows.count, 4)
        XCTAssertEqual(sample.nextWetWindow?.chance, 65)
        XCTAssertTrue(sample.statusPills.contains(where: { $0.tone == .inversion }))
        XCTAssertEqual(sample.inversion?.elevationTiers.map(\.id), ["valley_floor", "upper"])
        // Reference-tier IWANDI23 is excluded from valley floor elevation averaging: avg(386, 313) = 350m.
        XCTAssertEqual(sample.inversion?.elevationTiers.first?.elevationLabel, "~350m")
        XCTAssertEqual(sample.inversion?.elevationTiers.last?.title, "Smoko")
        XCTAssertEqual(sample.inversion?.elevationTiers.last?.elevationLabel, "464m")
    }

    func testMakeDecoderHandlesISO8601WithAndWithoutFractionalSeconds() throws {
        struct Wrapper: Decodable {
            let timestamp: Date
        }

        let decoder = WandiAPIClient.makeDecoder()
        let cases: [(String, TimeInterval)] = [
            ("2026-11-28T10:05:00+11:00", 1_795_820_700.0),
            ("2026-11-28T10:02:00.123+11:00", 1_795_820_520.123),
            ("2026-11-28T10:02:00.123456789+11:00", 1_795_820_520.123457),
            ("2026-11-28T10:05:00Z", 1_795_860_300.0)
        ]

        for (raw, expected) in cases {
            let data = Data("{\"timestamp\":\"\(raw)\"}".utf8)
            let decoded = try decoder.decode(Wrapper.self, from: data)
            XCTAssertEqual(decoded.timestamp.timeIntervalSince1970, expected, accuracy: 0.001, "Failed for \(raw)")
        }

        XCTAssertThrowsError(try decoder.decode(Wrapper.self, from: Data("{\"timestamp\":\"not-a-date\"}".utf8)))
    }

    func testRainWindowsAggregatesOutOfOrderAndFallbackWindows() {
        let base = Date(timeIntervalSince1970: 1_795_820_400)
        let w1End = base.addingTimeInterval(3 * 3600)
        let w2End = base.addingTimeInterval(6 * 3600)

        func makePoint(
            offsetHours: Double,
            chance: Int?,
            minMM: Double? = nil,
            maxMM: Double? = nil,
            windowEnd: Date?
        ) -> HourlyForecastPoint {
            HourlyForecastPoint(
                time: base.addingTimeInterval(offsetHours * 3600),
                isNight: false,
                temp: 14,
                feelsLike: nil,
                dewpoint: nil,
                humidity: nil,
                uv: nil,
                precipChance: chance,
                precipMin: minMM,
                precipMax: maxMM,
                precipWindowHours: windowEnd == nil ? nil : 3,
                precipWindowEnd: windowEnd,
                windSpeed: nil,
                windGust: nil,
                windDir: nil
            )
        }

        let points: [HourlyForecastPoint] = [
            // Window 1 points intentionally out of order with mixed nil/non-nil precip values.
            makePoint(offsetHours: 2, chance: 40, maxMM: 2.0, windowEnd: w1End),
            // Only the final hour of the second three-hour window is present.
            makePoint(offsetHours: 5, chance: nil, windowEnd: w2End),
            makePoint(offsetHours: 0, chance: 75, minMM: 3.0, maxMM: 8.0, windowEnd: w1End),
            // Point with nil precipWindowEnd falls back to time + 1h.
            makePoint(offsetHours: 6, chance: 25, minMM: 1.0, maxMM: 1.0, windowEnd: nil)
        ]

        let sample = WidgetResponse.sample
        let response = WidgetResponse(
            location: sample.location,
            updatedAt: sample.updatedAt,
            condition: sample.condition,
            palette: sample.palette,
            imageURL: sample.imageURL,
            current: sample.current,
            today: sample.today,
            inversion: sample.inversion,
            airQuality: sample.airQuality,
            fireDanger: sample.fireDanger,
            alerts: sample.alerts,
            hourly: points,
            daily: sample.daily,
            moon: sample.moon
        )

        let windows = response.rainWindows
        XCTAssertEqual(windows.count, 3)

        XCTAssertEqual(windows[0].start, base)
        XCTAssertEqual(windows[0].end, w1End)
        XCTAssertEqual(windows[0].chance, 75)
        XCTAssertEqual(windows[0].minMM, 3.0)
        XCTAssertEqual(windows[0].maxMM, 8.0)
        XCTAssertEqual(windows[0].amountDisplay, "3–8mm")

        XCTAssertEqual(windows[1].start, base.addingTimeInterval(3 * 3600))
        XCTAssertEqual(windows[1].end, w2End)
        XCTAssertNil(windows[1].chance)
        XCTAssertEqual(windows[1].summary, "")
        XCTAssertNil(windows[1].amountDisplay)

        XCTAssertEqual(windows[2].start, base.addingTimeInterval(6 * 3600))
        XCTAssertEqual(windows[2].end, base.addingTimeInterval(7 * 3600))
        XCTAssertEqual(windows[2].chance, 25)
        XCTAssertEqual(windows[2].amountDisplay, "1mm")
    }

    func testElevationTiersOnlyIncludesReportingMidSlopeStations() {
        // Real mid-slope station at 0.0°C (or sub-zero) must still appear.
        let freezingMid = WidgetInversion(
            active: true,
            strength: 3.1,
            valleyAvg: -2.0,
            midAvg: 0.0,
            upperAvg: 1.5,
            stations: [
                WidgetStation(id: "IWANDI25", name: "Wandiligong (Primary)", elevation: 386, tier: "valley_floor", temp: -2.0),
                WidgetStation(id: "IMID1", name: "Mid Station", elevation: 430, tier: "mid_slope", temp: 0.0),
                WidgetStation(id: "ISMOKO2", name: "Smoko", elevation: 464, tier: "upper", temp: 1.5),
                WidgetStation(id: "IWANDI23", name: "Wandiligong (WH26)", elevation: 386, tier: "reference", temp: 1.2)
            ]
        )
        XCTAssertEqual(freezingMid.elevationTiers.map(\.id), ["valley_floor", "mid_slope", "upper"])
        XCTAssertEqual(freezingMid.elevationTiers[1].temp, 0.0)
        XCTAssertEqual(freezingMid.elevationTiers[1].elevationLabel, "430m")

        // Offline mid-slope station (temp == nil) must not synthesize a Mid-Slope tier.
        let offlineMid = WidgetInversion(
            active: false,
            strength: 0.4,
            valleyAvg: 10.0,
            midAvg: 0.0,
            upperAvg: 9.8,
            stations: [
                WidgetStation(id: "IWANDI25", name: "Wandiligong (Primary)", elevation: 386, tier: "valley_floor", temp: 10.0),
                WidgetStation(id: "IMID1", name: "Mid Station", elevation: 430, tier: "mid_slope", temp: nil),
                WidgetStation(id: "ISMOKO2", name: "Smoko", elevation: 464, tier: "upper", temp: 9.8)
            ]
        )
        XCTAssertEqual(offlineMid.elevationTiers.map(\.id), ["valley_floor", "upper"])
    }

    func testFetchSnapshotReportsSampleSourceOfflineWithoutCache() async {
        StubURLProtocol.reset(statusCode: 503)
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        let tempDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("wandi-offline-test-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: tempDir) }

        let client = WandiAPIClient(session: URLSession(configuration: config), cacheDirectory: tempDir)
        let snap = await client.fetchSnapshot(baseURL: URL(string: "https://example.test")!, hourlyHours: 12)
        XCTAssertEqual(snap.source, .sample)
        XCTAssertTrue(snap.isFallback)
    }

    func testFetchWidgetResponseThrowsOn404WithoutLegacyFallback() async {
        StubURLProtocol.reset(statusCode: 404)
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        let client = WandiAPIClient(session: URLSession(configuration: config))

        do {
            _ = try await client.fetchWidgetResponse(baseURL: URL(string: "https://example.test")!, hourlyHours: 12)
            XCTFail("Expected URLError(.badServerResponse) on 404")
        } catch let error as URLError {
            XCTAssertEqual(error.code, .badServerResponse)
        } catch {
            XCTFail("Unexpected error: \(error)")
        }

        let paths = StubURLProtocol.recordedPaths()
        XCTAssertEqual(paths, ["/api/widget"])
    }

    func testDecodesGoAPNSContentStateAndScaleRules() throws {
        // Matches Go internal/apns/payload.go JSON contract using default JSONDecoder (ActivityKit daemon behavior).
        let goJSON = """
        {
          "tempText": "18°",
          "headline": "Raining 4.2 mm/h · easing ~10pm",
          "subtitle": "51.9 mm today · 3h BOM window 15–25mm",
          "primaryMetricLabel": "Rate",
          "primaryMetricValue": "4.2mm/h",
          "secondaryMetricLabel": "Today",
          "secondaryMetricValue": "51.9mm",
          "sfSymbol": "cloud.rain.fill",
          "accentHex": "#38bdf8",
          "scaleLabel": "Rain chance 85%",
          "scaleFraction": 0.85,
          "updatedAtUnix": 1795858800,
          "source": "apns"
        }
        """
        let decoded = try JSONDecoder().decode(WandiWeatherActivityAttributes.ContentState.self, from: Data(goJSON.utf8))
        XCTAssertEqual(decoded.tempText, "18°")
        XCTAssertEqual(decoded.scaleLabel, "Rain chance 85%")
        XCTAssertEqual(decoded.scaleFraction ?? 0, 0.85, accuracy: 0.001)
        XCTAssertTrue(decoded.isAPNSLive)
        XCTAssertEqual(decoded.updatedAtUnix, 1795858800)

        let response = """
        {"activities":{"rain":"active"},"instances":{"rain":"B"},"recommended":"",
         "watches":{"rain":{"trigger_holds":false,"content_state":\(goJSON)}}}
        """
        let status = try JSONDecoder().decode(LiveActivityStatus.self, from: Data(response.utf8))
        XCTAssertEqual(status.watches?["rain"]?.content_state, decoded)
        XCTAssertFalse(status.ended(.init(eventKind: .rain, instanceID: "B")))
        XCTAssertTrue(status.ended(.init(eventKind: .rain, instanceID: "A")))
        XCTAssertFalse(status.ended(.init(eventKind: .smoke, instanceID: "C")))
        let legacy = try JSONDecoder().decode(LiveActivityStatus.self, from: Data(#"{"activities":{"rain":"ended"}}"#.utf8))
        XCTAssertTrue(legacy.ended(.init(eventKind: .rain)))
        XCTAssertFalse(legacy.ended(.init(eventKind: .rain, instanceID: "B")))

        // Compact trailing text keeps Dynamic Island single-line and prefers TFB/abbreviations.
        XCTAssertEqual(decoded.compactTrailingText, "4.2mm/h")
        let fireMod = WandiWeatherActivityAttributes.ContentState(
            tempText: "26°", headline: "Fire Danger: Moderate", subtitle: "North East",
            primaryMetricLabel: "Rating", primaryMetricValue: "Moderate",
            secondaryMetricLabel: "TFB", secondaryMetricValue: "No",
            sfSymbol: "flame.fill", accentHex: "#ef4444", updatedAtUnix: 1795858800
        )
        XCTAssertEqual(fireMod.compactTrailingText, "Mod")
        let fireTFB = WandiWeatherActivityAttributes.ContentState(
            tempText: "36°", headline: "Total Fire Ban · Extreme", subtitle: "North East",
            primaryMetricLabel: "Rating", primaryMetricValue: "Extreme",
            secondaryMetricLabel: "TFB", secondaryMetricValue: "YES",
            sfSymbol: "flame.fill", accentHex: "#ef4444", updatedAtUnix: 1795858800
        )
        XCTAssertEqual(fireTFB.compactTrailingText, "TFB")
    }

    func testWatchPreferencesCyclesThresholdsAndEncodesSnakeCase() throws {
        var prefs = WatchPreferences.default
        XCTAssertEqual(prefs.thresholdLabel(for: .emergency), "Within 25 km")
        prefs.cycleThreshold(for: .emergency)
        XCTAssertEqual(prefs.thresholdLabel(for: .emergency), "Within 50 km")

        XCTAssertEqual(prefs.thresholdLabel(for: .inversion), "Valley ≤ 2°C")
        prefs.cycleThreshold(for: .inversion)
        XCTAssertEqual(prefs.thresholdLabel(for: .inversion), "Valley ≤ 0°C")
        prefs.cycleThreshold(for: .inversion)
        XCTAssertEqual(prefs.thresholdLabel(for: .inversion), "Inv ≥ +3°C")

        let data = try JSONEncoder().encode(prefs)
        let dict = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        XCTAssertEqual(dict["emergency_radius_km"] as? Double, 50.0)
        XCTAssertEqual(dict["frost_mode"] as? String, "inversion")
    }

    func testUVCategoryAustralianThresholds() {
        XCTAssertEqual(UVCategory.forIndex(0.0), .low)
        XCTAssertEqual(UVCategory.forIndex(2.4), .low)
        XCTAssertEqual(UVCategory.forIndex(2.5), .moderate) // rounds to 3
        XCTAssertEqual(UVCategory.forIndex(5.4), .moderate)
        XCTAssertEqual(UVCategory.forIndex(5.6), .high)     // rounds to 6
        XCTAssertEqual(UVCategory.forIndex(7.4), .high)
        XCTAssertEqual(UVCategory.forIndex(7.6), .veryHigh) // rounds to 8
        XCTAssertEqual(UVCategory.forIndex(10.4), .veryHigh)
        XCTAssertEqual(UVCategory.forIndex(10.6), .extreme) // rounds to 11
        XCTAssertEqual(UVCategory.forIndex(14.0), .extreme)
    }

    func testDecodesUVFieldsAndFormatsLockScreenDayAndNight() throws {
        let observed = Date().ISO8601Format()
        let dayJSON = """
        {
          "location": "Wandiligong",
          "updated_at": "\(observed)",
          "condition": {
            "key": "clear_warm_day_clear", "base": "clear_warm", "time_of_day": "day",
            "smoke": "clear", "label": "Clear & Warm", "is_night": false, "sf_symbol": "sun.max.fill"
          },
          "palette": {
            "background": "#eaeff4", "card": "#fafcfe", "card_border": "#d0dce8",
            "text": "#161f2a", "text_muted": "#4d5f72", "accent": "#1d63b8", "accent_alt": "#b45309"
          },
          "image_url": "/weather-image",
          "current": { "temp": 24.5, "uv": 7.6, "is_raining": false },
          "today": {
            "forecast_min": 11.0,
            "forecast_max": 29.0,
            "observed_max_uv": 8.1,
            "observed_max_uv_time": "10:15 AM",
            "forecast_uv_max": 12,
            "uv_category": "extreme",
            "uv_start_time": "2026-12-04T21:40:00Z",
            "uv_end_time": "2026-12-05T06:20:00Z",
            "precip_chance": 0,
            "nowcast_applied": false
          },
          "alerts": [],
          "hourly": [
            { "time": "2026-12-05T11:00:00+11:00", "is_night": false, "temp": 26.0, "uv": 10 }
          ],
          "daily": [
            { "date": "2026-12-05", "day_name": "Today", "date_str": "Dec 5", "is_today": true, "uv_max": 12, "uv_category": "extreme" },
            { "date": "2026-12-06", "day_name": "Sun", "date_str": "Dec 6", "is_today": false, "uv_max": 11, "uv_category": "extreme" }
          ]
        }
        """

        let decoder = WandiAPIClient.makeDecoder()
        let day = try decoder.decode(WidgetResponse.self, from: Data(dayJSON.utf8))
        let uv = day.uvSummary

        XCTAssertFalse(uv.isNight)
        XCTAssertEqual(uv.displayValue, "8")
        XCTAssertEqual(uv.category, .veryHigh)
        XCTAssertEqual(uv.compactLabel, "UV: 8")
        XCTAssertEqual(day.highLowWithUVText, "L:11°  H:29°  UV: 8")
        XCTAssertEqual(day.inlineLockScreenText, "25° Wandi · UV: 8")
        XCTAssertTrue(day.dashboardPills(at: day.updatedAt).contains(where: { $0.id == "uv" && $0.tone == .uvVeryHigh }))
        XCTAssertFalse(day.statusPills.contains(where: { $0.id == "uv" }))
        XCTAssertEqual(day.hourly.first?.uv, 10)
        let cachedJSON = dayJSON.replacingOccurrences(of: observed, with: "2026-12-04T21:11:00Z")
        let cached = try decoder.decode(WidgetResponse.self, from: Data(cachedJSON.utf8))
        XCTAssertEqual(cached.dashboardPills(at: cached.updatedAt).suffix(2).map(\.text), ["UV now 8 · Very High", "UV forecast peak 12 · Extreme"])
        let midnight = try Date("2026-12-05T13:00:00Z", strategy: .iso8601)
        XCTAssertTrue(cached.dashboardPills(at: midnight.addingTimeInterval(-1)).contains { $0.text == "UV forecast peak 12 · Extreme" })
        XCTAssertFalse(cached.dashboardPills(at: midnight).contains { $0.id == "uv-peak" })
        XCTAssertEqual(day.uvSummary(at: day.updatedAt.addingTimeInterval(3601)).displayValue, "—")

        let morning = cachedJSON.replacingOccurrences(of: #""forecast_uv_max": 12"#, with: #""forecast_uv_max": 7, "uv_peak_time": "2026-12-05T03:00:00Z""#)
        for (fields, value, badge, reading) in [
            (#""uv": 0,"#, "0", "UV now", "0 · Low"),
            ("", "—", "No UV data", "unavailable"),
            (#""uv_valid_until": "2000-01-01T00:00:00Z","#, "—", "UV stale", "stale"),
            (#""uv": 4, "uv_valid_until": "2000-01-01T00:00:00Z","#, "—", "UV stale", "stale")
        ] {
            let json = morning.replacingOccurrences(of: #""uv": 7.6,"#, with: fields)
            let response = try decoder.decode(WidgetResponse.self, from: Data(json.utf8))
            XCTAssertEqual(response.uvSummary(at: response.updatedAt).displayValue, value)
            XCTAssertEqual(response.uvSummary(at: response.updatedAt).badgeLabel, badge)
            XCTAssertFalse(response.dashboardPills(at: midnight).contains { $0.id == "uv-peak" })
            XCTAssertEqual(response.dashboardPills(at: response.updatedAt).suffix(2).map(\.text), [
                "UV now \(reading)", "UV forecast peak 7 · High around \(WandiClock.hourLabel(try XCTUnwrap(response.today?.uvPeakTime)).lowercased())"
            ])
        }

        let nightJSON = """
        {
          "location": "Wandiligong",
          "updated_at": "\(observed)",
          "condition": {
            "key": "clear_cool_night_clear", "base": "clear_cool", "time_of_day": "night",
            "smoke": "clear", "label": "Clear", "is_night": true, "sf_symbol": "moon.stars.fill"
          },
          "palette": {
            "background": "#0f172a", "card": "#1e293b", "card_border": "#334155",
            "text": "#f8fafc", "text_muted": "#94a3b8", "accent": "#38bdf8", "accent_alt": "#f59e0b"
          },
          "image_url": "/weather-image",
          "current": { "temp": 14.0, "uv": 0, "is_raining": false },
          "today": {
            "forecast_min": 11.0,
            "forecast_max": 29.0,
            "observed_max_uv": 11.4,
            "observed_max_uv_time": "1:15 PM",
            "precip_chance": 0,
            "nowcast_applied": false
          },
          "alerts": [],
          "hourly": [],
          "daily": [
            { "date": "2026-12-05", "day_name": "Today", "date_str": "Dec 5", "is_today": true, "uv_max": 12, "uv_category": "extreme" },
            { "date": "2026-12-06", "day_name": "Sun", "date_str": "Dec 6", "is_today": false, "uv_max": 11, "uv_category": "extreme" }
          ]
        }
        """

        let night = try decoder.decode(WidgetResponse.self, from: Data(nightJSON.utf8))
        let nightUV = night.uvSummary
        XCTAssertTrue(nightUV.isNight)
        XCTAssertEqual(nightUV.displayValue, "0")
        XCTAssertEqual(nightUV.gaugeValue, 0)
        XCTAssertNil(nightUV.compactLabel)
        XCTAssertEqual(night.highLowWithUVText, "L:11°  H:29°")
        XCTAssertEqual(night.inlineLockScreenText, "14° Wandi · Clear")
        XCTAssertFalse(night.dashboardPills(at: night.updatedAt).contains(where: { $0.id == "uv" }))
    }

    func testAtmosphericSurfacePolarityAndInstrumentHelpers() {
        // Light alpine day palette uses light surface polarity.
        XCTAssertFalse(WidgetPalette.alpineDay.isDarkSurface)

        // Dark dawn/dusk/night palettes (such as hot_dusk) must resolve as dark surfaces
        // even when condition.isNight is false.
        let hotDusk = WidgetPalette(
            background: "#261912",
            card: "#332219",
            cardBorder: "#4f3527",
            text: "#fcf2e8",
            textMuted: "#c9a48a",
            accent: "#f59e42",
            accentAlt: "#fb7145"
        )
        XCTAssertTrue(hotDusk.isDarkSurface)

        // CompassDirection maps cardinal and intercardinal labels cleanly.
        XCTAssertEqual(CompassDirection.degrees(for: "N"), 0)
        XCTAssertEqual(CompassDirection.degrees(for: "E"), 90)
        XCTAssertEqual(CompassDirection.degrees(for: "nw"), 315)
        XCTAssertEqual(CompassDirection.degrees(for: " SSE "), 157.5)
        XCTAssertNil(CompassDirection.degrees(for: "CALM"))
        XCTAssertNil(CompassDirection.degrees(for: nil))

        // AirQualityScale stays monotonic across Australian PM2.5 bands and clamps extremes.
        XCTAssertEqual(AirQualityScale.normalizedPosition(pm25: -2), 0, accuracy: 0.0001)
        XCTAssertLessThan(AirQualityScale.normalizedPosition(pm25: 6), 0.25)
        XCTAssertEqual(AirQualityScale.normalizedPosition(pm25: 12), 0.25, accuracy: 0.0001)
        XCTAssertEqual(AirQualityScale.normalizedPosition(pm25: 25), 0.50, accuracy: 0.0001)
        XCTAssertEqual(AirQualityScale.normalizedPosition(pm25: 50), 0.75, accuracy: 0.0001)
        XCTAssertEqual(AirQualityScale.normalizedPosition(pm25: 180), 1.0, accuracy: 0.0001)
    }

    func testHourlyNowRequiresFreshMeasurement() throws {
        var weather = WidgetResponse.sample
        let now = weather.hourly[0].time.addingTimeInterval(900)
        XCTAssertNil(HourlyTimeline(weather, now: now).current)
        weather.historyGapSeconds = 600
        weather.history = [TemperatureReading(time: now.addingTimeInterval(-21601), temp: 41),
                           TemperatureReading(time: now.addingTimeInterval(-21600), temp: 14),
                           TemperatureReading(time: now.addingTimeInterval(-600), temp: 0)]
        let chart = HourlyTimeline(weather, now: now)
        XCTAssertEqual(chart.current?.temp, 0)
        XCTAssertEqual(chart.points.prefix(3).map(\.temp), [14, 0, 10.2])
        XCTAssertNotEqual(chart.points[0].segment, chart.points[1].segment)
        let active = try XCTUnwrap(chart.rain.first)
        XCTAssertEqual(chart.rainLabel(active), WandiClock.hourLabel(weather.hourly[0].time) + "–" + WandiClock.hourLabel(active.end))
        let stale = HourlyTimeline(weather, now: now.addingTimeInterval(1))
        XCTAssertNil(stale.current)
        XCTAssertEqual(stale.last?.temp, 0)
    }

    func testRainAmountWithoutProbabilityIsNotZeroPercent() {
        let start = Date(timeIntervalSince1970: 0)
        let end = start.addingTimeInterval(10800)
        let drizzle = RainWindowSummary(start: start, end: end, chance: nil, minMM: nil, maxMM: 0.3)
        XCTAssertEqual(drizzle.summary, "0.3mm")
        XCTAssertTrue(drizzle.isWet)
        let dry = RainWindowSummary(start: start, end: end, chance: 0, minMM: 0, maxMM: 0)
        XCTAssertEqual(dry.summary, "0%")
        XCTAssertFalse(dry.isWet)
    }

    @MainActor
    func testOnlyRunningActivitiesUploadTokens() {
        XCTAssertTrue(ActivityTokenSync.acceptsTokenUploads(.active))
        XCTAssertTrue(ActivityTokenSync.acceptsTokenUploads(.stale))
        XCTAssertFalse(ActivityTokenSync.acceptsTokenUploads(.ended))
        XCTAssertFalse(ActivityTokenSync.acceptsTokenUploads(.dismissed))
    }
}

private final class StubURLProtocol: URLProtocol {
    private static let lock = NSLock()
    nonisolated(unsafe) private static var statusCode = 200
    nonisolated(unsafe) private static var paths: [String] = []

    static func reset(statusCode: Int) {
        lock.lock()
        defer { lock.unlock() }
        self.statusCode = statusCode
        self.paths = []
    }

    static func recordedPaths() -> [String] {
        lock.lock()
        defer { lock.unlock() }
        return paths
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let code: Int = Self.lock.withLock {
            if let path = request.url?.path {
                Self.paths.append(path)
            }
            return Self.statusCode
        }
        let response = HTTPURLResponse(
            url: request.url!,
            statusCode: code,
            httpVersion: nil,
            headerFields: nil
        )!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data())
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}
