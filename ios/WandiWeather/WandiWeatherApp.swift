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

        Task { @MainActor in
            for await tokenData in Activity<WandiWeatherActivityAttributes>.pushToStartTokenUpdates {
                let hex = tokenData.map { String(format: "%02x", $0) }.joined()
                await Self.performInBackgroundTask(name: "wandi-register-start-token") {
                    _ = await WandiAPIClient.shared.registerPush(pushToStartToken: hex)
                }
            }
        }

        for existing in Activity<WandiWeatherActivityAttributes>.activities {
            observeActivity(existing)
        }
        Task { @MainActor in
            for await activity in Activity<WandiWeatherActivityAttributes>.activityUpdates {
                observeActivity(activity)
            }
        }
    }

    private func observeActivity(_ activity: Activity<WandiWeatherActivityAttributes>) {
        guard !observedActivityIDs.contains(activity.id) else { return }
        observedActivityIDs.insert(activity.id)
        let kind = activity.attributes.eventKind
        let pushUpdates = activity.pushTokenUpdates
        Task { @MainActor in
            for await tokenData in pushUpdates {
                let hex = tokenData.map { String(format: "%02x", $0) }.joined()
                await Self.performInBackgroundTask(name: "wandi-register-activity-token") {
                    await WandiAPIClient.shared.registerActivityToken(
                        eventKind: kind,
                        activityToken: hex,
                        origin: nil
                    )
                }
            }
        }
    }

    @MainActor
    private static func performInBackgroundTask(name: String, work: @escaping @Sendable () async -> Void) async {
        let app = UIApplication.shared
        var taskID: UIBackgroundTaskIdentifier = .invalid
        taskID = app.beginBackgroundTask(withName: name) {
            if taskID != .invalid {
                app.endBackgroundTask(taskID)
                taskID = .invalid
            }
        }
        await work()
        if taskID != .invalid {
            app.endBackgroundTask(taskID)
            taskID = .invalid
        }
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
                        Task { await store.refreshIfStale() }
                    }
                }
                .onOpenURL { url in
                    store.handleDeepLink(url)
                }
        }
    }
}
