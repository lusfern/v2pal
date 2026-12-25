import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { auth, buildSolanaSiwsMessage } from '@/api';
import { signinSharedStyles } from '@/components/signin/SigninSharedUi';
import {
  cancelPendingPhantomRequest,
  connectPhantom,
  isPhantomInstalled,
  PHANTOM_APP_STORE_URL,
  PHANTOM_PLAY_STORE_URL,
  PhantomWalletError,
  signMessageWithPhantom,
} from '@/services/solana/phantom';
import { useAuth } from '@/store/AuthProvider';
import { useCloseSignin } from '@/components/signin/useCloseSignin';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing, typography } from '@/theme/tokens';
import { openExternalUrl } from '@/utils/externalLink';

export type SolanaLoginStage = 'connecting' | 'nonce' | 'signing' | 'verifying';

const PHANTOM_BUTTON_BG = '#ab9ff2';
const PHANTOM_BUTTON_FG = '#1A1A1B';

const SOLANA_STAGE_LABELS: Record<SolanaLoginStage, string> = {
  connecting: '正在连接 Phantom 钱包...',
  nonce: '正在获取签名凭证...',
  signing: '请在 Phantom 中确认签名...',
  verifying: '正在验证钱包登录...',
};

interface UseSolanaSigninParams {
  isAccountSubmitting: boolean;
  getSigninHost: () => string | undefined;
  onBeforeStart: () => void;
  onRequire2fa: (payload: { once: string; signinHost?: string }) => void;
}

export function useSolanaSignin({
  isAccountSubmitting,
  getSigninHost,
  onBeforeStart,
  onRequire2fa,
}: UseSolanaSigninParams) {
  const closeSignin = useCloseSignin();
  const { loginWithWebSession } = useAuth();
  const isMountedRef = useRef(true);
  const [phantomInstalled, setPhantomInstalled] = useState(false);
  const [solanaStage, setSolanaStage] = useState<SolanaLoginStage | null>(null);
  const solanaStageRef = useRef<SolanaLoginStage | null>(null);
  const [solanaError, setSolanaError] = useState<string | null>(null);

  const updateSolanaStage = useCallback((nextStage: SolanaLoginStage | null) => {
    solanaStageRef.current = nextStage;
    setSolanaStage(nextStage);
  }, []);

  const paramsRef = useRef({ isAccountSubmitting, getSigninHost, onBeforeStart, onRequire2fa });
  useEffect(() => {
    paramsRef.current = { isAccountSubmitting, getSigninHost, onBeforeStart, onRequire2fa };
  }, [isAccountSubmitting, getSigninHost, onBeforeStart, onRequire2fa]);

  useEffect(() => {
    return () => {
      isMountedRef.current = false;
      cancelPendingPhantomRequest();
    };
  }, []);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    let active = true;

    const refreshPhantomInstalled = () => {
      void isPhantomInstalled().then((installed) => {
        if (active) {
          setPhantomInstalled(installed);
        }
      });
    };

    refreshPhantomInstalled();
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        refreshPhantomInstalled();
      }
    });

    return () => {
      active = false;
      sub.remove();
    };
  }, []);

  const clearSolanaError = useCallback(() => {
    setSolanaError(null);
  }, []);

  const handlePhantomLoginRef = useRef<
    (options?: { preferUniversalLink?: boolean }) => Promise<void>
  >(async () => {});

  const handlePhantomLogin = useCallback(
    async (options?: { preferUniversalLink?: boolean }) => {
      if (
        solanaStageRef.current !== null ||
        paramsRef.current.isAccountSubmitting ||
        Platform.OS === 'web'
      ) {
        return;
      }
      void Haptics.selectionAsync();

      paramsRef.current.onBeforeStart();
      setSolanaError(null);
      updateSolanaStage('connecting');

      try {
        const phantomSession = await connectPhantom({
          preferUniversalLink: options?.preferUniversalLink,
        });
        if (!isMountedRef.current) return;

        updateSolanaStage('nonce');
        const nonceData = await auth.solanaNonce({
          signinHost: paramsRef.current.getSigninHost(),
        });
        if (!isMountedRef.current) return;

        const siwsMessage = buildSolanaSiwsMessage(nonceData, phantomSession.publicKey);

        updateSolanaStage('signing');
        const { signatureHex } = await signMessageWithPhantom(phantomSession, siwsMessage, {
          preferUniversalLink: options?.preferUniversalLink,
        });
        if (!isMountedRef.current) return;

        updateSolanaStage('verifying');
        const result = await auth.solanaSignin({
          publicKey: phantomSession.publicKey,
          message: siwsMessage,
          signatureHex,
          signinHost: nonceData.signinHost,
        });
        if (!isMountedRef.current) return;

        if (result.requires2fa) {
          void Haptics.selectionAsync();
          paramsRef.current.onRequire2fa({
            once: result.once,
            signinHost: result.signinHost,
          });
          return;
        }

        await loginWithWebSession({
          username: result.session.username,
          avatar: result.session.avatar,
          once: result.session.once,
          cookie: result.session.cookie,
        });
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        closeSignin();
      } catch (err) {
        if (!isMountedRef.current) return;
        if (err instanceof PhantomWalletError && err.cancelled) {
          return;
        }
        if (
          err instanceof PhantomWalletError &&
          err.code === 'NOT_INSTALLED' &&
          !options?.preferUniversalLink
        ) {
          Alert.alert(
            '未能唤起 Phantom 钱包',
            '请确认已安装 Phantom 并导入已绑定 V2EX 账号的 Solana 钱包。',
            [
              { text: '取消', style: 'cancel' },
              {
                text: '通过网页链接尝试',
                onPress: () => void handlePhantomLoginRef.current({ preferUniversalLink: true }),
              },
              {
                text: '下载 Phantom',
                onPress: () =>
                  void openExternalUrl(
                    Platform.OS === 'ios' ? PHANTOM_APP_STORE_URL : PHANTOM_PLAY_STORE_URL,
                  ),
              },
            ],
          );
          return;
        }
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        setSolanaError(err instanceof Error ? err.message : 'Phantom 钱包登录失败，请重试');
      } finally {
        if (isMountedRef.current) {
          updateSolanaStage(null);
        }
      }
    },
    [closeSignin, loginWithWebSession, updateSolanaStage],
  );

  useEffect(() => {
    handlePhantomLoginRef.current = handlePhantomLogin;
  }, [handlePhantomLogin]);

  return {
    phantomInstalled,
    solanaStage,
    solanaError,
    clearSolanaError,
    handlePhantomLogin,
  };
}

interface SolanaSigninSectionProps {
  phantomInstalled: boolean;
  solanaStage: SolanaLoginStage | null;
  solanaError: string | null;
  submittingAccount: boolean;
  onLogin: () => void;
}

export function SolanaSigninSection({
  phantomInstalled,
  solanaStage,
  solanaError,
  submittingAccount,
  onLogin,
}: SolanaSigninSectionProps) {
  const { colors } = useAppTheme();
  if (Platform.OS === 'web' || !phantomInstalled) return null;

  const solanaBusy = solanaStage !== null;
  const canCancelWait = solanaStage === 'connecting' || solanaStage === 'signing';

  return (
    <View style={styles.solanaSection}>
      {solanaError ? (
        <View
          style={[
            signinSharedStyles.errorBox,
            {
              backgroundColor: `${colors.alert}14`,
              borderColor: `${colors.alert}40`,
            },
          ]}
        >
          <Text
            style={[typography.metadata, signinSharedStyles.errorText, { color: colors.alert }]}
          >
            {solanaError}
          </Text>
        </View>
      ) : null}

      <Pressable
        onPress={onLogin}
        disabled={solanaBusy || submittingAccount}
        accessibilityRole="button"
        accessibilityLabel="使用 Phantom 钱包登录"
        style={({ pressed }) => [
          signinSharedStyles.secondaryBtn,
          styles.phantomBtn,
          {
            opacity: pressed || solanaBusy || submittingAccount ? 0.7 : 1,
          },
        ]}
      >
        {solanaBusy ? (
          <>
            <ActivityIndicator size="small" color={PHANTOM_BUTTON_FG} />
            <Text style={[typography.button, { color: PHANTOM_BUTTON_FG }]}>
              {SOLANA_STAGE_LABELS[solanaStage]}
            </Text>
          </>
        ) : (
          <>
            <Ionicons name="wallet-outline" size={16} color={PHANTOM_BUTTON_FG} />
            <Text style={[typography.button, { color: PHANTOM_BUTTON_FG }]}>
              使用 Phantom 钱包登录
            </Text>
          </>
        )}
      </Pressable>

      {canCancelWait ? (
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            cancelPendingPhantomRequest();
          }}
          hitSlop={8}
          style={({ pressed }) => [styles.solanaCancelBtn, { opacity: pressed ? 0.65 : 1 }]}
        >
          <Text style={[typography.metadata, { color: colors.textSecondary }]}>取消等待</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  solanaSection: {
    gap: spacing.sm,
  },
  phantomBtn: {
    backgroundColor: PHANTOM_BUTTON_BG,
    borderColor: PHANTOM_BUTTON_BG,
  },
  solanaCancelBtn: {
    alignSelf: 'center',
    paddingVertical: 2,
    paddingHorizontal: spacing.sm,
  },
});
