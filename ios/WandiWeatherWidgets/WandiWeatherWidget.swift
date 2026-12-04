import AppIntents
import SwiftUI
import WidgetKit

struct WandiWidgetConfigIntent: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "WandiWeather"
    static let description = IntentDescription("Live Wandiligong valley conditions, watercolor scene, hourly rain & temperature, and inversion telemetry.")
}

struct WandiTimelineEntry: TimelineEntry {
    let date: Date
    let snapshot: WandiSnapshot
    let mode: WidgetDisplayMode
}

struct WandiTimelineProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> WandiTimelineEntry {
        WandiTimelineEntry(
            date: Date(),
            snapshot: WandiSnapshot(response: .sample, watercolorImageData: nil),
            mode: .hourly
        )
    }

    func snapshot(for configuration: WandiWidgetConfigIntent, in context: Context) async -> WandiTimelineEntry {
        if context.isPreview {
            return placeholder(in: context)
        }
        let snapshot = await WandiAPIClient.shared.fetchSnapshot(hourlyHours: 12)
        return WandiTimelineEntry(date: Date(), snapshot: snapshot, mode: WidgetSharedStore.displayMode)
    }

    func timeline(for configuration: WandiWidgetConfigIntent, in context: Context) async -> Timeline<WandiTimelineEntry> {
        let now = Date()
        let snapshot = await WandiAPIClient.shared.fetchSnapshot(hourlyHours: 12)
        let entry = WandiTimelineEntry(date: now, snapshot: snapshot, mode: WidgetSharedStore.displayMode)
        let nextRefresh = Calendar.current.date(byAdding: .minute, value: 20, to: now) ?? now.addingTimeInterval(1200)
        return Timeline(entries: [entry], policy: .after(nextRefresh))
    }
}

struct WandiWeatherWidgetEntryView: View {
    @Environment(\.widgetFamily) private var family
    let entry: WandiTimelineEntry

    var body: some View {
        switch family {
        case .systemSmall:
            SmallWidgetContentView(snapshot: entry.snapshot)
                .containerBackground(for: .widget) {
                    WatercolorBackdropView(
                        imageData: entry.snapshot.watercolorImageData,
                        palette: entry.snapshot.response.palette,
                        scrimOpacity: 0.50
                    )
                }

        case .systemMedium:
            MediumWidgetContentView(snapshot: entry.snapshot, mode: entry.mode, interactive: true)
                .containerBackground(for: .widget) {
                    WatercolorBackdropView(
                        imageData: entry.snapshot.watercolorImageData,
                        palette: entry.snapshot.response.palette,
                        scrimOpacity: 0.56
                    )
                }

        case .systemLarge:
            LargeWidgetContentView(snapshot: entry.snapshot)
                .containerBackground(for: .widget) {
                    entry.snapshot.response.palette.backgroundColor
                }

        case .accessoryCircular:
            LockScreenCircularView(response: entry.snapshot.response)
                .containerBackground(for: .widget) { Color.clear }

        case .accessoryRectangular:
            LockScreenRectangularView(response: entry.snapshot.response)
                .containerBackground(for: .widget) { Color.clear }

        case .accessoryInline:
            Label(entry.snapshot.response.inlineLockScreenText, systemImage: entry.snapshot.response.condition.sfSymbol)
                .containerBackground(for: .widget) { Color.clear }

        default:
            SmallWidgetContentView(snapshot: entry.snapshot)
                .containerBackground(for: .widget) {
                    WatercolorBackdropView(
                        imageData: entry.snapshot.watercolorImageData,
                        palette: entry.snapshot.response.palette
                    )
                }
        }
    }
}

struct WandiWeatherWidget: Widget {
    let kind = "WandiWeatherWidget"

    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: kind, intent: WandiWidgetConfigIntent.self, provider: WandiTimelineProvider()) { entry in
            WandiWeatherWidgetEntryView(entry: entry)
                .widgetURL(URL(string: "wandiweather://dashboard"))
        }
        .configurationDisplayName("WandiWeather")
        .description("Live Wandiligong valley conditions, watercolor scene, hourly rain & temperature, and inversion telemetry.")
        .supportedFamilies([
            .systemSmall,
            .systemMedium,
            .systemLarge,
            .accessoryCircular,
            .accessoryRectangular,
            .accessoryInline
        ])
        .contentMarginsDisabled()
    }
}

// MARK: - Dedicated Lock Screen UV Widget

struct WandiUVWidgetEntryView: View {
    @Environment(\.widgetFamily) private var family
    let entry: WandiTimelineEntry

    var body: some View {
        switch family {
        case .accessoryCircular:
            LockScreenUVCircularView(response: entry.snapshot.response)
                .containerBackground(for: .widget) { Color.clear }

        case .accessoryRectangular:
            LockScreenUVRectangularView(response: entry.snapshot.response)
                .containerBackground(for: .widget) { Color.clear }

        case .accessoryInline:
            LockScreenUVInlineView(response: entry.snapshot.response)
                .containerBackground(for: .widget) { Color.clear }

        default:
            LockScreenUVCircularView(response: entry.snapshot.response)
                .containerBackground(for: .widget) { Color.clear }
        }
    }
}

struct WandiUVWidget: Widget {
    let kind = "WandiUVWidget"

    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: kind, intent: WandiWidgetConfigIntent.self, provider: WandiTimelineProvider()) { entry in
            WandiUVWidgetEntryView(entry: entry)
                .widgetURL(URL(string: "wandiweather://dashboard"))
        }
        .configurationDisplayName("UV Index")
        .description("Live Wandiligong UV index, Australian risk level, daily peak, and sun protection window.")
        .supportedFamilies([
            .accessoryCircular,
            .accessoryRectangular,
            .accessoryInline
        ])
        .contentMarginsDisabled()
    }
}
