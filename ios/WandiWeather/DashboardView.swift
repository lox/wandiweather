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
                                urgentAlertsSection(urgentAlerts, theme: theme)
                            }

                            watchStatusBanner(w: w, theme: theme)

                            if !localAlerts.isEmpty {
                                localAlertsBar(localAlerts, theme: theme)
                            }

                            if !w.hourly.isEmpty {
                                hourlyGlassCard(w: w, theme: theme)
                            }

                            telemetryInstrumentsGrid(w: w, theme: theme)

                            if let inv = w.inversion {
                                elevationGlassCard(inv: inv, theme: theme)
                            }

                            if !w.daily.isEmpty {
                                dailyForecastGlassCard(days: w.daily, currentTemp: w.current.displayTemp, theme: theme)
                            }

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
        let hasElevatedFirePill = w.statusPills.contains { $0.id == "fire" }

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
            let pills = w.dashboardPills
            if w.fireDanger != nil || !pills.isEmpty {
                let pillRow = HStack(spacing: 7) {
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
                ViewThatFits(in: .horizontal) {
                    pillRow
                    ScrollView(.horizontal, showsIndicators: false) {
                        pillRow.padding(.horizontal, 4)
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

    private func urgentAlertsSection(_ alerts: [WidgetAlert], theme: AtmosphericTheme) -> some View {
        VStack(spacing: 8) {
            ForEach(alerts) { alert in
                alertBannerRow(alert, showPinAction: store.activeActivityKind != .emergency)
            }
        }
    }

    private func localAlertsBar(_ alerts: [WidgetAlert], theme: AtmosphericTheme) -> some View {
        VStack(spacing: 8) {
            Button {
                withAnimation(.snappy) { showAllIncidents.toggle() }
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: "exclamationmark.circle.fill")
                        .foregroundStyle(Color(hex: "#f97316"))
                    Text("\(alerts.count) VicEmergency \(alerts.count == 1 ? "notice" : "notices") nearby")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(theme.primaryText)
                    if let first = alerts.first {
                        Text("· \(first.displayTitle) (\(Int(first.distanceKM.rounded())) km)")
                            .font(.caption)
                            .foregroundStyle(theme.secondaryText)
                            .lineLimit(1)
                    }
                    Spacer()
                    Image(systemName: showAllIncidents ? "chevron.up" : "chevron.down")
                        .font(.caption2.weight(.bold))
                        .foregroundStyle(theme.secondaryText)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 11)
                .atmosphericGlassCard(theme: theme, cornerRadius: 16, accentBorder: Color(hex: "#f97316"))
            }
            .buttonStyle(.plain)

            if showAllIncidents {
                ForEach(alerts) { alert in
                    alertBannerRow(alert, showPinAction: false)
                }
            }
        }
    }

    private func alertBannerRow(_ alert: WidgetAlert, showPinAction: Bool) -> some View {
        let bgColor = alert.urgent ? Color(hex: "#b91c1c") : Color(hex: "#c2410c")
        return HStack(spacing: 10) {
            Button {
                if let raw = alert.url, let url = URL(string: raw) {
                    webSheetURL = url
                }
            } label: {
                HStack(spacing: 10) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .font(.title3)
                        .foregroundStyle(.white)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("\(alert.displayTitle) · \(alert.location ?? "Nearby") (\(Int(alert.distanceKM.rounded())) km)")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(.white)
                            .multilineTextAlignment(.leading)
                        if let headline = alert.headline, !headline.isEmpty {
                            Text(headline)
                                .font(.caption)
                                .foregroundStyle(.white.opacity(0.9))
                                .lineLimit(2)
                                .multilineTextAlignment(.leading)
                        }
                    }
                    Spacer(minLength: 4)
                    if !showPinAction {
                        Image(systemName: "arrow.up.right")
                            .font(.caption.weight(.bold))
                            .foregroundStyle(.white.opacity(0.85))
                    }
                }
            }
            .buttonStyle(.plain)

            if showPinAction {
                Button("Pin live") {
                    Task { await store.startLiveActivity(kind: .emergency) }
                }
                .font(.caption.weight(.semibold))
                .foregroundStyle(.white)
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(Color.white.opacity(0.22), in: Capsule())
                .buttonStyle(.plain)
            }
        }
        .padding(14)
        .background(bgColor.opacity(0.88), in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 20, style: .continuous)
                .strokeBorder(Color.white.opacity(0.28), lineWidth: 0.75)
        )
        .shadow(color: bgColor.opacity(0.28), radius: 12, y: 5)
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
        } else if w.hasActiveWatchCondition, w.alerts.filter(\.urgent).isEmpty {
            let rec = w.recommendedLiveActivityKind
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
                .background(Color(hex: rec.accentHex).opacity(0.22), in: Capsule())
                .foregroundStyle(Color(hex: rec.accentHex))
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .atmosphericGlassCard(theme: theme, cornerRadius: 16)
        }
    }

    // MARK: - Hourly & BOM 3h Rain Glass Card

    private func hourlyGlassCard(w: WidgetResponse, theme: AtmosphericTheme) -> some View {
        let points = Array(w.hourly.prefix(18))
        let temps = points.compactMap(\.temp)
        let minT = (temps.min() ?? 5) - 2
        let maxT = (temps.max() ?? 20) + 2
        let palette = theme.palette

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
                Label("Hourly & BOM 3h rain", systemImage: "clock")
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
                            x: .value("Hour", pt.time, unit: .hour),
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
                            x: .value("Hour", pt.time, unit: .hour),
                            y: .value("Temp", temp)
                        )
                        .interpolationMethod(.catmullRom)
                        .lineStyle(StrokeStyle(lineWidth: 2.6, lineCap: .round))
                        .foregroundStyle(palette.accentAltColor)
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

    // MARK: - Valley Elevation & Inversion Profile

    private func elevationGlassCard(inv: WidgetInversion, theme: AtmosphericTheme) -> some View {
        let ridgeNodes = elevationRidgeNodes(from: inv)

        return VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline) {
                Label(
                    inv.active ? String(format: "Inversion active (+%.1f°C)", inv.strength) : "Valley Elevation Profile",
                    systemImage: "mountain.2.fill"
                )
                .font(.footnote.weight(.semibold))
                .foregroundStyle(inv.active ? Color(hex: "#818cf8") : theme.secondaryText)
                Spacer(minLength: 6)
                if let first = ridgeNodes.first, let last = ridgeNodes.last, ridgeNodes.count >= 2 {
                    Text("\(first.shortName) → \(last.shortName)")
                        .font(.caption2)
                        .foregroundStyle(theme.secondaryText)
                }
            }

            if ridgeNodes.count >= 2 {
                ValleyElevationRidgeView(nodes: ridgeNodes, inversionActive: inv.active, theme: theme)
                    .frame(height: 92)
            }

            if let stations = inv.stations, !stations.isEmpty {
                Rectangle()
                    .fill(theme.hairline)
                    .frame(height: 0.5)

                VStack(spacing: 7) {
                    ForEach(stations.sorted(by: { $0.elevation > $1.elevation })) { st in
                        let isReference = st.tier == "reference"
                        HStack(spacing: 6) {
                            Text(st.name)
                                .font(.caption.weight(isReference ? .regular : .medium))
                                .foregroundStyle(isReference ? theme.secondaryText : theme.primaryText)
                            Text("\(Int(st.elevation))m")
                                .font(.caption2)
                                .monospacedDigit()
                                .foregroundStyle(theme.secondaryText)
                            if isReference {
                                Text("Ref")
                                    .font(.system(size: 9, weight: .semibold))
                                    .foregroundStyle(theme.secondaryText)
                                    .padding(.horizontal, 5)
                                    .padding(.vertical, 1.5)
                                    .background(theme.trackFill, in: Capsule())
                            }
                            Spacer()
                            Text(st.temp.map { String(format: "%.1f°", $0) } ?? "—")
                                .font(.caption.weight(isReference ? .medium : .semibold))
                                .monospacedDigit()
                                .foregroundStyle(isReference ? theme.secondaryText : theme.primaryText)
                        }
                    }
                }
            }
        }
        .padding(16)
        .atmosphericGlassCard(
            theme: theme,
            accentBorder: inv.active ? Color(hex: "#818cf8") : nil
        )
    }

    private func elevationRidgeNodes(from inv: WidgetInversion) -> [ElevationRidgeNode] {
        // Plot non-reference reporting stations from highest to lowest elevation (e.g. Smoko → Wandiligong → Bright).
        if let stations = inv.stations {
            let reporting = stations
                .filter { $0.tier != "reference" && $0.temp != nil }
                .sorted { $0.elevation > $1.elevation }
            if reporting.count >= 2 {
                return reporting.prefix(4).map { st in
                    let short = st.name
                        .replacingOccurrences(of: " (Primary)", with: "")
                        .trimmingCharacters(in: .whitespacesAndNewlines)
                    return ElevationRidgeNode(
                        id: st.id,
                        shortName: short,
                        elevationMeters: st.elevation,
                        temp: st.temp ?? 0,
                        isUpperHighlight: inv.active && st.tier == "upper"
                    )
                }
            }
        }

        // Fallback to aggregated tiers ordered high → low.
        return inv.elevationTiers.reversed().enumerated().map { idx, tier in
            ElevationRidgeNode(
                id: tier.id,
                shortName: tier.shortTitle,
                elevationMeters: Double(max(1, inv.elevationTiers.count - idx)) * 100,
                temp: tier.temp,
                isUpperHighlight: inv.active && tier.id == "upper"
            )
        }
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
            Text("Updated \(WandiClock.shortTime(w.updatedAt)) · BOM & WU")
                .font(.caption)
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

// MARK: - Native Visual Instruments

private struct AirQualitySpectrumBar: View {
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

private struct WindCompassDial: View {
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

            // Cardinal labels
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

private struct ElevationRidgeNode: Identifiable {
    let id: String
    let shortName: String
    let elevationMeters: Double
    let temp: Double
    let isUpperHighlight: Bool
}

private struct ValleyElevationRidgeView: View {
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
                    Text("\(node.shortName) · \(Int(node.elevationMeters.rounded()))m")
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

private struct AboutSourcesSheet: View {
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

extension URL: @retroactive Identifiable {
    public var id: String { absoluteString }
}
