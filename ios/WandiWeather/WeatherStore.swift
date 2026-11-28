import ActivityKit
import Foundation
import Observation
import WidgetKit

@MainActor
@Observable
final class WeatherStore {
    enum AppTab: String, Hashable {
        case valley
        case widgets
        case live
    }

    var selectedTab: AppTab = .valley
    var snapshot: WandiSnapshot = WandiSnapshot(response: .sample, watercolorImageData: nil, isFallback: true)
    var isLoading = false
    var lastFetchAt: Date?
    var statusMessage: String?
    var activeActivityKind: WandiWeatherActivityAttributes.EventKind?
    var previewWidgetMode: WidgetDisplayMode = WidgetSharedStore.displayMode

    init() {
        let args = ProcessInfo.processInfo.arguments
        if let idx = args.firstIndex(of: "--tab"), idx + 1 < args.count {
            if let tab = AppTab(rawValue: args[idx + 1]) {
                self.selectedTab = tab
            }
        }
        if let idx = args.firstIndex(of: "--start-live-activity"), idx + 1 < args.count,
           let kind = WandiWeatherActivityAttributes.EventKind(rawValue: args[idx + 1]) {
            self.autoStartLiveActivityKind = kind
        }
        syncActiveLiveActivityState()
    }

    private var autoStartLiveActivityKind: WandiWeatherActivityAttributes.EventKind?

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
        case "live-activity":
            selectedTab = .live
        case "widgets":
            selectedTab = .widgets
        default:
            selectedTab = .valley
        }
    }

    func setWidgetMode(_ mode: WidgetDisplayMode) {
        previewWidgetMode = mode
        WidgetSharedStore.displayMode = mode
        WidgetCenter.shared.reloadAllTimelines()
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
        await endAllLiveActivities()

        let (attributes, state) = weather.liveActivityPayload(for: kind)
        let content = ActivityContent(state: state, staleDate: Date().addingTimeInterval(3600))
        do {
            _ = try Activity.request(attributes: attributes, content: content, pushType: nil)
            activeActivityKind = kind
            statusMessage = "Started \(kind.title) Live Activity in Dynamic Island & Lock Screen."
        } catch {
            statusMessage = "Could not start Live Activity: \(error.localizedDescription)"
        }
    }

    func updateRunningLiveActivities() async {
        for activity in Activity<WandiWeatherActivityAttributes>.activities {
            let (_, state) = weather.liveActivityPayload(for: activity.attributes.eventKind)
            let content = ActivityContent(state: state, staleDate: Date().addingTimeInterval(3600))
            await activity.update(content)
        }
        syncActiveLiveActivityState()
    }

    func endAllLiveActivities() async {
        for activity in Activity<WandiWeatherActivityAttributes>.activities {
            await activity.end(nil, dismissalPolicy: .immediate)
        }
        activeActivityKind = nil
    }
}
