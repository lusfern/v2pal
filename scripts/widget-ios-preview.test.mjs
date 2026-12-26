// Run with node --test scripts/widget-ios-preview.test.mjs (Node 24).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const withWidgetLiveFetch = require('../plugins/withWidgetLiveFetch.js');

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

const EXPECTED_IOS_WIDGETS = [
  { name: 'HotTopicsWidget', layoutFile: './src/widgets/HotTopicsWidget.ios.tsx' },
  { name: 'HotTopicPosterWidget', layoutFile: './src/widgets/HotTopicPosterWidget.ios.tsx' },
  { name: 'DailyCheckinWidget', layoutFile: './src/widgets/DailyCheckinWidget.ios.tsx' },
  { name: 'NodeTopicsWidget', layoutFile: './src/widgets/NodeTopicsWidget.ios.tsx' },
];

test('app.json configures ios.initialLayout for every iOS widget so ExpoWidgetsLayoutRegistry embeds layouts at build time', () => {
  const appJson = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'app.json'), 'utf8'));
  const widgetsPlugin = appJson.expo.plugins.find(
    (entry) => Array.isArray(entry) && entry[0] === 'expo-widgets',
  );
  assert.ok(widgetsPlugin, 'Expected expo-widgets plugin in app.json');

  const widgets = widgetsPlugin[1]?.widgets ?? [];
  assert.equal(widgets.length, EXPECTED_IOS_WIDGETS.length);

  for (const expected of EXPECTED_IOS_WIDGETS) {
    const cfg = widgets.find((item) => item.name === expected.name);
    assert.ok(cfg, `Missing widget config for ${expected.name}`);
    assert.equal(
      cfg.ios?.initialLayout,
      expected.layoutFile,
      `Expected ${expected.name} to declare ios.initialLayout=${expected.layoutFile}`,
    );
    assert.equal(
      path.isAbsolute(cfg.ios.initialLayout),
      false,
      `ios.initialLayout for ${expected.name} must be relative to project root`,
    );
    const fullPath = path.resolve(REPO_ROOT, cfg.ios.initialLayout);
    assert.equal(fs.existsSync(fullPath), true, `Missing initialLayout file: ${fullPath}`);
    const source = fs.readFileSync(fullPath, 'utf8');
    assert.match(source, /\bcreateWidget\b/, `${expected.layoutFile} must call createWidget`);
  }
});

test('src/app/_layout.tsx eagerly side-effect imports all widget modules under Metro inlineRequires', () => {
  const layoutSource = fs.readFileSync(path.join(REPO_ROOT, 'src/app/_layout.tsx'), 'utf8');
  for (const expected of EXPECTED_IOS_WIDGETS) {
    const sideEffectImport = new RegExp(`^import\\s+['"]@/widgets/${expected.name}['"];`, 'm');
    assert.match(
      layoutSource,
      sideEffectImport,
      `Expected src/app/_layout.tsx to eagerly import @/widgets/${expected.name} so createWidget runs before any widget is installed`,
    );
  }
});

test('withWidgetLiveFetch patches HotTopicsWidget with gallery preview props while keeping non-preview initialProps fallback', () => {
  const stubSource = `
    .configurationDisplayName("今日热帖")
    .description("查看今日热帖")
    .supportedFamilies([.systemMedium, .systemLarge])
    .contentMarginsDisabled()
  `;
  const swift = withWidgetLiveFetch.patchHotTopicsWidgetSwift(stubSource);

  assert.match(swift, /static func previewProps\(\) -> \[String: Any\]/);
  assert.match(swift, /func placeholder\(in context: Context\)[\s\S]*?previewEntry\(\)/);
  assert.match(
    swift,
    /if context\.isPreview \{\s*completion\(previewEntry\(date: now\)\)\s*return\s*\}/,
  );
  // Non-preview live fetch failure must fall back to initialEntry (empty state), never placeholder/preview sample data
  assert.match(swift, /completion\(initialEntry\(date: now\)\)/);
  assert.doesNotMatch(swift, /completion\(placeholder\(in: context\)\)/);
});

test('withWidgetLiveFetch patches HotTopicPosterWidget with gallery preview image, non-poisoning snapshot cache, and bounded image downloads', () => {
  const previewAssetPath = path.join(
    REPO_ROOT,
    'assets/widget-previews/ios/hot_topic_poster_preview.jpg',
  );
  assert.equal(fs.existsSync(previewAssetPath), true, 'Expected bundled iOS poster preview asset');
  assert.ok(fs.statSync(previewAssetPath).size > 1024, 'Expected non-empty poster preview JPEG');

  const stubSource = `
    .configurationDisplayName("热议画报")
    .description("热议画报描述")
    .supportedFamilies([.systemSmall, .systemMedium])
    .contentMarginsDisabled()
  `;
  const swift = withWidgetLiveFetch.patchHotTopicPosterWidgetSwift(stubSource);

  assert.match(swift, /private func previewEntry\(date: Date = Date\(\)\)/);
  assert.match(swift, /bundledPreviewImageURI\(\)/);
  assert.match(swift, /forResource: "hot_topic_poster_preview", withExtension: "jpg"/);
  assert.match(swift, /func placeholder\(in context: Context\)[\s\S]*?previewEntry\(\)/);
  assert.match(
    swift,
    /if context\.isPreview \{\s*completion\(previewEntry\(date: now\)\)\s*return\s*\}/,
  );
  assert.match(swift, /completion\(initialEntry\(date: taskNow\)\)/);
  assert.doesNotMatch(swift, /completion\(placeholder\(in: context\)\)/);
  assert.match(swift, /static func hasAnyImage\(_ props: \[String: Any\]\?\) -> Bool/);
  assert.match(swift, /if !expectsImages \|\| hasImages \{/);
  assert.match(swift, /\(!storedExpectsImages \|\| V2PalHotTopicPosterFetcher\.hasAnyImage\(firstStored\.props\)\)/);
  assert.match(swift, /let maxConcurrent = 2/);
  assert.match(swift, /sharedHotTopicsFallbackWindowMs/);
});

test('V2PalWidgetStatusModule exposes cacheSharedHotTopics for App Group hot-topic handoff to iOS widgets', () => {
  const swift = fs.readFileSync(
    path.join(REPO_ROOT, 'modules/v2pal-widget-status/ios/V2PalWidgetStatusModule.swift'),
    'utf8',
  );
  assert.match(swift, /Function\("cacheSharedHotTopics"\)/);
  assert.match(swift, /__v2pal_shared_hot_topics_v1/);
});

test('withWidgetLiveFetch patches DailyCheckinWidget with gallery preview props, active rollover entry lookup, and safe Home Screen fallback', () => {
  const stubSource = `import WidgetKit
import SwiftUI
internal import ExpoWidgets

struct DailyCheckinWidget: Widget {
  let name: String = "DailyCheckinWidget"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: name, provider: WidgetsTimelineProvider(name: name)) { entry in
      WidgetsEntryView(entry: entry)
    }
    .configurationDisplayName("每日签到")
    .description("查看今日签到状态，未签到时点击直达首页并立即签到")
    .supportedFamilies([.systemSmall])
  }
}`;
  const swift = withWidgetLiveFetch.patchDailyCheckinWidgetSwift(stubSource);

  assert.match(swift, /struct DailyCheckinWidgetTimelineProvider: TimelineProvider/);
  assert.match(swift, /"status": "checked_in"/);
  assert.match(swift, /if let active = V2PalDailyCheckinStore\.activeEntry\(in: entries, now: now\)/);
  assert.match(
    swift,
    /if context\.isPreview \{\s*completion\(previewEntry\(date: now\)\)\s*return\s*\}/,
  );
  assert.match(swift, /completion\(initialEntry\(date: now\)\)/);
  assert.match(swift, /completion\(Timeline\(entries: resolvedEntries, policy: \.atEnd\)\)/);
  assert.match(swift, /\.configurationDisplayName\("每日签到"\)/);
  assert.match(swift, /\.supportedFamilies\(\[\.systemSmall\]\)/);
});

test('withWidgetLiveFetch patches NodeTopicsWidget placeholder and context.isPreview snapshot with sample preview bucket', () => {
  const unpatchedNodeSwift = `import WidgetKit
import SwiftUI
import AppIntents
internal import ExpoWidgets

struct NodeTopicsWidgetConfigurationAppIntent: WidgetConfigurationIntent {
  static var title: LocalizedStringResource = "节点主题 Configuration"

  @Parameter(title: "节点", optionsProvider: NodeTopicsWidgetNodeOptionsProvider())
  var node: String?

  func perform() async throws -> some IntentResult {
    return .result()
  }
}

struct NodeTopicsWidgetTimelineEntry: TimelineEntry {
  let date: Date
  public let name: String
  public let props: [String: Any]?
  public let entryIndex: Int?
  let configuration: NodeTopicsWidgetConfigurationAppIntent
}

struct NodeTopicsWidgetTimelineProvider: AppIntentTimelineProvider {
  func placeholder(in context: Context) -> NodeTopicsWidgetTimelineEntry {
    NodeTopicsWidgetTimelineEntry(date: Date(), name: "NodeTopicsWidget", props: WidgetsLayoutRegistry.initialProps(for: "NodeTopicsWidget"), entryIndex: nil, configuration: NodeTopicsWidgetConfigurationAppIntent())
  }

  func snapshot(for configuration: NodeTopicsWidgetConfigurationAppIntent, in context: Context) async -> NodeTopicsWidgetTimelineEntry {
    let entries = parseTimeline(configuration: configuration)
    return entries.first ?? NodeTopicsWidgetTimelineEntry(date: Date(), name: "NodeTopicsWidget", props: WidgetsLayoutRegistry.initialProps(for: "NodeTopicsWidget"), entryIndex: nil, configuration: configuration)
  }

  func timeline(for configuration: NodeTopicsWidgetConfigurationAppIntent, in context: Context) async -> Timeline<NodeTopicsWidgetTimelineEntry> {
    let entries = self.parseTimeline(configuration: configuration)
    let timeline = Timeline<NodeTopicsWidgetTimelineEntry>(entries: entries, policy: .atEnd)
    return timeline
  }
}`;
  const swift = withWidgetLiveFetch.patchNodeTopicsWidgetSwift(unpatchedNodeSwift);

  assert.match(swift, /static func previewProps\(for nodeName: String, baseProps: \[String: Any\]\?\) -> \[String: Any\]/);
  assert.match(swift, /func placeholder\(in context: Context\)[\s\S]*?V2PalNodeTopicsFetcher\.previewProps/);
  assert.match(
    swift,
    /if context\.isPreview \{\s*let previewProps = V2PalNodeTopicsFetcher\.previewProps\(for: nodeName, baseProps: baseEntry\.props\)/,
  );
  // Non-preview snapshot continues to live fetch and falls back to baseEntry (initialProps), not previewProps
  assert.match(swift, /if let liveBucket = await V2PalNodeTopicsFetcher\.fetchBucket/);
  assert.match(swift, /return baseEntry/);
});
