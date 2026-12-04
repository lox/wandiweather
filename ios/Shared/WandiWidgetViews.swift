import Charts
import SwiftUI
import UIKit
import WidgetKit

// MARK: - Watercolor Background Surface

public struct WatercolorBackdropView: View {
    public let imageData: Data?
    public let palette: WidgetPalette
    public var scrimOpacity: Double = 0.48

    public init(imageData: Data?, palette: WidgetPalette, scrimOpacity: Double = 0.48) {
        self.imageData = imageData
        self.palette = palette
        self.scrimOpacity = scrimOpacity
    }

    public var body: some View {
        GeometryReader { geo in
            ZStack {
                if let imageData, let uiImage = UIImage(data: imageData) {
                    Image(uiImage: uiImage)
                        .resizable()
                        .wandiAccentedDesaturated()
                        .aspectRatio(contentMode: .fill)
                        .frame(width: geo.size.width, height: geo.size.height)
                        .clipped()
                } else {
                    LinearGradient(
                        colors: [
                            palette.backgroundColor,
                            palette.accentColor.opacity(0.55),
                            palette.cardColor
                        ],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                }

                LinearGradient(
                    colors: [
                        Color.black.opacity(scrimOpacity * 0.55),
                        Color.black.opacity(scrimOpacity * 0.25),
                        Color.black.opacity(scrimOpacity)
                    ],
                    startPoint: .top,
                    endPoint: .bottom
                )
            }
        }
    }
}

// MARK: - Small Home / StandBy / CarPlay Widget View

public struct SmallWidgetContentView: View {
    public let snapshot: WandiSnapshot

    public init(snapshot: WandiSnapshot) {
        self.snapshot = snapshot
    }

    public var body: some View {
        let w = snapshot.response
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .center, spacing: 4) {
                Text("WANDI")
                    .font(.system(size: 10, weight: .bold, design: .rounded))
                    .tracking(0.8)
                    .foregroundStyle(.white.opacity(0.88))
                Spacer()
                Image(systemName: w.condition.sfSymbol)
                    .font(.system(size: 14, weight: .semibold))
                    .symbolRenderingMode(.multicolor)
            }

            Spacer(minLength: 0)

            HStack(alignment: .firstTextBaseline, spacing: 3) {
                Text(w.formattedTemp)
                    .font(.system(size: 42, weight: .bold, design: .rounded))
                    .monospacedDigit()
                    .foregroundStyle(.white)
                    .shadow(color: .black.opacity(0.35), radius: 3, y: 1)
                if let arrow = w.trendArrow {
                    Text(arrow)
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(.white.opacity(0.8))
                }
            }

            Text(w.condition.label)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(.white.opacity(0.92))
                .lineLimit(1)

            if let pill = w.statusPills.first {
                HStack(spacing: 4) {
                    Image(systemName: pill.icon)
                        .font(.system(size: 9, weight: .bold))
                    Text(pill.text)
                        .font(.system(size: 10, weight: .bold))
                        .lineLimit(1)
                }
                .foregroundStyle(.white)
                .padding(.horizontal, 7)
                .padding(.vertical, 3)
                .background(pill.tone.backgroundColor.opacity(0.92), in: Capsule())
            } else if let hl = w.highLowText {
                Text(hl)
                    .font(.system(size: 11, weight: .medium, design: .rounded))
                    .monospacedDigit()
                    .foregroundStyle(.white.opacity(0.85))
            }
        }
        .padding(14)
    }
}

// MARK: - Medium Interactive Widget View

public struct MediumWidgetContentView: View {
    public let snapshot: WandiSnapshot
    public let mode: WidgetDisplayMode
    public var interactive: Bool = true
    public var onSelectMode: ((WidgetDisplayMode) -> Void)? = nil

    public init(
        snapshot: WandiSnapshot,
        mode: WidgetDisplayMode,
        interactive: Bool = true,
        onSelectMode: ((WidgetDisplayMode) -> Void)? = nil
    ) {
        self.snapshot = snapshot
        self.mode = mode
        self.interactive = interactive
        self.onSelectMode = onSelectMode
    }

    public var body: some View {
        let w = snapshot.response
        VStack(alignment: .leading, spacing: 8) {
            // Top bar: Valley temp + active pill + interactive mode buttons
            HStack(alignment: .center, spacing: 8) {
                HStack(alignment: .firstTextBaseline, spacing: 4) {
                    Text(w.formattedTemp)
                        .font(.system(size: 32, weight: .bold, design: .rounded))
                        .monospacedDigit()
                        .foregroundStyle(.white)
                    VStack(alignment: .leading, spacing: 1) {
                        Text("Wandiligong")
                            .font(.system(size: 11, weight: .bold))
                            .foregroundStyle(.white)
                        Text(w.condition.label)
                            .font(.system(size: 10, weight: .medium))
                            .foregroundStyle(.white.opacity(0.82))
                            .lineLimit(1)
                    }
                }

                Spacer(minLength: 4)

                modePicker
            }

            // Bottom panel: switches live between Hourly chart, Inversion ladder, and 3-Day forecast
            Group {
                switch mode {
                case .hourly:
                    CompactHourlyChartView(points: Array(w.hourly.prefix(12)), accentHex: w.palette.accent)
                case .inversion:
                    CompactInversionLadderView(inversion: w.inversion, fallbackTemp: w.current.displayTemp)
                case .forecast:
                    CompactThreeDayView(days: Array(w.daily.prefix(3)))
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .background(.ultraThinMaterial.opacity(0.88), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .environment(\.colorScheme, .dark)
        }
        .padding(12)
    }

    private var modePicker: some View {
        HStack(spacing: 3) {
            ForEach(WidgetDisplayMode.allCases) { item in
                let isSelected = item == mode
                if interactive, onSelectMode == nil {
                    Button(intent: SetWidgetModeIntent(mode: item)) {
                        modeChipLabel(item, isSelected: isSelected)
                    }
                    .buttonStyle(.plain)
                } else {
                    Button {
                        onSelectMode?(item)
                    } label: {
                        modeChipLabel(item, isSelected: isSelected)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(2)
        .background(Color.black.opacity(0.35), in: Capsule())
    }

    private func modeChipLabel(_ item: WidgetDisplayMode, isSelected: Bool) -> some View {
        Text(item.label)
            .font(.system(size: 9.5, weight: .semibold))
            .foregroundStyle(isSelected ? Color.black : Color.white.opacity(0.88))
            .padding(.horizontal, 7)
            .padding(.vertical, 4)
            .background(isSelected ? Color.white : Color.clear, in: Capsule())
    }
}

// MARK: - Large Watercolor Postcard Widget View

public struct LargeWidgetContentView: View {
    public let snapshot: WandiSnapshot

    public init(snapshot: WandiSnapshot) {
        self.snapshot = snapshot
    }

    public var body: some View {
        let w = snapshot.response
        VStack(alignment: .leading, spacing: 10) {
            // Watercolor Hero Header
            ZStack(alignment: .bottomLeading) {
                WatercolorBackdropView(imageData: snapshot.watercolorImageData, palette: w.palette, scrimOpacity: 0.52)
                    .frame(height: 118)
                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))

                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Label("WANDILIGONG", systemImage: "mountain.2.fill")
                            .font(.system(size: 10, weight: .bold))
                            .tracking(0.6)
                            .foregroundStyle(.white.opacity(0.9))
                        Spacer()
                        Image(systemName: w.condition.sfSymbol)
                            .font(.title3)
                            .symbolRenderingMode(.multicolor)
                    }
                    Spacer()
                    HStack(alignment: .lastTextBaseline) {
                        Text(w.formattedTempPrecise)
                            .font(.system(size: 38, weight: .bold, design: .rounded))
                            .monospacedDigit()
                            .foregroundStyle(.white)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(w.condition.label)
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(.white)
                            if let hl = w.highLowText {
                                Text(hl)
                                    .font(.system(size: 11, weight: .medium, design: .rounded))
                                    .monospacedDigit()
                                    .foregroundStyle(.white.opacity(0.84))
                            }
                        }
                        Spacer()
                        if let pill = w.statusPills.first {
                            Label(pill.text, systemImage: pill.icon)
                                .font(.system(size: 10, weight: .bold))
                                .lineLimit(1)
                                .fixedSize(horizontal: true, vertical: false)
                                .foregroundStyle(.white)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 4)
                                .background(pill.tone.backgroundColor, in: Capsule())
                        }
                    }
                }
                .padding(12)
            }

            // Hourly temp + 3h BOM rain curve
            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text("NEXT 12 HOURS")
                        .font(.system(size: 9.5, weight: .bold))
                        .tracking(0.5)
                        .foregroundStyle(w.palette.textMutedColor)
                    Spacer()
                    if let wet = w.nextWetWindow {
                        Text("Rain \(wet.chance)%\(wet.amountDisplay.map { " · \($0)" } ?? "")")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(w.palette.accentColor)
                    } else {
                        Text("Dry window")
                            .font(.system(size: 10, weight: .medium))
                            .foregroundStyle(w.palette.textMutedColor)
                    }
                }
                CompactHourlyChartView(
                    points: Array(w.hourly.prefix(12)),
                    accentHex: w.palette.accent,
                    lightSurface: !w.condition.isNight
                )
                .frame(height: 82)
            }
            .padding(10)
            .background(w.palette.cardColor, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .stroke(w.palette.cardBorderColor, lineWidth: 1)
            )

            // 3-Day outlook + telemetry footer
            VStack(spacing: 5) {
                ForEach(w.daily.prefix(3)) { day in
                    HStack(spacing: 8) {
                        Text(day.isToday ? "Today" : day.dayName)
                            .font(.system(size: 12, weight: day.isToday ? .bold : .medium))
                            .foregroundStyle(w.palette.textColor)
                            .frame(width: 44, alignment: .leading)
                        if let chance = day.precipChance, chance >= 20 {
                            Label("\(chance)%", systemImage: "drop.fill")
                                .font(.system(size: 10.5, weight: .semibold))
                                .foregroundStyle(w.palette.accentColor)
                                .frame(width: 48, alignment: .leading)
                        } else {
                            Text("Dry")
                                .font(.system(size: 10.5))
                                .foregroundStyle(w.palette.textMutedColor)
                                .frame(width: 48, alignment: .leading)
                        }
                        Text(day.narrative ?? "")
                            .font(.system(size: 11))
                            .foregroundStyle(w.palette.textMutedColor)
                            .lineLimit(1)
                        Spacer(minLength: 4)
                        Text("\(day.tempMin.map { "\(Int($0.rounded()))°" } ?? "—") / \(day.tempMax.map { "\(Int($0.rounded()))°" } ?? "—")")
                            .font(.system(size: 12, weight: .semibold, design: .rounded))
                            .monospacedDigit()
                            .foregroundStyle(w.palette.textColor)
                    }
                }
            }
            .padding(.horizontal, 4)
        }
        .padding(12)
        .background(w.palette.backgroundColor)
    }
}

// MARK: - Lock Screen Accessories

public struct LockScreenCircularView: View {
    public let response: WidgetResponse
    public init(response: WidgetResponse) { self.response = response }

    public var body: some View {
        ZStack {
            AccessoryWidgetBackground()
            VStack(spacing: 1) {
                Image(systemName: response.condition.sfSymbol)
                    .font(.system(size: 12, weight: .semibold))
                Text(response.formattedTemp)
                    .font(.system(size: 17, weight: .bold, design: .rounded))
                    .monospacedDigit()
                if let wet = response.nextWetWindow {
                    Text("\(wet.chance)%")
                        .font(.system(size: 9, weight: .semibold))
                        .foregroundStyle(.secondary)
                }
            }
        }
    }
}

public struct LockScreenRectangularView: View {
    public let response: WidgetResponse
    public init(response: WidgetResponse) { self.response = response }

    public var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 4) {
                Image(systemName: response.condition.sfSymbol)
                    .font(.caption.weight(.bold))
                Text("Wandi \(response.formattedTempPrecise)")
                    .font(.headline.weight(.bold))
                    .monospacedDigit()
                Spacer(minLength: 0)
            }
            if let pill = response.statusPills.first {
                Text(pill.text)
                    .font(.caption.weight(.semibold))
                    .lineLimit(1)
            } else {
                Text(response.condition.label)
                    .font(.caption)
                    .lineLimit(1)
            }
            if let hl = response.highLowText {
                Text(hl)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .monospacedDigit()
            }
        }
    }
}

// MARK: - Lock Screen UV Accessories

public struct LockScreenUVCircularView: View {
    public let response: WidgetResponse
    public init(response: WidgetResponse) { self.response = response }

    public var body: some View {
        let uv = response.uvSummary
        Gauge(value: uv.gaugeValue, in: 0...UVSummary.scaleMax) {
            Text("UV")
                .font(.system(size: 10, weight: .bold, design: .rounded))
        } currentValueLabel: {
            Text(uv.displayValue)
                .font(.system(size: 20, weight: .bold, design: .rounded))
                .monospacedDigit()
        }
        .gaugeStyle(.accessoryCircular)
        .tint(uv.isNight ? Gradient(colors: [.secondary]) : UVCategory.spectrumGradient)
    }
}

public struct LockScreenUVRectangularView: View {
    public let response: WidgetResponse
    public init(response: WidgetResponse) { self.response = response }

    public var body: some View {
        let uv = response.uvSummary
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 4) {
                Image(systemName: uv.sfSymbol)
                    .font(.caption.weight(.bold))
                Text(uv.headlineText)
                    .font(.headline.weight(.bold))
                    .monospacedDigit()
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                Spacer(minLength: 0)
            }

            Gauge(value: uv.gaugeValue, in: 0...UVSummary.scaleMax) {
                EmptyView()
            }
            .gaugeStyle(.accessoryLinear)
            .tint(uv.isNight ? Gradient(colors: [.secondary]) : UVCategory.spectrumGradient)

            Text(uv.rectangularDetailText)
                .font(.caption2.weight(.medium))
                .foregroundStyle(.secondary)
                .monospacedDigit()
                .lineLimit(1)
                .minimumScaleFactor(0.8)
        }
    }
}

public struct LockScreenUVInlineView: View {
    public let response: WidgetResponse
    public init(response: WidgetResponse) { self.response = response }

    public var body: some View {
        let uv = response.uvSummary
        Label(uv.inlineText, systemImage: uv.sfSymbol)
    }
}

public struct UVSpectrumBar: View {
    public let fraction: Double
    public let isDimmed: Bool
    public let markerBorderColor: Color

    public init(fraction: Double, isDimmed: Bool = false, markerBorderColor: Color = .white) {
        self.fraction = min(1.0, max(0.0, fraction))
        self.isDimmed = isDimmed
        self.markerBorderColor = markerBorderColor
    }

    public var body: some View {
        GeometryReader { geo in
            let height: CGFloat = 7
            let dotSize: CGFloat = 13
            let travel = max(0, geo.size.width - dotSize)
            ZStack(alignment: .leading) {
                Capsule()
                    .fill(
                        LinearGradient(
                            gradient: UVCategory.spectrumGradient,
                            startPoint: .leading,
                            endPoint: .trailing
                        )
                    )
                    .opacity(isDimmed ? 0.35 : 0.92)
                    .frame(height: height)

                Circle()
                    .fill(isDimmed ? Color.secondary : Color.white)
                    .frame(width: dotSize, height: dotSize)
                    .overlay(
                        Circle()
                            .stroke(markerBorderColor.opacity(0.65), lineWidth: 1.5)
                    )
                    .shadow(color: .black.opacity(0.25), radius: 2, y: 1)
                    .offset(x: travel * fraction)
            }
            .frame(maxHeight: .infinity)
        }
        .frame(height: 14)
    }
}

// MARK: - Shared Live Activity Banner (Lock Screen / Watch Smart Stack / In-App Preview)

public struct LiveActivityBannerView: View {
    public let attributes: WandiWeatherActivityAttributes
    public let state: WandiWeatherActivityAttributes.ContentState
    public var showDismissButton: Bool

    public init(
        attributes: WandiWeatherActivityAttributes,
        state: WandiWeatherActivityAttributes.ContentState,
        showDismissButton: Bool = true
    ) {
        self.attributes = attributes
        self.state = state
        self.showDismissButton = showDismissButton
    }

    public var body: some View {
        let accent = Color(hex: state.accentHex)
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .center, spacing: 10) {
                Image(systemName: state.sfSymbol)
                    .font(.title3.weight(.bold))
                    .foregroundStyle(accent)
                    .frame(width: 32, height: 32)
                    .background(accent.opacity(0.18), in: Circle())

                VStack(alignment: .leading, spacing: 2) {
                    Text("\(attributes.location) · \(attributes.eventKind.title)")
                        .font(.caption2.weight(.bold))
                        .foregroundStyle(accent)
                    Text(state.headline)
                        .font(.subheadline.weight(.bold))
                        .foregroundStyle(.white)
                        .lineLimit(1)
                    Text(state.subtitle)
                        .font(.caption)
                        .foregroundStyle(.white.opacity(0.75))
                        .lineLimit(1)
                }

                Spacer(minLength: 4)

                Text(state.tempText)
                    .font(.system(size: 28, weight: .bold, design: .rounded))
                    .monospacedDigit()
                    .foregroundStyle(.white)
                    .lineLimit(1)
                    .fixedSize(horizontal: true, vertical: false)
            }

            Divider()
                .overlay(Color.white.opacity(0.12))

            HStack(spacing: 8) {
                if let scaleLabel = state.scaleLabel, let frac = state.scaleFraction {
                    ProgressView(value: min(1.0, max(0.0, frac)))
                        .tint(accent)
                        .frame(width: 64)
                    Text(scaleLabel)
                        .font(.caption2.weight(.semibold))
                        .monospacedDigit()
                        .foregroundStyle(.white.opacity(0.85))
                        .lineLimit(1)
                } else {
                    Text("\(state.primaryMetricLabel) \(state.primaryMetricValue)")
                        .font(.caption2.weight(.bold))
                        .monospacedDigit()
                        .foregroundStyle(accent)
                    Text("· \(state.secondaryMetricLabel) \(state.secondaryMetricValue)")
                        .font(.caption2.weight(.semibold))
                        .monospacedDigit()
                        .foregroundStyle(.white.opacity(0.82))
                        .lineLimit(1)
                }

                Spacer(minLength: 4)

                if showDismissButton {
                    Button(intent: DismissLiveActivityIntent(eventKind: attributes.eventKind)) {
                        Text("Dismiss")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 4)
                            .background(Color.white.opacity(0.14), in: Capsule())
                    }
                    .buttonStyle(.plain)
                } else {
                    Text(state.updatedDate, style: .relative)
                        .font(.caption2)
                        .monospacedDigit()
                        .foregroundStyle(.white.opacity(0.62))
                }
            }
        }
        .padding(14)
    }
}

// MARK: - Sub-views for Medium & Large Panels

public struct CompactHourlyChartView: View {
    public let points: [HourlyForecastPoint]
    public let accentHex: String
    public var lightSurface: Bool = false

    public init(points: [HourlyForecastPoint], accentHex: String, lightSurface: Bool = false) {
        self.points = points
        self.accentHex = accentHex
        self.lightSurface = lightSurface
    }

    public var body: some View {
        let validTemps = points.compactMap(\.temp)
        let minT = (validTemps.min() ?? 5) - 2
        let maxT = (validTemps.max() ?? 20) + 2

        if points.isEmpty {
            Text("Hourly forecast updating…")
                .font(.caption2)
                .foregroundStyle(.secondary)
        } else {
            Chart {
                ForEach(points) { pt in
                    if let chance = pt.precipChance, chance >= 15 {
                        let scaled = minT + (Double(chance) / 100.0) * (maxT - minT) * 0.65
                        BarMark(
                            x: .value("Hour", pt.time, unit: .hour),
                            yStart: .value("Base", minT),
                            yEnd: .value("Rain", scaled)
                        )
                        .foregroundStyle(Color(hex: accentHex).opacity(lightSurface ? 0.28 : 0.42))
                        .cornerRadius(2)
                    }

                    if let temp = pt.temp {
                        LineMark(
                            x: .value("Hour", pt.time, unit: .hour),
                            y: .value("Temp", temp)
                        )
                        .interpolationMethod(.catmullRom)
                        .lineStyle(StrokeStyle(lineWidth: 2.2, lineCap: .round))
                        .foregroundStyle(lightSurface ? Color(hex: "#c2562d") : Color.white)
                    }
                }
            }
            .chartYScale(domain: minT...maxT)
            .chartYAxis(.hidden)
            .chartXAxis {
                AxisMarks(values: .stride(by: .hour, count: 3)) { val in
                    AxisValueLabel {
                        if let date = val.as(Date.self) {
                            Text(WandiClock.hourLabel(date))
                                .font(.system(size: 8.5, weight: .medium))
                                .foregroundStyle(lightSurface ? Color.secondary : Color.white.opacity(0.75))
                        }
                    }
                }
            }
        }
    }
}

public struct CompactInversionLadderView: View {
    public let inversion: WidgetInversion?
    public let fallbackTemp: Double?

    public init(inversion: WidgetInversion?, fallbackTemp: Double?) {
        self.inversion = inversion
        self.fallbackTemp = fallbackTemp
    }

    public var body: some View {
        if let inv = inversion {
            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Label(
                        inv.active ? String(format: "Inversion +%.1f°C", inv.strength) : "Normal Lapse Rate",
                        systemImage: "mountain.2.fill"
                    )
                    .font(.system(size: 10.5, weight: .bold))
                    .foregroundStyle(inv.active ? Color(hex: "#a5b4fc") : .white)
                    Spacer()
                    Text("Elevation Profile")
                        .font(.system(size: 9))
                        .foregroundStyle(.white.opacity(0.65))
                }
                HStack(spacing: 8) {
                    ForEach(inv.elevationTiers) { tier in
                        tierMetric(title: tier.shortTitle, elev: tier.elevationLabel, temp: tier.temp)
                    }
                }
            }
        } else {
            HStack {
                Text("Upper station offline")
                    .font(.caption)
                    .foregroundStyle(.white.opacity(0.8))
                Spacer()
                if let t = fallbackTemp {
                    Text(String(format: "Valley %.1f°", t))
                        .font(.caption.bold())
                        .monospacedDigit()
                        .foregroundStyle(.white)
                }
            }
        }
    }

    private func tierMetric(title: String, elev: String?, temp: Double) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(title)
                .font(.system(size: 9, weight: .semibold))
                .foregroundStyle(.white.opacity(0.75))
            Text(String(format: "%.1f°", temp))
                .font(.system(size: 15, weight: .bold, design: .rounded))
                .monospacedDigit()
                .foregroundStyle(.white)
            if let elev {
                Text(elev)
                    .font(.system(size: 8.5))
                    .foregroundStyle(.white.opacity(0.55))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

public struct CompactThreeDayView: View {
    public let days: [WidgetDailyDay]
    public init(days: [WidgetDailyDay]) { self.days = days }

    public var body: some View {
        VStack(spacing: 4) {
            ForEach(days) { day in
                HStack(spacing: 6) {
                    Text(day.isToday ? "Today" : day.dayName)
                        .font(.system(size: 10.5, weight: .bold))
                        .foregroundStyle(.white)
                        .frame(width: 38, alignment: .leading)
                    if let chance = day.precipChance, chance >= 20 {
                        Label("\(chance)%", systemImage: "drop.fill")
                            .font(.system(size: 9.5, weight: .semibold))
                            .foregroundStyle(Color(hex: "#7dd3fc"))
                            .frame(width: 42, alignment: .leading)
                    } else {
                        Text("Dry")
                            .font(.system(size: 9.5))
                            .foregroundStyle(.white.opacity(0.6))
                            .frame(width: 42, alignment: .leading)
                    }
                    Text(day.narrative ?? "")
                        .font(.system(size: 9.5))
                        .foregroundStyle(.white.opacity(0.78))
                        .lineLimit(1)
                    Spacer(minLength: 2)
                    Text("\(day.tempMin.map { "\(Int($0.rounded()))°" } ?? "—")/\(day.tempMax.map { "\(Int($0.rounded()))°" } ?? "—")")
                        .font(.system(size: 10.5, weight: .bold, design: .rounded))
                        .monospacedDigit()
                        .foregroundStyle(.white)
                }
            }
        }
    }
}
