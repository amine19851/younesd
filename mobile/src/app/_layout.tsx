import React, { useEffect } from 'react';
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { I18nManager, useColorScheme } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AnimatedSplashOverlay } from '@/components/animated-icon';
import AppTabs from '@/components/app-tabs';
import { AppErrorBoundary } from '@/components/error-boundary';
import { useSettingsStore } from '../store/settingsStore';
import { pullMobileConfig } from '../services/syncService';

SplashScreen.preventAutoHideAsync().catch(() => {});

// Allow native RTL layouts; individual screens use explicit direction/flex rules to avoid double-flipping.
try {
  I18nManager.allowRTL(true);
} catch {
  // ignore in non-native environments
}

export default function TabLayout() {
  const colorScheme = useColorScheme();
  useEffect(() => {
    let active = true;
    const boot = async () => {
      const token = await useSettingsStore.getState().hydrateSecureToken();
      if (active && token && useSettingsStore.getState().serverUrl) {
        void pullMobileConfig();
      }
    };
    void boot();
    return () => {
      active = false;
    };
  }, []);

  return (
    <SafeAreaProvider>
      <AppErrorBoundary>
        <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
          <AnimatedSplashOverlay />
          <AppTabs />
        </ThemeProvider>
      </AppErrorBoundary>
    </SafeAreaProvider>
  );
}
