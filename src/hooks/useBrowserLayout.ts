import { Platform, useWindowDimensions } from 'react-native';

import { useDuo } from '@/hooks/useDuo';
import { getBrowserLayout } from '@/utils/browserLayout';

export function useBrowserLayout(tab: 'home' | 'nodes') {
  const { isDuo } = useDuo();
  const { width, height } = useWindowDimensions();
  const isPad = Platform.OS === 'ios' && Platform.isPad;
  return getBrowserLayout(isPad ? 'ipad' : isDuo ? 'duo' : 'phone', tab, width, height);
}
