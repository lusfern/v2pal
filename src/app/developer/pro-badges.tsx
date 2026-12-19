import Ionicons from '@react-native-vector-icons/ionicons';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ProBadge } from '@/components/ProBadge';
import { ReplyItem } from '@/components/ReplyItem';
import { DeveloperScreen } from '@/dev/DeveloperScreen';
import { useAppTheme } from '@/theme/ThemeProvider';
import { darkColors, lightColors, radius, spacing } from '@/theme/tokens';

const names = ['普通', '铜', '银', '金', '玫瑰金', '坦桑石', '钻石'];

export default function ProBadgePreviewScreen() {
  const { colors, typography } = useAppTheme();
  const [selected, setSelected] = useState(5);

  return (
    <DeveloperScreen title="PRO 徽章预览">
      <Text style={[styles.caption, typography.metadata, { color: colors.textSecondary }]}>
        点按等级，查看下方的评论效果。
      </Text>
      <View style={[styles.card, { backgroundColor: colors.card }]}>
        <View style={styles.row}>
          <View style={styles.name}>
            <Text style={[typography.sectionHeader, { color: colors.textSecondary }]}>等级</Text>
          </View>
          <View style={[styles.column, styles.light]}>
            <Text style={[typography.sectionHeader, { color: lightColors.textSecondary }]}>
              浅色
            </Text>
          </View>
          <View style={[styles.column, styles.dark]}>
            <Text style={[typography.sectionHeader, { color: darkColors.textSecondary }]}>
              深色
            </Text>
          </View>
        </View>
        {names.map((name, index) => {
          const tier = index + 1;
          const active = selected === tier;
          return (
            <Pressable
              key={tier}
              accessibilityRole="radio"
              accessibilityLabel={`${tier} 级，${name}`}
              accessibilityState={{ checked: active }}
              onPress={() => setSelected(tier)}
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}
            >
              <View
                style={[styles.name, { backgroundColor: active ? colors.surface2 : colors.card }]}
              >
                <Text style={[typography.username, { color: colors.textPrimary, flexShrink: 1 }]}>
                  {tier} · {name}
                </Text>
                {active ? <Ionicons name="checkmark" size={16} color={colors.brand} /> : null}
              </View>
              <View style={[styles.column, styles.light]}>
                <ProBadge tier={tier} colorScheme="light" />
              </View>
              <View style={[styles.column, styles.dark]}>
                <ProBadge tier={tier} colorScheme="dark" />
              </View>
            </Pressable>
          );
        })}
      </View>
      <Text style={[styles.section, typography.sectionHeader, { color: colors.textSecondary }]}>
        评论预览
      </Text>
      <View style={styles.card}>
        <ReplyItem
          reply={{
            id: 1,
            created: 0,
            createdText: '刚刚',
            member: { username: 'V2Pal', isPro: true, proTier: selected },
            content: `我用的是「${names[selected - 1]}」徽章。`,
          }}
          isOp
          floor={1}
          hideBottomBorder
        />
      </View>
    </DeveloperScreen>
  );
}

const styles = StyleSheet.create({
  caption: { marginHorizontal: spacing.xs, marginBottom: spacing.md },
  card: { borderRadius: radius.card, overflow: 'hidden' },
  row: { flexDirection: 'row', minHeight: 44 },
  name: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  column: {
    width: '28%',
    minWidth: 62,
    alignItems: 'center',
    justifyContent: 'center',
  },
  light: { backgroundColor: lightColors.card },
  dark: { backgroundColor: darkColors.card },
  pressed: { opacity: 0.7 },
  section: { marginTop: spacing.xxl, marginBottom: spacing.sm, marginLeft: spacing.xs },
});
