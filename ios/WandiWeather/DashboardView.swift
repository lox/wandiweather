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
    @Environment(\.scenePhase) private var scenePhase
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

                            if !w.hourly.isEmpty || w.history?.isEmpty == false {
                                TimelineView(.everyMinute) { context in
                                    HourlyCard(data: HourlyTimeline(w, now: context.date), theme: theme)
                                }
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
            .task(id: scenePhase) {
                guard scenePhase == .active else { return }
                while !Task.isCancelled {
                    do { try await Task.sleep(for: .seconds(60)) } catch { return }
                    await store.refreshIfStale()
                }
            }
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

struct HourlyTimeline {
    struct Point: Identifiable {
        var id: Date { time }
        let time: Date
        let temp: Double?
        let forecast: HourlyForecastPoint?
        let segment: Int
    }

    let now: Date
    let start: Date
    let end: Date
    let narrative: String?
    let current: TemperatureReading?
    let last: TemperatureReading?
    let points: [Point]
    let rain: [RainWindowSummary]

    init(_ weather: WidgetResponse, now: Date) {
        self.now = now
        narrative = weather.today?.narrative
        let past = now.addingTimeInterval(-6 * 3600)
        let horizon = now.addingTimeInterval(24 * 3600)
        let history = (weather.history ?? []).filter { (past...now).contains($0.time) }
        let gap = weather.historyGapSeconds ?? 0
        last = history.last
        current = history.last.flatMap { now.timeIntervalSince($0.time) <= gap ? $0 : nil }
        start = history.isEmpty ? now : past
        end = horizon
        rain = weather.rainWindows.filter { $0.end > now && $0.start < horizon }

        var series = [Point]()
        var segment = 0
        for reading in history {
            if let prior = series.last, reading.time.timeIntervalSince(prior.time) > gap { segment += 1 }
            series.append(Point(time: reading.time, temp: reading.temp, forecast: nil, segment: segment))
        }
        segment += 1
        for hour in weather.hourly where hour.time > now && hour.time <= horizon {
            if let prior = series.last, prior.temp == nil || hour.time.timeIntervalSince(prior.time) > 3600 { segment += 1 }
            series.append(Point(time: hour.time, temp: hour.temp, forecast: hour, segment: segment))
        }
        points = series
    }

    var ticks: [Date] {
        // Centre a whole-hour label in each six-hour span, away from clipped edges.
        let first = start.timeIntervalSince1970 / 3600
        return stride(from: first.rounded() + 3, to: end.timeIntervalSince1970 / 3600, by: 6)
            .map { Date(timeIntervalSince1970: $0 * 3600) }
    }

    func rainLabel(_ window: RainWindowSummary) -> String {
        let tomorrow = window.start > now && !WandiClock.calendar.isDate(window.start, inSameDayAs: now)
        return (tomorrow ? "Tomorrow " : "") + WandiClock.hourLabel(window.start) + "–" + WandiClock.hourLabel(window.end)
    }
}

private struct HourlyCard: View {
    let data: HourlyTimeline
    let theme: AtmosphericTheme
    @State private var selection: Date?
    private var forecastColor: Color { theme.palette.accentAltColor }
    private var rainColor: Color { theme.palette.accentColor }

    var body: some View {
        let future = data.points.compactMap { $0.forecast?.temp }
        let selected = selection.flatMap { date in
            data.points.min { abs($0.time.timeIntervalSince(date)) < abs($1.time.timeIntervalSince(date)) }
        }
        VStack(alignment: .leading, spacing: 10) {
            if let narrative = data.narrative, !narrative.isEmpty {
                Text(narrative).font(.subheadline).foregroundStyle(theme.primaryText)
                Rectangle().fill(theme.hairline).frame(height: 0.5)
            }
            HStack {
                Label("Hourly", systemImage: "clock").font(.footnote.weight(.semibold))
                Spacer()
                if data.last != nil {
                    Text("Observed").foregroundStyle(theme.primaryText)
                }
                if !future.isEmpty {
                    Text("Forecast").foregroundStyle(forecastColor)
                }
            }
            .font(.caption.weight(.semibold))
            if let selected {
                Text(readout(selected)).monospacedDigit().foregroundStyle(theme.primaryText)
            } else if let last = data.last, data.current == nil {
                Text("Last reading \(WandiClock.shortTime(last.time)) · \(last.temp, specifier: "%.1f")°")
            } else if future.isEmpty {
                Text("Temperature forecast unavailable")
            } else if data.last == nil {
                Text("Observations unavailable")
            } else if future.count < 24 {
                Text("Partial temperature forecast")
            } else if let low = future.min(), let high = future.max() {
                Text("Past 6 hours · Next 24 hours: \(low, specifier: "%.0f")°–\(high, specifier: "%.0f")°")
            }
            if data.last != nil || !future.isEmpty {
                chart(selected: selected)
            }
            rainStrip
        }
        .font(.caption)
        .foregroundStyle(theme.secondaryText)
        .padding(16)
        .atmosphericGlassCard(theme: theme)
    }

    private func readout(_ point: HourlyTimeline.Point) -> String {
        let temp = point.temp.map { String(format: "%.1f°", $0) } ?? "—"
        guard let hour = point.forecast else { return "\(WandiClock.shortTime(point.time)) · \(temp) · Observed" }
        let uv = hour.uv.map { "UV \(Int($0.rounded()))" }
        let rain = hour.precipChance.map { "\($0)% rain" }
        return [WandiClock.hourLabel(point.time), temp, "Forecast", uv, rain].compactMap { $0 }.joined(separator: " · ")
    }

    private func chart(selected: HourlyTimeline.Point?) -> some View {
        let temps = data.points.compactMap(\.temp)
        let low = (temps.min() ?? 0) - 1
        let high = (temps.max() ?? 0) + 1
        let band = max(1, (high - low) * 0.23)
        return Chart {
            ForEach(data.rain) { window in
                if let chance = window.chance, chance > 0 {
                    RectangleMark(xStart: .value("From", max(data.now, window.start)),
                                  xEnd: .value("Until", min(data.end, window.end)),
                                  yStart: .value("Base", low - band),
                                  yEnd: .value("Chance", low - band + band * Double(chance) / 100))
                        .foregroundStyle(rainColor.opacity(0.4))
                        .cornerRadius(3)
                        .accessibilityLabel(data.rainLabel(window))
                        .accessibilityValue("\(chance)% rain")
                }
            }
            RuleMark(x: .value("Now", data.now)).foregroundStyle(theme.secondaryText.opacity(0.45))
            if let current = data.current, let first = data.points.first(where: { $0.forecast != nil }),
               first.time.timeIntervalSince(data.now) <= 3600, first.temp != nil {
                LineMark(x: .value("Time", current.time), y: .value("Temperature", current.temp),
                         series: .value("Segment", first.segment))
                    .foregroundStyle(forecastColor)
                    .lineStyle(StrokeStyle(lineWidth: 2.5, lineCap: .round))
            }
            ForEach(data.points) { point in
                if let temp = point.temp {
                    let color = point.forecast == nil ? theme.primaryText : forecastColor
                    LineMark(x: .value("Time", point.time), y: .value("Temperature", temp),
                             series: .value("Segment", point.segment))
                        .foregroundStyle(color)
                        .lineStyle(StrokeStyle(lineWidth: 2.5, lineCap: .round))
                    PointMark(x: .value("Time", point.time), y: .value("Temperature", temp))
                        .symbolSize(6).foregroundStyle(color)
                        .accessibilityLabel(readout(point))
                }
            }
            if let current = data.current, selected == nil {
                PointMark(x: .value("Time", current.time), y: .value("Temperature", current.temp))
                    .foregroundStyle(theme.primaryText)
                    .annotation(position: .top, spacing: 3) {
                        Text("Now \(current.temp, specifier: "%.1f")°")
                            .font(.caption2.bold()).foregroundStyle(theme.primaryText)
                    }
            }
            if let selected {
                RuleMark(x: .value("Selected", selected.time))
                    .lineStyle(StrokeStyle(lineWidth: 1, dash: [3, 3]))
                if let temp = selected.temp {
                    PointMark(x: .value("Time", selected.time), y: .value("Temperature", temp))
                        .foregroundStyle(theme.primaryText)
                }
            }
        }
        .chartXScale(domain: data.start...data.end)
        .chartYScale(domain: (low - band)...(high + band))
        .chartYAxis {
            AxisMarks(position: .leading, values: .automatic(desiredCount: 5)) { value in
                if let t = value.as(Double.self), t >= low, t <= high {
                    AxisGridLine().foregroundStyle(theme.hairline)
                    AxisValueLabel { Text("\(t.formatted(.number.precision(.fractionLength(0...1))))°") }
                }
            }
        }
        .chartXAxis {
            AxisMarks(values: data.ticks) { value in
                AxisValueLabel(centered: false, anchor: .top) {
                    if let date = value.as(Date.self) { Text(WandiClock.hourLabel(date)) }
                }
            }
        }
        .chartXSelection(value: $selection)
        .environment(\.timeZone, WandiClock.melbourneTimeZone)
        .frame(height: 148)
    }

    @ViewBuilder private var rainStrip: some View {
        let wet = data.rain.filter(\.isWet)
        if wet.isEmpty {
            if data.rain.allSatisfy({ $0.chance != nil }), let peak = data.rain.compactMap(\.chance).max() {
                Label("Rain chance up to \(peak)%", systemImage: "drop")
            } else {
                Label("Rain forecast unavailable", systemImage: "drop")
            }
        } else {
            Label("Rain chance and totals", systemImage: "drop.fill")
                .font(.caption.weight(.semibold))
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(wet) { window in
                        VStack(alignment: .leading, spacing: 3) {
                            Text(data.rainLabel(window)).foregroundStyle(theme.primaryText)
                            Text(window.summary).foregroundStyle(rainColor).bold()
                        }
                        .padding(.horizontal, 11).padding(.vertical, 7)
                        .background(theme.trackFill, in: RoundedRectangle(cornerRadius: 12))
                        .accessibilityElement(children: .combine)
                    }
                }
            }
        }
    }
}
