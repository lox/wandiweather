import ActivityKit
import Foundation
import Observation
import WidgetKit

@MainActor
@Observable
final class WeatherStore {
    enum AppTab: String, Hashable {
        case valley
        case watches
    }

    var selectedTab: AppTab = .valley
    var showWidgetsSheet = false
    var snapshot: WandiSnapshot = WandiSnapshot(response: .sample, watercolorImageData: nil, source: .sample)
    var isLoading = false
    var hasCompletedInitialFetch = false
    var lastFetchAt: Date?
    var statusMessage: String?
    var activeActivityKind: WandiWeatherActivityAttributes.EventKind?
    private var watchStatus: LiveActivityStatus?
    private var watchRequest = 0
    private var changingPin = false
    var previewWidgetMode: WidgetDisplayMode = WidgetSharedStore.displayMode
    var watchPreferences: WatchPreferences = WidgetSharedStore.watchPreferences
    var apnsServerConfigured: Bool?
    var hasPushToStartToken = false

    private var autoStartLiveActivityKind: WandiWeatherActivityAttributes.EventKind?
    private var pushObserversStarted = false
    private var observedActivityIDs: Set<String> = []
    private var latestPushToStartToken: String?
    private var isSyncingPush = false
    private var needsAnotherPushSync = false

    var isInitialLoading: Bool { !hasCompletedInitialFetch && snapshot.source == .sample }
    var isShowingCachedData: Bool { snapshot.source == .cached }
    var isUnavailableOffline: Bool { hasCompletedInitialFetch && snapshot.source == .sample }

    init() {
        let args = ProcessInfo.processInfo.arguments
        if let idx = args.firstIndex(of: "--tab"), idx + 1 < args.count {
            switch args[idx + 1] {
            case "watches", "live":
                self.selectedTab = .watches
            case "widgets":
                self.selectedTab = .valley
                self.showWidgetsSheet = true
            default:
                self.selectedTab = .valley
            }
        }
        if let idx = args.firstIndex(of: "--start-live-activity"), idx + 1 < args.count,
           let kind = WandiWeatherActivityAttributes.EventKind(rawValue: args[idx + 1]) {
            self.autoStartLiveActivityKind = kind
        }
        syncActiveLiveActivityState()
    }

    var weather: WidgetResponse { snapshot.response }

    func refresh() async {
        guard !isLoading else { return }
        isLoading = true
        defer { isLoading = false }
        if snapshot.source == .sample, let cached = await WandiAPIClient.shared.loadCachedSnapshot() {
            snapshot = cached
        }
        // Keep the enclosing hour for rain plus 24 future temperatures.
        let fetched = await WandiAPIClient.shared.fetchSnapshot(hourlyHours: 25, history: true)
        guard !Task.isCancelled else { return }
        snapshot = fetched
        hasCompletedInitialFetch = true
        if fetched.source == .live {
            lastFetchAt = Date()
            WidgetCenter.shared.reloadAllTimelines()
            await refreshWatches()
        } else {
            watchRequest += 1
            watchStatus = nil
        }
        if let kind = autoStartLiveActivityKind {
            autoStartLiveActivityKind = nil
            await startLiveActivity(kind: kind)
        }
    }

    func refreshIfStale() async {
        syncActiveLiveActivityState()
        guard let lastFetchAt else {
            await refresh()
            return
        }
        if Date().timeIntervalSince(lastFetchAt) > 180 {
            await refresh()
        }
    }

    func handleDeepLink(_ url: URL) {
        switch url.host {
        case "live-activity", "watches":
            selectedTab = .watches
            showWidgetsSheet = false
        case "widgets":
            selectedTab = .valley
            showWidgetsSheet = true
        default:
            selectedTab = .valley
            showWidgetsSheet = false
        }
    }

    func setWidgetMode(_ mode: WidgetDisplayMode) {
        previewWidgetMode = mode
        WidgetSharedStore.displayMode = mode
        WidgetCenter.shared.reloadAllTimelines()
    }

    // MARK: - Watch Preferences & APNs Push Registration

    func toggleWatch(_ kind: WandiWeatherActivityAttributes.EventKind, enabled: Bool) {
        watchPreferences.setEnabled(enabled, for: kind)
        WidgetSharedStore.watchPreferences = watchPreferences
        schedulePushSync()
    }

    func cycleThreshold(for kind: WandiWeatherActivityAttributes.EventKind) {
        watchPreferences.cycleThreshold(for: kind)
        WidgetSharedStore.watchPreferences = watchPreferences
        schedulePushSync()
    }

    func startPushObservers() {
        guard !pushObserversStarted else { return }
        pushObserversStarted = true

        // Sync saved watch preferences immediately so server knows device settings.
        schedulePushSync()

        // Observe iOS 17.2+ push-to-start token updates for UI status.
        Task {
            for await tokenData in Activity<WandiWeatherActivityAttributes>.pushToStartTokenUpdates {
                let hex = Self.hexString(from: tokenData)
                latestPushToStartToken = hex
                hasPushToStartToken = true
                schedulePushSync()
            }
        }

        // Observe existing & future Live Activities to keep activeActivityKind fresh
        // in UI (token uploads for background launches are handled by WandiAppDelegate).
        for existing in Self.liveActivities {
            observeActivityState(existing)
        }
        Task {
            for await activity in Activity<WandiWeatherActivityAttributes>.activityUpdates {
                syncActiveLiveActivityState()
                observeActivityState(activity)
            }
        }
    }

    private func observeActivityState(_ activity: Activity<WandiWeatherActivityAttributes>) {
        // Token uploads, including manual pins, go through ActivityTokenSync.
        ActivityTokenSync.shared.observe(activity)
        guard !observedActivityIDs.contains(activity.id) else { return }
        observedActivityIDs.insert(activity.id)
        let stateUpdates = activity.activityStateUpdates
        Task { @MainActor in
            for await state in stateUpdates {
                if state == .dismissed || state == .ended {
                    syncActiveLiveActivityState()
                }
            }
        }
    }

    /// Serializes and coalesces watch preference syncs so rapid toggle/threshold taps
    /// never race or land out of order on the server.
    private func schedulePushSync() {
        if isSyncingPush {
            needsAnotherPushSync = true
            return
        }
        isSyncingPush = true
        Task {
            defer { isSyncingPush = false }
            while true {
                needsAnotherPushSync = false
                let prefsSnapshot = watchPreferences
                let tokenSnapshot = latestPushToStartToken
                if let result = await WandiAPIClient.shared.registerPush(
                    pushToStartToken: tokenSnapshot,
                    watches: prefsSnapshot
                ) {
                    apnsServerConfigured = result.apnsConfigured
                    if !needsAnotherPushSync { await refreshWatches() }
                    if result.hasStartToken {
                        hasPushToStartToken = true
                    }
                }
                if !needsAnotherPushSync {
                    break
                }
            }
        }
    }

    // MARK: - Live Activities

    var liveActivitiesEnabled: Bool {
        ActivityAuthorizationInfo().areActivitiesEnabled
    }

    /// Excludes `.ended` / `.dismissed` activities that ActivityKit retains during the
    /// 15-minute post-end Lock Screen grace window.
    private static var liveActivities: [Activity<WandiWeatherActivityAttributes>] {
        Activity<WandiWeatherActivityAttributes>.activities.filter {
            $0.activityState == .active || $0.activityState == .stale
        }
    }

    func syncActiveLiveActivityState() {
        activeActivityKind = Self.liveActivities.first?.attributes.eventKind
    }

    var recommendedWatch: WandiWeatherActivityAttributes.EventKind? {
        watchStatus?.recommended.flatMap(WandiWeatherActivityAttributes.EventKind.init(rawValue:))
    }

    func watchContent(for kind: WandiWeatherActivityAttributes.EventKind) -> WandiWeatherActivityAttributes.ContentState {
        watchStatus?.watches?[kind.rawValue]?.content_state ?? .init(
            tempText: "–", headline: kind.title, subtitle: "Waiting for station data",
            primaryMetricLabel: "Now", primaryMetricValue: "–", secondaryMetricLabel: "", secondaryMetricValue: "",
            sfSymbol: kind.sfSymbol, accentHex: kind.accentHex, updatedAtUnix: Int(weather.updatedAt.timeIntervalSince1970)
        )
    }

    func startLiveActivity(kind: WandiWeatherActivityAttributes.EventKind) async {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else {
            statusMessage = "Live Activities are disabled in iOS Settings."
            return
        }

        guard !changingPin else { return }
        changingPin = true
        defer { changingPin = false }
        guard let status = await WandiAPIClient.shared.liveActivityStatus(),
              let state = status.watches?[kind.rawValue]?.content_state else {
            statusMessage = "Connect to WandiWeather to pin a live watch."
            selectedTab = .watches
            return
        }
        watchRequest += 1
        watchStatus = status
        await removeLiveActivities()
        let attributes = WandiWeatherActivityAttributes(location: weather.location, eventKind: kind)
        let content = ActivityContent(state: state, staleDate: Date().addingTimeInterval(3600))
        do {
            let activity: Activity<WandiWeatherActivityAttributes>
            do {
                activity = try Activity.request(attributes: attributes, content: content, pushType: .token)
            } catch {
                activity = try Activity.request(attributes: attributes, content: content, pushType: nil)
            }
            WidgetSharedStore.manualActivityIDs.insert(activity.id)
            activeActivityKind = kind
            observeActivityState(activity)
            statusMessage = "Pinned \(kind.title) to Dynamic Island & Lock Screen."
        } catch {
            statusMessage = "Could not start Live Activity: \(error.localizedDescription)"
        }
    }

    private func refreshWatches() async {
        let manualIDs = WidgetSharedStore.manualActivityIDs
        let stale = Set(Self.liveActivities.filter { Self.isStale($0, now: Date()) }.map(\.id))
        watchRequest += 1
        let request = watchRequest
        let result = await WandiAPIClient.shared.liveActivityStatus()
        guard request == watchRequest else { return }
        watchStatus = result
        guard let status = watchStatus else { return }
        for activity in Activity<WandiWeatherActivityAttributes>.activities
            where activity.activityState == .active || activity.activityState == .stale {
            if manualIDs.contains(activity.id) {
                if let state = status.watches?[activity.attributes.eventKind.rawValue]?.content_state,
                   state.updatedAtUnix >= activity.content.state.updatedAtUnix {
                    await activity.update(ActivityContent(state: state, staleDate: Date().addingTimeInterval(3600)))
                }
            } else if stale.contains(activity.id), Self.isStale(activity, now: Date()), status.ended(activity.attributes) {
                await activity.end(nil, dismissalPolicy: .immediate)
            }
        }

        let existingIDs = Activity<WandiWeatherActivityAttributes>.activities.map(\.id)
        WidgetSharedStore.manualActivityIDs = WidgetSharedStore.manualActivityIDs.intersection(existingIDs)
        syncActiveLiveActivityState()
    }

    nonisolated private static func isStale(_ activity: Activity<WandiWeatherActivityAttributes>, now: Date) -> Bool {
        activity.activityState == .stale || (activity.content.staleDate.map { $0 <= now } ?? false)
    }

    func endAllLiveActivities() async {
        guard !changingPin else { return }
        changingPin = true
        defer { changingPin = false }
        await removeLiveActivities()
    }

    private func removeLiveActivities() async {
        let manualIDs = WidgetSharedStore.manualActivityIDs
        var ending: [(String, WandiWeatherActivityAttributes, Data?)] = []
        for activity in Activity<WandiWeatherActivityAttributes>.activities
            where activity.activityState == .active || activity.activityState == .stale {
            ending.append((activity.id, activity.attributes, activity.pushToken))
            await activity.end(nil, dismissalPolicy: .immediate)
        }
        syncActiveLiveActivityState()
        for (id, attrs, token) in ending {
            // Legacy and manual registrations may create a row. Drain them
            // after removing the card, before sending the dismissal.
            if attrs.instanceID == nil { await ActivityTokenSync.shared.finishUploads(for: id) }
            await WandiAPIClient.shared.dismissLiveActivity(attributes: attrs, token: token, manual: manualIDs.contains(id))
        }
    }

    private static func hexString(from data: Data) -> String {
        data.map { String(format: "%02x", $0) }.joined()
    }
}
