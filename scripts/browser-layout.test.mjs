import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { getBrowserLayout } from '../src/utils/browserLayout.ts';

test('原生配置同时支持 iPad 和 iPhone，保留手机默认方向', () => {
  const { expo } = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8'));
  assert.equal(expo.ios.supportsTablet, true);
  assert.notEqual(expo.ios.isTabletOnly, true);
  assert.notEqual(expo.ios.requireFullScreen, true);
  assert.equal(expo.orientation, 'portrait');
});

test('iPad 横屏双栏，旋转或缩窄窗口后保留浏览容器', () => {
  for (const tab of ['home', 'nodes']) {
    for (const [width, height, split] of [
      [1366, 1024, true],
      [1024, 768, true],
      [768, 480, true],
      [767, 600, false],
      [800, 479, false],
      [834, 834, false],
      [1024, 1366, false],
      [375, 768, false],
    ]) {
      const layout = getBrowserLayout('ipad', tab, width, height);
      assert.equal(layout.split, split, `${tab} ${width}×${height}`);
      assert.equal(layout.showBrowser, true);
      if (split) assert.ok(width - layout.primaryWidth >= 460);
    }
  }
});

test('iPad 列表栏有宽度上下限，较宽的窗口为正文留出更多空间', () => {
  for (const [tab, min, max] of [
    ['home', 300, 440],
    ['nodes', 270, 360],
  ]) {
    assert.equal(getBrowserLayout('ipad', tab, 768, 600).primaryWidth, min);
    assert.equal(getBrowserLayout('ipad', tab, 1366, 1024).primaryWidth, max);
  }
});

test('普通 iPhone 保持单栏，Duo 仅在原有的展开横屏尺寸启用双栏', () => {
  for (const tab of ['home', 'nodes']) {
    for (const [width, height] of [
      [393, 852],
      [932, 430],
      [669, 951],
      [699, 600],
      [700, 600],
      [951, 669],
      [1200, 800],
    ]) {
      const phone = getBrowserLayout('phone', tab, width, height);
      assert.equal(phone.showBrowser, false);
      assert.equal(phone.split, false);
      const duo = getBrowserLayout('duo', tab, width, height);
      const split = width >= 700 && width > height;
      assert.equal(duo.showBrowser, split);
      assert.equal(duo.split, split);
      if (split) {
        assert.equal(
          duo.primaryWidth,
          tab === 'home'
            ? Math.min(420, Math.max(300, Math.round(width * 0.42)))
            : Math.min(360, Math.max(270, Math.round(width * 0.36))),
        );
      }
    }
  }
});
