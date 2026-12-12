import ActivityKit
import SwiftUI
import UIKit

/// Starts ActivityKit push token observers during process launch so iOS background
/// wakes triggered by APNs push-to-start (when no WindowGroup scene is presented)
/// still receive and upload per-activity update tokens before iOS suspends the app.
@MainActor
final class WandiAppDelegate: NSObject, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        ActivityTokenSync.shared.start()
        return true
    }
}

/// Owns every Live Activity token upload, so foreground resyncs, the token
/// stream and manual pins share one serialized uploader per activity and a
/// superseded token never lands after its replacement.
@MainActor
final class ActivityTokenSync {
    static let shared = ActivityTokenSync()

    private var started = false
    private var observedIDs: Set<String> = []
    /// Newest token seen and last token the server accepted, per activity ID.
    private var latestTokens: [String: String] = [:]
    private var uploadedTokens: [String: String] = [:]
    private var uploads: [String: Task<Void, Never>] = [:]
    private var endingIDs: Set<String> = []

    func start() {
        guard !started else { return }
        started = true

        // Attach per-activity observers before opening the push-to-start token
        // stream. On a cold background launch iOS delivers a push-started
        // activity's update token as soon as the app opens its ActivityKit token
        // connection, and a pushTokenUpdates sequence created afterwards does not
        // replay it, so the server could never update or end that activity.
        for existing in Activity<WandiWeatherActivityAttributes>.activities {
            observe(existing)
        }
        Task {
            for await activity in Activity<WandiWeatherActivityAttributes>.activityUpdates {
                observe(activity)
            }
        }

        Task {
            for await tokenData in Activity<WandiWeatherActivityAttributes>.pushToStartTokenUpdates {
                let hex = Self.hex(tokenData)
                await Self.performInBackgroundTask(name: "wandi-register-start-token") {
                    _ = await WandiAPIClient.shared.registerPush(pushToStartToken: hex)
                }
            }
        }
    }

    /// Re-uploads current activity tokens the server hasn't accepted yet, such as
    /// when the upload during a short background wake failed.
    func resync() {
        for activity in Activity<WandiWeatherActivityAttributes>.activities {
            observe(activity)
            if let token = activity.pushToken {
                submit(token, for: activity)
            }
        }
    }

    func observe(_ activity: Activity<WandiWeatherActivityAttributes>) {
        guard observedIDs.insert(activity.id).inserted else { return }
        let pushUpdates = activity.pushTokenUpdates
        Task {
            // The token may already have been delivered to this process.
            if let token = activity.pushToken {
                submit(token, for: activity)
            }
            for await tokenData in pushUpdates {
                submit(tokenData, for: activity)
            }
        }
    }

    /// Stops uploads for an activity that is ending and waits for any request
    /// already in flight, so a late registration can't reopen it on the server.
    func finishUploads(for activityID: String) async {
        endingIDs.insert(activityID)
        await uploads[activityID]?.value
    }

    /// Only running activities may register a token. ActivityKit keeps ended
    /// activities in `activities` until they're dismissed, and uploading an ended
    /// pin's token after a cold launch would reopen its server row.
    nonisolated static func acceptsTokenUploads(_ state: ActivityState) -> Bool {
        state == .active || state == .stale
    }

    private func submit(_ tokenData: Data, for activity: Activity<WandiWeatherActivityAttributes>) {
        let id = activity.id
        let hex = Self.hex(tokenData)
        guard Self.acceptsTokenUploads(activity.activityState),
              !endingIDs.contains(id), uploadedTokens[id] != hex else { return }
        latestTokens[id] = hex
        guard uploads[id] == nil else { return } // the running upload picks it up
        let kind = activity.attributes.eventKind
        uploads[id] = Task {
            await Self.performInBackgroundTask(name: "wandi-register-activity-token") {
                await self.drainUploads(id: id, kind: kind, activity: activity)
            }
            self.uploads[id] = nil
        }
    }

    private func drainUploads(
        id: String,
        kind: WandiWeatherActivityAttributes.EventKind,
        activity: Activity<WandiWeatherActivityAttributes>
    ) async {
        var failures = 0
        var attempting: String?
        while !endingIDs.contains(id), Self.acceptsTokenUploads(activity.activityState),
              let hex = latestTokens[id], uploadedTokens[id] != hex {
            // A replacement token gets its own retry budget.
            if hex != attempting {
                attempting = hex
                failures = 0
            }
            guard failures < 3 else { break }
            let origin = WidgetSharedStore.manualActivityIDs.contains(id) ? "manual" : "auto"
            if await WandiAPIClient.shared.registerActivityToken(eventKind: kind, activityToken: hex, instanceID: activity.attributes.instanceID, origin: origin) {
                uploadedTokens[id] = hex
            } else {
                failures += 1
                if failures < 3 {
                    try? await Task.sleep(for: .seconds(2 << failures))
                }
            }
        }
    }

    private static func hex(_ data: Data) -> String {
        data.map { String(format: "%02x", $0) }.joined()
    }

    private static func performInBackgroundTask(name: String, work: () async -> Void) async {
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
                        ActivityTokenSync.shared.resync()
                        Task { await store.refreshIfStale() }
                    }
                }
                .onOpenURL { url in
                    store.handleDeepLink(url)
                }
        }
    }
}
