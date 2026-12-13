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
 * V2EX /api/topics/hot.json & /api/topics/latest.json, tab state preservation,
 * instant interactive tab switching, and 30-minute scheduled WidgetKit refreshes.
 */
function patchHotTopicsWidgetSwift(source) {
  const displayNameMatch = source.match(/\.configurationDisplayName\((.+)\)/);
  const descriptionMatch = source.match(/\.description\((.+)\)/);
  const familiesMatch = source.match(/\.supportedFamilies\((.+)\)/);
  const hasMarginsDisabled =
    source.includes('.contentMarginsDisabled()') ||
    source.includes('.disableContentMarginsIfAvailable()') ||
    source.includes('.disableHotTopicsContentMarginsIfAvailable()');

  const displayNameExpr = displayNameMatch ? displayNameMatch[1] : '"今日热帖"';
  const descriptionExpr = descriptionMatch
    ? descriptionMatch[1]
    : '"查看今日热帖、最新与浏览历史，右上角可切换标签，支持中、大尺寸"';
  const familiesExpr = familiesMatch ? familiesMatch[1] : '[.systemMedium, .systemLarge]';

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
  static let lastRenderedTabKey = "__v2pal_hot_topics_last_tab"
  static let sharedHotTopicsCacheKey = "__v2pal_shared_hot_topics_v1"
  static let sharedHotTopicsFreshWindowMs: Double = 5 * 60 * 1000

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

  static func hasAnyTopics(_ props: [String: Any]?) -> Bool {
    guard let props else { return false }
    let hot = (props["topics"] as? [[String: Any]]) ?? []
    let latest = (props["latestTopics"] as? [[String: Any]]) ?? []
    let history = (props["historyTopics"] as? [[String: Any]]) ?? []
    return !hot.isEmpty || !latest.isEmpty || !history.isEmpty
  }

  static func resolvedTab(from props: [String: Any]?) -> String {
    if let tab = props?["activeTab"] as? String,
       tab == "hot" || tab == "history" || tab == "latest" {
      return tab
    }
    return "hot"
  }

  static func lastRenderedTab() -> String? {
    return appGroupDefaults()?.string(forKey: lastRenderedTabKey)
  }

  static func saveLastRenderedTab(_ tab: String) {
    appGroupDefaults()?.set(tab, forKey: lastRenderedTabKey)
  }

  static func loadCachedProps() -> [String: Any]? {
    guard let props = appGroupDefaults()?.dictionary(forKey: liveCacheKey),
          hasAnyTopics(props) else {
      return nil
    }
    return props
  }

  static func saveCachedProps(_ props: [String: Any]) {
    appGroupDefaults()?.set(props, forKey: liveCacheKey)
  }

  static func saveTimelineProps(_ props: [String: Any], now: Date) {
    let entry: [String: Any] = [
      "timestamp": Int(now.timeIntervalSince1970 * 1000),
      "props": props,
    ]
    appGroupDefaults()?.set([entry], forKey: "__expo_widgets_\\(widgetName)_timeline")
  }

  static func loadSharedHotTopics(now: Date) -> [[String: Any]]? {
    guard let dict = appGroupDefaults()?.dictionary(forKey: sharedHotTopicsCacheKey),
          let ts = (dict["timestampMs"] as? NSNumber)?.doubleValue,
          ts > 0,
          (now.timeIntervalSince1970 * 1000) - ts < sharedHotTopicsFreshWindowMs,
          let topics = dict["topics"] as? [[String: Any]],
          !topics.isEmpty else {
      return nil
    }
    return Array(topics.prefix(maxTopics))
  }

  static func saveSharedHotTopics(_ topics: [[String: Any]], now: Date) {
    guard !topics.isEmpty else { return }
    let payload: [String: Any] = [
      "timestampMs": Int(now.timeIntervalSince1970 * 1000),
      "topics": Array(topics.prefix(maxTopics)),
    ]
    appGroupDefaults()?.set(payload, forKey: sharedHotTopicsCacheKey)
  }

  static func fetchHotTopicsWithSharedCache(
    now: Date,
    timeout: TimeInterval
  ) async -> [[String: Any]]? {
    if let cached = loadSharedHotTopics(now: now) {
      return cached
    }
    let fetched = await fetchTopicList(
      urlString: "https://www.v2ex.com/api/topics/hot.json",
      timeout: timeout
    )
    if let fetched, !fetched.isEmpty {
      saveSharedHotTopics(fetched, now: now)
    }
    return fetched
  }

  static func fetchTopicList(urlString: String, timeout: TimeInterval) async -> [[String: Any]]? {
    guard let url = URL(string: urlString) else {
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

      return mappedTopics.isEmpty ? nil : mappedTopics
    } catch {
      return nil
    }
  }

  static func fetchMergedProps(
    baseProps: [String: Any]?,
    now: Date,
    timeout: TimeInterval
  ) async -> [String: Any]? {
    async let fetchedHot = fetchHotTopicsWithSharedCache(now: now, timeout: timeout)
    async let fetchedLatest = fetchTopicList(
      urlString: "https://www.v2ex.com/api/topics/latest.json",
      timeout: timeout
    )

    let (hotList, latestList) = await (fetchedHot, fetchedLatest)
    guard hotList != nil || latestList != nil else {
      return nil
    }

    var merged = baseProps ?? [:]
    if let hotList {
      merged["topics"] = hotList
    } else if merged["topics"] == nil {
      merged["topics"] = []
    }

    if let latestList {
      merged["latestTopics"] = latestList
    } else if merged["latestTopics"] == nil {
      merged["latestTopics"] = []
    }

    if merged["historyTopics"] == nil {
      merged["historyTopics"] = []
    }

    let tab = resolvedTab(from: merged)
    merged["activeTab"] = tab
    merged["updatedAt"] = formatTime(now)

    saveCachedProps(merged)
    saveTimelineProps(merged, now: now)
    saveLastRenderedTab(tab)
    return merged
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
    let now = Date()
    let stored = V2PalHotTopicsFetcher.latestStoredEntry()

    if let stored, V2PalHotTopicsFetcher.hasAnyTopics(stored.props) {
      V2PalHotTopicsFetcher.saveLastRenderedTab(V2PalHotTopicsFetcher.resolvedTab(from: stored.props))
      completion(
        HotTopicsWidgetTimelineEntry(
          date: now,
          name: V2PalHotTopicsFetcher.widgetName,
          props: stored.props,
          entryIndex: 0
        )
      )
      return
    }

    if let cached = V2PalHotTopicsFetcher.loadCachedProps() {
      V2PalHotTopicsFetcher.saveTimelineProps(cached, now: now)
      V2PalHotTopicsFetcher.saveLastRenderedTab(V2PalHotTopicsFetcher.resolvedTab(from: cached))
      completion(
        HotTopicsWidgetTimelineEntry(
          date: now,
          name: V2PalHotTopicsFetcher.widgetName,
          props: cached,
          entryIndex: 0
        )
      )
      return
    }

    if context.isPreview {
      completion(placeholder(in: context))
      return
    }

    Task {
      if let liveProps = await V2PalHotTopicsFetcher.fetchMergedProps(
        baseProps: stored?.props,
        now: now,
        timeout: 3
      ) {
        completion(
          HotTopicsWidgetTimelineEntry(
            date: now,
            name: V2PalHotTopicsFetcher.widgetName,
            props: liveProps,
            entryIndex: 0
          )
        )
        return
      }
      completion(placeholder(in: context))
    }
  }

  func getTimeline(
    in context: Context,
    completion: @escaping @Sendable (Timeline<HotTopicsWidgetTimelineEntry>) -> Void
  ) {
    let now = Date()
    let nowMs = now.timeIntervalSince1970 * 1000
    let stored = V2PalHotTopicsFetcher.latestStoredEntry()
    let storedTab = V2PalHotTopicsFetcher.resolvedTab(from: stored?.props)
    let lastTab = V2PalHotTopicsFetcher.lastRenderedTab()

    // Instant tab switch without blocking on network fetch
    if let stored, storedTab != lastTab {
      V2PalHotTopicsFetcher.saveLastRenderedTab(storedTab)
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

    if let stored,
       V2PalHotTopicsFetcher.hasAnyTopics(stored.props),
       stored.timestampMs > 0,
       nowMs - stored.timestampMs < V2PalHotTopicsFetcher.freshWindowMs {
      V2PalHotTopicsFetcher.saveLastRenderedTab(storedTab)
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
      let baseProps = stored?.props ?? V2PalHotTopicsFetcher.loadCachedProps()
      if let liveProps = await V2PalHotTopicsFetcher.fetchMergedProps(
        baseProps: baseProps,
        now: now,
        timeout: 8
      ) {
        let entry = HotTopicsWidgetTimelineEntry(
          date: now,
          name: V2PalHotTopicsFetcher.widgetName,
          props: liveProps,
          entryIndex: 0
        )
        let nextRefresh = now.addingTimeInterval(V2PalHotTopicsFetcher.refreshInterval)
        completion(Timeline(entries: [entry], policy: .after(nextRefresh)))
        return
      }

      if let stored, V2PalHotTopicsFetcher.hasAnyTopics(stored.props) {
        V2PalHotTopicsFetcher.saveLastRenderedTab(storedTab)
        let entry = HotTopicsWidgetTimelineEntry(
          date: now,
          name: V2PalHotTopicsFetcher.widgetName,
          props: stored.props,
          entryIndex: 0
        )
        let retryAt = now.addingTimeInterval(V2PalHotTopicsFetcher.retryInterval)
        completion(Timeline(entries: [entry], policy: .after(retryAt)))
        return
      }

      if let cached = V2PalHotTopicsFetcher.loadCachedProps() {
        V2PalHotTopicsFetcher.saveTimelineProps(cached, now: now)
        V2PalHotTopicsFetcher.saveLastRenderedTab(V2PalHotTopicsFetcher.resolvedTab(from: cached))
        let entry = HotTopicsWidgetTimelineEntry(
          date: now,
          name: V2PalHotTopicsFetcher.widgetName,
          props: cached,
          entryIndex: 0
        )
        let retryAt = now.addingTimeInterval(V2PalHotTopicsFetcher.retryInterval)
        completion(Timeline(entries: [entry], policy: .after(retryAt)))
        return
      }

      let entry = HotTopicsWidgetTimelineEntry(
        date: now,
        name: V2PalHotTopicsFetcher.widgetName,
        props: WidgetsLayoutRegistry.initialProps(for: V2PalHotTopicsFetcher.widgetName),
        entryIndex: nil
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

private extension WidgetConfiguration {
  func disableHotTopicsContentMarginsIfAvailable() -> some WidgetConfiguration {
    if #available(iOS 17.0, *) {
      return self.contentMarginsDisabled()
    } else {
      return self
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
    .supportedFamilies(${familiesExpr})${hasMarginsDisabled ? '\n    .disableHotTopicsContentMarginsIfAvailable()' : ''}
  }
}
`;
}

/**
 * Upgrade generated HotTopicPosterWidget.swift with autonomous URLSession fetching from
 * V2EX /api/topics/hot.json, cover image downloading + downsampling to App Group storage,
 * and rotating 15-minute WidgetKit timeline entries.
 */
function patchHotTopicPosterWidgetSwift(source, options = {}) {
  const displayNameMatch = source.match(/\.configurationDisplayName\((.+)\)/);
  const descriptionMatch = source.match(/\.description\((.+)\)/);
  const familiesMatch = source.match(/\.supportedFamilies\((.+)\)/);
  const hasMarginsDisabled =
    source.includes('.contentMarginsDisabled()') ||
    source.includes('.disableContentMarginsIfAvailable()');

  const displayNameExpr = displayNameMatch ? displayNameMatch[1] : '"热议画报"';
  const descriptionExpr = descriptionMatch
    ? descriptionMatch[1]
    : '"以大图背景与底部文字展示今日热议主题，自动轮播更新，支持小、中尺寸"';
  const familiesExpr = familiesMatch ? familiesMatch[1] : '[.systemSmall, .systemMedium]';
  const defaultTemplateLiteral = JSON.stringify(
    typeof options.defaultImageServiceTemplate === 'string'
      ? options.defaultImageServiceTemplate.trim()
      : (process.env.EXPO_PUBLIC_IMAGE_SERVICE_URL ?? '').trim(),
  );

  return `import WidgetKit
import SwiftUI
import UIKit
import ImageIO
internal import ExpoWidgets

struct HotTopicPosterWidgetTimelineEntry: TimelineEntry {
  let date: Date
  let name: String
  let props: [String: Any]?
  let entryIndex: Int?
}

private enum V2PalHotTopicPosterFetcher {
  static let widgetName = "HotTopicPosterWidget"
  static let maxTopics = 6
  static let freshWindowMs: Double = 3 * 60 * 1000
  static let rotationInterval: TimeInterval = 15 * 60
  static let refreshInterval: TimeInterval = 60 * 60
  static let retryInterval: TimeInterval = 15 * 60
  static let maxImagePixelSize: CGFloat = 800
  static let liveCacheKey = "__v2pal_live_hot_topic_poster"
  static let imageConfigCacheKey = "__v2pal_hot_topic_poster_img_cfg"
  static let lastStateCacheKey = "__v2pal_hot_topic_poster_last_state"
  static let lastFetchMsCacheKey = "__v2pal_hot_topic_poster_last_fetch_ms"
  static let sharedHotTopicsCacheKey = "__v2pal_shared_hot_topics_v1"
  static let sharedHotTopicsFreshWindowMs: Double = 5 * 60 * 1000
  static let sharedHotTopicsMaxCount = 10
  static let defaultImageServiceTemplate = ${defaultTemplateLiteral}

  static func appGroupDefaults() -> UserDefaults? {
    guard let suite = WidgetsStorage.appGroupIdentifier, !suite.isEmpty else {
      return nil
    }
    return UserDefaults(suiteName: suite)
  }

  static func widgetsDirectoryURL() -> URL? {
    guard let suite = WidgetsStorage.appGroupIdentifier,
          !suite.isEmpty,
          let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: suite) else {
      return nil
    }
    let dir = container.appendingPathComponent("ExpoWidgets", isDirectory: true)
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
  }

  static func formatTime(_ date: Date) -> String {
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.dateFormat = "HH:mm"
    return formatter.string(from: date)
  }

  static func hasTopics(_ props: [String: Any]?) -> Bool {
    guard let topics = props?["topics"] as? [[String: Any]] else {
      return false
    }
    return !topics.isEmpty
  }

  static func storedTimelineEntries() -> [(date: Date, timestampMs: Double, props: [String: Any], entryIndex: Int)] {
    guard let timeline = WidgetsStorage.getArray(forKey: "__expo_widgets_\\(widgetName)_timeline") else {
      return []
    }
    var result: [(date: Date, timestampMs: Double, props: [String: Any], entryIndex: Int)] = []
    for (index, item) in timeline.enumerated() {
      guard let dict = item as? [String: Any],
            let props = dict["props"] as? [String: Any],
            hasTopics(props) else {
        continue
      }
      let timestampMs = (dict["timestamp"] as? NSNumber)?.doubleValue ?? 0
      let date = timestampMs > 0 ? Date(timeIntervalSince1970: timestampMs / 1000) : Date()
      result.append((date: date, timestampMs: timestampMs, props: props, entryIndex: index))
    }
    return result
  }

  static func persistImageConfigIfPresent(from props: [String: Any]?) {
    guard let props else { return }
    let hasEnabled = props["imageServiceEnabled"] != nil
    let hasTemplate = props["imageServiceTemplate"] != nil
    guard hasEnabled || hasTemplate else { return }

    var saved = appGroupDefaults()?.dictionary(forKey: imageConfigCacheKey) ?? [:]
    if let enabled = props["imageServiceEnabled"] as? Bool {
      saved["enabled"] = enabled
    }
    if let template = props["imageServiceTemplate"] as? String {
      saved["template"] = template.trimmingCharacters(in: .whitespacesAndNewlines)
    }
    appGroupDefaults()?.set(saved, forKey: imageConfigCacheKey)
  }

  static func resolveImageConfig(from storedProps: [String: Any]?) -> (enabled: Bool, template: String) {
    persistImageConfigIfPresent(from: storedProps)
    let saved = appGroupDefaults()?.dictionary(forKey: imageConfigCacheKey)
    let enabled = (storedProps?["imageServiceEnabled"] as? Bool) ?? (saved?["enabled"] as? Bool) ?? true
    let storedTemplate = (storedProps?["imageServiceTemplate"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
    let cachedTemplate = (saved?["template"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)

    let template: String
    if let storedTemplate, !storedTemplate.isEmpty {
      template = storedTemplate
    } else if let cachedTemplate, !cachedTemplate.isEmpty {
      template = cachedTemplate
    } else {
      template = defaultImageServiceTemplate
    }
    return (enabled: enabled, template: template)
  }

  static func buildTopicImageURL(template: String, topicId: Int) -> URL? {
    let trimmed = template.trimmingCharacters(in: .whitespacesAndNewlines)
    guard trimmed.lowercased().hasPrefix("https://") else {
      return nil
    }
    let hasPlaceholder =
      trimmed.contains("{id}") ||
      trimmed.contains("{topicId}") ||
      trimmed.range(of: ":id\\\\b", options: .regularExpression) != nil
    guard hasPlaceholder else {
      return nil
    }
    let idStr = String(topicId)
    let resolved = trimmed
      .replacingOccurrences(of: "{id}", with: idStr)
      .replacingOccurrences(of: "{topicId}", with: idStr)
      .replacingOccurrences(of: ":id\\\\b", with: idStr, options: .regularExpression)
    return URL(string: resolved)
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

  static func resolvedActiveIndex(from props: [String: Any]?) -> Int {
    guard let topics = props?["topics"] as? [[String: Any]], !topics.isEmpty else {
      return 0
    }
    let raw = (props?["activeIndex"] as? NSNumber)?.intValue ?? 0
    let count = topics.count
    return ((raw % count) + count) % count
  }

  static func resolvedActiveTopicId(from props: [String: Any]?) -> Int? {
    guard let topics = props?["topics"] as? [[String: Any]], !topics.isEmpty else {
      return nil
    }
    let idx = resolvedActiveIndex(from: props)
    return (topics[idx]["id"] as? NSNumber)?.intValue
  }

  static func activeStoredEntry(
    in storedEntries: [(date: Date, timestampMs: Double, props: [String: Any], entryIndex: Int)],
    now: Date
  ) -> (date: Date, timestampMs: Double, props: [String: Any], entryIndex: Int)? {
    guard !storedEntries.isEmpty else {
      return nil
    }
    var current = storedEntries[0]
    for item in storedEntries {
      if item.date <= now {
        current = item
      }
    }
    return current
  }

  static func saveLastState(timestampMs: Double, indices: [Int]) {
    let payload: [String: Any] = [
      "timestampMs": timestampMs,
      "indices": indices,
    ]
    appGroupDefaults()?.set(payload, forKey: lastStateCacheKey)
  }

  static func saveLastFetchMs(_ ms: Double) {
    if ms > 0 {
      appGroupDefaults()?.set(ms, forKey: lastFetchMsCacheKey)
    }
  }

  static func loadLastFetchMs() -> Double {
    return appGroupDefaults()?.double(forKey: lastFetchMsCacheKey) ?? 0
  }

  static func saveTimelineEntries(_ entries: [HotTopicPosterWidgetTimelineEntry]) {
    guard !entries.isEmpty else { return }
    var rawTimeline: [[String: Any]] = []
    var indices: [Int] = []
    rawTimeline.reserveCapacity(entries.count)
    indices.reserveCapacity(entries.count)

    for entry in entries {
      let timestampMs = Int(entry.date.timeIntervalSince1970 * 1000)
      rawTimeline.append([
        "timestamp": timestampMs,
        "props": entry.props ?? [:],
      ])
      indices.append(resolvedActiveIndex(from: entry.props))
    }

    appGroupDefaults()?.set(rawTimeline, forKey: "__expo_widgets_\\(widgetName)_timeline")
    let firstTs = Double(Int(entries[0].date.timeIntervalSince1970 * 1000))
    saveLastState(timestampMs: firstTs, indices: indices)
  }

  static func detectUserSwitch(
    in storedEntries: [(date: Date, timestampMs: Double, props: [String: Any], entryIndex: Int)]
  ) -> (props: [String: Any], activeIndex: Int)? {
    guard let first = storedEntries.first,
          let saved = appGroupDefaults()?.dictionary(forKey: lastStateCacheKey),
          let savedTs = (saved["timestampMs"] as? NSNumber)?.doubleValue,
          let savedIndices = saved["indices"] as? [Int],
          savedIndices.count == storedEntries.count,
          abs(first.timestampMs - savedTs) < 1.0 else {
      return nil
    }

    for (idx, item) in storedEntries.enumerated() {
      let currentIndex = resolvedActiveIndex(from: item.props)
      if currentIndex != savedIndices[idx] {
        return (props: item.props, activeIndex: currentIndex)
      }
    }
    return nil
  }

  static func posterFileURL(for topicId: Int, in dir: URL) -> URL {
    return dir.appendingPathComponent("hot-poster-\\(topicId).jpg", isDirectory: false)
  }

  static func existingPosterFileURI(for topicId: Int, in dir: URL) -> String? {
    let fileURL = posterFileURL(for: topicId, in: dir)
    guard FileManager.default.fileExists(atPath: fileURL.path),
          let attrs = try? FileManager.default.attributesOfItem(atPath: fileURL.path),
          let fileSize = attrs[.size] as? NSNumber,
          fileSize.intValue > 0 else {
      return nil
    }
    return fileURL.absoluteString
  }

  static func pruneStalePosters(keepIds: Set<Int>, in dir: URL) {
    guard let files = try? FileManager.default.contentsOfDirectory(
      at: dir,
      includingPropertiesForKeys: nil,
      options: [.skipsHiddenFiles]
    ) else {
      return
    }
    for fileURL in files {
      let name = fileURL.lastPathComponent
      guard name.hasPrefix("hot-poster-"),
            let dotIndex = name.lastIndex(of: ".") else {
        continue
      }
      let start = name.index(name.startIndex, offsetBy: "hot-poster-".count)
      guard start < dotIndex,
            let topicId = Int(name[start..<dotIndex]),
            !keepIds.contains(topicId) else {
        continue
      }
      try? FileManager.default.removeItem(at: fileURL)
    }
  }

  static func downsampleToJPEGData(_ rawData: Data, maxPixelSize: CGFloat) -> Data? {
    let sourceOptions: [CFString: Any] = [kCGImageSourceShouldCache: false]
    guard let source = CGImageSourceCreateWithData(rawData as CFData, sourceOptions as CFDictionary) else {
      return nil
    }
    let thumbOptions: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceShouldCacheImmediately: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: maxPixelSize,
    ]
    guard let cgImage = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbOptions as CFDictionary) else {
      return nil
    }
    return UIImage(cgImage: cgImage).jpegData(compressionQuality: 0.82)
  }

  static func downloadPosterImage(topicId: Int, remoteURL: URL, dir: URL, timeout: TimeInterval) async -> String? {
    if let existing = existingPosterFileURI(for: topicId, in: dir) {
      return existing
    }

    var request = URLRequest(url: remoteURL)
    request.httpMethod = "GET"
    request.timeoutInterval = timeout
    request.setValue("image/*", forHTTPHeaderField: "Accept")
    request.setValue("V2Pal-Widget/1.0", forHTTPHeaderField: "User-Agent")

    do {
      let (data, response) = try await URLSession.shared.data(for: request)
      guard let httpResponse = response as? HTTPURLResponse,
            httpResponse.statusCode == 200,
            !data.isEmpty else {
        return nil
      }
      guard let jpegData = downsampleToJPEGData(data, maxPixelSize: maxImagePixelSize),
            !jpegData.isEmpty else {
        return nil
      }
      let targetURL = posterFileURL(for: topicId, in: dir)
      try jpegData.write(to: targetURL, options: .atomic)
      return targetURL.absoluteString
    } catch {
      return nil
    }
  }

  static func orderTopicsForDisplay(_ topics: [[String: Any]]) -> [[String: Any]] {
    var withImage: [[String: Any]] = []
    var withoutImage: [[String: Any]] = []
    for topic in topics {
      if let uri = topic["imageUri"] as? String, uri.hasPrefix("file://") {
        withImage.append(topic)
      } else {
        withoutImage.append(topic)
      }
    }
    return withImage + withoutImage
  }

  static func buildRotatingEntries(
    from orderedTopics: [[String: Any]],
    startIndex: Int = 0,
    now: Date,
    updatedAt: String,
    imageEnabled: Bool,
    imageTemplate: String
  ) -> [HotTopicPosterWidgetTimelineEntry] {
    guard !orderedTopics.isEmpty else {
      return []
    }
    let count = orderedTopics.count
    let normalizedStart = ((startIndex % count) + count) % count
    var entries: [HotTopicPosterWidgetTimelineEntry] = []
    entries.reserveCapacity(count)

    for offset in 0..<count {
      let activeIndex = (normalizedStart + offset) % count
      let entryDate = now.addingTimeInterval(TimeInterval(offset) * rotationInterval)
      let props: [String: Any] = [
        "topics": orderedTopics,
        "activeIndex": activeIndex,
        "totalCount": count,
        "updatedAt": updatedAt,
        "imageServiceEnabled": imageEnabled,
        "imageServiceTemplate": imageTemplate,
      ]
      entries.append(
        HotTopicPosterWidgetTimelineEntry(
          date: entryDate,
          name: widgetName,
          props: props,
          entryIndex: offset
        )
      )
    }
    return entries
  }

  static func loadSharedHotTopics(now: Date) -> [[String: Any]]? {
    let nowMs = now.timeIntervalSince1970 * 1000
    var bestTs: Double = 0
    var bestTopics: [[String: Any]]?

    if let dict = appGroupDefaults()?.dictionary(forKey: sharedHotTopicsCacheKey),
       let ts = (dict["timestampMs"] as? NSNumber)?.doubleValue,
       ts > 0,
       nowMs - ts < sharedHotTopicsFreshWindowMs,
       let topics = dict["topics"] as? [[String: Any]],
       !topics.isEmpty {
      bestTs = ts
      bestTopics = topics
    }

    if let timeline = WidgetsStorage.getArray(forKey: "__expo_widgets_HotTopicsWidget_timeline"),
       let first = timeline.first as? [String: Any],
       let ts = (first["timestamp"] as? NSNumber)?.doubleValue,
       ts > bestTs,
       nowMs - ts < sharedHotTopicsFreshWindowMs,
       let props = first["props"] as? [String: Any],
       let topics = props["topics"] as? [[String: Any]],
       !topics.isEmpty {
      bestTopics = topics
    }

    return bestTopics
  }

  static func saveSharedHotTopics(_ topics: [[String: Any]], now: Date) {
    guard !topics.isEmpty else { return }
    let payload: [String: Any] = [
      "timestampMs": Int(now.timeIntervalSince1970 * 1000),
      "topics": Array(topics.prefix(sharedHotTopicsMaxCount)),
    ]
    appGroupDefaults()?.set(payload, forKey: sharedHotTopicsCacheKey)
  }

  static func fetchHotPosterTopics(
    storedProps: [String: Any]?,
    timeout: TimeInterval
  ) async -> [[String: Any]]? {
    var baseTopics: [[String: Any]] = []
    var keepIds = Set<Int>()

    if let shared = loadSharedHotTopics(now: Date()) {
      baseTopics.reserveCapacity(min(shared.count, maxTopics))
      for item in shared {
        guard baseTopics.count < maxTopics else { break }
        guard let id = (item["id"] as? NSNumber)?.intValue,
              let rawTitle = item["title"] as? String else {
          continue
        }
        let title = rawTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { continue }
        let nodeName = (item["nodeName"] as? String) ?? ""
        let nodeTitle = (item["nodeTitle"] as? String)?.nilIfEmpty ?? nodeName.nilIfEmpty ?? "V2EX"
        let replies = (item["replies"] as? NSNumber)?.intValue ?? 0
        let username = (item["username"] as? String) ?? ""
        let rank = baseTopics.count + 1

        keepIds.insert(id)
        baseTopics.append([
          "id": id,
          "rank": rank,
          "title": title,
          "nodeName": nodeName,
          "nodeTitle": nodeTitle,
          "replies": replies,
          "username": username,
        ])
      }
    } else {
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

        var normalizedAll: [[String: Any]] = []
        normalizedAll.reserveCapacity(min(rawItems.count, sharedHotTopicsMaxCount))
        baseTopics.reserveCapacity(min(rawItems.count, maxTopics))

        for item in rawItems {
          guard normalizedAll.count < sharedHotTopicsMaxCount else { break }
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

          let normalizedItem: [String: Any] = [
            "id": id,
            "title": title,
            "nodeName": nodeName,
            "nodeTitle": nodeTitle,
            "replies": replies,
            "username": username,
          ]
          normalizedAll.append(normalizedItem)

          if baseTopics.count < maxTopics {
            let rank = baseTopics.count + 1
            keepIds.insert(id)
            baseTopics.append([
              "id": id,
              "rank": rank,
              "title": title,
              "nodeName": nodeName,
              "nodeTitle": nodeTitle,
              "replies": replies,
              "username": username,
            ])
          }
        }

        if !normalizedAll.isEmpty {
          saveSharedHotTopics(normalizedAll, now: Date())
        }
      } catch {
        return nil
      }
    }

    guard !baseTopics.isEmpty else {
      return nil
    }

    let imageConfig = resolveImageConfig(from: storedProps)
    var localImageMap: [Int: String] = [:]

    if imageConfig.enabled,
       !imageConfig.template.isEmpty,
       let dir = widgetsDirectoryURL() {
      pruneStalePosters(keepIds: keepIds, in: dir)
      let template = imageConfig.template
      let imageTimeout = min(timeout, 5)
      await withTaskGroup(of: (Int, String?).self) { group in
        for topic in baseTopics {
          guard let topicId = topic["id"] as? Int,
                let remoteURL = buildTopicImageURL(template: template, topicId: topicId) else {
            continue
          }
          group.addTask {
            let uri = await downloadPosterImage(topicId: topicId, remoteURL: remoteURL, dir: dir, timeout: imageTimeout)
            return (topicId, uri)
          }
        }
        for await (topicId, uri) in group {
          if let uri {
            localImageMap[topicId] = uri
          }
        }
      }
    }

    let enriched = baseTopics.map { topic -> [String: Any] in
      var copy = topic
      if let topicId = topic["id"] as? Int, let uri = localImageMap[topicId] {
        copy["imageUri"] = uri
      }
      return copy
    }
    return orderTopicsForDisplay(enriched)
  }
}

private extension String {
  var nilIfEmpty: String? {
    isEmpty ? nil : self
  }
}

private extension WidgetConfiguration {
  func disableContentMarginsIfAvailable() -> some WidgetConfiguration {
    if #available(iOS 17.0, *) {
      return self.contentMarginsDisabled()
    } else {
      return self
    }
  }
}

struct HotTopicPosterWidgetTimelineProvider: TimelineProvider {
  func placeholder(in context: Context) -> HotTopicPosterWidgetTimelineEntry {
    HotTopicPosterWidgetTimelineEntry(
      date: Date(),
      name: V2PalHotTopicPosterFetcher.widgetName,
      props: WidgetsLayoutRegistry.initialProps(for: V2PalHotTopicPosterFetcher.widgetName),
      entryIndex: nil
    )
  }

  func getSnapshot(
    in context: Context,
    completion: @escaping @Sendable (HotTopicPosterWidgetTimelineEntry) -> Void
  ) {
    let now = Date()
    let storedEntries = V2PalHotTopicPosterFetcher.storedTimelineEntries()
    if let active = V2PalHotTopicPosterFetcher.activeStoredEntry(in: storedEntries, now: now) {
      V2PalHotTopicPosterFetcher.persistImageConfigIfPresent(from: active.props)
      completion(
        HotTopicPosterWidgetTimelineEntry(
          date: now,
          name: V2PalHotTopicPosterFetcher.widgetName,
          props: active.props,
          entryIndex: active.entryIndex
        )
      )
      return
    }

    if let cached = V2PalHotTopicPosterFetcher.loadCachedProps(),
       let cachedTopics = cached["topics"] as? [[String: Any]],
       !cachedTopics.isEmpty {
      let cfg = V2PalHotTopicPosterFetcher.resolveImageConfig(from: cached)
      let startIndex = V2PalHotTopicPosterFetcher.resolvedActiveIndex(from: cached)
      let updatedAt = (cached["updatedAt"] as? String) ?? V2PalHotTopicPosterFetcher.formatTime(now)
      let entries = V2PalHotTopicPosterFetcher.buildRotatingEntries(
        from: cachedTopics,
        startIndex: startIndex,
        now: now,
        updatedAt: updatedAt,
        imageEnabled: cfg.enabled,
        imageTemplate: cfg.template
      )
      V2PalHotTopicPosterFetcher.saveTimelineEntries(entries)
      if let first = entries.first {
        completion(first)
        return
      }
    }

    if context.isPreview {
      completion(placeholder(in: context))
      return
    }

    Task {
      let taskNow = Date()
      if let ordered = await V2PalHotTopicPosterFetcher.fetchHotPosterTopics(storedProps: nil, timeout: 4) {
        let cfg = V2PalHotTopicPosterFetcher.resolveImageConfig(from: nil)
        let entries = V2PalHotTopicPosterFetcher.buildRotatingEntries(
          from: ordered,
          startIndex: 0,
          now: taskNow,
          updatedAt: V2PalHotTopicPosterFetcher.formatTime(taskNow),
          imageEnabled: cfg.enabled,
          imageTemplate: cfg.template
        )
        V2PalHotTopicPosterFetcher.saveTimelineEntries(entries)
        if let firstProps = entries.first?.props {
          V2PalHotTopicPosterFetcher.saveCachedProps(firstProps)
        }
        V2PalHotTopicPosterFetcher.saveLastFetchMs(taskNow.timeIntervalSince1970 * 1000)
        if let first = entries.first {
          completion(first)
          return
        }
      }
      completion(placeholder(in: context))
    }
  }

  func getTimeline(
    in context: Context,
    completion: @escaping @Sendable (Timeline<HotTopicPosterWidgetTimelineEntry>) -> Void
  ) {
    let now = Date()
    let nowMs = now.timeIntervalSince1970 * 1000
    let storedEntries = V2PalHotTopicPosterFetcher.storedTimelineEntries()
    let firstStored = storedEntries.first
    V2PalHotTopicPosterFetcher.persistImageConfigIfPresent(from: firstStored?.props)

    // Instant response when user tapped Prev/Next button on the widget
    if let switched = V2PalHotTopicPosterFetcher.detectUserSwitch(in: storedEntries),
       let orderedTopics = switched.props["topics"] as? [[String: Any]],
       !orderedTopics.isEmpty {
      let cfg = V2PalHotTopicPosterFetcher.resolveImageConfig(from: switched.props)
      let updatedAt = (switched.props["updatedAt"] as? String) ?? V2PalHotTopicPosterFetcher.formatTime(now)
      let entries = V2PalHotTopicPosterFetcher.buildRotatingEntries(
        from: orderedTopics,
        startIndex: switched.activeIndex,
        now: now,
        updatedAt: updatedAt,
        imageEnabled: cfg.enabled,
        imageTemplate: cfg.template
      )
      V2PalHotTopicPosterFetcher.saveTimelineEntries(entries)
      if let firstProps = entries.first?.props {
        V2PalHotTopicPosterFetcher.saveCachedProps(firstProps)
      }
      let storedFetchMs = V2PalHotTopicPosterFetcher.loadLastFetchMs()
      let lastFetchMs = storedFetchMs > 0 ? storedFetchMs : (firstStored?.timestampMs ?? nowMs)
      let elapsed = max(0, (nowMs - lastFetchMs) / 1000.0)
      let remaining = max(V2PalHotTopicPosterFetcher.retryInterval, V2PalHotTopicPosterFetcher.refreshInterval - elapsed)
      let nextRefresh = now.addingTimeInterval(remaining)
      completion(Timeline(entries: entries, policy: .after(nextRefresh)))
      return
    }

    if let firstStored,
       firstStored.timestampMs > 0,
       nowMs - firstStored.timestampMs < V2PalHotTopicPosterFetcher.freshWindowMs {
      let indices = storedEntries.map { V2PalHotTopicPosterFetcher.resolvedActiveIndex(from: $0.props) }
      V2PalHotTopicPosterFetcher.saveLastState(timestampMs: firstStored.timestampMs, indices: indices)
      V2PalHotTopicPosterFetcher.saveLastFetchMs(firstStored.timestampMs)
      let entries = storedEntries.map { item in
        HotTopicPosterWidgetTimelineEntry(
          date: item.date,
          name: V2PalHotTopicPosterFetcher.widgetName,
          props: item.props,
          entryIndex: item.entryIndex
        )
      }
      let nextRefresh = now.addingTimeInterval(V2PalHotTopicPosterFetcher.refreshInterval)
      completion(Timeline(entries: entries, policy: .after(nextRefresh)))
      return
    }

    Task {
      let activeEntry = V2PalHotTopicPosterFetcher.activeStoredEntry(in: storedEntries, now: now)
      let imageConfig = V2PalHotTopicPosterFetcher.resolveImageConfig(from: firstStored?.props)
      if let ordered = await V2PalHotTopicPosterFetcher.fetchHotPosterTopics(
        storedProps: firstStored?.props,
        timeout: 8
      ) {
        let prevTopicId = V2PalHotTopicPosterFetcher.resolvedActiveTopicId(from: activeEntry?.props)
        var preservedIndex = 0
        if let prevTopicId,
           let matchedIndex = ordered.firstIndex(where: { ($0["id"] as? NSNumber)?.intValue == prevTopicId }) {
          preservedIndex = matchedIndex
        } else if let activeEntry {
          preservedIndex = V2PalHotTopicPosterFetcher.resolvedActiveIndex(from: activeEntry.props) % max(1, ordered.count)
        }

        let updatedAt = V2PalHotTopicPosterFetcher.formatTime(now)
        let entries = V2PalHotTopicPosterFetcher.buildRotatingEntries(
          from: ordered,
          startIndex: preservedIndex,
          now: now,
          updatedAt: updatedAt,
          imageEnabled: imageConfig.enabled,
          imageTemplate: imageConfig.template
        )
        V2PalHotTopicPosterFetcher.saveTimelineEntries(entries)
        if let firstProps = entries.first?.props {
          V2PalHotTopicPosterFetcher.saveCachedProps(firstProps)
        }
        V2PalHotTopicPosterFetcher.saveLastFetchMs(nowMs)
        let nextRefresh = now.addingTimeInterval(V2PalHotTopicPosterFetcher.refreshInterval)
        completion(Timeline(entries: entries, policy: .after(nextRefresh)))
        return
      }

      if !storedEntries.isEmpty, let firstStored {
        let indices = storedEntries.map { V2PalHotTopicPosterFetcher.resolvedActiveIndex(from: $0.props) }
        V2PalHotTopicPosterFetcher.saveLastState(timestampMs: firstStored.timestampMs, indices: indices)
        let entries = storedEntries.map { item in
          HotTopicPosterWidgetTimelineEntry(
            date: item.date,
            name: V2PalHotTopicPosterFetcher.widgetName,
            props: item.props,
            entryIndex: item.entryIndex
          )
        }
        let retryAt = now.addingTimeInterval(V2PalHotTopicPosterFetcher.retryInterval)
        completion(Timeline(entries: entries, policy: .after(retryAt)))
        return
      }

      if let cached = V2PalHotTopicPosterFetcher.loadCachedProps(),
         let cachedTopics = cached["topics"] as? [[String: Any]],
         !cachedTopics.isEmpty {
        let startIndex = V2PalHotTopicPosterFetcher.resolvedActiveIndex(from: cached)
        let updatedAt = (cached["updatedAt"] as? String) ?? V2PalHotTopicPosterFetcher.formatTime(now)
        let entries = V2PalHotTopicPosterFetcher.buildRotatingEntries(
          from: cachedTopics,
          startIndex: startIndex,
          now: now,
          updatedAt: updatedAt,
          imageEnabled: imageConfig.enabled,
          imageTemplate: imageConfig.template
        )
        V2PalHotTopicPosterFetcher.saveTimelineEntries(entries)
        let retryAt = now.addingTimeInterval(V2PalHotTopicPosterFetcher.retryInterval)
        completion(Timeline(entries: entries, policy: .after(retryAt)))
        return
      }

      let fallbackProps = WidgetsLayoutRegistry.initialProps(for: V2PalHotTopicPosterFetcher.widgetName)
      let entry = HotTopicPosterWidgetTimelineEntry(
        date: now,
        name: V2PalHotTopicPosterFetcher.widgetName,
        props: fallbackProps,
        entryIndex: nil
      )
      let retryAt = now.addingTimeInterval(V2PalHotTopicPosterFetcher.retryInterval)
      completion(Timeline(entries: [entry], policy: .after(retryAt)))
    }
  }
}

struct HotTopicPosterWidgetEntryView: View {
  @Environment(\\.self) var environment
  var entry: HotTopicPosterWidgetTimelineProvider.Entry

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

struct HotTopicPosterWidget: Widget {
  let name: String = "HotTopicPosterWidget"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: name, provider: HotTopicPosterWidgetTimelineProvider()) { entry in
      HotTopicPosterWidgetEntryView(entry: entry)
    }
    .configurationDisplayName(${displayNameExpr})
    .description(${descriptionExpr})
    .supportedFamilies(${familiesExpr})${hasMarginsDisabled ? '\n    .disableContentMarginsIfAvailable()' : ''}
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
        } else if (file === 'HotTopicPosterWidget.swift') {
          patched = patchHotTopicPosterWidgetSwift(original);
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
withWidgetLiveFetch.patchHotTopicPosterWidgetSwift = patchHotTopicPosterWidgetSwift;

module.exports = withWidgetLiveFetch;
