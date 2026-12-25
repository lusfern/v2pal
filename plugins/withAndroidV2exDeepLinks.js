const { withAndroidManifest, withMainActivity } = require('expo/config-plugins');

const V2EX_SCHEMES = ['https', 'http'];
const V2EX_HOSTS = [
  'www.v2ex.com',
  'v2ex.com',
  'global.v2ex.com',
  'edge.v2ex.com',
];
const V2EX_EXACT_PATHS = ['', '/'];
const V2EX_PATH_PREFIXES = ['/recent', '/t/', '/go/', '/member/', '/u/', '/world'];

const SHARE_INTENT_METHODS = `
  private fun normalizeV2exShareIntent(source: android.content.Intent?): android.content.Intent? {
    if (source == null || source.action != android.content.Intent.ACTION_SEND) return source
    val sharedText = source.getStringExtra(android.content.Intent.EXTRA_TEXT)
      ?: source.clipData?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(this)?.toString()
      ?: return source
    val match = Regex("https?://(?:[a-zA-Z0-9-]+\\\\.)*v2ex\\\\.(?:com|co)[^\\\\s\\"'<>]*", RegexOption.IGNORE_CASE)
      .find(sharedText) ?: return source
    val rawUrl = match.value.trimEnd('.', ',', ';', '!', '?', ')', ']', '}', '。', '，', '！', '？', '）', '】')
    return android.content.Intent(
      android.content.Intent.ACTION_VIEW,
      android.net.Uri.parse("v2pal://open?url=" + android.net.Uri.encode(rawUrl)),
    ).apply {
      addCategory(android.content.Intent.CATEGORY_BROWSABLE)
    }
  }

  override fun onNewIntent(intent: android.content.Intent) {
    val normalized = normalizeV2exShareIntent(intent) ?: intent
    setIntent(normalized)
    super.onNewIntent(normalized)
  }
`.trim();

function buildV2exIntentFilter() {
  const data = [
    ...V2EX_SCHEMES.map((scheme) => ({ $: { 'android:scheme': scheme } })),
    ...V2EX_HOSTS.map((host) => ({ $: { 'android:host': host } })),
    ...V2EX_EXACT_PATHS.map((exactPath) => ({ $: { 'android:path': exactPath } })),
    ...V2EX_PATH_PREFIXES.map((pathPrefix) => ({ $: { 'android:pathPrefix': pathPrefix } })),
  ];

  return {
    action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
    category: [
      { $: { 'android:name': 'android.intent.category.DEFAULT' } },
      { $: { 'android:name': 'android.intent.category.BROWSABLE' } },
    ],
    data,
  };
}

function buildTextShareIntentFilter() {
  return {
    action: [{ $: { 'android:name': 'android.intent.action.SEND' } }],
    category: [{ $: { 'android:name': 'android.intent.category.DEFAULT' } }],
    data: [{ $: { 'android:mimeType': 'text/plain' } }],
  };
}

function isMainActivity(activity) {
  const name = activity?.$?.['android:name'];
  return name === '.MainActivity' || (typeof name === 'string' && name.endsWith('.MainActivity'));
}

function hasV2exIntentFilter(filters) {
  return filters.some(
    (filter) =>
      Array.isArray(filter?.action) &&
      filter.action.some((a) => a?.$?.['android:name'] === 'android.intent.action.VIEW') &&
      Array.isArray(filter?.data) &&
      filter.data.some((d) => d?.$?.['android:host'] === 'www.v2ex.com'),
  );
}

function hasTextShareIntentFilter(filters) {
  return filters.some(
    (filter) =>
      Array.isArray(filter?.action) &&
      filter.action.some((a) => a?.$?.['android:name'] === 'android.intent.action.SEND') &&
      Array.isArray(filter?.data) &&
      filter.data.some((d) => d?.$?.['android:mimeType'] === 'text/plain'),
  );
}

function applyAndroidV2exDeepLinks(androidManifest) {
  const applications = Array.isArray(androidManifest?.manifest?.application)
    ? androidManifest.manifest.application
    : [];
  const mainApp = applications[0];
  if (!mainApp || !Array.isArray(mainApp.activity)) {
    return androidManifest;
  }

  const targetActivity = mainApp.activity.find(isMainActivity) || mainApp.activity[0];
  if (!targetActivity) {
    return androidManifest;
  }

  if (!Array.isArray(targetActivity['intent-filter'])) {
    targetActivity['intent-filter'] = [];
  }

  if (!hasV2exIntentFilter(targetActivity['intent-filter'])) {
    targetActivity['intent-filter'].push(buildV2exIntentFilter());
  }

  if (!hasTextShareIntentFilter(targetActivity['intent-filter'])) {
    targetActivity['intent-filter'].push(buildTextShareIntentFilter());
  }

  return androidManifest;
}

function applyAndroidShareIntentMainActivity(contents) {
  if (typeof contents !== 'string' || contents.includes('private fun normalizeV2exShareIntent(')) {
    return contents;
  }
  const onCreate = /override fun onCreate\([^)]*\)\s*\{/;
  if (!onCreate.test(contents) || /override fun onNewIntent\(/.test(contents)) {
    throw new Error(
      'Unexpected MainActivity template. Check Android V2EX share intent handling.',
    );
  }
  return contents.replace(
    onCreate,
    `${SHARE_INTENT_METHODS}\n\n  $&\n    normalizeV2exShareIntent(intent)?.let { setIntent(it) }`,
  );
}

/**
 * Register non-autoVerify HTTP(S) intent filters and text/plain ACTION_SEND share receiver on
 * MainActivity so Android users can open V2EX links directly or via system Share sheet (e.g.
 * from Chrome). Does not affect iOS.
 */
function withAndroidV2exDeepLinks(config) {
  config = withAndroidManifest(config, (mod) => {
    applyAndroidV2exDeepLinks(mod.modResults);
    return mod;
  });

  config = withMainActivity(config, (mod) => {
    if (mod.modResults.language !== 'kt') {
      throw new Error('Expected Kotlin MainActivity for Android V2EX share intent handling.');
    }
    mod.modResults.contents = applyAndroidShareIntentMainActivity(mod.modResults.contents);
    return mod;
  });

  return config;
}

withAndroidV2exDeepLinks.applyAndroidV2exDeepLinks = applyAndroidV2exDeepLinks;
withAndroidV2exDeepLinks.applyAndroidShareIntentMainActivity = applyAndroidShareIntentMainActivity;
withAndroidV2exDeepLinks.V2EX_HOSTS = V2EX_HOSTS;
withAndroidV2exDeepLinks.V2EX_EXACT_PATHS = V2EX_EXACT_PATHS;
withAndroidV2exDeepLinks.V2EX_PATH_PREFIXES = V2EX_PATH_PREFIXES;

module.exports = withAndroidV2exDeepLinks;
