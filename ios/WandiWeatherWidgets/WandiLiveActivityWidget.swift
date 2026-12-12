import ActivityKit
import SwiftUI
import WidgetKit

struct WandiLiveActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: WandiWeatherActivityAttributes.self) { context in
            // Lock Screen, StandBy, and Apple Watch Smart Stack presentation
            LiveActivityBannerView(attributes: context.attributes, state: context.state, isStale: context.isStale)
                .activityBackgroundTint(Color(hex: "#0f172a").opacity(0.92))
                .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            let accent = context.isStale ? Color.gray : Color(hex: context.state.accentHex)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    HStack(spacing: 6) {
                        Image(systemName: context.state.sfSymbol)
                            .font(.title3.weight(.bold))
                            .foregroundStyle(accent)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(context.attributes.location.uppercased())
                                .font(.system(size: 9, weight: .bold))
                                .foregroundStyle(.secondary)
                            Text(context.attributes.eventKind.title)
                                .font(.caption.weight(.bold))
                                .foregroundStyle(.white)
                        }
                    }
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Text(context.state.tempText)
                        .font(.system(size: 26, weight: .bold, design: .rounded))
                        .monospacedDigit()
                        .foregroundStyle(.white)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(context.state.headline)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(.white)
                            .lineLimit(1)
                        Text(context.state.subtitle)
                            .font(.caption)
                            .foregroundStyle(.white.opacity(0.75))
                            .lineLimit(1)
                        HStack(spacing: 8) {
                            metricPill(
                                label: context.state.primaryMetricLabel,
                                value: context.state.primaryMetricValue,
                                accent: accent
                            )
                            metricPill(
                                label: context.state.secondaryMetricLabel,
                                value: context.state.secondaryMetricValue,
                                accent: .white.opacity(0.85)
                            )
                            Spacer(minLength: 4)
                            HStack(spacing: 3) {
                                Text(context.isStale ? "Not updating · data from" : (context.state.isAPNSLive ? "Live ·" : "Updated"))
                                Text(WandiClock.shortTime(context.state.updatedDate))
                            }
                            .font(.system(size: 10, weight: .medium))
                            .monospacedDigit()
                            .foregroundStyle(.white.opacity(0.65))
                            .lineLimit(1)
                        }
                    }
                    .padding(.top, 2)
                }
            } compactLeading: {
                Image(systemName: context.state.sfSymbol)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(accent)
            } compactTrailing: {
                Text(context.isStale ? "–" : context.state.compactTrailingText)
                    .font(.caption2.weight(.bold))
                    .monospacedDigit()
                    .foregroundStyle(accent)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
            } minimal: {
                Image(systemName: context.state.sfSymbol)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(accent)
            }
            .widgetURL(URL(string: "wandiweather://live-activity"))
            .keylineTint(accent)
        }
    }

    private func metricPill(label: String, value: String, accent: Color) -> some View {
        HStack(spacing: 4) {
            Text(label.uppercased())
                .font(.system(size: 9, weight: .bold))
                .foregroundStyle(.white.opacity(0.6))
            Text(value)
                .font(.caption.weight(.bold))
                .monospacedDigit()
                .foregroundStyle(accent)
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .background(Color.white.opacity(0.1), in: Capsule())
    }
}
