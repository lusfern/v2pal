const fs = require('fs');
const path = require('path');
const { withFinalizedMod } = require('expo/config-plugins');

const WIDGET_TARGET_NAME = 'ExpoWidgetsTarget';

const NODE_TOPICS_FETCHER_SWIFT = `
@available(iOS 17.0, *)
private enum V2PalNodeTopicsFetcher {
  static let widgetName = "NodeTopicsWidget"
  static let defaultNodeName = "programmer"
  static let maxTopics = 7
  static let freshWindowMs: Double = 3 * 60 * 1000
  static let refreshInterval: TimeInterval = 30 * 60
  static let retryInterval: TimeInterval = 15 * 60
  static let liveCachePrefix = "__v2pal_live_node_topics_"

  static func appGroupDefaults() -> UserDefaults? {
    guard let suite = WidgetsStorage.appGroupIdentifier, !suite.isEmpty else {
      return nil
    }
    return UserDefaults(suiteName: suite)
  }

  static func formatTime(_ date: Date) -> String {
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.dateFormat = "HH:mm"
    return formatter.string(from: date)
  }

  static func resolvedNodeName(
    from configuration: NodeTopicsWidgetConfigurationAppIntent,
    baseProps: [String: Any]?
  ) -> String {
    if let configured = configuration.node?.trimmingCharacters(in: .whitespacesAndNewlines),
       !configured.isEmpty {
      return configured
    }
    if let fallback = (baseProps?["defaultNodeName"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
       !fallback.isEmpty {
      return fallback
    }
    return defaultNodeName
  }

  static func fallbackTitle(for nodeName: String, baseProps: [String: Any]?) -> String {
    if let titles = baseProps?["nodeTitles"] as? [String: Any],
       let title = (titles[nodeName] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
       !title.isEmpty {
      return title
    }
    if let nodesByName = baseProps?["nodesByName"] as? [String: Any],
       let bucket = nodesByName[nodeName] as? [String: Any],
       let title = (bucket["nodeTitle"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
       !title.isEmpty {
      return title
    }
    return nodeName
  }

  static func existingBucket(for nodeName: String, baseProps: [String: Any]?) -> [String: Any]? {
    guard let nodesByName = baseProps?["nodesByName"] as? [String: Any],
          let bucket = nodesByName[nodeName] as? [String: Any],
          let topics = bucket["topics"] as? [[String: Any]],
          !topics.isEmpty else {
      return nil
    }
    return bucket
  }

  static func isBucketFresh(_ bucket: [String: Any], now: Date) -> Bool {
    guard let syncedAt = (bucket["syncedAt"] as? NSNumber)?.doubleValue, syncedAt > 0 else {
      return false
    }
    let nowMs = now.timeIntervalSince1970 * 1000
    return nowMs - syncedAt < freshWindowMs
  }

  static func loadCachedBucket(for nodeName: String) -> [String: Any]? {
    guard let bucket = appGroupDefaults()?.dictionary(forKey: liveCachePrefix + nodeName),
          let topics = bucket["topics"] as? [[String: Any]],
          !topics.isEmpty else {
      return nil
    }
    return bucket
  }

  static func saveCachedBucket(_ bucket: [String: Any], for nodeName: String) {
    appGroupDefaults()?.set(bucket, forKey: liveCachePrefix + nodeName)
  }

  static func mergeProps(
    baseProps: [String: Any]?,
    nodeName: String,
    bucket: [String: Any]?
  ) -> [String: Any] {
    var merged = baseProps ?? [:]
    if (merged["defaultNodeName"] as? String)?.isEmpty ?? true {
      merged["defaultNodeName"] = defaultNodeName
    }

    var nodesByName = (merged["nodesByName"] as? [String: Any]) ?? [:]
    var nodeTitles = (merged["nodeTitles"] as? [String: Any]) ?? [:]

    if let bucket {
      nodesByName[nodeName] = bucket
      if let title = (bucket["nodeTitle"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
         !title.isEmpty {
        nodeTitles[nodeName] = title
      }
    }

    merged["nodesByName"] = nodesByName
    merged["nodeTitles"] = nodeTitles
    return merged
  }

  static func fetchBucket(
    for nodeName: String,
    fallbackTitle: String,
    timeout: TimeInterval
  ) async -> [String: Any]? {
    var components = URLComponents(string: "https://www.v2ex.com/api/topics/show.json")
    components?.queryItems = [URLQueryItem(name: "node_name", value: nodeName)]
    guard let url = components?.url else {
      return nil
    }

    var request = URLRequest(url: url)
    request.httpMethod = "GET"
    request.cachePolicy = .reloadIgnoringLocalCacheData
    request.timeoutInterval = timeout
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("V2Pal-Widget/1.0", forHTTPHeaderField: "User-Agent")

    do {
      let (data, response) = try await URLSession.shared.data(for: request)
      guard let httpResponse = response as? HTTPURLResponse,
            httpResponse.statusCode == 200,
            let rawItems = try JSONSerialization.jsonObject(with: data) as? [[String: Any]] else {
        return nil
      }

      var resolvedTitle = fallbackTitle
      var mappedTopics: [[String: Any]] = []
      mappedTopics.reserveCapacity(min(rawItems.count, maxTopics))

      for item in rawItems {
        guard mappedTopics.count < maxTopics else { break }
        guard let id = (item["id"] as? NSNumber)?.intValue,
              let rawTitle = item["title"] as? String else {
          continue
        }
        let title = rawTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { continue }

        let replies = (item["replies"] as? NSNumber)?.intValue ?? 0
        let username = ((item["member"] as? [String: Any])?["username"] as? String) ?? ""

        if resolvedTitle == nodeName,
           let nodeDict = item["node"] as? [String: Any],
           let apiTitle = (nodeDict["title"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
           !apiTitle.isEmpty {
          resolvedTitle = apiTitle
        }

        mappedTopics.append([
          "id": id,
          "title": title,
          "replies": replies,
          "username": username,
        ])
      }

      guard !mappedTopics.isEmpty else {
        return nil
      }

      let now = Date()
      let bucket: [String: Any] = [
        "nodeName": nodeName,
        "nodeTitle": resolvedTitle,
        "topics": mappedTopics,
        "updatedAt": formatTime(now),
        "syncedAt": Int(now.timeIntervalSince1970 * 1000),
      ]
      saveCachedBucket(bucket, for: nodeName)
      return bucket
    } catch {
      return nil
    }
  }
}
`;

const NODE_TOPICS_PROVIDER_METHODS_SWIFT = `  func snapshot(for configuration: NodeTopicsWidgetConfigurationAppIntent, in context: Context) async -> NodeTopicsWidgetTimelineEntry {
    let entries = parseTimeline(configuration: configuration)
    let baseEntry = entries.first ?? NodeTopicsWidgetTimelineEntry(date: Date(), name: "NodeTopicsWidget", props: WidgetsLayoutRegistry.initialProps(for: "NodeTopicsWidget"), entryIndex: nil, configuration: configuration)
    let nodeName = V2PalNodeTopicsFetcher.resolvedNodeName(from: configuration, baseProps: baseEntry.props)

    if V2PalNodeTopicsFetcher.existingBucket(for: nodeName, baseProps: baseEntry.props) != nil {
      return baseEntry
    }

    if let cachedBucket = V2PalNodeTopicsFetcher.loadCachedBucket(for: nodeName) {
      let merged = V2PalNodeTopicsFetcher.mergeProps(baseProps: baseEntry.props, nodeName: nodeName, bucket: cachedBucket)
      return NodeTopicsWidgetTimelineEntry(date: Date(), name: "NodeTopicsWidget", props: merged, entryIndex: baseEntry.entryIndex, configuration: configuration)
    }

    if !context.isPreview {
      let fallbackTitle = V2PalNodeTopicsFetcher.fallbackTitle(for: nodeName, baseProps: baseEntry.props)
      if let liveBucket = await V2PalNodeTopicsFetcher.fetchBucket(for: nodeName, fallbackTitle: fallbackTitle, timeout: 3) {
        let merged = V2PalNodeTopicsFetcher.mergeProps(baseProps: baseEntry.props, nodeName: nodeName, bucket: liveBucket)
        return NodeTopicsWidgetTimelineEntry(date: Date(), name: "NodeTopicsWidget", props: merged, entryIndex: baseEntry.entryIndex, configuration: configuration)
      }
    }

    return baseEntry
  }

  func timeline(for configuration: NodeTopicsWidgetConfigurationAppIntent, in context: Context) async -> Timeline<NodeTopicsWidgetTimelineEntry> {
    let now = Date()
    let entries = self.parseTimeline(configuration: configuration)
    let baseEntry = entries.first ?? NodeTopicsWidgetTimelineEntry(date: now, name: "NodeTopicsWidget", props: WidgetsLayoutRegistry.initialProps(for: "NodeTopicsWidget"), entryIndex: nil, configuration: configuration)
    let nodeName = V2PalNodeTopicsFetcher.resolvedNodeName(from: configuration, baseProps: baseEntry.props)

    if let existingBucket = V2PalNodeTopicsFetcher.existingBucket(for: nodeName, baseProps: baseEntry.props),
       V2PalNodeTopicsFetcher.isBucketFresh(existingBucket, now: now) {
      let nextRefresh = now.addingTimeInterval(V2PalNodeTopicsFetcher.refreshInterval)
      return Timeline<NodeTopicsWidgetTimelineEntry>(entries: [baseEntry], policy: .after(nextRefresh))
    }

    let fallbackTitle = V2PalNodeTopicsFetcher.fallbackTitle(for: nodeName, baseProps: baseEntry.props)
    if let liveBucket = await V2PalNodeTopicsFetcher.fetchBucket(for: nodeName, fallbackTitle: fallbackTitle, timeout: 8) {
      let merged = V2PalNodeTopicsFetcher.mergeProps(baseProps: baseEntry.props, nodeName: nodeName, bucket: liveBucket)
      let entry = NodeTopicsWidgetTimelineEntry(date: now, name: "NodeTopicsWidget", props: merged, entryIndex: baseEntry.entryIndex, configuration: configuration)
      let nextRefresh = now.addingTimeInterval(V2PalNodeTopicsFetcher.refreshInterval)
      return Timeline<NodeTopicsWidgetTimelineEntry>(entries: [entry], policy: .after(nextRefresh))
    }

    let fallbackBucket =
      V2PalNodeTopicsFetcher.existingBucket(for: nodeName, baseProps: baseEntry.props) ??
      V2PalNodeTopicsFetcher.loadCachedBucket(for: nodeName)
    let merged = V2PalNodeTopicsFetcher.mergeProps(baseProps: baseEntry.props, nodeName: nodeName, bucket: fallbackBucket)
    let entry = NodeTopicsWidgetTimelineEntry(date: now, name: "NodeTopicsWidget", props: merged, entryIndex: baseEntry.entryIndex, configuration: configuration)
    let retryAt = now.addingTimeInterval(V2PalNodeTopicsFetcher.retryInterval)
    return Timeline<NodeTopicsWidgetTimelineEntry>(entries: [entry], policy: .after(retryAt))
  }`;

/**
 * Patch generated configurable widget Swift files so they compile cleanly when
 * ExpoWidgetsTarget uses iOS deployment target < 17.0 (e.g. 16.4), and coalesce
 * optional dynamic-enum configuration values before JSONSerialization.
 */
function patchConfigurableWidgetSwift(source) {
  if (!source.includes(': WidgetConfigurationIntent')) {
    return source;
  }

  const structsToGuard = [
    /^struct \w+ConfigurationAppIntent: WidgetConfigurationIntent \{/gm,
    /^struct \w+OptionsProvider: DynamicOptionsProvider \{/gm,
    /^struct \w+TimelineEntry: TimelineEntry \{/gm,
    /^struct \w+TimelineProvider: AppIntentTimelineProvider \{/gm,
    /^struct \w+EntryView: View \{/gm,
  ];

  let next = source;
  for (const pattern of structsToGuard) {
    next = next.replace(pattern, (match, offset, full) => {
      const prefix = full.slice(Math.max(0, offset - 40), offset);
      if (prefix.includes('@available(iOS 17.0, *)')) {
        return match;
      }
      return `@available(iOS 17.0, *)\n${match}`;
    });
  }

  // Dynamic enum parameters are generated as `var <name>: String?`; avoid bridging Optional.none
  // into `env["configuration"]` where JSONSerialization expects non-optional JSON values.
  const optionalParamNames = [];
  const optionalParamPattern = /var\s+([A-Za-z_][A-Za-z0-9_]*):\s*String\?/g;
  let paramMatch = optionalParamPattern.exec(next);
  while (paramMatch) {
    optionalParamNames.push(paramMatch[1]);
    paramMatch = optionalParamPattern.exec(next);
  }

  for (const paramName of optionalParamNames) {
    const rawAccess = new RegExp(
      `("${paramName}":\\s*entry\\.configuration\\.${paramName})(?!\\s*\\?\\?)`,
      'g',
    );
    next = next.replace(rawAccess, '$1 ?? ""');
  }

  return next;
}

/**
 * Upgrade generated NodeTopicsWidget.swift with autonomous URLSession fetching and
 * 30-minute scheduled WidgetKit timeline refreshes.
 */
function patchNodeTopicsWidgetSwift(source) {
  let next = patchConfigurableWidgetSwift(source);
  if (next.includes('enum V2PalNodeTopicsFetcher')) {
    return next;
  }

  const providerMethodsPattern =
    /  func snapshot\(for configuration: NodeTopicsWidgetConfigurationAppIntent, in context: Context\) async -> NodeTopicsWidgetTimelineEntry \{[\s\S]*?  func timeline\(for configuration: NodeTopicsWidgetConfigurationAppIntent, in context: Context\) async -> Timeline<NodeTopicsWidgetTimelineEntry> \{[\s\S]*?    return timeline\n  \}/;

  if (!providerMethodsPattern.test(next)) {
    return next;
  }

  next = next.replace(providerMethodsPattern, NODE_TOPICS_PROVIDER_METHODS_SWIFT);
  next = `${next.trimEnd()}\n${NODE_TOPICS_FETCHER_SWIFT}`;
  return next;
}

/**
 * Upgrade generated HotTopicsWidget.swift with autonomous URLSession fetching from
 * V2EX /api/topics/hot.json and 30-minute scheduled WidgetKit timeline refreshes.
 */
function patchHotTopicsWidgetSwift(source) {
  const displayNameMatch = source.match(/\.configurationDisplayName\((.+)\)/);
  const descriptionMatch = source.match(/\.description\((.+)\)/);
  const familiesMatch = source.match(/\.supportedFamilies\((.+)\)/);
  const hasMarginsDisabled = source.includes('.contentMarginsDisabled()');

  const displayNameExpr = displayNameMatch ? displayNameMatch[1] : '"今日热帖"';
  const descriptionExpr = descriptionMatch
    ? descriptionMatch[1]
    : '"查看今日热门主题，支持小、中、大尺寸"';
  const familiesExpr = familiesMatch
    ? familiesMatch[1]
    : '[.systemSmall, .systemMedium, .systemLarge]';

  return `import WidgetKit
import SwiftUI
internal import ExpoWidgets

struct HotTopicsWidgetTimelineEntry: TimelineEntry {
  let date: Date
  let name: String
  let props: [String: Any]?
  let entryIndex: Int?
}

private enum V2PalHotTopicsFetcher {
  static let widgetName = "HotTopicsWidget"
  static let maxTopics = 10
  static let freshWindowMs: Double = 3 * 60 * 1000
  static let refreshInterval: TimeInterval = 30 * 60
  static let retryInterval: TimeInterval = 15 * 60
  static let liveCacheKey = "__v2pal_live_hot_topics"

  static func appGroupDefaults() -> UserDefaults? {
    guard let suite = WidgetsStorage.appGroupIdentifier, !suite.isEmpty else {
      return nil
    }
    return UserDefaults(suiteName: suite)
  }

  static func formatTime(_ date: Date) -> String {
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.dateFormat = "HH:mm"
    return formatter.string(from: date)
  }

  static func latestStoredEntry() -> (timestampMs: Double, props: [String: Any])? {
    guard let timeline = WidgetsStorage.getArray(forKey: "__expo_widgets_\\(widgetName)_timeline"),
          let first = timeline.first as? [String: Any],
          let props = first["props"] as? [String: Any] else {
      return nil
    }
    let timestampMs = (first["timestamp"] as? NSNumber)?.doubleValue ?? 0
    return (timestampMs, props)
  }

  static func hasTopics(_ props: [String: Any]?) -> Bool {
    guard let topics = props?["topics"] as? [[String: Any]] else {
      return false
    }
    return !topics.isEmpty
  }

  static func loadCachedProps() -> [String: Any]? {
    guard let props = appGroupDefaults()?.dictionary(forKey: liveCacheKey),
          hasTopics(props) else {
      return nil
    }
    return props
  }

  static func saveCachedProps(_ props: [String: Any]) {
    appGroupDefaults()?.set(props, forKey: liveCacheKey)
  }

  static func fetchHotTopics(timeout: TimeInterval) async -> [String: Any]? {
    guard let url = URL(string: "https://www.v2ex.com/api/topics/hot.json") else {
      return nil
    }

    var request = URLRequest(url: url)
    request.httpMethod = "GET"
    request.cachePolicy = .reloadIgnoringLocalCacheData
    request.timeoutInterval = timeout
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("V2Pal-Widget/1.0", forHTTPHeaderField: "User-Agent")

    do {
      let (data, response) = try await URLSession.shared.data(for: request)
      guard let httpResponse = response as? HTTPURLResponse,
            httpResponse.statusCode == 200,
            let rawItems = try JSONSerialization.jsonObject(with: data) as? [[String: Any]] else {
        return nil
      }

      var mappedTopics: [[String: Any]] = []
      mappedTopics.reserveCapacity(min(rawItems.count, maxTopics))

      for item in rawItems {
        guard mappedTopics.count < maxTopics else { break }
        guard let id = (item["id"] as? NSNumber)?.intValue,
              let rawTitle = item["title"] as? String else {
          continue
        }
        let title = rawTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { continue }

        let nodeDict = item["node"] as? [String: Any]
        let nodeName =
          (nodeDict?["name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let nodeTitle =
          (nodeDict?["title"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty ??
          nodeName.nilIfEmpty ??
          "V2EX"
        let replies = (item["replies"] as? NSNumber)?.intValue ?? 0
        let username = ((item["member"] as? [String: Any])?["username"] as? String) ?? ""

        mappedTopics.append([
          "id": id,
          "title": title,
          "nodeName": nodeName,
          "nodeTitle": nodeTitle,
          "replies": replies,
          "username": username,
        ])
      }

      guard !mappedTopics.isEmpty else {
        return nil
      }

      let props: [String: Any] = [
        "topics": mappedTopics,
        "updatedAt": formatTime(Date()),
      ]
      saveCachedProps(props)
      return props
    } catch {
      return nil
    }
  }
}

private extension String {
  var nilIfEmpty: String? {
    isEmpty ? nil : self
  }
}

struct HotTopicsWidgetTimelineProvider: TimelineProvider {
  func placeholder(in context: Context) -> HotTopicsWidgetTimelineEntry {
    HotTopicsWidgetTimelineEntry(
      date: Date(),
      name: V2PalHotTopicsFetcher.widgetName,
      props: WidgetsLayoutRegistry.initialProps(for: V2PalHotTopicsFetcher.widgetName),
      entryIndex: nil
    )
  }

  func getSnapshot(
    in context: Context,
    completion: @escaping @Sendable (HotTopicsWidgetTimelineEntry) -> Void
  ) {
    if let stored = V2PalHotTopicsFetcher.latestStoredEntry(),
       V2PalHotTopicsFetcher.hasTopics(stored.props) {
      completion(
        HotTopicsWidgetTimelineEntry(
          date: Date(),
          name: V2PalHotTopicsFetcher.widgetName,
          props: stored.props,
          entryIndex: 0
        )
      )
      return
    }

    if let cached = V2PalHotTopicsFetcher.loadCachedProps() {
      completion(
        HotTopicsWidgetTimelineEntry(
          date: Date(),
          name: V2PalHotTopicsFetcher.widgetName,
          props: cached,
          entryIndex: nil
        )
      )
      return
    }

    if context.isPreview {
      completion(placeholder(in: context))
      return
    }

    Task {
      let liveProps = await V2PalHotTopicsFetcher.fetchHotTopics(timeout: 3)
      completion(
        HotTopicsWidgetTimelineEntry(
          date: Date(),
          name: V2PalHotTopicsFetcher.widgetName,
          props: liveProps ?? WidgetsLayoutRegistry.initialProps(for: V2PalHotTopicsFetcher.widgetName),
          entryIndex: nil
        )
      )
    }
  }

  func getTimeline(
    in context: Context,
    completion: @escaping @Sendable (Timeline<HotTopicsWidgetTimelineEntry>) -> Void
  ) {
    let now = Date()
    let nowMs = now.timeIntervalSince1970 * 1000
    let stored = V2PalHotTopicsFetcher.latestStoredEntry()

    if let stored,
       V2PalHotTopicsFetcher.hasTopics(stored.props),
       stored.timestampMs > 0,
       nowMs - stored.timestampMs < V2PalHotTopicsFetcher.freshWindowMs {
      let entry = HotTopicsWidgetTimelineEntry(
        date: now,
        name: V2PalHotTopicsFetcher.widgetName,
        props: stored.props,
        entryIndex: 0
      )
      let nextRefresh = now.addingTimeInterval(V2PalHotTopicsFetcher.refreshInterval)
      completion(Timeline(entries: [entry], policy: .after(nextRefresh)))
      return
    }

    Task {
      if let liveProps = await V2PalHotTopicsFetcher.fetchHotTopics(timeout: 8) {
        let entry = HotTopicsWidgetTimelineEntry(
          date: now,
          name: V2PalHotTopicsFetcher.widgetName,
          props: liveProps,
          entryIndex: nil
        )
        let nextRefresh = now.addingTimeInterval(V2PalHotTopicsFetcher.refreshInterval)
        completion(Timeline(entries: [entry], policy: .after(nextRefresh)))
        return
      }

      let fallbackProps =
        (stored.flatMap { V2PalHotTopicsFetcher.hasTopics($0.props) ? $0.props : nil }) ??
        V2PalHotTopicsFetcher.loadCachedProps() ??
        WidgetsLayoutRegistry.initialProps(for: V2PalHotTopicsFetcher.widgetName)
      let entry = HotTopicsWidgetTimelineEntry(
        date: now,
        name: V2PalHotTopicsFetcher.widgetName,
        props: fallbackProps,
        entryIndex: stored != nil ? 0 : nil
      )
      let retryAt = now.addingTimeInterval(V2PalHotTopicsFetcher.retryInterval)
      completion(Timeline(entries: [entry], policy: .after(retryAt)))
    }
  }
}

struct HotTopicsWidgetEntryView: View {
  @Environment(\\.self) var environment
  var entry: HotTopicsWidgetTimelineProvider.Entry

  private var widgetEnvironment: [String: Any] {
    var env: [String: Any] = getWidgetEnvironment(environment: environment)
    env["timestamp"] = Int(entry.date.timeIntervalSince1970 * 1000)
    return env
  }

  private var widgetEnvironmentString: String? {
    guard let data = try? JSONSerialization.data(withJSONObject: widgetEnvironment),
          let jsonString = String(data: data, encoding: .utf8) else {
      return nil
    }
    return jsonString
  }

  var body: some View {
    if let layout = WidgetsLayoutRegistry.layout(for: entry.name) {
      let node = evaluateLayout(layout: layout, props: entry.props, environment: widgetEnvironment)
      WidgetsDynamicView(
        name: entry.name,
        kind: .widget,
        node: node,
        entryIndex: entry.entryIndex,
        environmentString: widgetEnvironmentString
      )
    } else {
      EmptyWidgetView()
    }
  }
}

struct HotTopicsWidget: Widget {
  let name: String = "HotTopicsWidget"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: name, provider: HotTopicsWidgetTimelineProvider()) { entry in
      HotTopicsWidgetEntryView(entry: entry)
    }
    .configurationDisplayName(${displayNameExpr})
    .description(${descriptionExpr})
    .supportedFamilies(${familiesExpr})${hasMarginsDisabled ? '\n    .contentMarginsDisabled()' : ''}
  }
}
`;
}

function withWidgetLiveFetch(config) {
  return withFinalizedMod(config, [
    'ios',
    async (modConfig) => {
      const widgetDir = path.join(modConfig.modRequest.platformProjectRoot, WIDGET_TARGET_NAME);
      if (!fs.existsSync(widgetDir)) {
        return modConfig;
      }

      for (const file of fs.readdirSync(widgetDir)) {
        if (!file.endsWith('.swift')) {
          continue;
        }
        const filePath = path.join(widgetDir, file);
        const original = fs.readFileSync(filePath, 'utf8');
        let patched = original;

        if (file === 'NodeTopicsWidget.swift') {
          patched = patchNodeTopicsWidgetSwift(original);
        } else if (file === 'HotTopicsWidget.swift') {
          patched = patchHotTopicsWidgetSwift(original);
        } else {
          patched = patchConfigurableWidgetSwift(original);
        }

        if (patched !== original) {
          fs.writeFileSync(filePath, patched, 'utf8');
        }
      }

      return modConfig;
    },
  ]);
}

withWidgetLiveFetch.patchConfigurableWidgetSwift = patchConfigurableWidgetSwift;
withWidgetLiveFetch.patchNodeTopicsWidgetSwift = patchNodeTopicsWidgetSwift;
withWidgetLiveFetch.patchHotTopicsWidgetSwift = patchHotTopicsWidgetSwift;

module.exports = withWidgetLiveFetch;
