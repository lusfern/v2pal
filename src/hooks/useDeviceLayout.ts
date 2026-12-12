import { useDuo } from '@/hooks/useDuo';

export function useDefaultViewMode() {
  return useDuo().isDuo ? 'classic' : 'card';
}

export function useCollapsedDetail() {
  return false;
}

export function resetSplitMode() {}
