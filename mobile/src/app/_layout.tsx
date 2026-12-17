import React, { useEffect } from 'react';
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { I18nManager, useColorScheme } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AnimatedSplashOverlay } from '@/components/animated-icon';
import AppTabs from '@/components/app-tabs';
import { AppErrorBoundary } from '@/components/error-boundary';
import { useSettingsStore } from '../store/settingsStore';
import { useCatalogStore } from '../store/catalogStore';
import { useInventoryStore } from '../store/inventoryStore';
import { pullMobileConfig, pushUnsyncedItems } from '../services/syncService';
import { getOutboxStats } from '../db';
import { startMobileNetworkMonitor } from '../services/networkMonitor';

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
