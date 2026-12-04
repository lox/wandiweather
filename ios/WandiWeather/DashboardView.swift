import Charts
import SwiftUI

struct RootTabView: View {
    @Bindable var store: WeatherStore

    var body: some View {
        TabView(selection: $store.selectedTab) {
            Tab("Valley", systemImage: "mountain.2.fill", value: .valley) {
                ValleyDashboardView(store: store)
            }
            Tab("Watches", systemImage: "bell.badge.fill", value: .watches) {
                WatchesTab(store: store)
            }
        }
        .tint(store.weather.palette.accentColor)
        .preferredColorScheme(store.weather.condition.isNight ? .dark : .light)
        .environment(\.colorScheme, store.weather.condition.isNight ? .dark : .light)
        .sheet(isPresented: $store.showWidgetsSheet) {
            WidgetsPreviewTab(store: store)
                .preferredColorScheme(store.weather.condition.isNight ? .dark : .light)
                .environment(\.colorScheme, store.weather.condition.isNight ? .dark : .light)
        }
    }
}

struct ValleyDashboardView: View {
    @Bindable var store: WeatherStore
    @State private var selectedHour: HourlyForecastPoint?
    @State private var webSheetURL: URL?
    @State private var showAllIncidents = false

    var body: some View {
        let w = store.weather
        let palette = w.palette
        let urgentAlerts = w.alerts.filter(\.urgent)
        let localAlerts = w.alerts.filter { !$0.urgent }

        NavigationStack {
            Group {
                if store.isInitialLoading {
                    VStack(spacing: 12) {
                        ProgressView()
                            .controlSize(.large)
                        Text("Loading Wandiligong weather…")
                            .font(.subheadline)
                            .foregroundStyle(palette.textMutedColor)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(palette.backgroundColor.ignoresSafeArea())
                } else if store.isUnavailableOffline {
                    ContentUnavailableView {
                        Label("Unable to Load Weather", systemImage: "wifi.slash")
                            .foregroundStyle(palette.textColor)
                    } description: {
                        Text("Connect to the internet to fetch live Wandiligong valley conditions from wandiweather.com.")
                            .foregroundStyle(palette.textMutedColor)
                    } actions: {
                        Button("Try Again") {
                            Task { await store.refresh() }
                        }
                        .buttonStyle(.borderedProminent)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(palette.backgroundColor.ignoresSafeArea())
                } else {
                    ScrollView {
                        VStack(spacing: 14) {
                            if store.isShowingCachedData {
                                offlineCachedBanner(updatedAt: w.updatedAt, palette: palette)
                            }

                            if !urgentAlerts.isEmpty {
                                alertsSection(urgentAlerts)
                            }

                            heroPostcard(snapshot: store.snapshot)

                            if let active = store.activeActivityKind {
                                Button {
                                    store.selectedTab = .watches
                                } label: {
                                    HStack(spacing: 8) {
                                        Image(systemName: active.sfSymbol)
                                            .foregroundStyle(Color(hex: active.accentHex))
                                        Text("\(active.title) is live in Dynamic Island")
                                            .font(.caption.weight(.semibold))
                                            .foregroundStyle(palette.textColor)
                                        Spacer()
                                        Text("Manage")
                                            .font(.caption.weight(.semibold))
                                            .foregroundStyle(palette.accentColor)
                                    }
                                    .padding(.horizontal, 12)
                                    .padding(.vertical, 9)
                                    .background(palette.cardColor, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                                            .stroke(Color(hex: active.accentHex).opacity(0.45), lineWidth: 1)
                                    )
                                }
                                .buttonStyle(.plain)
                            } else if w.hasActiveWatchCondition {
                                let rec = w.recommendedLiveActivityKind
                                HStack(spacing: 8) {
                                    Image(systemName: rec.sfSymbol)
                                        .foregroundStyle(Color(hex: rec.accentHex))
                                    Text("\(rec.title) active in valley")
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(palette.textColor)
                                    Spacer()
                                    Button("Pin live") {
                                        Task { await store.startLiveActivity(kind: rec) }
                                    }
                                    .font(.caption.weight(.semibold))
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 5)
                                    .background(Color(hex: rec.accentHex).opacity(0.18), in: Capsule())
                                    .foregroundStyle(Color(hex: rec.accentHex))
                                }
                                .padding(.horizontal, 12)
                                .padding(.vertical, 8)
                                .background(palette.cardColor, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                                .overlay(
                                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                                        .stroke(palette.cardBorderColor, lineWidth: 1)
                                )
                            }

                            if !localAlerts.isEmpty {
                                localAlertsBar(localAlerts, palette: palette)
                            }

                            if !w.hourly.isEmpty {
                                hourlyCard(w: w, palette: palette)
                            }

                            if w.uvSummary.hasDisplayData {
                                uvCard(w: w, palette: palette)
                            }

                            telemetryGrid(w: w, palette: palette)

                            if let inv = w.inversion {
                                inversionCard(inv: inv, palette: palette)
                            }

                            if !w.daily.isEmpty {
                                dailyForecastCard(days: w.daily, palette: palette)
                            }

                            webLinksFooter(palette: palette)
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 12)
                    }
                    .background(palette.backgroundColor.ignoresSafeArea())
                    .refreshable {
                        await store.refresh()
                    }
                }
            }
            .navigationTitle("WandiWeather")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button {
                        store.showWidgetsSheet = true
                    } label: {
                        Image(systemName: "square.grid.2x2")
                    }
                    .accessibilityLabel("Widget Gallery")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        Task { await store.refresh() }
                    } label: {
                        Image(systemName: "arrow.clockwise")
                    }
                    .disabled(store.isLoading)
                }
            }
            .sheet(item: $webSheetURL) { url in
                SafariView(url: url)
                    .ignoresSafeArea()
            }
        }
    }

    // MARK: - Offline Banner & Alerts

    private func offlineCachedBanner(updatedAt: Date, palette: WidgetPalette) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "wifi.slash")
                .font(.caption.weight(.semibold))
                .foregroundStyle(Color(hex: "#b45309"))
            Text("Offline · Cached \(WandiClock.shortTime(updatedAt))")
                .font(.caption)
                .foregroundStyle(palette.textMutedColor)
            Spacer(minLength: 4)
            Button("Retry") {
                Task { await store.refresh() }
            }
            .font(.caption.weight(.semibold))
            .foregroundStyle(palette.accentColor)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .background(palette.cardColor, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .stroke(Color(hex: "#b45309").opacity(0.35), lineWidth: 1)
        )
    }

    private func alertsSection(_ alerts: [WidgetAlert]) -> some View {
        VStack(spacing: 8) {
            ForEach(alerts) { alert in
                alertRow(alert)
            }
        }
    }

    private func localAlertsBar(_ alerts: [WidgetAlert], palette: WidgetPalette) -> some View {
        VStack(spacing: 8) {
            Button {
                withAnimation(.snappy) { showAllIncidents.toggle() }
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: "exclamationmark.circle.fill")
                        .foregroundStyle(Color(hex: "#c2410c"))
                    Text("\(alerts.count) VicEmergency \(alerts.count == 1 ? "notice" : "notices") nearby")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(palette.textColor)
                    if let first = alerts.first {
                        Text("· \(first.displayTitle) (\(Int(first.distanceKM.rounded())) km)")
                            .font(.caption)
                            .foregroundStyle(palette.textMutedColor)
                            .lineLimit(1)
                    }
                    Spacer()
                    Image(systemName: showAllIncidents ? "chevron.up" : "chevron.down")
                        .font(.caption2.weight(.bold))
                        .foregroundStyle(palette.textMutedColor)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
                .background(palette.cardColor, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color(hex: "#c2410c").opacity(0.35), lineWidth: 1))
            }
            .buttonStyle(.plain)

            if showAllIncidents {
                ForEach(alerts) { alert in
                    alertRow(alert)
                }
            }
        }
    }

    private func alertRow(_ alert: WidgetAlert) -> some View {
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
                        .font(.subheadline.weight(.bold))
                        .foregroundStyle(.white)
                    if let headline = alert.headline, !headline.isEmpty {
                        Text(headline)
                            .font(.caption)
                            .foregroundStyle(.white.opacity(0.9))
                            .lineLimit(2)
                    }
                }
                Spacer()
                Image(systemName: "arrow.up.right")
                    .font(.caption.weight(.bold))
                    .foregroundStyle(.white.opacity(0.8))
            }
            .padding(12)
            .background(
                alert.urgent ? Color(hex: "#b91c1c") : Color(hex: "#c2410c"),
                in: RoundedRectangle(cornerRadius: 14, style: .continuous)
            )
        }
        .buttonStyle(.plain)
    }

    // MARK: - Watercolor Hero Postcard

    private func heroPostcard(snapshot: WandiSnapshot) -> some View {
        let w = snapshot.response
        return ZStack(alignment: .bottomLeading) {
            WatercolorBackdropView(imageData: snapshot.watercolorImageData, palette: w.palette, scrimOpacity: 0.56)
                .frame(height: 248)

            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .top) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("WANDILIGONG VALLEY")
                            .font(.caption2.weight(.bold))
                            .tracking(1.0)
                            .foregroundStyle(.white.opacity(0.88))
                        Text(WandiClock.shortTime(w.updatedAt))
                            .font(.caption2)
                            .foregroundStyle(.white.opacity(0.75))
                    }
                    Spacer()
                    if let fd = w.fireDanger {
                        HStack(spacing: 4) {
                            Image(systemName: "flame.fill")
                                .font(.caption2.weight(.bold))
                            Text(fd.totalFireBan ? "TFB · \(fd.displayRating)" : fd.displayRating)
                                .font(.caption2.weight(.bold))
                        }
                        .foregroundStyle(.white)
                        .padding(.horizontal, 9)
                        .padding(.vertical, 4)
                        .background(
                            (fd.totalFireBan ? Color(hex: "#b91c1c") : Color.black.opacity(0.45)),
                            in: Capsule()
                        )
                    }
                }

                Spacer()

                HStack(alignment: .lastTextBaseline, spacing: 8) {
                    Text(w.formattedTempPrecise)
                        .font(.system(size: 56, weight: .bold, design: .rounded))
                        .monospacedDigit()
                        .foregroundStyle(.white)
                        .shadow(color: .black.opacity(0.35), radius: 4, y: 2)

                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 5) {
                            Image(systemName: w.condition.sfSymbol)
                                .symbolRenderingMode(.multicolor)
                            Text(w.condition.label)
                                .font(.headline.weight(.semibold))
                                .foregroundStyle(.white)
                                .lineLimit(1)
                                .minimumScaleFactor(0.75)
                        }
                        HStack(spacing: 8) {
                            if let hl = w.highLowText {
                                Text(hl)
                                    .font(.caption.weight(.semibold))
                                    .monospacedDigit()
                                    .foregroundStyle(.white.opacity(0.9))
                            }
                            if let feels = w.current.feelsLike {
                                Text(String(format: "Feels %.0f°", feels))
                                    .font(.caption)
                                    .foregroundStyle(.white.opacity(0.82))
                            }
                        }
                    }
                    Spacer()
                }

                if !w.statusPills.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            ForEach(w.statusPills) { pill in
                                Label(pill.text, systemImage: pill.icon)
                                    .font(.caption2.weight(.bold))
                                    .foregroundStyle(.white)
                                    .padding(.horizontal, 9)
                                    .padding(.vertical, 5)
                                    .background(pill.tone.backgroundColor.opacity(0.92), in: Capsule())
                            }
                        }
                    }
                }

                if let narrative = w.today?.narrative, !narrative.isEmpty {
                    Text(narrative)
                        .font(.caption)
                        .foregroundStyle(.white.opacity(0.9))
                        .lineLimit(2)
                }
            }
            .padding(16)
        }
        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        .shadow(color: .black.opacity(0.14), radius: 10, y: 4)
    }

    // MARK: - Hourly Chart Card

    private func hourlyCard(w: WidgetResponse, palette: WidgetPalette) -> some View {
        let points = Array(w.hourly.prefix(18))
        let temps = points.compactMap(\.temp)
        let minT = (temps.min() ?? 5) - 2
        let maxT = (temps.max() ?? 20) + 2

        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("HOURLY · BOM 3H RAIN")
                    .font(.caption2.weight(.bold))
                    .tracking(0.6)
                    .foregroundStyle(palette.textMutedColor)
                Spacer()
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
                        .foregroundStyle(palette.textMutedColor)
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
                        .foregroundStyle(palette.accentColor.opacity(0.28))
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
                                colors: [palette.accentAltColor.opacity(0.24), palette.accentAltColor.opacity(0.02)],
                                startPoint: .top,
                                endPoint: .bottom
                            )
                        )
                        LineMark(
                            x: .value("Hour", pt.time, unit: .hour),
                            y: .value("Temp", temp)
                        )
                        .interpolationMethod(.catmullRom)
                        .lineStyle(StrokeStyle(lineWidth: 2.5, lineCap: .round))
                        .foregroundStyle(palette.accentAltColor)
                    }
                }
                if let sel = selectedHour, let t = sel.temp {
                    RuleMark(x: .value("Selected", sel.time))
                        .lineStyle(StrokeStyle(lineWidth: 1, dash: [3, 3]))
                        .foregroundStyle(palette.textMutedColor)
                    PointMark(x: .value("Selected", sel.time), y: .value("Temp", t))
                        .foregroundStyle(palette.accentAltColor)
                        .symbolSize(55)
                }
            }
            .chartYScale(domain: minT...maxT)
            .chartYAxis {
                AxisMarks(position: .leading, values: .automatic(desiredCount: 4)) { val in
                    AxisGridLine().foregroundStyle(palette.cardBorderColor.opacity(0.6))
                    AxisValueLabel {
                        if let d = val.as(Double.self) {
                            Text("\(Int(d.rounded()))°")
                                .font(.caption2)
                                .monospacedDigit()
                                .foregroundStyle(palette.textMutedColor)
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
                                .foregroundStyle(palette.textMutedColor)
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
            .frame(height: 150)

            let wetWindows = w.rainWindows.filter { $0.chance >= 20 || $0.maxMM > 0 }
            if !wetWindows.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(wetWindows.prefix(6)) { win in
                            HStack(spacing: 4) {
                                Text(WandiClock.hourLabel(win.start))
                                    .font(.caption2.weight(.semibold))
                                    .foregroundStyle(palette.textColor)
                                Text("\(win.chance)%")
                                    .font(.caption2.weight(.bold))
                                    .foregroundStyle(palette.accentColor)
                                if let mm = win.amountDisplay {
                                    Text(mm)
                                        .font(.caption2)
                                        .foregroundStyle(palette.textMutedColor)
                                }
                            }
                            .padding(.horizontal, 9)
                            .padding(.vertical, 5)
                            .background(palette.backgroundColor, in: Capsule())
                        }
                    }
                }
            }
        }
        .padding(14)
        .background(palette.cardColor, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .stroke(palette.cardBorderColor, lineWidth: 1)
        )
    }

    private func hourReadout(_ pt: HourlyForecastPoint) -> String {
        let timeStr = WandiClock.hourLabel(pt.time)
        let tempStr = pt.temp.map { String(format: "%.1f°", $0) } ?? "--°"
        let rainStr = pt.precipChance.map { "\($0)% rain" } ?? ""
        let uvStr = pt.uv.flatMap { $0 >= 1 ? "UV \(Int($0.rounded()))" : nil } ?? ""
        return [timeStr, tempStr, uvStr, rainStr].filter { !$0.isEmpty }.joined(separator: " · ")
    }

    // MARK: - UV Index Card

    private func uvCard(w: WidgetResponse, palette: WidgetPalette) -> some View {
        let uv = w.uvSummary
        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Image(systemName: uv.sfSymbol)
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(uv.isNight ? palette.textMutedColor : uv.badgeColor)
                Text("UV INDEX")
                    .font(.caption2.weight(.bold))
                    .tracking(0.6)
                    .foregroundStyle(palette.textMutedColor)
                Spacer()
                Text(uv.badgeLabel)
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(uv.badgeColor, in: Capsule())
            }

            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text(uv.displayValue)
                    .font(.system(size: 34, weight: .bold, design: .rounded))
                    .monospacedDigit()
                    .foregroundStyle(palette.textColor)

                VStack(alignment: .leading, spacing: 2) {
                    Text(uv.adviceText)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(palette.textColor)
                        .lineLimit(1)
                    if let win = uv.protectionWindowText, !uv.isNight {
                        Text("Sun protection \(win)")
                            .font(.caption2)
                            .foregroundStyle(palette.textMutedColor)
                    } else if uv.isNight, let tom = uv.tomorrowPeakUV, tom >= 1 {
                        let r = Int(tom.rounded())
                        Text("Tomorrow's peak: UV \(r) (\(UVCategory.forIndex(tom).label))")
                            .font(.caption2)
                            .foregroundStyle(palette.textMutedColor)
                    }
                }

                Spacer(minLength: 4)

                if !uv.isNight, let peak = uv.todayPeakUV {
                    let peakRounded = Int(peak.rounded())
                    VStack(alignment: .trailing, spacing: 1) {
                        Text("PEAK \(peakRounded)")
                            .font(.caption.weight(.bold))
                            .monospacedDigit()
                            .foregroundStyle(UVCategory.forIndex(peak).color)
                        Text(UVCategory.forIndex(peak).label)
                            .font(.caption2)
                            .foregroundStyle(palette.textMutedColor)
                    }
                } else if uv.isNight, let obs = uv.observedPeakUV, obs >= 1 {
                    let obsRounded = Int(obs.rounded())
                    VStack(alignment: .trailing, spacing: 1) {
                        Text("TODAY \(obsRounded)")
                            .font(.caption.weight(.bold))
                            .monospacedDigit()
                            .foregroundStyle(palette.textMutedColor)
                        Text(uv.observedPeakTime ?? UVCategory.forIndex(obs).label)
                            .font(.caption2)
                            .foregroundStyle(palette.textMutedColor)
                    }
                }
            }

            UVSpectrumBar(
                fraction: uv.gaugeFraction,
                isDimmed: uv.isNight || uv.effectiveIndex == nil,
                markerBorderColor: palette.cardColor
            )

            HStack {
                Text("0 Low")
                Spacer()
                Text("3 Mod")
                Spacer()
                Text("6 High")
                Spacer()
                Text("8 V.High")
                Spacer()
                Text("11+ Ext")
            }
            .font(.system(size: 9.5, weight: .medium))
            .foregroundStyle(palette.textMutedColor)
        }
        .padding(14)
        .background(palette.cardColor, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .stroke(palette.cardBorderColor, lineWidth: 1)
        )
    }

    // MARK: - Telemetry Grid

    private func telemetryGrid(w: WidgetResponse, palette: WidgetPalette) -> some View {
        let cols = [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)]
        return LazyVGrid(columns: cols, spacing: 10) {
            metricTile(
                title: "AIR QUALITY",
                value: w.airQuality.map { String(format: "%.1f µg/m³", $0.pm25) } ?? "—",
                subtitle: w.airQuality.map { "\($0.category)\($0.aqi.map { " · AQI \($0)" } ?? "")" } ?? "Ecowitt offline",
                icon: "aqi.medium",
                palette: palette
            )
            metricTile(
                title: "WIND",
                value: w.current.windSpeed.map { String(format: "%.0f km/h %@", $0, w.current.windDir ?? "") } ?? "Calm",
                subtitle: w.current.windGust.map { String(format: "Gusts %.0f km/h", $0) } ?? "Valley floor",
                icon: "wind",
                palette: palette
            )
            metricTile(
                title: "RAINFALL",
                value: String(format: "%.1f mm", w.current.precipToday ?? 0),
                subtitle: w.today?.rain7d.map { String(format: "7d: %.1f mm · 30d: %.0f mm", $0, w.today?.rain30d ?? 0) } ?? "Today",
                icon: "drop.fill",
                palette: palette
            )
            metricTile(
                title: "HUMIDITY & MOON",
                value: w.current.humidity.map { "\($0)%" } ?? "—",
                subtitle: w.moon.map { "\($0.emoji) \($0.phase)" } ?? (w.current.pressure.map { String(format: "%.0f hPa", $0) } ?? ""),
                icon: "humidity.fill",
                palette: palette
            )
        }
    }

    private func metricTile(title: String, value: String, subtitle: String, icon: String, palette: WidgetPalette) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 4) {
                Image(systemName: icon)
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(palette.accentColor)
                Text(title)
                    .font(.caption2.weight(.bold))
                    .tracking(0.4)
                    .foregroundStyle(palette.textMutedColor)
            }
            Text(value)
                .font(.title3.weight(.bold))
                .monospacedDigit()
                .foregroundStyle(palette.textColor)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
            Text(subtitle)
                .font(.caption2)
                .foregroundStyle(palette.textMutedColor)
                .lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(palette.cardColor, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .stroke(palette.cardBorderColor, lineWidth: 1)
        )
    }

    // MARK: - Elevation & Inversion Card

    private func inversionCard(inv: WidgetInversion, palette: WidgetPalette) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Label(
                    inv.active ? String(format: "TEMPERATURE INVERSION (+%.1f°C)", inv.strength) : "VALLEY ELEVATION PROFILE",
                    systemImage: "mountain.2.fill"
                )
                .font(.caption2.weight(.bold))
                .tracking(0.5)
                .foregroundStyle(inv.active ? Color(hex: "#6366f1") : palette.textMutedColor)
                Spacer()
            }

            HStack(spacing: 10) {
                ForEach(inv.elevationTiers) { tier in
                    elevationPill(
                        name: tier.title,
                        elev: tier.elevationLabel,
                        temp: tier.temp,
                        highlight: inv.active && tier.isInversionEndpoint,
                        palette: palette
                    )
                }
            }

            if let stations = inv.stations, !stations.isEmpty {
                Divider().overlay(palette.cardBorderColor)
                ForEach(stations.sorted(by: { $0.elevation > $1.elevation })) { st in
                    let isReference = st.tier == "reference"
                    HStack(spacing: 6) {
                        Text(st.name)
                            .font(.caption.weight(isReference ? .regular : .medium))
                            .foregroundStyle(isReference ? palette.textMutedColor : palette.textColor)
                        Text("\(Int(st.elevation))m")
                            .font(.caption2)
                            .foregroundStyle(palette.textMutedColor)
                        if isReference {
                            Text("Ref")
                                .font(.system(size: 9, weight: .semibold))
                                .foregroundStyle(palette.textMutedColor)
                                .padding(.horizontal, 5)
                                .padding(.vertical, 1.5)
                                .background(palette.backgroundColor, in: Capsule())
                        }
                        Spacer()
                        Text(st.temp.map { String(format: "%.1f°", $0) } ?? "—")
                            .font(.caption.weight(isReference ? .semibold : .bold))
                            .monospacedDigit()
                            .foregroundStyle(isReference ? palette.textMutedColor : palette.textColor)
                    }
                }
            }
        }
        .padding(14)
        .background(palette.cardColor, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .stroke(inv.active ? Color(hex: "#6366f1").opacity(0.6) : palette.cardBorderColor, lineWidth: 1)
        )
    }

    private func elevationPill(name: String, elev: String?, temp: Double, highlight: Bool, palette: WidgetPalette) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(name)
                .font(.caption2.weight(.semibold))
                .foregroundStyle(palette.textMutedColor)
            Text(String(format: "%.1f°", temp))
                .font(.headline.weight(.bold))
                .monospacedDigit()
                .foregroundStyle(highlight ? palette.accentAltColor : palette.textColor)
            if let elev {
                Text(elev)
                    .font(.caption2)
                    .foregroundStyle(palette.textMutedColor)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(10)
        .background(palette.backgroundColor, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
    }

    // MARK: - 5-Day Forecast Card

    private func dailyForecastCard(days: [WidgetDailyDay], palette: WidgetPalette) -> some View {
        let allMins = days.compactMap(\.tempMin)
        let allMaxs = days.compactMap(\.tempMax)
        let globalMin = allMins.min() ?? 0
        let globalMax = max(globalMin + 1, allMaxs.max() ?? 30)

        return VStack(alignment: .leading, spacing: 10) {
            Text("5-DAY FORECAST (BIAS-CORRECTED)")
                .font(.caption2.weight(.bold))
                .tracking(0.5)
                .foregroundStyle(palette.textMutedColor)

            ForEach(days) { day in
                HStack(spacing: 10) {
                    Text(day.isToday ? "Today" : day.dayName)
                        .font(.subheadline.weight(day.isToday ? .bold : .medium))
                        .foregroundStyle(palette.textColor)
                        .frame(width: 48, alignment: .leading)

                    if let chance = day.precipChance, chance >= 20 {
                        Label("\(chance)%", systemImage: "drop.fill")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(palette.accentColor)
                            .frame(width: 52, alignment: .leading)
                    } else {
                        Text("Dry")
                            .font(.caption)
                            .foregroundStyle(palette.textMutedColor)
                            .frame(width: 52, alignment: .leading)
                    }

                    Text(day.tempMin.map { "\(Int($0.rounded()))°" } ?? "—")
                        .font(.caption.weight(.semibold))
                        .monospacedDigit()
                        .foregroundStyle(palette.textMutedColor)
                        .frame(width: 28, alignment: .trailing)

                    GeometryReader { geo in
                        let lo = day.tempMin ?? globalMin
                        let hi = day.tempMax ?? globalMax
                        let startFrac = max(0, (lo - globalMin) / (globalMax - globalMin))
                        let widthFrac = max(0.08, (hi - lo) / (globalMax - globalMin))
                        ZStack(alignment: .leading) {
                            Capsule().fill(palette.cardBorderColor.opacity(0.6))
                            Capsule()
                                .fill(LinearGradient(colors: [palette.accentColor, palette.accentAltColor], startPoint: .leading, endPoint: .trailing))
                                .frame(width: geo.size.width * widthFrac)
                                .offset(x: geo.size.width * startFrac)
                        }
                    }
                    .frame(height: 6)

                    Text(day.tempMax.map { "\(Int($0.rounded()))°" } ?? "—")
                        .font(.caption.weight(.bold))
                        .monospacedDigit()
                        .foregroundStyle(palette.textColor)
                        .frame(width: 28, alignment: .trailing)
                }
            }
        }
        .padding(14)
        .background(palette.cardColor, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .stroke(palette.cardBorderColor, lineWidth: 1)
        )
    }

    private func webLinksFooter(palette: WidgetPalette) -> some View {
        VStack(spacing: 12) {
            HStack(spacing: 10) {
                Button {
                    webSheetURL = URL(string: "https://wandiweather.com/accuracy")
                } label: {
                    Label("Forecast Accuracy", systemImage: "chart.bar.xaxis")
                        .font(.caption.weight(.semibold))
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 10)
                        .background(palette.cardColor, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.cardBorderColor, lineWidth: 1))
                }
                .buttonStyle(.plain)

                Button {
                    webSheetURL = URL(string: "https://wandiweather.com/data")
                } label: {
                    Label("Station Health", systemImage: "antenna.radiowaves.left.and.right")
                        .font(.caption.weight(.semibold))
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 10)
                        .background(palette.cardColor, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.cardBorderColor, lineWidth: 1))
                }
                .buttonStyle(.plain)
            }
            .foregroundStyle(palette.textColor)

            VStack(alignment: .leading, spacing: 8) {
                Text("ABOUT & DATA SOURCES")
                    .font(.caption2.weight(.bold))
                    .tracking(0.5)
                    .foregroundStyle(palette.textMutedColor)

                Text("Observations from local Wandiligong stations (Weather Underground & Ecowitt). Forecasts from Bureau of Meteorology (© Commonwealth of Australia) and Weather Underground. Emergency notices & fire danger from VicEmergency (State of Victoria).")
                    .font(.caption2)
                    .foregroundStyle(palette.textMutedColor)
                    .fixedSize(horizontal: false, vertical: true)

                Text("Unofficial community app — not a replacement for official Bureau of Meteorology, VicEmergency, or CFA warnings.")
                    .font(.caption2)
                    .foregroundStyle(palette.textMutedColor)
                    .fixedSize(horizontal: false, vertical: true)

                HStack(spacing: 14) {
                    Button("Privacy Policy") {
                        webSheetURL = URL(string: "https://wandiweather.com/privacy")
                    }
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(palette.accentColor)

                    Button("Support") {
                        webSheetURL = URL(string: "https://wandiweather.com/support")
                    }
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(palette.accentColor)

                    Spacer()
                }
                .padding(.top, 2)
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(palette.cardColor, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .stroke(palette.cardBorderColor, lineWidth: 1)
            )
        }
    }
}

extension URL: @retroactive Identifiable {
    public var id: String { absoluteString }
}
