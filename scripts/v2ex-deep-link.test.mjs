// Run with node --test scripts/v2ex-deep-link.test.mjs (Node 24).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const projectRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

const hooks = registerHooks({
  resolve(name, context, next) {
    if (name.startsWith('@/')) {
      return {
        shortCircuit: true,
        url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href,
      };
    }
    return next(name, context);
  },
});

const { parseV2exInternalLink } = await import('../src/components/rich-content/v2exLink.ts');
const { isV2exDeepLinkCandidate, resolveV2exDeepLink } = await import(
  '../src/utils/v2exDeepLink.ts'
);
hooks.deregister();

const withAndroidV2exDeepLinks = require('../plugins/withAndroidV2exDeepLinks.js');
const withSafariExtension = require('../plugins/withSafariExtension.js');

function loadNativeIntentWithStubs({ phantomStub, worldStub }) {
  const { outputText } = ts.transpileModule(
    fs.readFileSync(path.join(projectRoot, 'src/app/+native-intent.ts'), 'utf8'),
    {
      fileName: '+native-intent.ts',
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    },
  );
  const exportsObj = {};
  const loadedModules = [];
  new Function('require', 'exports', outputText)((id) => {
    loadedModules.push(id);
    if (id === '@/services/solana/phantom') return phantomStub;
    if (id === '@/utils/v2exDeepLink') return { resolveV2exDeepLink };
    if (id === '@/services/world/state') return worldStub;
    throw new Error(`Unexpected require: ${id}`);
  }, exportsObj);
  return { redirectSystemPath: exportsObj.redirectSystemPath, loadedModules };
}

test('parseV2exInternalLink preserves #r_<id> and ?p=<page> while ignoring #reply<count>', () => {
  assert.deepEqual(parseV2exInternalLink('https://www.v2ex.com/t/123456#reply42'), {
    type: 'topic',
    topicId: '123456',
  });

  assert.deepEqual(parseV2exInternalLink('https://www.v2ex.com/t/123456?p=3#r_987654'), {
    type: 'topic',
    topicId: '123456',
    replyId: 987654,
    page: 3,
  });
});

test('resolveV2exDeepLink resolves direct V2EX HTTP(S) URLs and v2pal://open wrappers', () => {
  assert.deepEqual(resolveV2exDeepLink('https://www.v2ex.com/t/1024?p=2#r_15'), {
    kind: 'route',
    route: '/topic/1024?replyId=15&page=2',
  });

  assert.deepEqual(resolveV2exDeepLink('http://v2ex.com/go/programmer'), {
    kind: 'route',
    route: '/node/programmer',
  });

  assert.deepEqual(resolveV2exDeepLink('https://global.v2ex.com/member/livid'), {
    kind: 'route',
    route: '/member/livid',
  });

  assert.deepEqual(resolveV2exDeepLink('https://www.v2ex.com/u/alice'), {
    kind: 'route',
    route: '/member/alice',
  });

  assert.deepEqual(resolveV2exDeepLink('https://edge.v2ex.com/world/'), {
    kind: 'world',
  });

  const wrappedTopic = `v2pal://open?url=${encodeURIComponent('https://www.v2ex.com/t/88888#r_777')}`;
  assert.deepEqual(resolveV2exDeepLink(wrappedTopic), {
    kind: 'route',
    route: '/topic/88888?replyId=777',
  });

  const strippedWrapper = `/open?url=${encodeURIComponent('https://www.v2ex.com/go/apple')}`;
  assert.deepEqual(resolveV2exDeepLink(strippedWrapper), {
    kind: 'route',
    route: '/node/apple',
  });

  // Unmatched V2EX pages fall back to home
  assert.deepEqual(resolveV2exDeepLink('https://www.v2ex.com/?tab=hot'), {
    kind: 'route',
    route: '/',
  });

  // Security: non-V2EX wrapper target falls back to home; raw non-V2EX URL returns null
  assert.deepEqual(
    resolveV2exDeepLink(`v2pal://open?url=${encodeURIComponent('https://evil.example.com/t/1')}`),
    { kind: 'route', route: '/' },
  );
  assert.equal(resolveV2exDeepLink('https://evil.example.com/t/1'), null);

  // Unrelated internal paths are ignored
  assert.equal(isV2exDeepLinkCandidate('/topic/123'), false);
  assert.equal(isV2exDeepLinkCandidate('v2pal://?checkin=1'), false);
  assert.equal(resolveV2exDeepLink('/topic/123'), null);
});

test('redirectSystemPath routes V2EX URLs and World modal without loading modules for normal paths', () => {
  let worldOpened = 0;
  const { redirectSystemPath, loadedModules } = loadNativeIntentWithStubs({
    phantomStub: {
      isPhantomCallbackUrl: () => false,
      handlePhantomCallbackUrl: () => false,
    },
    worldStub: {
      openWorld: () => {
        worldOpened += 1;
      },
    },
  });

  // Normal path must not require any module
  assert.equal(redirectSystemPath({ path: '/node/ios', initial: false }), '/node/ios');
  assert.equal(loadedModules.length, 0);

  // Direct V2EX topic URL (Android intent filter)
  assert.equal(
    redirectSystemPath({ path: 'https://www.v2ex.com/t/4242#r_9', initial: false }),
    '/topic/4242?replyId=9',
  );

  // Wrapped Safari extension URL
  assert.equal(
    redirectSystemPath({
      path: `v2pal://open?url=${encodeURIComponent('https://www.v2ex.com/member/livid')}`,
      initial: true,
    }),
    '/member/livid',
  );

  // World deep link opens World modal and returns '/' on cold start or null on warm start
  assert.equal(
    redirectSystemPath({ path: 'https://edge.v2ex.com/world/', initial: true }),
    '/',
  );
  assert.equal(
    redirectSystemPath({ path: 'https://edge.v2ex.com/world/', initial: false }),
    null,
  );
  assert.equal(worldOpened, 2);
});

test('withAndroidV2exDeepLinks adds idempotent HTTP(S) VIEW + text/plain SEND filters and MainActivity share handler', () => {
  const manifest = {
    manifest: {
      application: [
        {
          activity: [
            {
              $: { 'android:name': '.MainActivity' },
              'intent-filter': [
                {
                  action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
                },
              ],
            },
          ],
        },
      ],
    },
  };

  withAndroidV2exDeepLinks.applyAndroidV2exDeepLinks(manifest);
  withAndroidV2exDeepLinks.applyAndroidV2exDeepLinks(manifest);

  const filters = manifest.manifest.application[0].activity[0]['intent-filter'];
  assert.equal(filters.length, 3);

  const v2exFilter = filters[1];
  assert.equal(v2exFilter.$?.['android:autoVerify'], undefined);
  assert.deepEqual(
    v2exFilter.action.map((a) => a.$['android:name']),
    ['android.intent.action.VIEW'],
  );
  assert.deepEqual(
    v2exFilter.category.map((c) => c.$['android:name']),
    ['android.intent.category.DEFAULT', 'android.intent.category.BROWSABLE'],
  );

  const hosts = v2exFilter.data.map((d) => d.$['android:host']).filter(Boolean);
  const exactPaths = v2exFilter.data
    .map((d) => d.$['android:path'])
    .filter((v) => typeof v === 'string');
  const prefixes = v2exFilter.data.map((d) => d.$['android:pathPrefix']).filter(Boolean);
  assert.deepEqual(hosts, withAndroidV2exDeepLinks.V2EX_HOSTS);
  assert.deepEqual(exactPaths, withAndroidV2exDeepLinks.V2EX_EXACT_PATHS);
  assert.deepEqual(prefixes, withAndroidV2exDeepLinks.V2EX_PATH_PREFIXES);

  const shareFilter = filters[2];
  assert.deepEqual(
    shareFilter.action.map((a) => a.$['android:name']),
    ['android.intent.action.SEND'],
  );
  assert.deepEqual(
    shareFilter.category.map((c) => c.$['android:name']),
    ['android.intent.category.DEFAULT'],
  );
  assert.deepEqual(
    shareFilter.data.map((d) => d.$['android:mimeType']),
    ['text/plain'],
  );

  const sampleMainActivity = `class MainActivity : ReactActivity() {\n  override fun onCreate(savedInstanceState: Bundle?) {\n    super.onCreate(null)\n  }\n}`;
  const once = withAndroidV2exDeepLinks.applyAndroidShareIntentMainActivity(sampleMainActivity);
  const twice = withAndroidV2exDeepLinks.applyAndroidShareIntentMainActivity(once);
  assert.equal(once, twice);
  assert.ok(once.includes('private fun normalizeV2exShareIntent('));
  assert.ok(once.includes('override fun onNewIntent(intent: android.content.Intent)'));
  assert.ok(once.includes('normalizeV2exShareIntent(intent)?.let { setIntent(it) }'));
});

test('Safari Web Extension files, manifest, and app.json registration are valid', () => {
  assert.equal(
    withSafariExtension.getSafariExtensionBundleIdentifier('com.lusitong.v2pal'),
    'com.lusitong.v2pal.SafariExtension',
  );

  const extDir = path.join(projectRoot, 'plugins', 'safari-extension');
  assert.equal(fs.existsSync(path.join(extDir, 'SafariWebExtensionHandler.swift')), true);
  assert.equal(fs.existsSync(path.join(extDir, 'Info.plist')), true);
  assert.equal(fs.existsSync(path.join(extDir, 'PrivacyInfo.xcprivacy')), true);
  assert.equal(fs.existsSync(path.join(extDir, 'Resources', 'content.js')), true);
  assert.equal(fs.existsSync(path.join(extDir, 'Resources', 'popup.html')), true);
  assert.equal(fs.existsSync(path.join(extDir, 'Resources', 'popup.js')), true);

  const manifest = JSON.parse(
    fs.readFileSync(path.join(extDir, 'Resources', 'manifest.json'), 'utf8'),
  );
  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.permissions.includes('storage'));
  assert.ok(manifest.host_permissions.includes('*://www.v2ex.com/*'));
  assert.equal(manifest.content_scripts[0].run_at, 'document_end');
  assert.ok(manifest.content_scripts[0].matches.includes('*://v2ex.com/*'));
  assert.ok(manifest.content_scripts[0].matches.includes('*://www.v2ex.com/*'));
  assert.ok(manifest.content_scripts[0].matches.includes('*://global.v2ex.com/*'));
  assert.ok(manifest.content_scripts[0].matches.includes('*://edge.v2ex.com/*'));

  const appJson = JSON.parse(fs.readFileSync(path.join(projectRoot, 'app.json'), 'utf8'));
  assert.ok(appJson.expo.plugins.includes('./plugins/withAndroidV2exDeepLinks'));
  assert.ok(appJson.expo.plugins.includes('./plugins/withSafariExtension'));

  const iosExtensions = appJson.expo.extra.eas.build.experimental.ios.appExtensions;
  assert.ok(
    iosExtensions.some(
      (ext) =>
        ext.targetName === 'V2PalSafariExtension' &&
        ext.bundleIdentifier === 'com.lusitong.v2pal.SafariExtension',
    ),
  );

  // Regression: every Safari extension resource path must be prefixed with V2PalSafariExtension/
  // so generic filenames (Info.plist / PrivacyInfo.xcprivacy) never collide with ExpoWidgetsTarget.
  for (const res of withSafariExtension.EXTENSION_RESOURCE_FILES) {
    assert.ok(
      res.relativePath.startsWith(`${withSafariExtension.EXTENSION_TARGET_NAME}/`),
      `Expected prefixed path, got: ${res.relativePath}`,
    );
  }
});
