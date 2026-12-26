import type { ObserveErrorBoundaryFallbackProps } from 'expo-observe';
import * as SplashScreen from 'expo-splash-screen';
import React, { useEffect } from 'react';
import { Pressable, StyleSheet, Text, useColorScheme, View } from 'react-native';

export function ObserveErrorFallback({ error, resetError }: ObserveErrorBoundaryFallbackProps) {
  useEffect(() => {
    void SplashScreen.hideAsync().catch(() => {});
  }, []);

  const isDark = useColorScheme() === 'dark';
  const errorMessage =
    __DEV__ && error instanceof Error ? error.message : __DEV__ && error ? String(error) : null;

  return (
    <View style={[styles.container, isDark ? styles.containerDark : styles.containerLight]}>
      <View style={[styles.card, isDark ? styles.cardDark : styles.cardLight]}>
        <Text style={[styles.title, isDark ? styles.titleDark : styles.titleLight]}>
          页面出现了异常
        </Text>
        <Text style={[styles.subtitle, isDark ? styles.subtitleDark : styles.subtitleLight]}>
          错误已自动记录，你可以尝试重新加载应用界面。
        </Text>
        {errorMessage ? (
          <Text
            style={[styles.devError, isDark ? styles.devErrorDark : styles.devErrorLight]}
            numberOfLines={6}
          >
            {errorMessage}
          </Text>
        ) : null}
        <Pressable
          onPress={resetError}
          style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
          accessibilityRole="button"
          accessibilityLabel="重新加载"
        >
          <Text style={styles.buttonText}>重新加载</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  containerLight: {
    backgroundColor: '#F2F2F7',
  },
  containerDark: {
    backgroundColor: '#000000',
  },
  card: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
  },
  cardLight: {
    backgroundColor: '#FFFFFF',
  },
  cardDark: {
    backgroundColor: '#1C1C1E',
  },
  title: {
    fontSize: 18,
    fontWeight: '600',
    marginBottom: 8,
    textAlign: 'center',
  },
  titleLight: {
    color: '#111111',
  },
  titleDark: {
    color: '#F2F2F7',
  },
  subtitle: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    marginBottom: 20,
  },
  subtitleLight: {
    color: '#6E6E73',
  },
  subtitleDark: {
    color: '#AEAEB2',
  },
  devError: {
    width: '100%',
    fontSize: 12,
    lineHeight: 16,
    padding: 10,
    borderRadius: 8,
    marginBottom: 20,
  },
  devErrorLight: {
    color: '#B91C1C',
    backgroundColor: '#FEE2E2',
  },
  devErrorDark: {
    color: '#FCA5A5',
    backgroundColor: '#3B1219',
  },
  button: {
    backgroundColor: '#007AFF',
    paddingHorizontal: 24,
    paddingVertical: 11,
    borderRadius: 999,
  },
  buttonPressed: {
    opacity: 0.8,
  },
  buttonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '600',
  },
});
