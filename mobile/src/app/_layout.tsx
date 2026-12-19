import React, { useEffect } from 'react';
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { Appearance, I18nManager, StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AnimatedSplashOverlay } from '@/components/animated-icon';
import AppTabs from '@/components/app-tabs';
import { AppErrorBoundary } from '@/components/error-boundary';
import { ToastHost } from '@/ui';
import { useAppPalette } from '../hooks/useAppPalette';
import { useSettingsStore } from '../store/settingsStore';
import { useCatalogStore } from '../store/catalogStore';
import { useInventoryStore } from '../store/inventoryStore';
import { pullMobileConfig, pushUnsyncedItems } from '../services/syncService';
import { getOutboxStats } from '../db';
import { startMobileNetworkMonitor } from '../services/networkMonitor';

SplashScreen.preventAutoHideAsync().catch(() => {});

// Allow native RTL layouts; individual screens use explicit RTL_ROW/RTL_ALIGN rules to avoid double-flipping.
try {
  I18nManager.allowRTL(true);
} catch {
  // ignore in non-native environments
}

function RootShell() {
  const palette = useAppPalette();
  const themePreference = useSettingsStore(s => s.themePreference);

  useEffect(() => {
    try {
      Appearance.setColorScheme(themePreference === 'system' ? 'unspecified' : themePreference);
    } catch {
      // ignore on platforms without programmatic Appearance control
    }
  }, [themePreference]);

  const navTheme = palette.isDark
    ? {
        ...DarkTheme,
        colors: {
          ...DarkTheme.colors,
          background: palette.bg,
          card: palette.tabBarBg,
          text: palette.text,
          border: palette.border,
          primary: palette.primary,
        },
      }
    : {
        ...DefaultTheme,
        colors: {
          ...DefaultTheme.colors,
          background: palette.bg,
          card: palette.tabBarBg,
          text: palette.text,
          border: palette.border,
          primary: palette.primary,
        },
      };

  return (
    <ThemeProvider value={navTheme}>
      <StatusBar style={palette.isDark ? 'light' : 'dark'} />
      <AnimatedSplashOverlay />
      <AppTabs />
      <ToastHost />
    </ThemeProvider>
  );
}

export default function TabLayout() {
  useEffect(() => {
    let active = true;
    const stopNetworkMonitor = startMobileNetworkMonitor({
      onReconnect: async () => {
        if (!active) return;
        const { serverUrl, apiToken } = useSettingsStore.getState();
        if (!serverUrl || !apiToken) return;
        const hasPendingCounts = useInventoryStore
          .getState()
          .scannedItems.some(i => !i.isSynced && !i.deadLetterReason);
        const outboxStats = await getOutboxStats().catch(() => null);
        const hasPendingOutbox = (outboxStats?.pending ?? 0) > 0;
        if (hasPendingCounts || hasPendingOutbox) {
          await pushUnsyncedItems({ ignoreBackoff: true });
        }
        void pullMobileConfig();
      },
    });

    const boot = async () => {
      const token = await useSettingsStore.getState().hydrateSecureToken();
      await Promise.all([
        useCatalogStore.getState().hydrateFromSqlite().catch(() => {}),
        useInventoryStore.getState().hydrateFromSqlite().catch(() => {}),
      ]);
      if (active && token && useSettingsStore.getState().serverUrl) {
        void pullMobileConfig();
      }
    };
    void boot();
    return () => {
      active = false;
      stopNetworkMonitor();
    };
  }, []);

  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <AppErrorBoundary>
          <RootShell />
        </AppErrorBoundary>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});
