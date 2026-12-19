import React, { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { ProBadge } from '@/components/ProBadge';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';
import {
  filterMentionCandidates,
  formatMentionFloors,
  getMentionDisplaySnippet,
  type MentionCandidate,
} from '@/utils/replyMentions';

export const MENTION_AVATAR_TRANSITION = { duration: 100, skipOnCacheHit: 'all' } as const;

export function useMentionSelection() {
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());

  function toggle(username: string) {
    setSelected((previous) => {
      const next = new Set(previous);
      if (!next.delete(username)) next.add(username);
      return next;
    });
  }

  return { selected, toggle, clear: () => setSelected(new Set()) };
}

export function useMentionPickerState(candidates: readonly MentionCandidate[]) {
  const [query, setQuery] = useState('');

  const filteredCandidates = useMemo(
    () => filterMentionCandidates(candidates, query),
    [candidates, query],
  );

  const showSearchBar = candidates.length > 0 || query.length > 0;
  const trimmedQuery = query.trim();

  return {
    query,
    setQuery,
    filteredCandidates,
    showSearchBar,
    trimmedQuery,
  };
}

export function getMentionCandidateRowMeta(
  item: MentionCandidate,
  mentionedUsernames: ReadonlySet<string>,
  query: string,
) {
  const isMentioned = mentionedUsernames.has(item.username.toLowerCase());
  const floorSummary = formatMentionFloors(item.floors, item.replyCount);
  const snippet = getMentionDisplaySnippet(item, query);
  const accessibilityLabel = isMentioned ? `@${item.username}（已 @）` : `@${item.username}`;

  return {
    isMentioned,
    floorSummary,
    snippet,
    accessibilityLabel,
  };
}

export function getMentionEmptyMessage(totalCandidates: number, trimmedQuery: string): string {
  return totalCandidates === 0 ? '当前帖子暂无回复用户' : `未找到匹配「${trimmedQuery}」的回复用户`;
}

export function getMentionLoadMoreLabel(isLoadingMore: boolean): string {
  return isLoadingMore ? '正在加载更多楼层...' : '加载更多楼层以查看更多回复用户';
}

interface MentionCandidateBodyProps {
  item: MentionCandidate;
  floorSummary: string;
  snippet: string;
}

export function MentionCandidateBody({ item, floorSummary, snippet }: MentionCandidateBodyProps) {
  const { colors, typography } = useAppTheme();

  return (
    <View style={styles.candidateBody}>
      <View style={styles.nameRow}>
        <Text
          style={[typography.username, { color: colors.textPrimary, flexShrink: 1 }]}
          numberOfLines={1}
        >
          {item.username}
        </Text>
        {item.isOp ? (
          <View style={[styles.opBadge, { backgroundColor: colors.brand }]}>
            <Text style={styles.opText} allowFontScaling={false}>
              OP
            </Text>
          </View>
        ) : null}
        {item.isPro ? <ProBadge tier={item.proTier} /> : null}
        {floorSummary ? (
          <Text style={[styles.floorSummary, { color: colors.textTertiary }]} numberOfLines={1}>
            {floorSummary}
          </Text>
        ) : null}
      </View>
      {snippet ? (
        <Text style={[styles.replySnippet, { color: colors.textSecondary }]} numberOfLines={2}>
          {snippet}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  candidateBody: {
    flex: 1,
    gap: 3,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  floorSummary: {
    fontSize: 12,
    lineHeight: 16,
    flexShrink: 1,
  },
  replySnippet: {
    fontSize: 13,
    lineHeight: 18,
  },
  opBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: radius.soft,
  },
  opText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
  },
});
