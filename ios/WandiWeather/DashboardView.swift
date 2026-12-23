import Charts
import SwiftUI

struct RootTabView: View {
    @Bindable var store: WeatherStore

    var body: some View {
        let theme = AtmosphericTheme(palette: store.weather.palette)
        TabView(selection: $store.selectedTab) {
            Tab("Valley", systemImage: "mountain.2.fill", value: .valley) {
                ValleyDashboardView(store: store)
            }
            Tab("Watches", systemImage: "bell.badge.fill", value: .watches) {
                WatchesTab(store: store)
            }
        }
        .tint(store.weather.palette.accentColor)
        .preferredColorScheme(theme.colorScheme)
        .environment(\.colorScheme, theme.colorScheme)
        .sheet(isPresented: $store.showWidgetsSheet) {
            WidgetsPreviewTab(store: store)
                .preferredColorScheme(theme.colorScheme)
                .environment(\.colorScheme, theme.colorScheme)
        }
    }
}

struct ValleyDashboardView: View {
    @Bindable var store: WeatherStore
    @State private var selectedHour: HourlyForecastPoint?
    @State private var expandedDayID: String?
    @State private var showAllIncidents = false
    @State private var showAboutSheet = false
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var pendingWebSheetURL: URL?
    @State private var webSheetURL: URL?
    @State private var scrollOffset: CGFloat = 0

    private var collapseProgress: CGFloat {
        min(1, max(0, (scrollOffset - 40) / 110))
    }

    var body: some View {
        let w = store.weather
        let palette = w.palette
        let theme = AtmosphericTheme(palette: palette)
        let urgentAlerts = w.alerts.filter(\.urgent)
        let localAlerts = w.alerts.filter { !$0.urgent }

        NavigationStack {
            ZStack(alignment: .top) {
                AtmosphericCanvasBackdrop(
                    imageData: store.snapshot.watercolorImageData,
                    theme: theme,
                    scrollProgress: collapseProgress,
                    ambientBlur: (store.isInitialLoading || store.isUnavailableOffline) ? 10 : 0
                )

                if store.isInitialLoading {
                    VStack(spacing: 12) {
                        ProgressView()
                            .controlSize(.large)
                            .tint(theme.primaryText)
                        Text("Loading Wandiligong weather…")
                            .font(.subheadline)
                            .foregroundStyle(theme.secondaryText)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else if store.isUnavailableOffline {
                    ContentUnavailableView {
                        Label("Unable to Load Weather", systemImage: "wifi.slash")
                            .foregroundStyle(theme.primaryText)
                    } description: {
                        Text("Connect to the internet to fetch live Wandiligong valley conditions from wandiweather.com.")
                            .foregroundStyle(theme.secondaryText)
                    } actions: {
                        Button("Try Again") {
                            Task { await store.refresh() }
                        }
                        .buttonStyle(.borderedProminent)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    ScrollView {
                        VStack(spacing: 14) {
                            // Space for floating top toolbar
                            Color.clear.frame(height: 44)

                            if store.isShowingCachedData {
                                offlineCachedBanner(updatedAt: w.updatedAt, theme: theme)
                            }

                            floatingHero(w: w)

                            if !urgentAlerts.isEmpty {
                                urgentAlertsSection(urgentAlerts)
                            }

                            watchStatusBanner(w: w, theme: theme)

                            if !localAlerts.isEmpty {
                                nearbyIncidentsCard(localAlerts, theme: theme)
                            }

                            if !w.hourly.isEmpty {
                                hourlyGlassCard(w: w, theme: theme)
                            }

                            if !w.daily.isEmpty {
                                dailyForecastGlassCard(days: w.daily, currentTemp: w.current.displayTemp, theme: theme)
                            }

                            telemetryInstrumentsGrid(w: w, theme: theme)

                            atmosphericFooter(w: w, theme: theme)
                        }
                        .padding(.horizontal, 16)
                        .padding(.bottom, 76)
                    }
                    .onScrollGeometryChange(for: CGFloat.self) { geo in
                        geo.contentOffset.y + geo.contentInsets.top
                    } action: { _, newValue in
                        scrollOffset = max(0, newValue)
                    }
                    .refreshable {
                        await store.refresh()
                    }

                    collapsingHeaderBar(w: w, theme: theme)
                }
            }
            .toolbar(.hidden, for: .navigationBar)
            .sheet(isPresented: $showAboutSheet, onDismiss: {
                if let pending = pendingWebSheetURL {
                    pendingWebSheetURL = nil
                    webSheetURL = pending
                }
            }) {
                AboutSourcesSheet(
                    updatedAt: w.updatedAt,
                    onOpenURL: { url in
                        pendingWebSheetURL = url
                        showAboutSheet = false
                    }
                )
                .preferredColorScheme(theme.colorScheme)
                .environment(\.colorScheme, theme.colorScheme)
            }
            .sheet(item: $webSheetURL) { url in
                SafariView(url: url)
                    .ignoresSafeArea()
            }
        }
    }

    // MARK: - Collapsing Glass Header Bar

    private func collapsingHeaderBar(w: WidgetResponse, theme: AtmosphericTheme) -> some View {
        let isCollapsed = collapseProgress > 0.45
        let useLightButtons = isCollapsed && !theme.isDark

        return HStack(spacing: 10) {
            AtmosphericGlassCircleButton(
                systemImage: "square.grid.2x2",
                accessibilityLabel: "Widget Gallery",
                isLightBar: useLightButtons
            ) {
                store.showWidgetsSheet = true
            }

            Spacer(minLength: 4)

            VStack(spacing: 1) {
                Text(w.location)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(theme.primaryText)
                Text("\(w.formattedTempPrecise) · \(w.condition.label)")
                    .font(.caption)
                    .monospacedDigit()
                    .foregroundStyle(theme.secondaryText)
            }
            .opacity(Double(max(0, (collapseProgress - 0.35) / 0.65)))
            .offset(y: (1 - collapseProgress) * 6)
            .accessibilityHidden(!isCollapsed)

            Spacer(minLength: 4)

            HStack(spacing: 8) {
                AtmosphericGlassCircleButton(
                    systemImage: "arrow.clockwise",
                    accessibilityLabel: "Refresh weather",
                    isLightBar: useLightButtons,
                    isSpinning: store.isLoading
                ) {
                    Task { await store.refresh() }
                }
                .disabled(store.isLoading)

                AtmosphericGlassCircleButton(
                    systemImage: "info.circle",
                    accessibilityLabel: "About and data sources",
                    isLightBar: useLightButtons
                ) {
                    showAboutSheet = true
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .background {
            ZStack {
                Rectangle().fill(.ultraThinMaterial)
                Rectangle().fill(theme.stickyBarTint)
            }
            .ignoresSafeArea(edges: .top)
            .opacity(Double(collapseProgress))
        }
        .overlay(alignment: .bottom) {
            Rectangle()
                .fill(theme.hairline)
                .frame(height: 0.5)
                .opacity(Double(collapseProgress))
        }
    }

    // MARK: - Full-Bleed Floating Hero

    private func floatingHero(w: WidgetResponse) -> some View {
        let fade = Double(max(0.15, 1 - collapseProgress * 0.9))
        let pills = w.dashboardPills
        let hasElevatedFirePill = pills.contains { $0.id == "fire" }

        return VStack(spacing: 5) {
            Text(w.location)
                .font(.title2.weight(.semibold))
                .foregroundStyle(.white)
                .shadow(color: .black.opacity(0.35), radius: 8, y: 2)

            Text(w.formattedTempPrecise)
                .font(.system(size: 74, weight: .thin, design: .rounded))
                .monospacedDigit()
                .foregroundStyle(.white)
                .shadow(color: .black.opacity(0.38), radius: 10, y: 3)
                .padding(.vertical, -6)

            HStack(spacing: 6) {
                Image(systemName: w.condition.sfSymbol)
                    .font(.body.weight(.medium))
                    .symbolRenderingMode(.multicolor)
                Text(w.condition.label)
                    .font(.headline.weight(.medium))
                    .foregroundStyle(.white.opacity(0.96))
            }
            .shadow(color: .black.opacity(0.32), radius: 6, y: 1)

            HStack(spacing: 8) {
                if let hl = w.highLowText {
                    Text(hl)
                        .font(.subheadline.weight(.medium))
                        .monospacedDigit()
                        .foregroundStyle(.white.opacity(0.92))
                }
                if let feels = w.current.feelsLike {
                    Text(String(format: "· Feels %.0f°", feels))
                        .font(.subheadline)
                        .monospacedDigit()
                        .foregroundStyle(.white.opacity(0.84))
                }
            }
            .shadow(color: .black.opacity(0.30), radius: 6, y: 1)

            // Floating translucent status capsules (Fire danger + active valley & UV conditions)
            if w.fireDanger != nil || !pills.isEmpty {
                CenteredFlowLayout(horizontalSpacing: 7, verticalSpacing: 7) {
                    if let fd = w.fireDanger, !hasElevatedFirePill {
                        Label("Fire: \(fd.displayRating)", systemImage: "flame.fill")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 11)
                            .padding(.vertical, 5)
                            .background(Color.black.opacity(0.34), in: Capsule())
                            .overlay(Capsule().strokeBorder(Color.white.opacity(0.24), lineWidth: 0.75))
                    }
                    ForEach(pills) { pill in
                        Label(pill.text, systemImage: pill.icon)
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 11)
                            .padding(.vertical, 5)
                            .background(pill.tone.backgroundColor.opacity(0.88), in: Capsule())
                            .overlay(Capsule().strokeBorder(Color.white.opacity(0.26), lineWidth: 0.75))
                    }
                }
                .padding(.top, 6)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 10)
        .padding(.bottom, 18)
        .opacity(fade)
        .scaleEffect(1 - collapseProgress * 0.06, anchor: .top)
    }

    // MARK: - Offline, Alerts & Watch Status Banners

    private func offlineCachedBanner(updatedAt: Date, theme: AtmosphericTheme) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "wifi.slash")
                .font(.caption.weight(.semibold))
                .foregroundStyle(Color(hex: "#f59e0b"))
            Text("Offline · Cached \(WandiClock.shortTime(updatedAt))")
                .font(.caption.weight(.medium))
                .foregroundStyle(theme.primaryText)
            Spacer(minLength: 4)
            Button("Retry") {
                Task { await store.refresh() }
            }
            .font(.caption.weight(.semibold))
            .foregroundStyle(theme.palette.accentColor)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .atmosphericGlassCard(theme: theme, cornerRadius: 16, accentBorder: Color(hex: "#f59e0b"))
    }

    private func urgentAlertsSection(_ alerts: [WidgetAlert]) -> some View {
        let red = Color(hex: "#b91c1c")
        return VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(alerts.enumerated()), id: \.element.id) { index, alert in
                if index > 0 {
                    Rectangle()
                        .fill(Color.white.opacity(0.3))
                        .frame(height: 0.5)
                }
                urgentAlertRow(alert, showHeadline: index == 0)
            }

            if store.activeActivityKind != .emergency {
                Button {
                    Task { await store.startLiveActivity(kind: .emergency) }
                } label: {
                    Label("Pin live", systemImage: "pin.fill")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(red)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background(Color.white, in: Capsule())
                }
                .buttonStyle(.plain)
                .padding(.leading, dynamicTypeSize.isAccessibilitySize ? 0 : 30)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(red.opacity(0.9), in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 20, style: .continuous)
                .strokeBorder(Color.white.opacity(0.28), lineWidth: 0.75)
        )
        .shadow(color: red.opacity(0.28), radius: 12, y: 5)
    }

    /// Shows the warning's official title and areas. Warnings cover regions, so the
    /// distance to their map marker is left out.
    private func urgentAlertRow(_ alert: WidgetAlert, showHeadline: Bool) -> some View {
        let url = alert.url.flatMap(URL.init(string:))
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
            : AnyLayout(HStackLayout(alignment: .top, spacing: 10))
        return Button {
            webSheetURL = url
        } label: {
            HStack(alignment: .top, spacing: 10) {
                layout {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .font(.headline)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(alert.displayTitle)
                            .font(.headline)
                        if let areas = alert.location, !areas.isEmpty {
                            Text(areas)
                                .font(.footnote)
                                .foregroundStyle(.white.opacity(0.85))
                        }
                        if showHeadline, let headline = alert.headline, !headline.isEmpty {
                            Text(headline)
                                .font(.footnote)
                                .lineLimit(dynamicTypeSize.isAccessibilitySize ? 4 : 2)
                        }
                    }
                    .multilineTextAlignment(.leading)
                }
                Spacer(minLength: 4)
                if url != nil {
                    Image(systemName: "chevron.right")
                        .font(.footnote.weight(.bold))
                        .foregroundStyle(.white.opacity(0.8))
                }
            }
            .foregroundStyle(.white)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(url == nil)
        .accessibilityHint(url == nil ? "" : "Opens VicEmergency details")
    }

    private func nearbyIncidentsCard(_ alerts: [WidgetAlert], theme: AtmosphericTheme) -> some View {
        let visible = showAllIncidents ? alerts : Array(alerts.prefix(1))
        return VStack(alignment: .leading, spacing: 10) {
            if alerts.count > 1 {
                HStack(alignment: .firstTextBaseline) {
                    Text("Nearby incidents · \(alerts.count)")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(theme.secondaryText)
                    Spacer(minLength: 6)
                    Button(showAllIncidents ? "Show less" : "Show all") {
                        withAnimation(.snappy) { showAllIncidents.toggle() }
                    }
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(theme.palette.accentColor)
                    .buttonStyle(.plain)
                }
            }
            ForEach(visible) { alert in
                incidentRow(alert, label: alerts.count == 1 ? "Nearby incident" : nil, theme: theme)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .atmosphericGlassCard(theme: theme, cornerRadius: 18)
    }

    private func incidentRow(_ alert: WidgetAlert, label: String?, theme: AtmosphericTheme) -> some View {
        let url = alert.url.flatMap(URL.init(string:))
        let place = [label, alert.location, "\(Int(alert.distanceKM.rounded())) km away"]
            .compactMap { $0?.isEmpty == false ? $0 : nil }
            .joined(separator: " · ")
        return Button {
            webSheetURL = url
        } label: {
            HStack(spacing: 10) {
                Image(systemName: "exclamationmark.circle.fill")
                    .font(.title3)
                    .foregroundStyle(Color(hex: "#f97316"))
                VStack(alignment: .leading, spacing: 1) {
                    Text(alert.displayTitle)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(theme.primaryText)
                    Text(place)
                        .font(.caption)
                        .foregroundStyle(theme.secondaryText)
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: 4)
                if url != nil {
                    Image(systemName: "chevron.right")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(theme.secondaryText)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(url == nil)
        .accessibilityHint(url == nil ? "" : "Opens VicEmergency details")
    }

    @ViewBuilder
    private func watchStatusBanner(w: WidgetResponse, theme: AtmosphericTheme) -> some View {
        if let active = store.activeActivityKind {
            Button {
                store.selectedTab = .watches
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: active.sfSymbol)
                        .foregroundStyle(Color(hex: active.accentHex))
                    Text("\(active.title) is live in Dynamic Island")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(theme.primaryText)
                    Spacer()
                    Text("Manage")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(theme.palette.accentColor)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 11)
                .atmosphericGlassCard(theme: theme, cornerRadius: 16, accentBorder: Color(hex: active.accentHex))
            }
            .buttonStyle(.plain)
        } else if let rec = store.recommendedWatch, w.alerts.filter(\.urgent).isEmpty {
            HStack(spacing: 8) {
                Image(systemName: rec.sfSymbol)
                    .foregroundStyle(Color(hex: rec.accentHex))
                Text("\(rec.title) active in valley")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(theme.primaryText)
                Spacer()
                Button("Pin live") {
                    Task { await store.startLiveActivity(kind: rec) }
                }
                .font(.caption.weight(.semibold))
                .padding(.horizontal, 11)
                .padding(.vertical, 5)
                .background(
                    theme.isDark ? Color(hex: rec.accentHex).opacity(0.24) : theme.palette.accentColor,
                    in: Capsule()
                )
                .foregroundStyle(theme.isDark ? Color(hex: rec.accentHex) : .white)
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .atmosphericGlassCard(theme: theme, cornerRadius: 16)
        }
    }

    // MARK: - Hourly & 3h Rain Glass Card

    private func hourlyGlassCard(w: WidgetResponse, theme: AtmosphericTheme) -> some View {
        let points = Array(w.hourly.prefix(18))
        let temps = points.compactMap(\.temp)
        let minT = (temps.min() ?? 5) - 2
        let maxT = (temps.max() ?? 20) + 2
        let palette = theme.palette
        let nowOnCurve = Self.nowOnCurve(points, at: Date())

        return VStack(alignment: .leading, spacing: 11) {
            if let narrative = w.today?.narrative, !narrative.isEmpty {
                Text(narrative)
                    .font(.subheadline)
                    .foregroundStyle(theme.primaryText)
                    .fixedSize(horizontal: false, vertical: true)
                Rectangle()
                    .fill(theme.hairline)
                    .frame(height: 0.5)
            }

            HStack(alignment: .firstTextBaseline) {
                Label("Hourly & 3h rain", systemImage: "clock")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(theme.secondaryText)
                Spacer(minLength: 6)
                if let pt = selectedHour {
                    Text(hourReadout(pt))
                        .font(.caption.weight(.semibold))
                        .monospacedDigit()
                        .foregroundStyle(palette.accentColor)
                } else if let wet = w.nextWetWindow {
                    Text("Next rain: \(wet.chance)%\(wet.amountDisplay.map { " (\($0))" } ?? "")")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(palette.accentColor)
                } else {
                    Text("Mostly dry next 18h")
                        .font(.caption)
                        .foregroundStyle(theme.secondaryText)
                }
            }

            Chart {
                ForEach(points) { pt in
                    if let chance = pt.precipChance, chance >= 15 {
                        let barTop = minT + (Double(chance) / 100.0) * (maxT - minT) * 0.65
                        BarMark(
                            x: .value("Hour", pt.time, unit: .hour),
                            yStart: .value("Base", minT),
                            yEnd: .value("Rain", barTop)
                        )
                        .foregroundStyle(palette.accentColor.opacity(0.34))
                        .cornerRadius(3)
                    }
                    if let temp = pt.temp {
                        AreaMark(
                            x: .value("Hour", pt.time),
                            yStart: .value("Floor", minT),
                            yEnd: .value("Temp", temp)
                        )
                        .interpolationMethod(.catmullRom)
                        .foregroundStyle(
                            LinearGradient(
                                colors: [palette.accentAltColor.opacity(0.28), palette.accentAltColor.opacity(0.01)],
                                startPoint: .top,
                                endPoint: .bottom
                            )
                        )
                        LineMark(
                            x: .value("Hour", pt.time),
                            y: .value("Temp", temp)
                        )
                        .interpolationMethod(.catmullRom)
                        .lineStyle(StrokeStyle(lineWidth: 2.6, lineCap: .round))
                        .foregroundStyle(palette.accentAltColor)
                    }
                }
                if let now = nowOnCurve {
                    RuleMark(x: .value("Now", now.time))
                        .lineStyle(StrokeStyle(lineWidth: 1.5))
                        .foregroundStyle(theme.primaryText.opacity(0.45))
                    PointMark(x: .value("Now", now.time), y: .value("Temp", now.temp))
                        .symbol {
                            Circle()
                                .fill(palette.accentAltColor)
                                .frame(width: 11, height: 11)
                                .overlay(Circle().stroke(.white, lineWidth: 2))
                        }
                        .annotation(
                            position: .top,
                            spacing: 4,
                            overflowResolution: .init(x: .fit(to: .chart), y: .fit(to: .chart))
                        ) {
                            Text("Now \(Int(now.temp.rounded()))°")
                                .font(.caption2.weight(.bold))
                                .monospacedDigit()
                                .foregroundStyle(.white)
                                .padding(.horizontal, 7)
                                .padding(.vertical, 2.5)
                                .background(palette.accentAltColor, in: Capsule())
                        }
                }
                if let sel = selectedHour, let t = sel.temp {
                    RuleMark(x: .value("Selected", sel.time))
                        .lineStyle(StrokeStyle(lineWidth: 1, dash: [3, 3]))
                        .foregroundStyle(theme.secondaryText)
                    PointMark(x: .value("Selected", sel.time), y: .value("Temp", t))
                        .foregroundStyle(palette.accentAltColor)
                        .symbolSize(60)
                }
            }
            .chartYScale(domain: minT...maxT)
            .chartYAxis {
                AxisMarks(position: .leading, values: .automatic(desiredCount: 4)) { val in
                    AxisGridLine().foregroundStyle(theme.hairline)
                    AxisValueLabel {
                        if let d = val.as(Double.self) {
                            Text("\(Int(d.rounded()))°")
                                .font(.caption2)
                                .monospacedDigit()
                                .foregroundStyle(theme.secondaryText)
                        }
                    }
                }
            }
            .chartXAxis {
                AxisMarks(values: .stride(by: .hour, count: 3)) { val in
                    AxisValueLabel {
                        if let date = val.as(Date.self) {
                            Text(WandiClock.hourLabel(date))
                                .font(.caption2)
                                .foregroundStyle(theme.secondaryText)
                        }
                    }
                }
            }
            .chartOverlay { proxy in
                GeometryReader { geo in
                    Rectangle()
                        .fill(.clear)
                        .contentShape(Rectangle())
                        .gesture(
                            DragGesture(minimumDistance: 0)
                                .onChanged { value in
                                    guard let plotFrame = proxy.plotFrame else { return }
                                    let xPos = value.location.x - geo[plotFrame].origin.x
                                    if let date: Date = proxy.value(atX: xPos) {
                                        selectedHour = points.min(by: {
                                            abs($0.time.timeIntervalSince(date)) < abs($1.time.timeIntervalSince(date))
                                        })
                                    }
                                }
                                .onEnded { _ in selectedHour = nil }
                        )
                }
            }
            .frame(height: 148)

            let wetWindows = w.rainWindows.filter { $0.chance >= 20 || $0.maxMM > 0 }
            if !wetWindows.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(wetWindows.prefix(6)) { win in
                            HStack(spacing: 4) {
                                Text(WandiClock.hourLabel(win.start))
                                    .font(.caption2.weight(.semibold))
                                    .foregroundStyle(theme.primaryText)
                                Text("\(win.chance)%")
                                    .font(.caption2.weight(.bold))
                                    .foregroundStyle(palette.accentColor)
                                if let mm = win.amountDisplay {
                                    Text(mm)
                                        .font(.caption2)
                                        .foregroundStyle(theme.secondaryText)
                                }
                            }
                            .padding(.horizontal, 10)
                            .padding(.vertical, 5)
                            .background(theme.trackFill, in: Capsule())
                        }
                    }
                }
            }
        }
        .padding(16)
        .atmosphericGlassCard(theme: theme)
    }

    /// The current time and forecast temperature interpolated between the bracketing hours,
    /// so the "Now" dot sits on the curve. Nil when now falls outside the forecast range.
    nonisolated static func nowOnCurve(_ points: [HourlyForecastPoint], at now: Date) -> (time: Date, temp: Double)? {
        guard let next = points.firstIndex(where: { $0.time > now }), next > 0,
              let t0 = points[next - 1].temp, let t1 = points[next].temp else { return nil }
        let start = points[next - 1].time
        let fraction = now.timeIntervalSince(start) / points[next].time.timeIntervalSince(start)
        return (now, t0 + (t1 - t0) * fraction)
    }

    private func hourReadout(_ pt: HourlyForecastPoint) -> String {
        let timeStr = WandiClock.hourLabel(pt.time)
        let tempStr = pt.temp.map { String(format: "%.1f°", $0) } ?? "--°"
        let rainStr = pt.precipChance.map { "\($0)% rain" } ?? ""
        let uvStr = pt.uv.flatMap { $0 >= 1 ? "UV \(Int($0.rounded()))" : nil } ?? ""
        return [timeStr, tempStr, uvStr, rainStr].filter { !$0.isEmpty }.joined(separator: " · ")
    }

    // MARK: - Native Visual Telemetry Instruments (2x2 Glass Grid)

    private func telemetryInstrumentsGrid(w: WidgetResponse, theme: AtmosphericTheme) -> some View {
        let cols = [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)]
        return LazyVGrid(columns: cols, spacing: 12) {
            airQualityGaugeTile(aq: w.airQuality, theme: theme)
            windCompassTile(current: w.current, theme: theme)
            rainfallMeterTile(current: w.current, today: w.today, theme: theme)
            humidityMoonTile(current: w.current, moon: w.moon, theme: theme)
        }
    }

    private func airQualityGaugeTile(aq: WidgetAirQuality?, theme: AtmosphericTheme) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Label("Air Quality", systemImage: "aqi.medium")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(theme.secondaryText)

            if let aq {
                HStack(alignment: .lastTextBaseline, spacing: 3) {
                    Text(String(format: "%.1f", aq.pm25))
                        .font(.title2.weight(.semibold))
                        .monospacedDigit()
                        .foregroundStyle(theme.primaryText)
                    Text("µg/m³")
                        .font(.caption)
                        .foregroundStyle(theme.secondaryText)
                }

                AirQualitySpectrumBar(pm25: aq.pm25)
                    .frame(height: 12)

                Text("\(aq.category)\(aq.aqi.map { " · AQI \($0)" } ?? "")")
                    .font(.caption)
                    .foregroundStyle(theme.secondaryText)
                    .lineLimit(1)
            } else {
                Text("—")
                    .font(.title2.weight(.semibold))
                    .foregroundStyle(theme.primaryText)
                Spacer(minLength: 6)
                Text("Ecowitt offline")
                    .font(.caption)
                    .foregroundStyle(theme.secondaryText)
            }
        }
        .frame(maxWidth: .infinity, minHeight: 118, alignment: .topLeading)
        .padding(14)
        .atmosphericGlassCard(theme: theme)
    }

    private func windCompassTile(current: WidgetCurrent, theme: AtmosphericTheme) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Label("Wind", systemImage: "wind")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(theme.secondaryText)

            HStack(alignment: .center, spacing: 6) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(current.windDir ?? (current.windSpeed == nil ? "Calm" : "Var"))
                        .font(.title3.weight(.semibold))
                        .foregroundStyle(theme.primaryText)
                    if let gust = current.windGust {
                        Text(String(format: "Gusts %.0f km/h", gust))
                            .font(.caption2)
                            .monospacedDigit()
                            .foregroundStyle(theme.secondaryText)
                            .lineLimit(1)
                            .minimumScaleFactor(0.85)
                    } else {
                        Text("Valley floor")
                            .font(.caption2)
                            .foregroundStyle(theme.secondaryText)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)

                WindCompassDial(
                    speedKMH: current.windSpeed,
                    direction: current.windDir,
                    theme: theme
                )
                .frame(width: 64, height: 64)
            }
        }
        .frame(maxWidth: .infinity, minHeight: 118, alignment: .topLeading)
        .padding(14)
        .atmosphericGlassCard(theme: theme)
    }

    private func rainfallMeterTile(current: WidgetCurrent, today: WidgetToday?, theme: AtmosphericTheme) -> some View {
        let todayMM = max(0, current.precipToday ?? 0)
        let barFraction = min(1.0, max(todayMM > 0 ? 0.08 : 0.0, todayMM / 25.0))

        return VStack(alignment: .leading, spacing: 8) {
            Label("Rainfall", systemImage: "drop.fill")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(theme.secondaryText)

            Text(String(format: "%.1f mm", todayMM))
                .font(.title2.weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(theme.primaryText)

            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule().fill(theme.trackFill)
                    if barFraction > 0 {
                        Capsule()
                            .fill(theme.palette.accentColor)
                            .frame(width: max(6, geo.size.width * barFraction))
                    }
                }
            }
            .frame(height: 5)

            Text(today?.rain7d.map { String(format: "7d %.1f mm · 30d %.0f mm", $0, today?.rain30d ?? 0) } ?? "Today")
                .font(.caption2)
                .monospacedDigit()
                .foregroundStyle(theme.secondaryText)
                .lineLimit(1)
                .minimumScaleFactor(0.85)
        }
        .frame(maxWidth: .infinity, minHeight: 112, alignment: .topLeading)
        .padding(14)
        .atmosphericGlassCard(theme: theme)
    }

    private func humidityMoonTile(current: WidgetCurrent, moon: WidgetMoon?, theme: AtmosphericTheme) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Label("Humidity & Moon", systemImage: "humidity.fill")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(theme.secondaryText)
                .lineLimit(1)
                .minimumScaleFactor(0.85)

            Text(current.humidity.map { "\($0)%" } ?? "—")
                .font(.title2.weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(theme.primaryText)

            VStack(alignment: .leading, spacing: 2) {
                if let dew = current.dewpoint {
                    Text(String(format: "Dew point %.0f°", dew))
                        .font(.caption2)
                        .monospacedDigit()
                        .foregroundStyle(theme.secondaryText)
                }
                if let moon {
                    Text("\(moon.emoji) \(moon.phase)")
                        .font(.caption2)
                        .foregroundStyle(theme.secondaryText)
                        .lineLimit(1)
                } else if let pressure = current.pressure {
                    Text(String(format: "%.0f hPa", pressure))
                        .font(.caption2)
                        .monospacedDigit()
                        .foregroundStyle(theme.secondaryText)
                }
            }
        }
        .frame(maxWidth: .infinity, minHeight: 112, alignment: .topLeading)
        .padding(14)
        .atmosphericGlassCard(theme: theme)
    }

    // MARK: - Expandable 5-Day Forecast Glass Card

    private func dailyForecastGlassCard(
        days: [WidgetDailyDay],
        currentTemp: Double?,
        theme: AtmosphericTheme
    ) -> some View {
        let allMins = days.compactMap(\.tempMin)
        let allMaxs = days.compactMap(\.tempMax)
        let globalMin = allMins.min() ?? 0
        let globalMax = max(globalMin + 1, allMaxs.max() ?? 30)
        let palette = theme.palette

        return VStack(alignment: .leading, spacing: 6) {
            HStack {
                Label("5-Day Forecast", systemImage: "calendar")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(theme.secondaryText)
                Spacer()
                Text("Bias-corrected")
                    .font(.caption2)
                    .foregroundStyle(theme.secondaryText)
            }
            .padding(.bottom, 4)

            ForEach(Array(days.enumerated()), id: \.element.id) { index, day in
                if index > 0 {
                    Rectangle()
                        .fill(theme.hairline)
                        .frame(height: 0.5)
                }

                let isExpanded = expandedDayID == day.id
                Button {
                    withAnimation(.snappy(duration: 0.22)) {
                        expandedDayID = isExpanded ? nil : day.id
                    }
                } label: {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(spacing: 10) {
                            Text(day.isToday ? "Today" : day.dayName)
                                .font(.subheadline.weight(day.isToday ? .semibold : .medium))
                                .foregroundStyle(theme.primaryText)
                                .frame(width: 48, alignment: .leading)

                            if let chance = day.precipChance, chance >= 20 {
                                Label("\(chance)%", systemImage: "drop.fill")
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(palette.accentColor)
                                    .frame(width: 52, alignment: .leading)
                            } else {
                                Text("Dry")
                                    .font(.caption)
                                    .foregroundStyle(theme.secondaryText)
                                    .frame(width: 52, alignment: .leading)
                            }

                            Text(day.tempMin.map { "\(Int($0.rounded()))°" } ?? "—")
                                .font(.caption.weight(.medium))
                                .monospacedDigit()
                                .foregroundStyle(theme.secondaryText)
                                .frame(width: 28, alignment: .trailing)

                            GeometryReader { geo in
                                let lo = day.tempMin ?? globalMin
                                let hi = day.tempMax ?? globalMax
                                let span = max(1, globalMax - globalMin)
                                let startFrac = max(0, (lo - globalMin) / span)
                                let widthFrac = max(0.08, (hi - lo) / span)
                                ZStack(alignment: .leading) {
                                    Capsule().fill(theme.trackFill)
                                    Capsule()
                                        .fill(
                                            LinearGradient(
                                                colors: [palette.accentColor, palette.accentAltColor],
                                                startPoint: .leading,
                                                endPoint: .trailing
                                            )
                                        )
                                        .frame(width: geo.size.width * widthFrac)
                                        .offset(x: geo.size.width * startFrac)

                                    if day.isToday, let cur = currentTemp {
                                        let curFrac = min(1, max(0, (cur - globalMin) / span))
                                        Circle()
                                            .fill(Color.white)
                                            .frame(width: 9, height: 9)
                                            .overlay(Circle().stroke(Color.black.opacity(0.3), lineWidth: 1))
                                            .offset(x: max(0, min(geo.size.width - 9, geo.size.width * curFrac - 4.5)))
                                    }
                                }
                            }
                            .frame(height: 6)

                            Text(day.tempMax.map { "\(Int($0.rounded()))°" } ?? "—")
                                .font(.caption.weight(.semibold))
                                .monospacedDigit()
                                .foregroundStyle(theme.primaryText)
                                .frame(width: 28, alignment: .trailing)
                        }

                        if isExpanded, let narrative = day.narrative, !narrative.isEmpty {
                            HStack(spacing: 6) {
                                Text(narrative)
                                    .font(.caption)
                                    .foregroundStyle(theme.secondaryText)
                                    .fixedSize(horizontal: false, vertical: true)
                                if let mm = day.precipDisplay, !mm.isEmpty {
                                    Spacer(minLength: 4)
                                    Text(mm)
                                        .font(.caption2.weight(.semibold))
                                        .foregroundStyle(palette.accentColor)
                                        .padding(.horizontal, 7)
                                        .padding(.vertical, 3)
                                        .background(theme.trackFill, in: Capsule())
                                }
                            }
                            .padding(.top, 2)
                            .transition(.opacity.combined(with: .move(edge: .top)))
                        }
                    }
                    .padding(.vertical, 6)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(16)
        .atmosphericGlassCard(theme: theme)
    }

    // MARK: - Quiet Atmospheric Footer

    private func atmosphericFooter(w: WidgetResponse, theme: AtmosphericTheme) -> some View {
        HStack(spacing: 8) {
            // Open-Meteo's CC BY 4.0 terms ask for a provider link next to its data.
            Text("Updated \(WandiClock.shortTime(w.updatedAt)) · [Open-Meteo](https://open-meteo.com) & WU")
                .font(.caption)
                .lineLimit(dynamicTypeSize.isAccessibilitySize ? nil : 1)
                .minimumScaleFactor(0.8)
                .foregroundStyle(theme.secondaryText)
            Spacer()
            Button {
                showAboutSheet = true
            } label: {
                HStack(spacing: 3) {
                    Text("Accuracy & Sources")
                    Image(systemName: "chevron.right")
                        .font(.caption2.weight(.semibold))
                }
                .font(.caption.weight(.semibold))
                .foregroundStyle(theme.palette.accentColor)
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 6)
        .padding(.top, 4)
    }
}

extension URL: @retroactive Identifiable {
    public var id: String { absoluteString }
}
