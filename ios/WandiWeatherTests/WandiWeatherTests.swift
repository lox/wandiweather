import Foundation
import XCTest
@testable import WandiWeather

final class WandiWeatherTests: XCTestCase {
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
            "mid_avg": 14.0,
            "upper_avg": 17.8,
            "stations": [
              { "id": "IWANDI23", "name": "Wandiligong", "elevation": 380, "tier": "valley_floor", "temp": 12.4 },
              { "id": "IHARRI6", "name": "Harrietville Upper", "elevation": 710, "tier": "upper", "temp": 17.8 }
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

        // Urgent VicEmergency alert takes top pill priority and drives recommended Live Activity.
        XCTAssertEqual(decoded.statusPills.first?.tone, .emergency)
        XCTAssertEqual(decoded.recommendedLiveActivityKind, .emergency)

        let (_, rainState) = decoded.liveActivityPayload(for: .rain)
        XCTAssertTrue(rainState.headline.contains("2.2 mm/h"))
        XCTAssertEqual(rainState.secondaryMetricValue, "6.4mm")
    }

    func testSampleWidgetHasExpectedRainWindowsAndInversion() {
        let sample = WidgetResponse.sample
        XCTAssertEqual(sample.rainWindows.count, 4)
        XCTAssertEqual(sample.nextWetWindow?.chance, 65)
        XCTAssertEqual(sample.recommendedLiveActivityKind, .rain)
        XCTAssertTrue(sample.statusPills.contains(where: { $0.tone == .inversion }))
    }
}
