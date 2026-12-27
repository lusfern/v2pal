import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { computeAndroidComposerPaddingBottom } from '../src/components/topicDetail/topicBottomBarKeyboardUtils.ts';

test('computeAndroidComposerPaddingBottom keeps idle bottom bar at bottomSafeInset even if keyboard metrics are non-zero', () => {
  assert.equal(
    computeAndroidComposerPaddingBottom({
      composerOpen: false,
      keyboardVisible: true,
      keyboardHeight: 320,
      keyboardScreenY: 520,
      containerBottomY: 888,
      containerHeight: 54,
      bottomSafeInset: 48,
    }),
    48,
  );
});

test('computeAndroidComposerPaddingBottom returns bottomSafeInset when keyboard is hidden or height is zero', () => {
  assert.equal(
    computeAndroidComposerPaddingBottom({
      composerOpen: true,
      keyboardVisible: false,
      keyboardHeight: 320,
      bottomSafeInset: 48,
    }),
    48,
  );

  assert.equal(
    computeAndroidComposerPaddingBottom({
      composerOpen: true,
      keyboardVisible: true,
      keyboardHeight: 0,
      bottomSafeInset: 48,
    }),
    48,
  );
});

test('computeAndroidComposerPaddingBottom lifts composer by exact IME overlap in edge-to-edge mode', () => {
  // Edge-to-edge full screen (888dp tall), 48dp nav bar + 272dp keyboard => keyboardScreenY = 568dp
  assert.equal(
    computeAndroidComposerPaddingBottom({
      composerOpen: true,
      keyboardVisible: true,
      keyboardHeight: 272,
      keyboardScreenY: 568,
      containerBottomY: 888,
      containerHeight: 140,
      bottomSafeInset: 48,
      gap: 8,
    }),
    328,
  );
});

test('computeAndroidComposerPaddingBottom avoids double-padding when adjustResize already shrinks window', () => {
  // Window already shrunk to keyboardScreenY (568dp), so containerBottomY === 568dp => overlap 0
  assert.equal(
    computeAndroidComposerPaddingBottom({
      composerOpen: true,
      keyboardVisible: true,
      keyboardHeight: 272,
      keyboardScreenY: 568,
      containerBottomY: 568,
      containerHeight: 140,
      bottomSafeInset: 48,
      gap: 8,
    }),
    8,
  );
});

test('computeAndroidComposerPaddingBottom handles split-screen top half and unmeasured fallback', () => {
  // Split-screen top half: container sits completely above the keyboard
  assert.equal(
    computeAndroidComposerPaddingBottom({
      composerOpen: true,
      keyboardVisible: true,
      keyboardHeight: 272,
      keyboardScreenY: 568,
      containerBottomY: 420,
      containerHeight: 140,
      bottomSafeInset: 8,
      gap: 8,
    }),
    8,
  );

  // Fallback when measureInWindow hasn't measured yet
  assert.equal(
    computeAndroidComposerPaddingBottom({
      composerOpen: true,
      keyboardVisible: true,
      keyboardHeight: 280,
      bottomSafeInset: 48,
      fallbackGap: 16,
    }),
    296,
  );
});

test('TopicBottomBar isolates Android keyboard handling from Reanimated useAnimatedKeyboard while preserving iOS', () => {
  const bottomBarSource = fs.readFileSync(
    new URL('../src/components/topicDetail/TopicBottomBar.tsx', import.meta.url),
    'utf8',
  );
  const iosHookSource = fs.readFileSync(
    new URL('../src/components/topicDetail/useTopicBottomBarKeyboard.ts', import.meta.url),
    'utf8',
  );
  const androidHookSource = fs.readFileSync(
    new URL('../src/components/topicDetail/useTopicBottomBarKeyboard.android.ts', import.meta.url),
    'utf8',
  );

  assert.equal(
    bottomBarSource.includes('useAnimatedKeyboard'),
    false,
    'TopicBottomBar should delegate keyboard handling to useTopicBottomBarKeyboard',
  );
  assert.equal(
    bottomBarSource.includes('useTopicBottomBarKeyboard('),
    true,
    'TopicBottomBar should use useTopicBottomBarKeyboard',
  );

  assert.equal(
    /from\s+['"]react-native-reanimated['"]/.test(androidHookSource),
    false,
    'Android hook must not import react-native-reanimated (avoids stuck OPEN singleton state on back navigation)',
  );
  assert.equal(
    androidHookSource.includes("Keyboard.addListener('keyboardDidShow'"),
    true,
    'Android hook should listen to keyboardDidShow',
  );
  assert.equal(
    androidHookSource.includes("Keyboard.addListener('keyboardDidHide'"),
    true,
    'Android hook should listen to keyboardDidHide',
  );
  assert.equal(
    androidHookSource.includes('Keyboard.dismiss()'),
    true,
    'Android hook should dismiss the keyboard when closing composer or unmounting while open',
  );

  assert.equal(
    iosHookSource.includes('useAnimatedKeyboard()'),
    true,
    'iOS hook must preserve existing useAnimatedKeyboard implementation unchanged',
  );

  const topicDetailSource = fs.readFileSync(
    new URL('../src/components/TopicDetailContent.tsx', import.meta.url),
    'utf8',
  );
  assert.equal(
    topicDetailSource.includes(
      "Platform.OS === 'android' ? spacing.sm : Math.max(insets.bottom, spacing.sm)",
    ),
    true,
    'TopicDetailContent should not double-apply insets.bottom on Android where NativeTabs already reserves system bottom inset',
  );
});
