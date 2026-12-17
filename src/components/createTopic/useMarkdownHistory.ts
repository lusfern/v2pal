import { useCallback, useRef, useState } from 'react';

interface EditorHistoryState {
  entries: string[];
  index: number;
}

const MAX_HISTORY_ENTRIES = 50;
const HISTORY_COALESCE_MS = 800;

export function useMarkdownHistory() {
  const historyRef = useRef<EditorHistoryState>({ entries: [''], index: 0 });
  const lastTypedAtRef = useRef(0);
  const [historyFlags, setHistoryFlags] = useState({ canUndo: false, canRedo: false });

  const syncHistoryFlags = useCallback(() => {
    const { entries, index } = historyRef.current;
    setHistoryFlags({
      canUndo: index > 0,
      canRedo: index < entries.length - 1,
    });
  }, []);

  const resetHistory = useCallback(
    (initialText: string) => {
      historyRef.current = { entries: [initialText], index: 0 };
      lastTypedAtRef.current = 0;
      syncHistoryFlags();
    },
    [syncHistoryFlags],
  );

  const pushHistorySnapshot = useCallback(
    (nextText: string, coalesce: boolean) => {
      const state = historyRef.current;
      if (state.entries[state.index] === nextText) return;

      const now = Date.now();
      const canCoalesce =
        coalesce &&
        state.index > 0 &&
        state.index === state.entries.length - 1 &&
        now - lastTypedAtRef.current < HISTORY_COALESCE_MS;

      if (canCoalesce) {
        state.entries[state.index] = nextText;
      } else {
        const sliced = state.entries.slice(0, state.index + 1);
        sliced.push(nextText);
        if (sliced.length > MAX_HISTORY_ENTRIES) {
          sliced.shift();
        }
        state.entries = sliced;
        state.index = sliced.length - 1;
      }

      lastTypedAtRef.current = coalesce ? now : 0;
      syncHistoryFlags();
    },
    [syncHistoryFlags],
  );

  const stepUndo = useCallback((): string | null => {
    const state = historyRef.current;
    if (state.index <= 0) return null;
    state.index -= 1;
    const prevText = state.entries[state.index] ?? '';
    lastTypedAtRef.current = 0;
    syncHistoryFlags();
    return prevText;
  }, [syncHistoryFlags]);

  const stepRedo = useCallback((): string | null => {
    const state = historyRef.current;
    if (state.index >= state.entries.length - 1) return null;
    state.index += 1;
    const nextText = state.entries[state.index] ?? '';
    lastTypedAtRef.current = 0;
    syncHistoryFlags();
    return nextText;
  }, [syncHistoryFlags]);

  return {
    canUndo: historyFlags.canUndo,
    canRedo: historyFlags.canRedo,
    resetHistory,
    pushHistorySnapshot,
    stepUndo,
    stepRedo,
  };
}
