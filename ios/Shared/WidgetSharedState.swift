import Foundation

public enum WidgetDisplayMode: String, CaseIterable, Sendable, Identifiable {
    case hourly
    case inversion
    case forecast

    public var id: String { rawValue }

    public var label: String {
        switch self {
        case .hourly:    return "Hourly"
        case .inversion: return "Valley"
        case .forecast:  return "3-Day"
        }
    }

    public var icon: String {
        switch self {
        case .hourly:    return "chart.xyaxis.line"
        case .inversion: return "mountain.2.fill"
        case .forecast:  return "calendar"
        }
    }
}

public struct WatchPreferences: Codable, Equatable, Sendable {
    public var emergencyEnabled: Bool
    public var emergencyRadiusKM: Double
    public var rainEnabled: Bool
    public var rainThresholdMMH: Double
    public var smokeEnabled: Bool
    public var smokeThresholdPM25: Double
    public var frostEnabled: Bool
    public var frostThresholdC: Double
    public var frostMode: String // "frost" or "inversion"

    public static let `default` = WatchPreferences(
        emergencyEnabled: true,
        emergencyRadiusKM: 25.0,
        rainEnabled: true,
        rainThresholdMMH: 1.0,
        smokeEnabled: true,
        smokeThresholdPM25: 25.0,
        frostEnabled: false,
        frostThresholdC: 2.0,
        frostMode: "frost"
    )

    public init(
        emergencyEnabled: Bool,
        emergencyRadiusKM: Double,
        rainEnabled: Bool,
        rainThresholdMMH: Double,
        smokeEnabled: Bool,
        smokeThresholdPM25: Double,
        frostEnabled: Bool,
        frostThresholdC: Double,
        frostMode: String
    ) {
        self.emergencyEnabled = emergencyEnabled
        self.emergencyRadiusKM = emergencyRadiusKM
        self.rainEnabled = rainEnabled
        self.rainThresholdMMH = rainThresholdMMH
        self.smokeEnabled = smokeEnabled
        self.smokeThresholdPM25 = smokeThresholdPM25
        self.frostEnabled = frostEnabled
        self.frostThresholdC = frostThresholdC
        self.frostMode = frostMode
    }

    enum CodingKeys: String, CodingKey {
        case emergencyEnabled = "emergency_enabled"
        case emergencyRadiusKM = "emergency_radius_km"
        case rainEnabled = "rain_enabled"
        case rainThresholdMMH = "rain_threshold_mmh"
        case smokeEnabled = "smoke_enabled"
        case smokeThresholdPM25 = "smoke_threshold_pm25"
        case frostEnabled = "frost_enabled"
        case frostThresholdC = "frost_threshold_c"
        case frostMode = "frost_mode"
    }

    public func isEnabled(for kind: WandiWeatherActivityAttributes.EventKind) -> Bool {
        switch kind {
        case .emergency: return emergencyEnabled
        case .rain:      return rainEnabled
        case .smoke:     return smokeEnabled
        case .inversion: return frostEnabled
        }
    }

    public mutating func setEnabled(_ enabled: Bool, for kind: WandiWeatherActivityAttributes.EventKind) {
        switch kind {
        case .emergency: emergencyEnabled = enabled
        case .rain:      rainEnabled = enabled
        case .smoke:     smokeEnabled = enabled
        case .inversion: frostEnabled = enabled
        }
    }

    public func thresholdLabel(for kind: WandiWeatherActivityAttributes.EventKind) -> String {
        switch kind {
        case .emergency:
            return "Within \(Int(emergencyRadiusKM.rounded())) km"
        case .rain:
            return String(format: "≥ %.1f mm/h", rainThresholdMMH)
        case .smoke:
            return "PM2.5 ≥ \(Int(smokeThresholdPM25.rounded()))"
        case .inversion:
            if frostMode == "inversion" {
                return "Inv ≥ +3°C"
            }
            return "Valley ≤ \(Int(frostThresholdC.rounded()))°C"
        }
    }

    public mutating func cycleThreshold(for kind: WandiWeatherActivityAttributes.EventKind) {
        switch kind {
        case .emergency:
            let steps: [Double] = [15, 25, 50]
            let next = ((steps.firstIndex(of: emergencyRadiusKM) ?? 1) + 1) % steps.count
            emergencyRadiusKM = steps[next]
        case .rain:
            let steps: [Double] = [0.5, 1.0, 3.0]
            let next = ((steps.firstIndex(of: rainThresholdMMH) ?? 1) + 1) % steps.count
            rainThresholdMMH = steps[next]
        case .smoke:
            let steps: [Double] = [15, 25, 40]
            let next = ((steps.firstIndex(of: smokeThresholdPM25) ?? 1) + 1) % steps.count
            smokeThresholdPM25 = steps[next]
        case .inversion:
            if frostMode == "frost" && frostThresholdC >= 1.5 {
                frostThresholdC = 0.0
            } else if frostMode == "frost" {
                frostMode = "inversion"
                frostThresholdC = 2.0
            } else {
                frostMode = "frost"
                frostThresholdC = 2.0
            }
        }
    }
}

public enum WidgetSharedStore {
    /// Set to a registered App Group ID (e.g. "group.com.wandiweather.shared")
    /// once the capability is attached to both bundle IDs in Apple Developer Portal.
    public static let appGroupID: String? = nil
    private static let displayModeKey = "wandi.widget.displayMode"
    private static let baseURLKey = "wandi.api.baseURL"
    private static let deviceIDKey = "wandi.push.deviceID"
    private static let watchPrefsKey = "wandi.push.watchPreferences"
    private static let manualActivityIDsKey = "wandi.liveActivity.manualIDs"
    public static let defaultBaseURL = URL(string: "https://wandiweather.com")!

    public static var defaults: UserDefaults {
        if let appGroupID,
           FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroupID) != nil,
           let suite = UserDefaults(suiteName: appGroupID) {
            return suite
        }
        return .standard
    }

    public static var cacheDirectory: URL {
        if let appGroupID,
           let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroupID) {
            return container.appendingPathComponent("Cache", isDirectory: true)
        }
        return FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("WandiWeather", isDirectory: true)
    }

    public static var displayMode: WidgetDisplayMode {
        get {
            guard let raw = defaults.string(forKey: displayModeKey),
                  let mode = WidgetDisplayMode(rawValue: raw) else {
                return .hourly
            }
            return mode
        }
        set {
            defaults.set(newValue.rawValue, forKey: displayModeKey)
        }
    }

    public static var baseURL: URL {
        get {
            if let raw = defaults.string(forKey: baseURLKey), let url = URL(string: raw) {
                return url
            }
            return defaultBaseURL
        }
        set {
            defaults.set(newValue.absoluteString, forKey: baseURLKey)
        }
    }

    public static var deviceID: String {
        if let existing = defaults.string(forKey: deviceIDKey), !existing.isEmpty {
            return existing
        }
        let created = UUID().uuidString.lowercased()
        defaults.set(created, forKey: deviceIDKey)
        return created
    }

    /// IDs of Live Activities the user pinned in the app. Every other activity was
    /// started by a server push-to-start (origin "auto").
    public static var manualActivityIDs: Set<String> {
        get { Set(defaults.stringArray(forKey: manualActivityIDsKey) ?? []) }
        set { defaults.set(Array(newValue), forKey: manualActivityIDsKey) }
    }

    public static var watchPreferences: WatchPreferences {
        get {
            guard let data = defaults.data(forKey: watchPrefsKey),
                  let decoded = try? JSONDecoder().decode(WatchPreferences.self, from: data) else {
                return .default
            }
            return decoded
        }
        set {
            if let encoded = try? JSONEncoder().encode(newValue) {
                defaults.set(encoded, forKey: watchPrefsKey)
            }
        }
    }
}
