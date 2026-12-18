export const SWIPE_EDGE_WIDTH = 52;
export const SWIPE_MIN_DISTANCE = 18;
export const SWIPE_VERTICAL_TOLERANCE = 16;

export type SwipeStart = { x: number; y: number; time: number };
type SwipeEvent = { absoluteX: number; absoluteY: number; translationX: number; velocityX: number };

// iOS 在 Pan 激活时重置位移。只补足还没达到打开阈值的右滑，保留回拖取消。
export function drawerReleaseDistance(start: SwipeStart, event: SwipeEvent) {
  'worklet';
  const { translationX, velocityX } = event;
  if (translationX < 0 || translationX > SWIPE_MIN_DISTANCE || velocityX < 0) return translationX;
  const dx = event.absoluteX - start.x;
  const dy = event.absoluteY - start.y;
  return dx > Math.abs(dy) ? Math.max(dx, translationX) : translationX;
}

// 首页横向分页可能在首次移动时抢走手势，只补偿没有位移记录的短促右滑。
export function isMissedFeedSwipe(start: SwipeStart, event: SwipeEvent, now: number) {
  'worklet';
  const dx = event.absoluteX - start.x;
  const dy = Math.abs(event.absoluteY - start.y);
  return (
    start.x >= 0 &&
    start.x <= SWIPE_EDGE_WIDTH &&
    event.translationX === 0 &&
    event.velocityX >= 0 &&
    now - start.time < 180 &&
    dx > SWIPE_MIN_DISTANCE &&
    dx <= 64 &&
    dy <= SWIPE_VERTICAL_TOLERANCE &&
    dx > 2 * dy
  );
}
