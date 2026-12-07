import ActivityKit
import SwiftUI
import UIKit

/// Starts ActivityKit push token observers during process launch so iOS background
/// wakes triggered by APNs push-to-start (when no WindowGroup scene is presented)
/// still receive and upload per-activity update tokens before iOS suspends the app.
@MainActor
final class WandiAppDelegate: NSObject, UIApplicationDelegate {
    private var started = false
    private var observedActivityIDs: Set<String> = []
    /// Last token the server accepted for each activity, so relaunches and
    /// foreground resyncs only retry uploads that failed.
    private var uploadedTokens: [String: String] = [:]

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        startBackgroundPushObservers()
        return true
    }

    func startBackgroundPushObservers() {
        guard !started else { return }
        started = true

        // Attach per-activity observers before opening the push-to-start token
        // stream. On a cold background launch iOS delivers a push-started
        // activity's update token as soon as the app opens its ActivityKit token
        // connection, and a pushTokenUpdates sequence created afterwards does not
        // replay it, so the server could never update or end that activity.
        for existing in Activity<WandiWeatherActivityAttributes>.activities {
            observeActivity(existing)
        }
        Task { @MainActor in
            for await activity in Activity<WandiWeatherActivityAttributes>.activityUpdates {
                observeActivity(activity)
            }
        }

        Task { @MainActor in
            for await tokenData in Activity<WandiWeatherActivityAttributes>.pushToStartTokenUpdates {
                let hex = tokenData.map { String(format: "%02x", $0) }.joined()
                await Self.performInBackgroundTask(name: "wandi-register-start-token") {
                    _ = await WandiAPIClient.shared.registerPush(pushToStartToken: hex)
                }
            }
        }
    }

    /// Re-uploads current activity tokens the server hasn't accepted yet, such as
    /// when the upload during a short background wake failed.
    func resyncActivityTokens() {
        for activity in Activity<WandiWeatherActivityAttributes>.activities {
            observeActivity(activity)
            if let token = activity.pushToken {
                Task { await uploadToken(token, for: activity) }
            }
        }
    }

    private func observeActivity(_ activity: Activity<WandiWeatherActivityAttributes>) {
        guard !observedActivityIDs.contains(activity.id) else { return }
        observedActivityIDs.insert(activity.id)
        let pushUpdates = activity.pushTokenUpdates
        Task { @MainActor in
            // The token may already have been delivered to this process.
            if let token = activity.pushToken {
                await uploadToken(token, for: activity)
            }
            for await tokenData in pushUpdates {
                await uploadToken(tokenData, for: activity)
            }
        }
    }

    private func uploadToken(_ tokenData: Data, for activity: Activity<WandiWeatherActivityAttributes>) async {
        let hex = tokenData.map { String(format: "%02x", $0) }.joined()
        let id = activity.id
        guard uploadedTokens[id] != hex else { return }
        let kind = activity.attributes.eventKind
        let origin = WidgetSharedStore.manualActivityIDs.contains(id) ? "manual" : "auto"
        let accepted = await Self.performInBackgroundTask(name: "wandi-register-activity-token") {
            for attempt in 0..<3 {
                if await WandiAPIClient.shared.registerActivityToken(
                    eventKind: kind,
                    activityToken: hex,
                    origin: origin
                ) {
                    return true
                }
                try? await Task.sleep(for: .seconds(2 << attempt))
            }
            return false
        }
        if accepted {
            uploadedTokens[id] = hex
        }
    }

    @MainActor
    private static func performInBackgroundTask<T: Sendable>(
        name: String,
        work: @escaping @Sendable () async -> T
    ) async -> T {
        let app = UIApplication.shared
        var taskID: UIBackgroundTaskIdentifier = .invalid
        taskID = app.beginBackgroundTask(withName: name) {
            if taskID != .invalid {
                app.endBackgroundTask(taskID)
                taskID = .invalid
            }
        }
        let result = await work()
        if taskID != .invalid {
            app.endBackgroundTask(taskID)
            taskID = .invalid
        }
        return result
    }
}

@main
struct WandiWeatherApp: App {
    @UIApplicationDelegateAdaptor(WandiAppDelegate.self) private var appDelegate
    @State private var store = WeatherStore()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootTabView(store: store)
                .task {
                    store.startPushObservers()
                    await store.refresh()
                }
                .onChange(of: scenePhase) { _, newPhase in
                    if newPhase == .active {
                        appDelegate.resyncActivityTokens()
                        Task { await store.refreshIfStale() }
                    }
                }
                .onOpenURL { url in
                    store.handleDeepLink(url)
                }
        }
    }
}
