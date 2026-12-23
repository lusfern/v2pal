import { useCallback, useEffect, useState } from 'react';

import {
  getDevFloatingVisible,
  hydrateDevFloatingVisible,
  setDevFloatingVisible,
  subscribeDevFloatingVisible,
} from './devFloatingVisibility';

export function useDevFloatingVisible() {
  const [visible, setVisibleState] = useState<boolean>(getDevFloatingVisible);

  useEffect(() => {
    const unsubscribe = subscribeDevFloatingVisible(setVisibleState);
    void hydrateDevFloatingVisible();
    return unsubscribe;
  }, []);

  const setVisible = useCallback((next: boolean) => {
    void setDevFloatingVisible(next);
  }, []);

  return { visible, setVisible };
}
