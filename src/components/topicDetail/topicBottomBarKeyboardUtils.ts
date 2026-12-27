export interface AndroidComposerPaddingParams {
  composerOpen: boolean;
  keyboardVisible: boolean;
  keyboardHeight: number;
  keyboardScreenY?: number;
  containerBottomY?: number;
  containerHeight?: number;
  bottomSafeInset: number;
  gap?: number;
  fallbackGap?: number;
}

/**
 * Computes bottom padding for the Android solid topic bottom bar.
 *
 * - When the reply composer is closed (idle bar), always returns `bottomSafeInset`
 *   so stale or transitioning keyboard metrics can never lift the idle action row.
 * - When the composer is open and the keyboard is visible, measures the overlap
 *   between the bar's bottom edge and the keyboard's top (`keyboardScreenY`).
 *   This works identically under edge-to-edge (where the window stays full-screen
 *   and overlap equals the full IME bottom inset) and under `adjustResize` (where
 *   the window already shrinks above the keyboard so overlap is 0).
 */
export function computeAndroidComposerPaddingBottom({
  composerOpen,
  keyboardVisible,
  keyboardHeight,
  keyboardScreenY,
  containerBottomY,
  containerHeight,
  bottomSafeInset,
  gap = 8,
  fallbackGap = 16,
}: AndroidComposerPaddingParams): number {
  if (!composerOpen || !keyboardVisible || keyboardHeight <= 0) {
    return bottomSafeInset;
  }

  if (
    typeof containerHeight === 'number' &&
    containerHeight > 0 &&
    typeof containerBottomY === 'number' &&
    Number.isFinite(containerBottomY) &&
    typeof keyboardScreenY === 'number' &&
    Number.isFinite(keyboardScreenY) &&
    keyboardScreenY > 0
  ) {
    const overlap = Math.max(0, containerBottomY - keyboardScreenY);
    return overlap + gap;
  }

  return Math.max(bottomSafeInset, keyboardHeight + fallbackGap);
}
