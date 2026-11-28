import SwiftUI
import WidgetKit

@main
struct WandiWeatherWidgetsBundle: WidgetBundle {
    var body: some Widget {
        WandiWeatherWidget()
        WandiLiveActivityWidget()
        WandiRefreshControlWidget()
    }
}
