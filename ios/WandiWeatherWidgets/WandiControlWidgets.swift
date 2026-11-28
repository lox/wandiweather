import AppIntents
import SwiftUI
import WidgetKit

struct WandiRefreshControlWidget: ControlWidget {
    static let kind = "com.wandiweather.app.control.refresh"

    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: Self.kind) {
            ControlWidgetButton(action: RefreshWandiWidgetsIntent()) {
                Label("WandiWeather", systemImage: "mountain.2.fill")
            }
        }
        .displayName("Refresh WandiWeather")
        .description("Refresh Wandiligong valley conditions and widgets.")
    }
}
