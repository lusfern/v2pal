// Run with node --test scripts/moderation-and-helpers.test.mjs (Node 24).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, test } from 'node:test';

const {
  EMPTY_STATE,
  EMPTY_SYNCED_BLACKLIST,
  areSameNumberSets,
  buildCombinedSnapshot,
  matchesModeratedTopic,
  resolveEffectiveEulaAccepted,
  sanitizeMemberProfiles,
  sanitizePositiveIdArray,
  sanitizeState,
  sanitizeSyncedBlacklist,
} = await import('../src/store/moderationState.ts');

const { parseStoredWebSession, resolveWebSessionAccountKey } =
  await import('../src/store/sessionStorage.ts');
const { getUtcDateKey } = await import('../src/utils/date.ts');
const { getErrorMessage } = await import('../src/utils/errors.ts');

const originalDateNow = Date.now;

afterEach(() => {
  Date.now = originalDateNow;
});

test('sanitizeState normalizes blockedUsers, hiddenTopics, and hiddenReplyIds', () => {
  Date.now = () => 1_700_000_000_000;

  assert.deepEqual(sanitizeState(null), EMPTY_STATE);
  assert.deepEqual(sanitizeState('invalid'), EMPTY_STATE);

  const sanitized = sanitizeState({
    blockedUsers: [
      null,
      { username: '   ' },
      { username: ' Alice ', blockedAt: 100 },
      { username: 'alice', blockedAt: 200 },
      { username: 'Bob' },
    ],
    hiddenTopics: [
      null,
      { id: 0, title: 'bad' },
      { id: -5 },
      { id: 42, title: 'First', hiddenAt: 300 },
      { id: 42, title: 'Duplicate' },
      { id: 99, title: 123 },
    ],
    hiddenReplyIds: [10, 0, -1, 10, '20', 30],
  });

  assert.deepEqual(sanitized, {
    blockedUsers: [
      { username: 'Alice', blockedAt: 100 },
      { username: 'Bob', blockedAt: 1_700_000_000_000 },
    ],
    hiddenTopics: [
      { id: 42, title: 'First', hiddenAt: 300 },
      { id: 99, title: undefined, hiddenAt: 1_700_000_000_000 },
    ],
    hiddenReplyIds: [10, 30],
  });
});

test('sanitizePositiveIdArray and sanitizeSyncedBlacklist filter invalid IDs and deduplicate', () => {
  assert.deepEqual(sanitizePositiveIdArray('not-array'), []);
  assert.deepEqual(sanitizePositiveIdArray([1, '2', 2, 0, -3, 1.5, 'abc', 4]), [1, 2, 4]);

  assert.deepEqual(sanitizeSyncedBlacklist(null), EMPTY_SYNCED_BLACKLIST);
  assert.deepEqual(
    sanitizeSyncedBlacklist({
      blockedMemberIds: [101, '102', 101, -1],
      ignoredTopicIds: ['201', 0, 202],
      syncedAt: 0,
    }),
    {
      blockedMemberIds: [101, 102],
      ignoredTopicIds: [201, 202],
      syncedAt: null,
    },
  );
  assert.equal(sanitizeSyncedBlacklist({ syncedAt: 12345 }).syncedAt, 12345);
});

test('sanitizeMemberProfiles validates numeric IDs and trims usernames', () => {
  Date.now = () => 1_700_000_000_500;

  assert.deepEqual(sanitizeMemberProfiles(null), {});
  assert.deepEqual(
    sanitizeMemberProfiles({
      0: { username: 'zero' },
      abc: { username: 'bad' },
      12: { username: '   ' },
      34: { username: ' Carol ', avatar: 'https://example.com/a.png', resolvedAt: 999 },
      56: { id: 78, username: 'Dave', avatar: 42 },
    }),
    {
      34: {
        id: 34,
        username: 'Carol',
        avatar: 'https://example.com/a.png',
        resolvedAt: 999,
      },
      78: {
        id: 78,
        username: 'Dave',
        avatar: undefined,
        resolvedAt: 1_700_000_000_500,
      },
    },
  );
});

test('areSameNumberSets compares sets regardless of element order', () => {
  assert.equal(areSameNumberSets([], []), true);
  assert.equal(areSameNumberSets([1, 2, 3], [1, 2, 3]), true);
  assert.equal(areSameNumberSets([1, 2, 3], [3, 1, 2]), true);
  assert.equal(areSameNumberSets([1, 2], [1, 2, 3]), false);
  assert.equal(areSameNumberSets([1, 1, 2], [1, 2, 2]), false);
  assert.equal(areSameNumberSets([1, 2, 3], [1, 2, 4]), false);
});

test('buildCombinedSnapshot and matchesModeratedTopic combine local and synced rules', () => {
  const snapshot = buildCombinedSnapshot(
    {
      blockedUsers: [{ username: 'LocalUser', blockedAt: 1 }],
      hiddenTopics: [{ id: 1001, hiddenAt: 1 }],
      hiddenReplyIds: [],
    },
    {
      blockedMemberIds: [55, 66, -1],
      ignoredTopicIds: [2002, 0],
      syncedAt: 10,
    },
    {
      55: { id: 55, username: 'SyncedUser', resolvedAt: 10 },
    },
  );

  assert.equal(matchesModeratedTopic(snapshot, 1001, 'anyone', 1), true);
  assert.equal(matchesModeratedTopic(snapshot, 2002, 'anyone', 1), true);
  assert.equal(matchesModeratedTopic(snapshot, 9999, 'anyone', 66), true);
  assert.equal(matchesModeratedTopic(snapshot, 9999, ' localuser ', null), true);
  assert.equal(matchesModeratedTopic(snapshot, 9999, 'synceduser', null), true);
  assert.equal(matchesModeratedTopic(snapshot, 9999, 'clean', 77), false);
});

test('parseStoredWebSession and resolveWebSessionAccountKey handle valid and invalid payloads', () => {
  Date.now = () => 1_700_000_001_000;

  assert.equal(parseStoredWebSession(null), null);
  assert.equal(parseStoredWebSession('{bad json'), null);
  assert.equal(parseStoredWebSession('null'), null);
  assert.equal(parseStoredWebSession(JSON.stringify({ username: '   ' })), null);

  assert.deepEqual(
    parseStoredWebSession(
      JSON.stringify({
        username: 'Alice',
        avatar: 'https://cdn.example.com/a.png',
        once: '12345',
        cookie: 'A2=xyz',
        loggedInAt: 5000,
      }),
    ),
    {
      username: 'Alice',
      avatar: 'https://cdn.example.com/a.png',
      once: '12345',
      cookie: 'A2=xyz',
      loggedInAt: 5000,
    },
  );

  assert.deepEqual(
    parseStoredWebSession(
      JSON.stringify({
        username: 'Bob',
        avatar: 123,
        once: null,
        loggedInAt: 'not-a-number',
      }),
    ),
    {
      username: 'Bob',
      avatar: undefined,
      once: undefined,
      cookie: undefined,
      loggedInAt: 1_700_000_001_000,
    },
  );

  assert.equal(resolveWebSessionAccountKey(null), null);
  assert.equal(resolveWebSessionAccountKey({ username: '  ' }), null);
  assert.equal(resolveWebSessionAccountKey({ username: ' Alice ' }), 'user:alice');
});

test('getUtcDateKey formats UTC dates across timezone boundaries with zero padding', () => {
  // 2026-01-01T00:30:00+08:00 is still 2025-12-31 in UTC
  assert.equal(getUtcDateKey(new Date('2026-01-01T00:30:00+08:00')), '2025-12-31');
  assert.equal(getUtcDateKey(new Date('2026-03-05T00:00:01Z')), '2026-03-05');
});

test('getErrorMessage extracts Error.message and falls back otherwise', () => {
  assert.equal(getErrorMessage(new Error('network timeout')), 'network timeout');
  assert.equal(getErrorMessage('boom'), '请稍后重试');
  assert.equal(getErrorMessage(null, '自定义提示'), '自定义提示');
});

test('resolveEffectiveEulaAccepted treats signed-in sessions as having accepted EULA', () => {
  assert.equal(resolveEffectiveEulaAccepted(false, { hasWebSession: false, hasToken: false }), false);
  assert.equal(resolveEffectiveEulaAccepted(true, { hasWebSession: false, hasToken: false }), true);
  assert.equal(resolveEffectiveEulaAccepted(false, { hasWebSession: true, hasToken: false }), true);
  assert.equal(resolveEffectiveEulaAccepted(false, { hasWebSession: false, hasToken: true }), true);

  const providerSource = fs.readFileSync(
    new URL('../src/store/ModerationProvider.tsx', import.meta.url),
    'utf8',
  );
  assert.ok(
    providerSource.includes('resolveEffectiveEulaAccepted') &&
      providerSource.includes('eulaAccepted: effectiveEulaAccepted'),
    'ModerationProvider should derive eulaAccepted from signed-in state and persist it',
  );

  for (const rel of [
    '../src/components/signin/AccountSigninForm.tsx',
    '../src/components/signin/TwoStepSigninForm.tsx',
    '../src/components/signin/WebViewSigninPane.tsx',
    '../src/components/signin/TokenSigninPanel.tsx',
  ]) {
    const source = fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.ok(
      source.includes('<SigninLegalFooter'),
      `${rel} should display SigninLegalFooter so sign-in constitutes EULA consent`,
    );
  }
});
