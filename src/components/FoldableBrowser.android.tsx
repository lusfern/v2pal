import React from 'react';

import { SplitBrowser, type SplitBrowserProps } from '@/components/SplitBrowser';
import { SplitTabBar } from '@/components/SplitTabBar.android';

export function FoldableBrowser({ primary, ...props }: SplitBrowserProps) {
  return (
    <SplitBrowser
      {...props}
      primary={
        <>
          {primary}
          {props.split && <SplitTabBar active={props.tab} />}
        </>
      }
    />
  );
}
