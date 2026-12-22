import { useCallback, useEffect, useRef, useState } from 'react';

import { NEWLY_ARRIVED_HIGHLIGHT_DURATION_MS } from '@/components/NewlyArrivedHighlightOverlay';

const EMPTY_HIGHLIGHT_IDS: ReadonlySet<number> = new Set();

export interface UseNewlyArrivedHighlightResult {
  newlyArrivedIds: ReadonlySet<number>;
  triggerNewlyArrived: (ids: readonly number[]) => void;
}

/**
 * Tracks a temporary set of newly arrived item IDs for highlight fade-in/out overlays.
 * Automatically invalidates when `scopeKey` changes and cleans up timers on scope change/unmount.
 */
export function useNewlyArrivedHighlight(
  scopeKey: string | number,
  durationMs = NEWLY_ARRIVED_HIGHLIGHT_DURATION_MS,
): UseNewlyArrivedHighlightResult {
  const [state, setState] = useState<{
    scopeKey: string | number;
    ids: ReadonlySet<number>;
  }>(() => ({ scopeKey, ids: EMPTY_HIGHLIGHT_IDS }));
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const newlyArrivedIds = Object.is(state.scopeKey, scopeKey) ? state.ids : EMPTY_HIGHLIGHT_IDS;

  const triggerNewlyArrived = useCallback(
    (ids: readonly number[]) => {
      if (ids.length === 0) return;
      setState({ scopeKey, ids: new Set(ids) });
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setState({ scopeKey, ids: EMPTY_HIGHLIGHT_IDS });
      }, durationMs);
    },
    [durationMs, scopeKey],
  );

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [scopeKey]);

  return {
    newlyArrivedIds,
    triggerNewlyArrived,
  };
}
