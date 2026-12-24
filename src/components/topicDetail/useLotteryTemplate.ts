import { useCallback, useEffect, useState } from 'react';

import { getPrefItem, setPrefItem, STORAGE_KEYS } from '@/store/storage';
import {
  DEFAULT_LOTTERY_TEMPLATE,
  parseLotteryTemplate,
  serializeLotteryTemplate,
  type LotteryTemplate,
} from '@/utils/replyLottery';

let cachedTemplate: LotteryTemplate = { ...DEFAULT_LOTTERY_TEMPLATE };
let hasHydrated = false;
let dirtyBeforeHydrate = false;

function persistTemplate(next: LotteryTemplate): void {
  cachedTemplate = next;
  dirtyBeforeHydrate = true;
  void setPrefItem(STORAGE_KEYS.REPLY_LOTTERY_TEMPLATE, serializeLotteryTemplate(next));
}

export function useLotteryTemplate() {
  const [template, setTemplate] = useState<LotteryTemplate>(() => ({ ...cachedTemplate }));

  useEffect(() => {
    if (hasHydrated) return;
    let cancelled = false;
    void getPrefItem(STORAGE_KEYS.REPLY_LOTTERY_TEMPLATE).then((raw) => {
      hasHydrated = true;
      if (cancelled || dirtyBeforeHydrate) return;
      const parsed = parseLotteryTemplate(raw);
      cachedTemplate = parsed;
      setTemplate(parsed);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const setPrefix = useCallback((prefix: string) => {
    setTemplate((prev) => {
      const next: LotteryTemplate = { ...prev, prefix };
      persistTemplate(next);
      return next;
    });
  }, []);

  const setSuffix = useCallback((suffix: string) => {
    setTemplate((prev) => {
      const next: LotteryTemplate = { ...prev, suffix };
      persistTemplate(next);
      return next;
    });
  }, []);

  const saveTemplate = useCallback((next: LotteryTemplate) => {
    const normalized: LotteryTemplate = {
      prefix: next.prefix,
      suffix: next.suffix,
    };
    persistTemplate(normalized);
    setTemplate(normalized);
  }, []);

  const resetTemplate = useCallback(() => {
    const next: LotteryTemplate = { ...DEFAULT_LOTTERY_TEMPLATE };
    persistTemplate(next);
    setTemplate(next);
  }, []);

  const isCustom =
    template.prefix !== DEFAULT_LOTTERY_TEMPLATE.prefix ||
    template.suffix !== DEFAULT_LOTTERY_TEMPLATE.suffix;

  return {
    template,
    setPrefix,
    setSuffix,
    saveTemplate,
    resetTemplate,
    isCustom,
  };
}
