// Run with node --test scripts/notification-navigation.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { dispatchNotificationNavigation, hasActiveRootModal } = await import(
  '../src/services/notificationNavigation.ts'
);

function wrapInExpoRoot(layoutState) {
  return {
    index: 0,
    routes: [{ name: '__root', state: layoutState }],
  };
}

function createRecorder() {
  const calls = [];
  const scheduled = [];
  return {
    calls,
    scheduled,
    navigator: {
      dismissAll: () => calls.push(['dismissAll']),
      navigate: (route) => calls.push(['navigate', route]),
      push: (route) => calls.push(['push', route]),
      selectHomeTab: (tab) => calls.push(['selectHomeTab', tab]),
    },
    schedule: (fn, delayMs) => {
      calls.push(['schedule', delayMs]);
      scheduled.push({ fn, delayMs });
    },
  };
}

test('hasActiveRootModal returns false when no root modal is presented', () => {
  assert.equal(hasActiveRootModal(undefined), false);
  assert.equal(hasActiveRootModal({}), false);
  assert.equal(hasActiveRootModal({ index: 0, routes: [] }), false);
  assert.equal(hasActiveRootModal({ index: 0, routes: [{ name: '(drawer)' }] }), false);
  assert.equal(
    hasActiveRootModal({
      index: 0,
      routes: [{ name: '(drawer)' }, { name: 'notification-settings' }],
    }),
    false,
  );
  assert.equal(
    hasActiveRootModal({
      index: 5,
      routes: [{ name: '(drawer)' }, { name: 'notification-settings' }],
    }),
    false,
  );
  assert.equal(
    hasActiveRootModal({
      index: 1,
      routes: [{ name: '(drawer)' }, { name: '(drawer)' }],
    }),
    false,
  );
  assert.equal(
    hasActiveRootModal({
      index: 1,
      routes: [{ name: 'onboarding' }, { name: 'notification-settings' }],
    }),
    false,
  );
  assert.equal(hasActiveRootModal({ index: 0, routes: [{ name: '__root' }] }), false);
  assert.equal(
    hasActiveRootModal(wrapInExpoRoot({ index: 0, routes: [{ name: '(drawer)' }] })),
    false,
  );
});

test('hasActiveRootModal returns true when a root modal is focused on top of (drawer)', () => {
  assert.equal(
    hasActiveRootModal({
      index: 1,
      routes: [{ name: '(drawer)' }, { name: 'notification-settings' }],
    }),
    true,
  );
  assert.equal(
    hasActiveRootModal(
      wrapInExpoRoot({
        index: 1,
        routes: [{ name: '(drawer)' }, { name: 'notification-settings' }],
      }),
    ),
    true,
  );
  assert.equal(
    hasActiveRootModal({
      routes: [{ name: '(drawer)' }, { name: 'notification-settings' }],
    }),
    true,
  );
  assert.equal(
    hasActiveRootModal(
      wrapInExpoRoot({
        index: 2,
        routes: [{ name: '(drawer)' }, { name: 'create-topic' }, { name: 'uploaded-image-picker' }],
      }),
    ),
    true,
  );
});

test('dispatchNotificationNavigation dismisses active root modal before pushing topic route', () => {
  const { calls, scheduled, navigator, schedule } = createRecorder();
  const handled = dispatchNotificationNavigation(
    { route: '/topic/12345' },
    {
      rootState: wrapInExpoRoot({
        index: 1,
        routes: [{ name: '(drawer)' }, { name: 'notification-settings' }],
      }),
      dismissDelayMs: 400,
      navigator,
      schedule,
    },
  );

  assert.equal(handled, true);
  assert.deepEqual(calls, [['dismissAll'], ['schedule', 400]]);
  assert.equal(scheduled.length, 1);

  scheduled[0].fn();
  assert.deepEqual(calls, [['dismissAll'], ['schedule', 400], ['push', '/topic/12345']]);
});

test('dispatchNotificationNavigation dismisses active root modal before navigating to notifications', () => {
  const { calls, scheduled, navigator, schedule } = createRecorder();
  const handled = dispatchNotificationNavigation(
    { route: '/notifications' },
    {
      rootState: wrapInExpoRoot({
        index: 1,
        routes: [{ name: '(drawer)' }, { name: 'notification-settings' }],
      }),
      dismissDelayMs: 140,
      navigator,
      schedule,
    },
  );

  assert.equal(handled, true);
  assert.deepEqual(calls, [['dismissAll'], ['schedule', 140]]);

  scheduled[0].fn();
  assert.deepEqual(calls, [['dismissAll'], ['schedule', 140], ['navigate', '/notifications']]);
});

test('dispatchNotificationNavigation dismisses active root modal before selecting home tab', () => {
  const { calls, scheduled, navigator, schedule } = createRecorder();
  const handled = dispatchNotificationNavigation(
    { route: '/', homeTab: 'hot' },
    {
      rootState: wrapInExpoRoot({
        index: 1,
        routes: [{ name: '(drawer)' }, { name: 'notification-settings' }],
      }),
      dismissDelayMs: 400,
      navigator,
      schedule,
    },
  );

  assert.equal(handled, true);
  assert.deepEqual(calls, [['dismissAll'], ['schedule', 400]]);

  scheduled[0].fn();
  assert.deepEqual(calls, [
    ['dismissAll'],
    ['schedule', 400],
    ['selectHomeTab', 'hot'],
    ['navigate', '/'],
  ]);
});

test('dispatchNotificationNavigation navigates synchronously when no root modal is open', () => {
  const { calls, scheduled, navigator, schedule } = createRecorder();

  const handledTopic = dispatchNotificationNavigation(
    { route: '/topic/999' },
    {
      rootState: wrapInExpoRoot({ index: 0, routes: [{ name: '(drawer)' }] }),
      dismissDelayMs: 400,
      navigator,
      schedule,
    },
  );
  assert.equal(handledTopic, true);

  const handledNotifications = dispatchNotificationNavigation(
    { route: '/notifications' },
    {
      rootState: undefined,
      dismissDelayMs: 400,
      navigator,
      schedule,
    },
  );
  assert.equal(handledNotifications, true);

  assert.equal(scheduled.length, 0);
  assert.deepEqual(calls, [
    ['push', '/topic/999'],
    ['navigate', '/notifications'],
  ]);
});

test('dispatchNotificationNavigation ignores invalid or relative routes', () => {
  const { calls, scheduled, navigator, schedule } = createRecorder();

  assert.equal(
    dispatchNotificationNavigation(undefined, {
      rootState: { index: 1, routes: [{ name: '(drawer)' }, { name: 'notification-settings' }] },
      dismissDelayMs: 400,
      navigator,
      schedule,
    }),
    false,
  );
  assert.equal(
    dispatchNotificationNavigation(
      { route: 'topic/123' },
      {
        rootState: { index: 1, routes: [{ name: '(drawer)' }, { name: 'notification-settings' }] },
        dismissDelayMs: 400,
        navigator,
        schedule,
      },
    ),
    false,
  );
  assert.equal(
    dispatchNotificationNavigation(
      { route: 123 },
      {
        rootState: { index: 1, routes: [{ name: '(drawer)' }, { name: 'notification-settings' }] },
        dismissDelayMs: 400,
        navigator,
        schedule,
      },
    ),
    false,
  );

  assert.deepEqual(calls, []);
  assert.equal(scheduled.length, 0);
});
