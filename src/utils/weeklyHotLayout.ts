export type WeeklyHotLayoutMode = 'large' | 'compact';

export const DEFAULT_WEEKLY_HOT_LAYOUT_MODE: WeeklyHotLayoutMode = 'compact';

export function parseWeeklyHotLayoutMode(raw: string | null | undefined): WeeklyHotLayoutMode {
  return raw === 'large' ? 'large' : 'compact';
}

export function toggleWeeklyHotLayoutMode(mode: WeeklyHotLayoutMode): WeeklyHotLayoutMode {
  return mode === 'large' ? 'compact' : 'large';
}

/**
 * Resolve column count for the weekly hot ranking list.
 * Compact horizontal cards need more horizontal room for title + right thumbnail,
 * so they step up to multi-column layouts at wider breakpoints than large cover cards.
 */
export function resolveWeeklyHotGridColumns(
  availableWidth: number,
  layoutMode: WeeklyHotLayoutMode = DEFAULT_WEEKLY_HOT_LAYOUT_MODE,
): number {
  if (layoutMode === 'compact') {
    if (availableWidth >= 1100) return 3;
    if (availableWidth >= 700) return 2;
    return 1;
  }
  if (availableWidth >= 1200) return 4;
  if (availableWidth >= 860) return 3;
  if (availableWidth >= 540) return 2;
  return 1;
}

export function getWeeklyHotEstimatedItemHeight(options: {
  showThumbnail: boolean;
  layoutMode: WeeklyHotLayoutMode;
  isGrid: boolean;
}): number {
  const { showThumbnail, layoutMode, isGrid } = options;
  if (!showThumbnail) {
    return 104;
  }
  if (layoutMode === 'compact') {
    return 100;
  }
  return isGrid ? 248 : 256;
}
