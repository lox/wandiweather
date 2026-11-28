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

public enum WidgetSharedStore {
    /// Set to a registered App Group ID (e.g. "group.com.wandiweather.shared")
    /// once the capability is attached to both bundle IDs in Apple Developer Portal.
    public static let appGroupID: String? = nil
    private static let displayModeKey = "wandi.widget.displayMode"
    private static let baseURLKey = "wandi.api.baseURL"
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
}
