import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

public struct DismissLiveActivityIntent: LiveActivityIntent {
    public static let title: LocalizedStringResource = "Dismiss WandiWeather Live Activity"
    public static let description = IntentDescription("Ends the active WandiWeather Live Activity directly from the Lock Screen.")

    @Parameter(title: "Event Kind")
    public var eventKind: String

    @Parameter(title: "Watch Instance")
    public var instanceID: String?

    public init() {
        self.eventKind = ""
    }

    public init(attributes: WandiWeatherActivityAttributes) {
        self.eventKind = attributes.eventKind.rawValue
        self.instanceID = attributes.instanceID
    }

    public func perform() async throws -> some IntentResult {
        guard let targetKind = WandiWeatherActivityAttributes.EventKind(rawValue: eventKind) else { return .result() }
        for activity in Activity<WandiWeatherActivityAttributes>.activities {
            guard activity.attributes.eventKind == targetKind, activity.attributes.instanceID == instanceID else { continue }
            let manual = WidgetSharedStore.manualActivityIDs.contains(activity.id)
            let token = activity.pushToken
            await activity.end(nil, dismissalPolicy: .immediate)
            await WandiAPIClient.shared.dismissLiveActivity(attributes: activity.attributes, token: token, manual: manual)
        }
        return .result()
    }
}

public struct SetWidgetModeIntent: AppIntent {
    public static let title: LocalizedStringResource = "Switch WandiWeather Widget View"
    public static let description = IntentDescription("Switches the interactive WandiWeather widget between Hourly, Valley Inversion, and 3-Day Forecast views.")

    @Parameter(title: "Mode")
    public var mode: String

    public init() {
        self.mode = WidgetDisplayMode.hourly.rawValue
    }

    public init(mode: WidgetDisplayMode) {
        self.mode = mode.rawValue
    }

    public func perform() async throws -> some IntentResult {
        if let parsed = WidgetDisplayMode(rawValue: mode) {
            WidgetSharedStore.displayMode = parsed
            WidgetCenter.shared.reloadAllTimelines()
        }
        return .result()
    }
}

public struct RefreshWandiWidgetsIntent: AppIntent {
    public static let title: LocalizedStringResource = "Refresh WandiWeather"
    public static let description = IntentDescription("Fetches fresh Wandiligong valley conditions and reloads all WandiWeather widgets.")

    public init() {}

    public func perform() async throws -> some IntentResult {
        _ = await WandiAPIClient.shared.fetchSnapshot()
        WidgetCenter.shared.reloadAllTimelines()
        return .result()
    }
}

public struct CheckWandiWeatherIntent: AppIntent {
    public static let title: LocalizedStringResource = "Check Wandiligong Weather"
    public static let description = IntentDescription("Reports live Wandiligong valley temperature, inversion, air quality, rain window, and fire danger.")
    public static let openAppWhenRun: Bool = false

    public init() {}

    public func perform() async throws -> some IntentResult & ProvidesDialog & ShowsSnippetView {
        let snapshot = await WandiAPIClient.shared.fetchSnapshot()
        let w = snapshot.response

        var sentences: [String] = []
        sentences.append("It's \(w.formattedTempPrecise) in Wandiligong, \(w.condition.label.lowercased()).")
        if let inv = w.inversion, inv.active {
            sentences.append(String(format: "A valley inversion is active at plus %.1f degrees.", inv.strength))
        }
        if w.current.isRaining, let rate = w.current.precipRate {
            sentences.append(String(format: "Currently raining at %.1f millimetres per hour.", rate))
        } else if let wet = w.nextWetWindow {
            sentences.append("Next rain window is \(wet.chance) percent.")
        }
        if let aq = w.airQuality, aq.hasWarning {
            sentences.append("Air quality is \(aq.category.lowercased()) with PM2.5 at \(Int(aq.pm25.rounded())).")
        }
        if let fd = w.fireDanger, fd.totalFireBan {
            sentences.append("A Total Fire Ban is in force for North East Victoria.")
        }

        let dialog = IntentDialog(stringLiteral: sentences.joined(separator: " "))
        return .result(dialog: dialog) {
            WandiSnippetCard(snapshot: snapshot)
        }
    }
}

public struct WandiShortcutsProvider: AppShortcutsProvider {
    public static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: CheckWandiWeatherIntent(),
            phrases: [
                "Check \(.applicationName)",
                "What's the weather in Wandi with \(.applicationName)",
                "Check Wandiligong weather in \(.applicationName)"
            ],
            shortTitle: "Wandi Weather",
            systemImageName: "mountain.2.fill"
        )
    }
}

private struct WandiSnippetCard: View {
    let snapshot: WandiSnapshot

    var body: some View {
        let w = snapshot.response
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("WANDILIGONG")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(.secondary)
                    Text(w.formattedTempPrecise)
                        .font(.system(size: 34, weight: .bold, design: .rounded))
                        .monospacedDigit()
                }
                Spacer()
                Image(systemName: w.condition.sfSymbol)
                    .font(.title)
                    .symbolRenderingMode(.multicolor)
            }
            Text(w.condition.label)
                .font(.subheadline.weight(.medium))
            if !w.statusPills.isEmpty {
                HStack(spacing: 6) {
                    ForEach(w.statusPills.prefix(2)) { pill in
                        Label(pill.text, systemImage: pill.icon)
                            .font(.caption2.weight(.semibold))
                            .padding(.horizontal, 8)
                            .padding(.vertical, 4)
                            .background(pill.tone.backgroundColor.opacity(0.18), in: Capsule())
                    }
                }
            }
        }
        .padding(14)
    }
}
