import { router, useNavigation } from 'expo-router';
import { useCallback } from 'react';

export function useCloseSignin() {
  const navigation = useNavigation();

  return useCallback(() => {
    // 登录请求可能在用户已经关闭页面后才完成。
    if (!navigation.isFocused()) return;
    if (router.canGoBack()) {
      router.back();
    } else {
      // 刷新或冷启动后，登录页可能是栈中唯一的页面。
      router.replace('/');
    }
  }, [navigation]);
}
