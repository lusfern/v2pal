// Run with node --test scripts/google-play-beta-entry.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  GOOGLE_PLAY_BETA_ENTRY_LABEL,
  GOOGLE_PLAY_BETA_TOPIC_ID,
  GOOGLE_PLAY_BETA_TOPIC_ROUTE,
} from '../src/constants/googlePlayBeta.ts';

test('googlePlayBeta constants target topic 1267040', () => {
  assert.equal(GOOGLE_PLAY_BETA_TOPIC_ID, '1267040');
  assert.equal(GOOGLE_PLAY_BETA_ENTRY_LABEL, 'Google Play 内测版');
  assert.deepEqual(GOOGLE_PLAY_BETA_TOPIC_ROUTE, {
    pathname: '/topic/[id]',
    params: { id: '1267040' },
  });
});

test('SettingsAboutSection gates Google Play beta entry via shouldShowGooglePlayBetaEntry', () => {
  const source = readFileSync(
    new URL('../src/components/settings/SettingsAboutSection.tsx', import.meta.url),
    'utf8',
  );

  assert.match(source, /shouldShowGooglePlayBetaEntry\(\)/);
  assert.match(source, /showGooglePlayBetaEntry[\s\S]*?title=\{GOOGLE_PLAY_BETA_ENTRY_LABEL\}/);
  assert.match(source, /icon="logo-google-playstore"/);
  assert.match(source, /router\.push\(GOOGLE_PLAY_BETA_TOPIC_ROUTE\)/);
});

test('AppDrawerContent gates Google Play beta entry via shouldShowGooglePlayBetaEntry and closes drawer first', () => {
  const source = readFileSync(
    new URL('../src/components/AppDrawerContent.tsx', import.meta.url),
    'utf8',
  );

  assert.match(source, /shouldShowGooglePlayBetaEntry\(\)[\s\S]*?label=\{GOOGLE_PLAY_BETA_ENTRY_LABEL\}/);
  assert.match(source, /icon="logo-google-playstore"/);
  assert.match(source, /closeAndRun\(\(\) => router\.push\(GOOGLE_PLAY_BETA_TOPIC_ROUTE\)\)/);
});
