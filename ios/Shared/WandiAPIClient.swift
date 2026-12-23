import Foundation
import UIKit

public struct WandiSnapshot: Sendable {
    public enum Source: Sendable, Equatable {
        case live
        case cached
        case sample
    }

    public let response: WidgetResponse
    public let watercolorImageData: Data?
    public let source: Source

    public var isFallback: Bool { source != .live }

    public init(response: WidgetResponse, watercolorImageData: Data?, source: Source = .live) {
        self.response = response
        self.watercolorImageData = watercolorImageData
        self.source = source
    }

    public init(response: WidgetResponse, watercolorImageData: Data?, isFallback: Bool) {
        self.response = response
        self.watercolorImageData = watercolorImageData
        self.source = isFallback ? .cached : .live
    }
}

public actor WandiAPIClient {
    public static let shared = WandiAPIClient()

    private let session: URLSession
    private let decoder: JSONDecoder
    private let cacheDirectory: URL?

    public init(session: URLSession? = nil, cacheDirectory: URL? = nil) {
        if let session {
            self.session = session
        } else {
            let cfg = URLSessionConfiguration.default
            cfg.timeoutIntervalForRequest = 12
            cfg.timeoutIntervalForResource = 20
            self.session = URLSession(configuration: cfg)
        }
        self.decoder = WandiAPIClient.makeDecoder()
        self.cacheDirectory = cacheDirectory
    }

    private static let iso8601Fractional = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
    private static let iso8601 = Date.ISO8601FormatStyle(includingFractionalSeconds: false)

    public static func makeDecoder() -> JSONDecoder {
        let dec = JSONDecoder()
        dec.dateDecodingStrategy = .custom { decoder in
            let container = try decoder.singleValueContainer()
            let raw = try container.decode(String.self)
            let style = raw.contains(".") ? iso8601Fractional : iso8601
            if let date = try? style.parse(raw) {
                return date
            }
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Invalid ISO8601 date: \(raw)")
        }
        return dec
    }

    public func loadCachedSnapshot() -> WandiSnapshot? {
        guard let cached = loadCachedResponse() else { return nil }
        let imageData = loadCachedImage(forKey: cached.condition.key)
        return WandiSnapshot(response: cached, watercolorImageData: imageData, source: .cached)
    }

    public func fetchSnapshot(baseURL: URL = WidgetSharedStore.baseURL, hourlyHours: Int = 24, history: Bool = false) async -> WandiSnapshot {
        do {
            let response = try await fetchWidgetResponse(baseURL: baseURL, hourlyHours: hourlyHours, history: history)
            saveCachedResponse(response)
            let imageData = await fetchWatercolorImage(baseURL: baseURL, response: response)
            return WandiSnapshot(response: response, watercolorImageData: imageData, source: .live)
        } catch {
            if let cached = loadCachedSnapshot() {
                return cached
            }
            return WandiSnapshot(response: .sample, watercolorImageData: nil, source: .sample)
        }
    }

    public func fetchWidgetResponse(baseURL: URL, hourlyHours: Int = 24, history: Bool = false) async throws -> WidgetResponse {
        var components = URLComponents(url: baseURL.appendingPathComponent("api/widget"), resolvingAgainstBaseURL: false)!
        components.queryItems = [URLQueryItem(name: "hours", value: "\(hourlyHours)")]
        if history { components.queryItems?.append(URLQueryItem(name: "history", value: "1")) }

        let (data, httpResp) = try await session.data(from: components.url!)
        if let status = (httpResp as? HTTPURLResponse)?.statusCode, status != 200 {
            throw URLError(.badServerResponse)
        }
        return try decoder.decode(WidgetResponse.self, from: data)
    }

    private func fetchWatercolorImage(baseURL: URL, response: WidgetResponse) async -> Data? {
        let cacheKey = response.condition.key
        if let cached = loadCachedImage(forKey: cacheKey) {
            return cached
        }

        let imageURL: URL
        if let rel = URL(string: response.imageURL, relativeTo: baseURL)?.absoluteURL {
            imageURL = rel
        } else {
            imageURL = baseURL.appendingPathComponent("weather-image")
        }

        do {
            let (data, resp) = try await session.data(from: imageURL)
            guard (resp as? HTTPURLResponse)?.statusCode == 200 else { return nil }
            let downscaled = Self.downsampleForWidget(data: data, maxWidth: 640) ?? data
            saveCachedImage(downscaled, forKey: cacheKey)
            return downscaled
        } catch {
            return loadAnyCachedImage()
        }
    }

    /// Ensures image bitmaps stay safely below WidgetKit's memory & pixel-area caps
    /// even when falling back to a full 1536x1024 PNG.
    public static func downsampleForWidget(data: Data, maxWidth: CGFloat) -> Data? {
        guard let image = UIImage(data: data) else { return nil }
        let pixelWidth = image.size.width * image.scale
        let pixelHeight = image.size.height * image.scale
        guard pixelWidth > 0, pixelHeight > 0 else { return nil }
        if pixelWidth <= maxWidth {
            return image.jpegData(compressionQuality: 0.85) ?? data
        }
        let targetW = maxWidth
        let targetH = (pixelHeight * targetW / pixelWidth).rounded()
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: targetW, height: targetH), format: format)
        let scaled = renderer.image { _ in
            image.draw(in: CGRect(x: 0, y: 0, width: targetW, height: targetH))
        }
        return scaled.jpegData(compressionQuality: 0.84)
    }

    // MARK: - Local Cache

    private func ensureCacheDir() -> URL {
        let dir = cacheDirectory ?? WidgetSharedStore.cacheDirectory
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    private func saveCachedResponse(_ response: WidgetResponse) {
        let url = ensureCacheDir().appendingPathComponent("widget_snapshot.json")
        let enc = JSONEncoder()
        enc.dateEncodingStrategy = .iso8601
        if let data = try? enc.encode(response) {
            try? data.write(to: url, options: .atomic)
        }
    }

    private func loadCachedResponse() -> WidgetResponse? {
        let url = ensureCacheDir().appendingPathComponent("widget_snapshot.json")
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? decoder.decode(WidgetResponse.self, from: data)
    }

    private func saveCachedImage(_ data: Data, forKey key: String) {
        let safe = key.replacingOccurrences(of: "/", with: "_")
        let url = ensureCacheDir().appendingPathComponent("watercolor_\(safe).jpg")
        try? data.write(to: url, options: .atomic)
    }

    private func loadCachedImage(forKey key: String) -> Data? {
        let safe = key.replacingOccurrences(of: "/", with: "_")
        let url = ensureCacheDir().appendingPathComponent("watercolor_\(safe).jpg")
        return try? Data(contentsOf: url)
    }

    private func loadAnyCachedImage() -> Data? {
        let dir = ensureCacheDir()
        guard let files = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil) else {
            return nil
        }
        return files.first(where: { $0.lastPathComponent.hasPrefix("watercolor_") }).flatMap { try? Data(contentsOf: $0) }
    }

    // MARK: - APNs Live Activity Push Registration

    public struct PushRegistrationResult: Decodable, Sendable {
        public let ok: Bool
        public let apnsConfigured: Bool
        public let hasStartToken: Bool

        enum CodingKeys: String, CodingKey {
            case ok
            case apnsConfigured = "apns_configured"
            case hasStartToken = "has_start_token"
        }
    }

    public static var isAPNSSandbox: Bool {
        #if DEBUG
        return true
        #else
        return false
        #endif
    }

    public func registerPush(
        deviceID: String = WidgetSharedStore.deviceID,
        pushToStartToken: String? = nil,
        watches: WatchPreferences = WidgetSharedStore.watchPreferences,
        sandbox: Bool = WandiAPIClient.isAPNSSandbox,
        baseURL: URL = WidgetSharedStore.baseURL
    ) async -> PushRegistrationResult? {
        struct Body: Encodable {
            let device_id: String
            let push_to_start_token: String
            let sandbox: Bool
            let watches: WatchPreferences
        }
        let body = Body(
            device_id: deviceID,
            push_to_start_token: pushToStartToken ?? "",
            sandbox: sandbox,
            watches: watches
        )
        return await postJSON(
            url: baseURL.appendingPathComponent("api/push/register"),
            body: body,
            responseType: PushRegistrationResult.self
        )
    }

    @discardableResult
    public func registerActivityToken(
        deviceID: String = WidgetSharedStore.deviceID,
        eventKind: WandiWeatherActivityAttributes.EventKind,
        activityToken: String,
        instanceID: String? = nil,
        origin: String? = nil,
        sandbox: Bool = WandiAPIClient.isAPNSSandbox,
        baseURL: URL = WidgetSharedStore.baseURL
    ) async -> Bool {
        struct Body: Encodable {
            let device_id: String
            let event_kind: String
            let activity_token: String
            let instance_id: String?
            let origin: String?
            let sandbox: Bool
        }
        struct Ack: Decodable { let ok: Bool }
        return await postJSON(
            url: baseURL.appendingPathComponent("api/push/activity-token"),
            body: Body(
                device_id: deviceID,
                event_kind: eventKind.rawValue,
                activity_token: activityToken,
                instance_id: instanceID,
                origin: origin,
                sandbox: sandbox
            ),
            responseType: Ack.self
        )?.ok == true
    }

    /// The server's state ("starting", "active", "ended") for each of this
    /// device's watch kinds, or nil when it can't be read (including older servers).
    public func liveActivityStatus(
        deviceID: String = WidgetSharedStore.deviceID,
        baseURL: URL = WidgetSharedStore.baseURL
    ) async -> LiveActivityStatus? {
        var components = URLComponents(url: baseURL.appendingPathComponent("api/push/status"), resolvingAgainstBaseURL: false)!
        components.queryItems = [URLQueryItem(name: "device_id", value: deviceID), URLQueryItem(name: "content", value: "1")]
        guard let url = components.url,
              let (data, resp) = try? await session.data(from: url),
              (resp as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return try? JSONDecoder().decode(LiveActivityStatus.self, from: data)
    }

    public func dismissLiveActivity(
        deviceID: String = WidgetSharedStore.deviceID,
        attributes: WandiWeatherActivityAttributes,
        token: Data?,
        manual: Bool,
        baseURL: URL = WidgetSharedStore.baseURL
    ) async {
        // A legacy automatic card without a token cannot identify its server row.
        guard manual || attributes.instanceID != nil || token?.isEmpty == false else { return }
        struct Body: Encodable {
            let device_id: String
            let event_kind: String
            let instance_id: String?
            let activity_token: String?
            let manual: Bool
        }
        struct Ack: Decodable { let ok: Bool }
        _ = await postJSON(
            url: baseURL.appendingPathComponent("api/push/dismiss"),
            body: Body(device_id: deviceID, event_kind: attributes.eventKind.rawValue, instance_id: attributes.instanceID,
                       activity_token: token?.map { String(format: "%02x", $0) }.joined(), manual: manual),
            responseType: Ack.self
        )
    }

    private func postJSON<T: Encodable, R: Decodable>(
        url: URL,
        body: T,
        responseType: R.Type
    ) async -> R? {
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        guard let encoded = try? JSONEncoder().encode(body) else { return nil }
        req.httpBody = encoded
        do {
            let (data, resp) = try await session.data(for: req)
            guard (resp as? HTTPURLResponse)?.statusCode == 200 else { return nil }
            return try? JSONDecoder().decode(R.self, from: data)
        } catch {
            return nil
        }
    }
}
