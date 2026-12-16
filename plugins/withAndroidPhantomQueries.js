const { withAndroidManifest } = require('expo/config-plugins');

/**
 * Declare `phantom://` inside AndroidManifest `<queries>` so `Linking.canOpenURL('phantom://')`
 * works on Android 11+ (API 30+) without affecting iOS.
 */
module.exports = function withAndroidPhantomQueries(config) {
  return withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults.manifest;
    if (!Array.isArray(manifest.queries)) {
      manifest.queries = [];
    }

    const alreadyDeclared = manifest.queries.some(
      (query) =>
        Array.isArray(query?.intent) &&
        query.intent.some(
          (intent) =>
            Array.isArray(intent?.action) &&
            intent.action.some((a) => a?.$?.['android:name'] === 'android.intent.action.VIEW') &&
            Array.isArray(intent?.data) &&
            intent.data.some((d) => d?.$?.['android:scheme'] === 'phantom'),
        ),
    );

    if (alreadyDeclared) {
      return mod;
    }

    if (!manifest.queries[0] || typeof manifest.queries[0] !== 'object') {
      manifest.queries[0] = { intent: [] };
    } else if (!Array.isArray(manifest.queries[0].intent)) {
      manifest.queries[0].intent = [];
    }

    manifest.queries[0].intent.push({
      action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
      category: [{ $: { 'android:name': 'android.intent.category.BROWSABLE' } }],
      data: [{ $: { 'android:scheme': 'phantom' } }],
    });

    return mod;
  });
};
