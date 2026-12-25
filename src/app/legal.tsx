import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import React, { useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { HeaderToolbar } from '@/components/HeaderToolbar';
import { SafeScreen } from '@/components/SafeScreen';
import { PRIVACY_SECTIONS, TERMS_SECTIONS } from '@/constants/legalContent';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { openSupportForm, SUPPORT_FORM_URL } from '@/utils/moderationActions';

type LegalTab = 'privacy' | 'terms';

export default function LegalScreen() {
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  const { colors } = useAppTheme();
  const [activeTab, setActiveTab] = useState<LegalTab>(tab === 'terms' ? 'terms' : 'privacy');

  const sections = activeTab === 'privacy' ? PRIVACY_SECTIONS : TERMS_SECTIONS;

  return (
    <SafeScreen>
      <Stack.Screen
        options={{
          title: activeTab === 'privacy' ? '隐私政策' : '用户协议与社区规范',
        }}
      />
      {Platform.OS === 'ios' ? (
        <HeaderToolbar
          placement="right"
          items={[
            {
              key: 'close',
              label: '关闭',
              sfIcon: 'xmark',
              accessibilityLabel: '关闭',
              onPress: () => router.back(),
            },
          ]}
        />
      ) : null}

      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content}>
        <View style={[styles.segmentWrap, { backgroundColor: colors.surface2 }]}>
          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              setActiveTab('privacy');
            }}
            style={[styles.segmentBtn, activeTab === 'privacy' && { backgroundColor: colors.card }]}
          >
            <Text
              style={[
                typography.body,
                {
                  color: activeTab === 'privacy' ? colors.textPrimary : colors.textSecondary,
                  fontWeight: activeTab === 'privacy' ? '600' : '400',
                },
              ]}
            >
              隐私政策
            </Text>
          </Pressable>
          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              setActiveTab('terms');
            }}
            style={[styles.segmentBtn, activeTab === 'terms' && { backgroundColor: colors.card }]}
          >
            <Text
              style={[
                typography.body,
                {
                  color: activeTab === 'terms' ? colors.textPrimary : colors.textSecondary,
                  fontWeight: activeTab === 'terms' ? '600' : '400',
                },
              ]}
            >
              用户协议 (EULA)
            </Text>
          </Pressable>
        </View>

        <View style={[styles.card, { backgroundColor: colors.card }]}>
          {sections.map((section, idx) => (
            <View key={section.heading} style={idx > 0 ? styles.sectionSpacing : undefined}>
              <Text
                style={[
                  typography.body,
                  { color: colors.textPrimary, fontWeight: '600', marginBottom: 6 },
                ]}
              >
                {section.heading}
              </Text>
              <Text style={[typography.body, { color: colors.textSecondary, lineHeight: 22 }]}>
                {section.body}
              </Text>
            </View>
          ))}
        </View>
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            void openSupportForm();
          }}
          style={({ pressed }) => [
            styles.supportCard,
            { backgroundColor: colors.card, opacity: pressed ? 0.7 : 1 },
          ]}
        >
          <Ionicons name="chatbox-ellipses-outline" size={18} color={colors.brand} />
          <View style={styles.supportMeta}>
            <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '600' }]}>
              问题反馈与内容举报
            </Text>
            <Text style={[typography.metadata, { color: colors.textSecondary }]} numberOfLines={1}>
              {SUPPORT_FORM_URL}
            </Text>
          </View>
          <Ionicons name="open-outline" size={16} color={colors.textTertiary} />
        </Pressable>
      </ScrollView>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: spacing.lg,
    paddingBottom: 40,
    gap: spacing.lg,
  },
  segmentWrap: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: radius.pill,
  },
  segmentBtn: {
    flex: 1,
    height: 36,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    borderRadius: radius.card,
    padding: spacing.lg,
  },
  sectionSpacing: {
    marginTop: spacing.lg,
  },
  supportCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderRadius: radius.card,
    padding: spacing.lg,
  },
  supportMeta: {
    flex: 1,
    gap: 2,
  },
});
