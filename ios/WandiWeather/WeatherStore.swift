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
    var snapshot: WandiSnapshot = WandiSnapshot(response: .sample, watercolorImageData: nil, isFallback: true)
    var isLoading = false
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
        let fetched = await WandiAPIClient.shared.fetchSnapshot(hourlyHours: 24)
        snapshot = fetched
        lastFetchAt = Date()
        WidgetCenter.shared.reloadAllTimelines()
        await updateRunningLiveActivities()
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
        Task { await syncPushRegistration() }
    }

    func cycleThreshold(for kind: WandiWeatherActivityAttributes.EventKind) {
        watchPreferences.cycleThreshold(for: kind)
        WidgetSharedStore.watchPreferences = watchPreferences
        Task { await syncPushRegistration() }
    }

    func startPushObservers() {
        guard !pushObserversStarted else { return }
        pushObserversStarted = true

        // Sync saved watch preferences immediately so server knows device settings.
        Task { await syncPushRegistration() }

        // Observe iOS 17.2+ push-to-start token updates.
        Task {
            for await tokenData in Activity<WandiWeatherActivityAttributes>.pushToStartTokenUpdates {
                let hex = Self.hexString(from: tokenData)
                latestPushToStartToken = hex
                hasPushToStartToken = true
                await syncPushRegistration(pushToStartToken: hex)
            }
        }

        // Observe existing & future Live Activities (both server-started and manual pins)
        // so we report every per-activity push token to the Go server.
        for existing in Activity<WandiWeatherActivityAttributes>.activities {
            observeActivityPushToken(existing)
        }
        Task {
            for await activity in Activity<WandiWeatherActivityAttributes>.activityUpdates {
                syncActiveLiveActivityState()
                observeActivityPushToken(activity)
            }
        }
    }

    private func observeActivityPushToken(_ activity: Activity<WandiWeatherActivityAttributes>) {
        guard !observedActivityIDs.contains(activity.id) else { return }
        observedActivityIDs.insert(activity.id)
        let kind = activity.attributes.eventKind
        Task {
            for await tokenData in activity.pushTokenUpdates {
                let hex = Self.hexString(from: tokenData)
                await WandiAPIClient.shared.registerActivityToken(eventKind: kind, activityToken: hex)
            }
        }
        Task {
            for await state in activity.activityStateUpdates {
                if state == .dismissed || state == .ended {
                    syncActiveLiveActivityState()
                }
            }
        }
    }

    func syncPushRegistration(pushToStartToken: String? = nil) async {
        let token = pushToStartToken ?? latestPushToStartToken
        if let result = await WandiAPIClient.shared.registerPush(
            pushToStartToken: token,
            watches: watchPreferences
        ) {
            apnsServerConfigured = result.apnsConfigured
            if result.hasStartToken {
                hasPushToStartToken = true
            }
        }
    }

    // MARK: - Live Activities

    var liveActivitiesEnabled: Bool {
        ActivityAuthorizationInfo().areActivitiesEnabled
    }

    func syncActiveLiveActivityState() {
        activeActivityKind = Activity<WandiWeatherActivityAttributes>.activities.first?.attributes.eventKind
    }

    func startLiveActivity(kind: WandiWeatherActivityAttributes.EventKind) async {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else {
            statusMessage = "Live Activities are disabled in iOS Settings."
            return
        }

        // End any existing WandiWeather activity so Dynamic Island stays clean.
        await endAllLiveActivities(notifyServer: false)

        let (attributes, state) = weather.liveActivityPayload(for: kind, source: "local")
        let content = ActivityContent(state: state, staleDate: Date().addingTimeInterval(3600))
        do {
            // Request a push token so the server can keep even manually pinned
            // activities fresh every 5 minutes while the phone is locked.
            let activity: Activity<WandiWeatherActivityAttributes>
            do {
                activity = try Activity.request(attributes: attributes, content: content, pushType: .token)
            } catch {
                activity = try Activity.request(attributes: attributes, content: content, pushType: nil)
            }
            activeActivityKind = kind
            observeActivityPushToken(activity)
            statusMessage = "Pinned \(kind.title) to Dynamic Island & Lock Screen."
        } catch {
            statusMessage = "Could not start Live Activity: \(error.localizedDescription)"
        }
    }

    func updateRunningLiveActivities() async {
        for activity in Activity<WandiWeatherActivityAttributes>.activities {
            let (_, state) = weather.liveActivityPayload(for: activity.attributes.eventKind, source: "local")
            let content = ActivityContent(state: state, staleDate: Date().addingTimeInterval(3600))
            await activity.update(content)
        }
        syncActiveLiveActivityState()
    }

    func endAllLiveActivities(notifyServer: Bool = true) async {
        let previousKind = activeActivityKind
        for activity in Activity<WandiWeatherActivityAttributes>.activities {
            await activity.end(nil, dismissalPolicy: .immediate)
        }
        activeActivityKind = nil
        if notifyServer {
            await WandiAPIClient.shared.dismissLiveActivity(eventKind: previousKind)
        }
    }

    private static func hexString(from data: Data) -> String {
        data.map { String(format: "%02x", $0) }.joined()
    }
}
