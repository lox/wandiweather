import SwiftUI

// MARK: - Instrument Math Helpers

enum CompassDirection {
    /// Converts 16-point compass abbreviations (e.g. "E", "NW", "SSE") into clockwise degrees from North.
    static func degrees(for label: String?) -> Double? {
        guard let raw = label?.trimmingCharacters(in: .whitespacesAndNewlines).uppercased(), !raw.isEmpty else {
            return nil
        }
        let table: [String: Double] = [
            "N": 0, "NNE": 22.5, "NE": 45, "ENE": 67.5,
            "E": 90, "ESE": 112.5, "SE": 135, "SSE": 157.5,
            "S": 180, "SSW": 202.5, "SW": 225, "WSW": 247.5,
            "W": 270, "WNW": 292.5, "NW": 315, "NNW": 337.5
        ]
        return table[raw]
    }
}

enum AirQualityScale {
    /// Maps PM2.5 (µg/m³) onto a 0...1 gauge position calibrated to Australian air-quality bands
    /// (Good <12, Fair 12–25, Poor 25–50, Very Poor 50–100+).
    static func normalizedPosition(pm25: Double) -> Double {
        let clamped = max(0, pm25)
        switch clamped {
        case ..<12:
            return (clamped / 12.0) * 0.25
        case ..<25:
            return 0.25 + ((clamped - 12.0) / 13.0) * 0.25
        case ..<50:
            return 0.50 + ((clamped - 25.0) / 25.0) * 0.25
        default:
            return min(1.0, 0.75 + ((clamped - 50.0) / 50.0) * 0.25)
        }
    }

    static func indicatorColor(pm25: Double) -> Color {
        switch pm25 {
        case ..<12: return Color(hex: "#22c55e")
        case ..<25: return Color(hex: "#eab308")
        case ..<50: return Color(hex: "#f97316")
        default:    return Color(hex: "#ef4444")
        }
    }
}

// MARK: - Air Quality Spectrum Gauge

struct AirQualitySpectrumBar: View {
    let pm25: Double

    var body: some View {
        let pos = AirQualityScale.normalizedPosition(pm25: pm25)
        let dotColor = AirQualityScale.indicatorColor(pm25: pm25)

        GeometryReader { geo in
            let w = geo.size.width
            let x = min(max(6, w * pos), max(6, w - 6))
            ZStack(alignment: .leading) {
                Capsule()
                    .fill(
                        LinearGradient(
                            colors: [
                                Color(hex: "#22c55e"),
                                Color(hex: "#eab308"),
                                Color(hex: "#f97316"),
                                Color(hex: "#ef4444")
                            ],
                            startPoint: .leading,
                            endPoint: .trailing
                        )
                    )
                    .frame(height: 6)

                Circle()
                    .fill(.white)
                    .frame(width: 11, height: 11)
                    .overlay(Circle().stroke(dotColor, lineWidth: 2))
                    .shadow(color: .black.opacity(0.28), radius: 2, y: 1)
                    .position(x: x, y: geo.size.height / 2)
            }
        }
    }
}

// MARK: - Wind Compass Dial

struct WindCompassDial: View {
    let speedKMH: Double?
    let direction: String?
    let theme: AtmosphericTheme

    var body: some View {
        let deg = CompassDirection.degrees(for: direction)

        ZStack {
            Circle()
                .strokeBorder(
                    theme.secondaryText.opacity(0.32),
                    style: StrokeStyle(lineWidth: 1.2, dash: [2, 3])
                )

            VStack {
                Text("N")
                    .font(.system(size: 8, weight: .bold))
                    .foregroundStyle(theme.secondaryText)
                Spacer()
                Text("S")
                    .font(.system(size: 7.5, weight: .medium))
                    .foregroundStyle(theme.secondaryText.opacity(0.75))
            }
            .padding(.vertical, 3)

            HStack {
                Text("W")
                    .font(.system(size: 7.5, weight: .medium))
                    .foregroundStyle(theme.secondaryText.opacity(0.75))
                Spacer()
                Text("E")
                    .font(.system(size: 7.5, weight: .medium))
                    .foregroundStyle(theme.secondaryText.opacity(0.75))
            }
            .padding(.horizontal, 4)

            if let deg {
                VStack(spacing: 0) {
                    Image(systemName: "arrowtriangle.up.fill")
                        .font(.system(size: 7.5, weight: .bold))
                        .foregroundStyle(theme.palette.accentColor)
                    Rectangle()
                        .fill(theme.palette.accentColor.opacity(0.45))
                        .frame(width: 1.5, height: 42)
                    Circle()
                        .fill(theme.palette.accentColor.opacity(0.75))
                        .frame(width: 3.5, height: 3.5)
                }
                .rotationEffect(.degrees(deg))
            }

            Circle()
                .fill(theme.isDark ? Color.black.opacity(0.35) : Color.white.opacity(0.85))
                .frame(width: 30, height: 30)

            VStack(spacing: 0) {
                Text(speedKMH.map { String(format: "%.0f", $0) } ?? "0")
                    .font(.system(size: 12, weight: .bold, design: .rounded))
                    .monospacedDigit()
                    .foregroundStyle(theme.primaryText)
                Text("km/h")
                    .font(.system(size: 7, weight: .medium))
                    .foregroundStyle(theme.secondaryText)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(windAccessibilityLabel)
    }

    private var windAccessibilityLabel: String {
        let speed = speedKMH.map { String(format: "%.0f kilometres per hour", $0) } ?? "Calm"
        if let direction, !direction.isEmpty {
            return "Wind \(speed) from \(direction)"
        }
        return "Wind \(speed)"
    }
}

// MARK: - Valley Elevation Ridge Profile

struct ElevationRidgeNode: Identifiable {
    let id: String
    let shortName: String
    let elevationMeters: Double
    let elevationLabel: String?
    let temp: Double
    let isUpperHighlight: Bool

    var displaySubtitle: String {
        if let elevationLabel, !elevationLabel.isEmpty {
            return "\(shortName) · \(elevationLabel)"
        }
        return "\(shortName) · \(Int(elevationMeters.rounded()))m"
    }
}

struct ValleyElevationRidgeView: View {
    let nodes: [ElevationRidgeNode]
    let inversionActive: Bool
    let theme: AtmosphericTheme

    var body: some View {
        let accent = inversionActive ? Color(hex: "#818cf8") : theme.palette.accentColor
        let minElev = nodes.map(\.elevationMeters).min() ?? 300
        let maxElev = max(minElev + 1, nodes.map(\.elevationMeters).max() ?? 500)

        VStack(spacing: 4) {
            GeometryReader { geo in
                let w = geo.size.width
                let topPad: CGFloat = 24
                let bottomPad: CGFloat = 8
                let plotH = max(16, geo.size.height - topPad - bottomPad)
                let horizontalInset: CGFloat = 34
                let spanW = max(1, w - horizontalInset * 2)

                let points: [CGPoint] = nodes.enumerated().map { idx, node in
                    let xFrac = nodes.count > 1 ? CGFloat(idx) / CGFloat(nodes.count - 1) : 0.5
                    let yFrac = CGFloat((node.elevationMeters - minElev) / (maxElev - minElev))
                    return CGPoint(
                        x: horizontalInset + xFrac * spanW,
                        y: topPad + (1 - yFrac) * plotH
                    )
                }

                let contour = Self.contourPath(points: points, width: w)

                ZStack {
                    Path { path in
                        guard let last = points.last else { return }
                        let baseY = geo.size.height - 2
                        path.addPath(contour)
                        path.addLine(to: CGPoint(x: w, y: max(baseY, last.y + 6)))
                        path.addLine(to: CGPoint(x: 0, y: max(baseY, last.y + 6)))
                        path.closeSubpath()
                    }
                    .fill(
                        LinearGradient(
                            colors: [accent.opacity(0.32), accent.opacity(0.02)],
                            startPoint: .top,
                            endPoint: .bottom
                        )
                    )

                    contour
                        .stroke(accent, style: StrokeStyle(lineWidth: 2, lineCap: .round))

                    ForEach(Array(zip(nodes, points)), id: \.0.id) { node, pt in
                        let dotColor = node.isUpperHighlight ? theme.palette.accentAltColor : accent
                        Circle()
                            .fill(dotColor)
                            .frame(width: 9, height: 9)
                            .overlay(Circle().stroke(.white, lineWidth: 1.5))
                            .position(pt)

                        Text(String(format: "%.1f°", node.temp))
                            .font(.caption.weight(.bold))
                            .monospacedDigit()
                            .foregroundStyle(node.isUpperHighlight ? theme.palette.accentAltColor : theme.primaryText)
                            .position(x: pt.x, y: pt.y - 14)
                    }
                }
            }

            HStack(spacing: 4) {
                ForEach(Array(nodes.enumerated()), id: \.element.id) { idx, node in
                    let alignment: Alignment = idx == 0 ? .leading : (idx == nodes.count - 1 ? .trailing : .center)
                    Text(node.displaySubtitle)
                        .font(.system(size: 9.5, weight: .medium))
                        .foregroundStyle(theme.secondaryText)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                        .frame(maxWidth: .infinity, alignment: alignment)
                }
            }
        }
    }

    private static func contourPath(points: [CGPoint], width: CGFloat) -> Path {
        Path { path in
            guard let first = points.first, let last = points.last else { return }
            path.move(to: CGPoint(x: 0, y: first.y + 8))
            path.addLine(to: first)
            for i in 1..<points.count {
                let prev = points[i - 1]
                let curr = points[i]
                let midX = (prev.x + curr.x) / 2
                path.addCurve(
                    to: curr,
                    control1: CGPoint(x: midX, y: prev.y),
                    control2: CGPoint(x: midX, y: curr.y)
                )
            }
            path.addLine(to: CGPoint(x: width, y: last.y + 6))
        }
    }
}

// MARK: - Native About & Data Sources Sheet

struct AboutSourcesSheet: View {
    let updatedAt: Date
    let onOpenURL: (URL) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section("Diagnostics & Accuracy") {
                    if let url = URL(string: "https://wandiweather.com/accuracy") {
                        Button {
                            onOpenURL(url)
                        } label: {
                            Label("Forecast Accuracy", systemImage: "chart.bar.xaxis")
                                .foregroundStyle(.primary)
                        }
                    }
                    if let url = URL(string: "https://wandiweather.com/data") {
                        Button {
                            onOpenURL(url)
                        } label: {
                            Label("Station Health", systemImage: "antenna.radiowaves.left.and.right")
                                .foregroundStyle(.primary)
                        }
                    }
                }

                Section("About & Data Sources") {
                    Text("Observations from local Wandiligong stations (Weather Underground & Ecowitt). Forecasts from Bureau of Meteorology (© Commonwealth of Australia) and Weather Underground. Emergency notices & fire danger from VicEmergency (State of Victoria).")
                        .font(.footnote)
                        .foregroundStyle(.secondary)

                    Text("Unofficial community app — not a replacement for official Bureau of Meteorology, VicEmergency, or CFA warnings.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)

                    if let url = URL(string: "https://wandiweather.com/privacy") {
                        Button("Privacy Policy") { onOpenURL(url) }
                    }
                    if let url = URL(string: "https://wandiweather.com/support") {
                        Button("Support") { onOpenURL(url) }
                    }
                }

                Section {
                    HStack {
                        Text("Last updated")
                            .foregroundStyle(.secondary)
                        Spacer()
                        Text(WandiClock.shortTime(updatedAt))
                            .monospacedDigit()
                    }
                    .font(.footnote)
                }
            }
            .navigationTitle("About WandiWeather")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }
                }
            }
        }
        .presentationDetents([.medium, .large])
    }
}
