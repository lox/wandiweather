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
    public let instanceID: String?

    public init(location: String = "Wandiligong", eventKind: EventKind, instanceID: String? = nil) {
        self.location = location
        self.eventKind = eventKind
        self.instanceID = instanceID
    }
}

public struct LiveActivityStatus: Decodable, Sendable {
    public struct Watch: Decodable, Sendable {
        public let content_state: WandiWeatherActivityAttributes.ContentState
        public let trigger_holds: Bool
    }

    public let activities: [String: String]
    public let instances: [String: String]?
    public let watches: [String: Watch]?
    public let recommended: String?

    // A cleared trigger can still be inside the server's grace period. Only
    // a completed or superseded start lets us remove a stale automatic card.
    public func ended(_ attributes: WandiWeatherActivityAttributes) -> Bool {
        let key = attributes.eventKind.rawValue
        guard let state = activities[key] else { return false }
        guard let id = attributes.instanceID else { return state == "ended" }
        guard let current = instances?[key] else { return false }
        return current != id || state == "ended"
    }
}
