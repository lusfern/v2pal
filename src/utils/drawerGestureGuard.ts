/**
 * 防止在 iOS 上拖拽侧边抽屉（Drawer）松手时，底层列表项的 Pressable 误触发 onPress。
 * 当 Drawer 手势开始、进行中或刚结束的短时间窗口内，忽略底层列表卡片的点击事件。
 */
let isDrawerGesturing = false;
let drawerGestureStartedAt = 0;
let lastDrawerGestureEndedAt = 0;

const GESTURE_COOLDOWN_MS = 350;
/**
 * 兜底上限：若 Drawer 弹簧动画被中途打断（导致 transitionEnd 未派发），
 * 超出该窗口后自动解除拦截，避免全 App 卡片点击永久失效。
 */
export const MAX_DRAWER_GESTURE_HOLD_MS = 1500;

export function onDrawerGestureStart(now = Date.now()): void {
  isDrawerGesturing = true;
  drawerGestureStartedAt = now;
}

export function onDrawerGestureEnd(now = Date.now()): void {
  isDrawerGesturing = false;
  drawerGestureStartedAt = 0;
  lastDrawerGestureEndedAt = now;
}

export function isDrawerGestureBlockingTap(now = Date.now()): boolean {
  if (isDrawerGesturing) {
    if (now - drawerGestureStartedAt < MAX_DRAWER_GESTURE_HOLD_MS) {
      return true;
    }
    isDrawerGesturing = false;
    drawerGestureStartedAt = 0;
    return false;
  }
  return now - lastDrawerGestureEndedAt < GESTURE_COOLDOWN_MS;
}
