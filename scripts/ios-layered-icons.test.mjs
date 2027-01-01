import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const APP_JSON = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'));

function validateIconBundle(relativeIconPath) {
  const iconDir = path.resolve(ROOT, relativeIconPath);
  assert.equal(path.extname(iconDir), '.icon', `${relativeIconPath} must be a .icon bundle`);
  assert.ok(fs.existsSync(iconDir), `${relativeIconPath} must exist`);

  const iconJsonPath = path.join(iconDir, 'icon.json');
  assert.ok(fs.existsSync(iconJsonPath), `${relativeIconPath}/icon.json must exist`);

  const manifest = JSON.parse(fs.readFileSync(iconJsonPath, 'utf8'));
  assert.ok(manifest.fill, `${relativeIconPath} must define fill`);
  assert.ok(
    Array.isArray(manifest['fill-specializations']) && manifest['fill-specializations'].length > 0,
    `${relativeIconPath} must define fill-specializations`,
  );
  assert.ok(
    Array.isArray(manifest.groups) && manifest.groups.length === 3,
    `${relativeIconPath} must define 3 layered glass groups`,
  );

  for (const group of manifest.groups) {
    assert.equal(group.specular, true, `${relativeIconPath} group ${group.name} must enable specular`);
    assert.equal(
      group.translucency?.enabled,
      true,
      `${relativeIconPath} group ${group.name} must enable translucency`,
    );
    assert.ok(
      Array.isArray(group.layers) && group.layers.length > 0,
      `${relativeIconPath} group ${group.name} must contain layers`,
    );
    for (const layer of group.layers) {
      assert.equal(layer.glass, true, `${relativeIconPath} layer ${layer.name} must enable glass`);
      const assetPath = path.join(iconDir, 'Assets', layer['image-name']);
      assert.ok(
        fs.existsSync(assetPath),
        `${relativeIconPath} asset ${layer['image-name']} must exist`,
      );
    }
  }
}

test('iOS primary and alternate icons are configured as layered .icon bundles', () => {
  assert.equal(
    APP_JSON.expo.ios.icon,
    './assets/app-icons/AppIcon.icon',
    'ios.icon should point to the layered AppIcon.icon bundle',
  );
  validateIconBundle(APP_JSON.expo.ios.icon);

  const alternatePlugin = APP_JSON.expo.plugins.find(
    (entry) => Array.isArray(entry) && entry[0] === 'expo-alternate-app-icons',
  );
  const layeredPlugin = APP_JSON.expo.plugins.find(
    (entry) => Array.isArray(entry) && entry[0] === './plugins/withIosLayeredAlternateIcons',
  );

  assert.ok(alternatePlugin, 'expo-alternate-app-icons plugin must remain registered');
  assert.ok(layeredPlugin, 'withIosLayeredAlternateIcons plugin must be registered');

  const alternateNames = alternatePlugin[1].map((item) => item.name);
  const layeredEntries = layeredPlugin[1];
  assert.deepEqual(
    layeredEntries.map((item) => item.name),
    alternateNames,
    'layered iOS alternate icons must match expo-alternate-app-icons names',
  );

  for (const entry of layeredEntries) {
    validateIconBundle(entry.icon);
  }

  // Ensure layered plugin runs after expo-alternate-app-icons so it replaces .appiconset cleanly.
  const altIndex = APP_JSON.expo.plugins.indexOf(alternatePlugin);
  const layeredIndex = APP_JSON.expo.plugins.indexOf(layeredPlugin);
  assert.ok(
    layeredIndex > altIndex,
    'withIosLayeredAlternateIcons must run after expo-alternate-app-icons',
  );
});

test('withIosLayeredAlternateIcons copies .icon bundles and removes legacy .appiconset directories', async () => {
  const withIosLayeredAlternateIcons = require(
    path.join(ROOT, 'plugins/withIosLayeredAlternateIcons.js'),
  );

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'v2pal-layered-icons-'));
  try {
    const projectName = 'V2Pal';
    const iosProjectDir = path.join(tmpRoot, 'ios', projectName);
    const xcprojDir = path.join(tmpRoot, 'ios', `${projectName}.xcodeproj`);
    const legacySetDir = path.join(iosProjectDir, 'Images.xcassets', 'Dark2.appiconset');
    const sourceIconDir = path.join(tmpRoot, 'assets', 'app-icons', 'Dark2.icon');

    fs.mkdirSync(xcprojDir, { recursive: true });
    fs.mkdirSync(legacySetDir, { recursive: true });
    fs.writeFileSync(path.join(iosProjectDir, 'AppDelegate.swift'), '');
    fs.writeFileSync(path.join(legacySetDir, 'Contents.json'), '{}');
    fs.cpSync(path.join(ROOT, 'assets/app-icons/Dark2.icon'), sourceIconDir, { recursive: true });

    const config = withIosLayeredAlternateIcons(
      { name: 'V2Pal', slug: 'v2pal' },
      [{ name: 'Dark2', icon: './assets/app-icons/Dark2.icon' }],
    );

    await config.mods.ios.finalized({
      modRequest: { projectRoot: tmpRoot, projectName },
    });

    assert.ok(
      fs.existsSync(path.join(iosProjectDir, 'Dark2.icon', 'icon.json')),
      'Dark2.icon should be copied into ios/V2Pal/',
    );
    assert.equal(
      fs.existsSync(legacySetDir),
      false,
      'legacy Dark2.appiconset should be removed to prevent name collisions',
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
