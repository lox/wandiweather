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
        isLoading = true
        defer { isLoading = false }
        if snapshot.source == .sample, let cached = await WandiAPIClient.shared.loadCachedSnapshot() {
            snapshot = cached
        }
        let fetched = await WandiAPIClient.shared.fetchSnapshot(hourlyHours: 24)
        snapshot = fetched
        hasCompletedInitialFetch = true
        if fetched.source == .live {
            lastFetchAt = Date()
            WidgetCenter.shared.reloadAllTimelines()
            await updateRunningLiveActivities()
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

    func startLiveActivity(kind: WandiWeatherActivityAttributes.EventKind) async {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else {
            statusMessage = "Live Activities are disabled in iOS Settings."
            return
        }

        // End any existing WandiWeather activity and inform server if switching kinds
        // so the server stops pushing to the old activity token.
        let switchingKinds = activeActivityKind != nil && activeActivityKind != kind
        await endAllLiveActivities(notifyServer: switchingKinds)

        let (attributes, state) = weather.liveActivityPayload(for: kind, source: "local")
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

    func updateRunningLiveActivities() async {
        let now = Date()
        let manualIDs = WidgetSharedStore.manualActivityIDs
        var staleAutoIDs: Set<String> = []
        for activity in Activity<WandiWeatherActivityAttributes>.activities
            where activity.activityState == .active || activity.activityState == .stale {
            if manualIDs.contains(activity.id) {
                let (_, state) = weather.liveActivityPayload(for: activity.attributes.eventKind, source: "local", now: now)
                await activity.update(ActivityContent(state: state, staleDate: now.addingTimeInterval(3600)))
            } else if Self.isStale(activity, now: now) {
                // Auto-started activities belong to the server; it stopped reaching this one.
                staleAutoIDs.insert(activity.id)
            }
        }

        // End a stale auto-started activity only when the server reports its watch
        // ended, so the app never removes a watch whose trigger still holds there.
        // Only activities found stale before the lookup are considered.
        if !staleAutoIDs.isEmpty, let states = await WandiAPIClient.shared.liveActivityStatus() {
            for activity in Activity<WandiWeatherActivityAttributes>.activities
                where staleAutoIDs.contains(activity.id) && Self.isStale(activity, now: Date()) {
                let kind = activity.attributes.eventKind
                guard states[kind.rawValue] == "ended" else { continue }
                await ActivityTokenSync.shared.finishUploads(for: activity.id)
                let (_, state) = weather.liveActivityPayload(for: kind, source: "local", now: now)
                // The server already ended it; only the local card remains.
                await activity.end(ActivityContent(state: state, staleDate: nil), dismissalPolicy: .immediate)
            }
        }

        let existingIDs = Activity<WandiWeatherActivityAttributes>.activities.map(\.id)
        WidgetSharedStore.manualActivityIDs = WidgetSharedStore.manualActivityIDs.intersection(existingIDs)
        syncActiveLiveActivityState()
    }

    nonisolated private static func isStale(_ activity: Activity<WandiWeatherActivityAttributes>, now: Date) -> Bool {
        activity.activityState == .stale || (activity.content.staleDate.map { $0 <= now } ?? false)
    }

    func endAllLiveActivities(notifyServer: Bool = true) async {
        var endedKinds: Set<WandiWeatherActivityAttributes.EventKind> = []
        for activity in Activity<WandiWeatherActivityAttributes>.activities
            where activity.activityState == .active || activity.activityState == .stale {
            // Let any token registration land before the dismissal, or it would reopen the row.
            await ActivityTokenSync.shared.finishUploads(for: activity.id)
            await activity.end(nil, dismissalPolicy: .immediate)
            endedKinds.insert(activity.attributes.eventKind)
        }
        activeActivityKind = nil
        if notifyServer {
            // Only the kinds this phone ended: another watch may be starting.
            for kind in endedKinds {
                await WandiAPIClient.shared.dismissLiveActivity(eventKind: kind)
            }
        }
    }

    private static func hexString(from data: Data) -> String {
        data.map { String(format: "%02x", $0) }.joined()
    }
}
