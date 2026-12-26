import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  isDrawerGestureBlockingTap,
  MAX_DRAWER_GESTURE_HOLD_MS,
  onDrawerGestureEnd,
  onDrawerGestureStart,
} from '../src/utils/drawerGestureGuard.ts';
import { drawerReleaseDistance, isMissedFeedSwipe } from '../src/utils/drawerSwipe.ts';

const start = { x: 40, y: 400, time: 1000 };
const swipe = { absoluteX: 68, absoluteY: 407, translationX: 0, velocityX: 0 };

test('同样右滑 28pt，起点超过 52pt 时留给 Tab 分页', () => {
  const from = (x) => isMissedFeedSwipe({ ...start, x }, { ...swipe, absoluteX: x + 28 }, 1100);
  assert.equal(from(52), true);
  assert.equal(from(53), false);
  assert.equal(from(90), false);
});

test('补足快划激活时丢失的位移，保留 Drawer 已识别的长划和回拖取消', () => {
  assert.equal(drawerReleaseDistance(start, swipe), 28);
  assert.equal(drawerReleaseDistance(start, { ...swipe, translationX: 22 }), 22);
  assert.equal(drawerReleaseDistance(start, { ...swipe, translationX: -2 }), -2);
  assert.equal(drawerReleaseDistance(start, { ...swipe, velocityX: -80 }), 0);
  assert.equal(drawerReleaseDistance(start, { ...swipe, absoluteY: 442 }), 0);
});

test('首页分页抢占后仅补偿快速短右划，忽略点击、纵滑、左滑和已有位移的手势', () => {
  assert.equal(isMissedFeedSwipe(start, swipe, 1100), true);
  assert.equal(isMissedFeedSwipe(start, swipe, 1180), false);
  for (const change of [
    { absoluteX: 40 },
    { absoluteX: 58 },
    { absoluteX: 5 },
    { absoluteX: 105 },
    { absoluteY: 415 },
    { absoluteY: 270 },
    { translationX: 6 },
    { velocityX: -120 },
  ]) {
    assert.equal(isMissedFeedSwipe(start, { ...swipe, ...change }, 1100), false);
  }
});

test('drawerGestureGuard 在 transitionEnd 丢失超过兜底时间后自动解除点击拦截', () => {
  onDrawerGestureStart(10_000);
  assert.equal(isDrawerGestureBlockingTap(10_100), true);
  assert.equal(isDrawerGestureBlockingTap(10_000 + MAX_DRAWER_GESTURE_HOLD_MS - 1), true);
  // 模拟动画被打断漏发 transitionEnd：超过上限自动复位，不再永久拦截卡片点击
  assert.equal(isDrawerGestureBlockingTap(10_000 + MAX_DRAWER_GESTURE_HOLD_MS), false);
  assert.equal(isDrawerGestureBlockingTap(10_000 + MAX_DRAWER_GESTURE_HOLD_MS + 10), false);

  // 正常手势结束时仍保持 350ms 冷却期
  onDrawerGestureStart(20_000);
  onDrawerGestureEnd(20_200);
  assert.equal(isDrawerGestureBlockingTap(20_400), true);
  assert.equal(isDrawerGestureBlockingTap(20_600), false);
});
