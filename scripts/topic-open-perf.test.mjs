import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

function readRepoFile(relativePath) {
  return readFileSync(path.join(REPO_ROOT, relativePath), 'utf8');
}

test('useForegroundFeedCheck tracks screen focus via navigation listeners without useIsFocused re-renders', () => {
  const source = readRepoFile('src/hooks/useForegroundFeedCheck.ts');

  assert.doesNotMatch(
    source,
    /\buseIsFocused\b/,
    'useForegroundFeedCheck must not subscribe to useIsFocused(), which re-renders all mounted home tabs on navigation',
  );
  assert.match(
    source,
    /navigation\.addListener\('focus'/,
    'useForegroundFeedCheck should subscribe to navigation focus events',
  );
  assert.match(
    source,
    /navigation\.addListener\('blur'/,
    'useForegroundFeedCheck should subscribe to navigation blur events',
  );
});

test('RootNavigator isolates pathname/navigation state subscriptions and pre-hydrates topic reply sort store', () => {
  const source = readRepoFile('src/app/_layout.tsx');

  const rootNavMatch = source.match(/function RootNavigator\(\)\s*\{[\s\S]*?return \(/);
  assert.ok(rootNavMatch, 'RootNavigator function should exist in src/app/_layout.tsx');
  assert.doesNotMatch(
    rootNavMatch[0],
    /\busePathname\b|\buseRootNavigationState\b/,
    'RootNavigator must not directly call usePathname() or useRootNavigationState()',
  );
  assert.match(
    source,
    /const AppBackgroundEffects = React\.memo\(/,
    'AppBackgroundEffects should be memoized to avoid re-running global hooks on route transitions',
  );
  assert.match(
    source,
    /void hydrateTopicReplySortStore\(\);/,
    'AppBackgroundEffects should pre-hydrate topic reply sort preferences on startup',
  );
});

test('TopicDetailContent avoids focus subscriptions, first-mount scroll reset, and first-frame SwiftUI bursts', () => {
  const detailSource = readRepoFile('src/components/TopicDetailContent.tsx');
  const headerHookSource = readRepoFile('src/components/topicDetail/useTopicScrollHeader.ts');
  const replyMenuIosSource = readRepoFile('src/components/topicDetail/ReplyMoreMenu.ios.tsx');

  assert.doesNotMatch(
    detailSource,
    /\buseIsFocused\b/,
    'TopicDetailContent should not subscribe to useIsFocused() just for dev mock checks',
  );
  assert.match(
    detailSource,
    /if \(lastResetTopicIdRef\.current === topicId\) return;/,
    'TopicDetailContent should skip scrollToOffset(0) reset on initial mount',
  );
  assert.match(
    detailSource,
    /style:\s*rawPageThreadStyle \?\? null/,
    'TopicDetailContent should seed threadStyleTracker with rawPageThreadStyle to avoid a synchronous double render on cached topics',
  );
  assert.match(
    detailSource,
    /\{useFrostedIosHeader && headerBackdropMounted \? \(/,
    'TopicDetailContent should defer mounting TopicHeaderBackdrop until scroll actually shows it',
  );
  assert.match(
    headerHookSource,
    /const \[headerBackdropMounted, setHeaderBackdropMounted\] = useState\(false\);/,
    'useTopicScrollHeader should keep headerBackdropMounted false on initial mount',
  );
  assert.match(
    detailSource,
    /<ReplyMenuReadyContext\.Provider value=\{replyMenuReady\}>/,
    'TopicDetailContent should provide ReplyMenuReadyContext to defer iOS SwiftUI reply menus past push transition',
  );
  assert.match(
    replyMenuIosSource,
    /const isMenuReady = useContext\(ReplyMenuReadyContext\);[\s\S]*?if \(!isMenuReady\)/,
    'ReplyMoreMenu.ios should render a lightweight placeholder until ReplyMenuReadyContext is ready',
  );
  assert.match(
    detailSource,
    /useCurrentMember\(\{\s*enabled:\s*!webSession\?\.username\s*\}\)/,
    'TopicDetailContent should skip useCurrentMember() when webSession.username is already available',
  );
});
