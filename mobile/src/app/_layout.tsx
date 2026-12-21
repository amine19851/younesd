import React, { useEffect } from 'react';
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import * as SystemUI from 'expo-system-ui';
import { StatusBar } from 'expo-status-bar';
import { Appearance, AppState, I18nManager, StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AnimatedSplashOverlay } from '@/components/animated-icon';
import AppTabs from '@/components/app-tabs';
import { AppErrorBoundary } from '@/components/error-boundary';
import { ToastHost } from '@/ui';
import { preloadAndroidIconFont } from '@/ui/AppIcon';
import { useAppPalette } from '../hooks/useAppPalette';
import { useSettingsStore } from '../store/settingsStore';
import { useCatalogStore } from '../store/catalogStore';
import { useInventoryStore } from '../store/inventoryStore';
import { useOcrQueueStore } from '../store/ocrQueueStore';
import {
  flushPendingOcrQueue,
  pullMobileConfig,
  pushUnsyncedItems,
} from '../services/syncService';
import { getOutboxStats } from '../db';
import { startMobileNetworkMonitor } from '../services/networkMonitor';
import { installGlobalCrashShield } from '../services/globalCrashShield';
import Constants from 'expo-constants';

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

  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(palette.bg).catch(() => {});
  }, [palette.bg]);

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
    let autoSyncInFlight = false;
    let lastForegroundSyncAt = 0;
    const FOREGROUND_COOLDOWN_MS = 60_000;

    const runAutoSync = async (reason: 'boot' | 'reconnect' | 'foreground') => {
      if (!active || autoSyncInFlight) return;
      const now = Date.now();
      if (reason === 'foreground' && now - lastForegroundSyncAt < FOREGROUND_COOLDOWN_MS) {
        return;
      }
      const settings = useSettingsStore.getState();
      const serverUrl = settings.serverUrl?.trim();
      const apiToken = settings.apiToken?.trim();
      if (!serverUrl || !apiToken) return;

      autoSyncInFlight = true;
      lastForegroundSyncAt = now;
      try {
        const inv = useInventoryStore.getState();
        const hasPendingCounts = inv.scannedItems.some(i => !i.isSynced && !i.deadLetterReason);
        const hasPendingGhosts = inv.ghostItems.some(g => g.status === 'pending');
        const outboxStats = await getOutboxStats().catch(() => null);
        const hasPendingOutbox = (outboxStats?.pending ?? 0) > 0;
        if (hasPendingCounts || hasPendingGhosts || hasPendingOutbox) {
          await pushUnsyncedItems({ ignoreBackoff: true, autoDiscoverLan: true });
        }
        if (active && useOcrQueueStore.getState().pendingDrafts.length > 0) {
          await flushPendingOcrQueue().catch(() => null);
        }
        if (!active) return;
        const latestSettings = useSettingsStore.getState();
        const freshUrl = latestSettings.serverUrl?.trim();
        const freshToken = latestSettings.apiToken?.trim();
        if (!freshUrl || !freshToken) return;
        const devId = latestSettings.deviceId || latestSettings.ensureUniqueDeviceId();
        // Config MUST land before pullCatalog so allowExpectedStock / allowStockLookup flags apply on page 0
        await pullMobileConfig({
          serverUrl: freshUrl,
          apiToken: freshToken,
          deviceId: devId,
        }).catch(() => null);
        if (!active) return;
        await useCatalogStore
          .getState()
          .pullCatalog(freshUrl, freshToken, devId, { fullSync: false })
          .catch(() => null);
      } catch {
        // Auto-sync errors are non-fatal; data stays safely persisted locally
      } finally {
        autoSyncInFlight = false;
      }
    };

    const uninstallCrashShield = installGlobalCrashShield({
      version: Constants.expoConfig?.version ?? '1.3.3',
      buildCode: Constants.expoConfig?.android?.versionCode ?? 8,
    });

    const stopNetworkMonitor = startMobileNetworkMonitor({
      onReconnect: () => {
        void runAutoSync('reconnect');
      },
    });

    const appStateSub = AppState.addEventListener('change', nextState => {
      if (nextState === 'active') {
        void runAutoSync('foreground');
      }
    });

    const boot = async () => {
      try {
        void preloadAndroidIconFont();
        const token = await useSettingsStore
          .getState()
          .hydrateSecureToken()
          .catch(() => null);
        await Promise.all([
          useCatalogStore.getState().hydrateFromSqlite().catch(() => {}),
          useInventoryStore.getState().hydrateFromSqlite().catch(() => {}),
          useOcrQueueStore.getState().hydrateFromSqlite().catch(() => {}),
        ]);
        if (active && token && useSettingsStore.getState().serverUrl) {
          void runAutoSync('boot');
        }
      } catch {
        // Cold-boot hydration errors must never produce an unhandled promise rejection
      }
    };
    void boot();
    return () => {
      active = false;
      uninstallCrashShield();
      stopNetworkMonitor();
      appStateSub.remove();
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
