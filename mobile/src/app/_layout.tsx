import React, { useEffect, useState } from 'react';
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import * as SystemUI from 'expo-system-ui';
import { StatusBar } from 'expo-status-bar';
import {
  ActivityIndicator,
  Appearance,
  AppState,
  I18nManager,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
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
import { confirmAndPurgeForNewEpoch } from '../services/mobileEpochGuard';
import { getOutboxStats } from '../db';
import { startMobileNetworkMonitor } from '../services/networkMonitor';
import { installGlobalCrashShield } from '../services/globalCrashShield';
import Constants from 'expo-constants';

SplashScreen.preventAutoHideAsync().catch(() => {});

// Enforce native Arabic RTL layout consistently across Android & iOS.
try {
  I18nManager.allowRTL(true);
  if (!I18nManager.isRTL) {
    I18nManager.forceRTL(true);
  }
} catch {
  // ignore in non-native environments
}

function EpochMismatchModal() {
  const palette = useAppPalette();
  const epochMismatch = useSettingsStore(s => s.epochMismatch);
  const [isPurging, setIsPurging] = useState(false);

  if (!epochMismatch) return null;

  const handleConfirmPurge = async () => {
    if (isPurging) return;
    setIsPurging(true);
    try {
      await confirmAndPurgeForNewEpoch();
    } finally {
      setIsPurging(false);
    }
  };

  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent>
      <View style={styles.epochBackdrop}>
        <View
          style={[
            styles.epochCard,
            { backgroundColor: palette.surface, borderColor: palette.amber },
          ]}>
          <Text style={[styles.epochTitle, { color: palette.text }]}>
            تم تصفير قاعدة بيانات الحاسوب للانطلاق
          </Text>
          <Text style={[styles.epochBody, { color: palette.textMuted }]}>
            توجد {epochMismatch.pendingCount} عملية معلّقة قديمة على هذا الهاتف من فترة التجربة
            السابقة. تم إيقاف الرفع التلقائي فوراً لمنع تلوّث بيانات المحل الجديدة.
          </Text>
          <Text style={[styles.epochHint, { color: palette.textMuted }]}>
            سيتم مسح بيانات التجربة القديمة من الهاتف وسحب الكتالوج النظيف مباشرة.
          </Text>
          <Pressable
            disabled={isPurging}
            onPress={() => void handleConfirmPurge()}
            style={({ pressed }) => [
              styles.epochBtn,
              {
                backgroundColor: palette.primary,
                opacity: isPurging || pressed ? 0.78 : 1,
              },
            ]}>
            {isPurging ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <Text style={styles.epochBtnText}>مسح بيانات التجربة وسحب الكتالوج النظيف</Text>
            )}
          </Pressable>
        </View>
      </View>
    </Modal>
  );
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
      <EpochMismatchModal />
      <ToastHost />
    </ThemeProvider>
  );
}

export default function TabLayout() {
  useEffect(() => {
    let active = true;
    let autoSyncInFlight = false;
    let lastForegroundSyncAt = 0;
    let currentAppState = AppState.currentState || 'active';
    const FOREGROUND_COOLDOWN_MS = 60_000;

    const runAutoSync = async (reason: 'boot' | 'reconnect' | 'foreground') => {
      if (!active || autoSyncInFlight) return;
      if (reason === 'reconnect' && currentAppState !== 'active') return;
      const now = Date.now();
      if (reason === 'foreground' && now - lastForegroundSyncAt < FOREGROUND_COOLDOWN_MS) {
        return;
      }
      const settings = useSettingsStore.getState();
      if (settings.epochMismatch) return;
      const serverUrl = settings.serverUrl?.trim();
      const apiToken = settings.apiToken?.trim();
      if (!serverUrl || !apiToken) return;

      autoSyncInFlight = true;
      lastForegroundSyncAt = now;
      try {
        const devId = settings.deviceId || settings.ensureUniqueDeviceId();
        // Config MUST land before push & pullCatalog so dbEpoch and allowExpectedStock flags apply first
        await pullMobileConfig({
          serverUrl,
          apiToken,
          deviceId: devId,
        }).catch(() => null);
        if (!active || useSettingsStore.getState().epochMismatch) return;

        const inv = useInventoryStore.getState();
        const hasPendingCounts = inv.scannedItems.some(i => !i.isSynced && !i.deadLetterReason);
        const hasPendingGhosts = inv.ghostItems.some(g => g.status === 'pending');
        const outboxStats = await getOutboxStats().catch(() => null);
        const hasPendingOutbox = (outboxStats?.pending ?? 0) > 0;
        if (hasPendingCounts || hasPendingGhosts || hasPendingOutbox) {
          await pushUnsyncedItems({ ignoreBackoff: true, autoDiscoverLan: true });
        }
        if (
          active &&
          !useSettingsStore.getState().epochMismatch &&
          useOcrQueueStore.getState().pendingDrafts.some(d => !d.permanentFailed)
        ) {
          await flushPendingOcrQueue().catch(() => null);
        }
        if (!active || useSettingsStore.getState().epochMismatch) return;
        const latestSettings = useSettingsStore.getState();
        const freshUrl = latestSettings.serverUrl?.trim();
        const freshToken = latestSettings.apiToken?.trim();
        if (!freshUrl || !freshToken) return;
        const freshDevId = latestSettings.deviceId || latestSettings.ensureUniqueDeviceId();
        await useCatalogStore
          .getState()
          .pullCatalog(freshUrl, freshToken, freshDevId, { fullSync: false })
          .catch(() => null);
      } catch {
        // Auto-sync errors are non-fatal; data stays safely persisted locally
      } finally {
        autoSyncInFlight = false;
      }
    };

    const uninstallCrashShield = installGlobalCrashShield({
      version: Constants.expoConfig?.version ?? '1.4.0',
      buildCode: Constants.expoConfig?.android?.versionCode ?? 9,
    });

    const stopNetworkMonitor = startMobileNetworkMonitor({
      onReconnect: () => {
        if (currentAppState === 'active') {
          void runAutoSync('reconnect');
        }
      },
    });

    const appStateSub = AppState.addEventListener('change', nextState => {
      currentAppState = nextState;
      if (nextState === 'background') {
        useCatalogStore.getState().cancelCatalogSync();
      } else if (nextState === 'active') {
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
  epochBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.72)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  epochCard: {
    width: '100%',
    maxWidth: 420,
    borderRadius: 20,
    borderWidth: 1.5,
    padding: 20,
    gap: 12,
  },
  epochTitle: {
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'right',
  },
  epochBody: {
    fontSize: 14,
    lineHeight: 22,
    textAlign: 'right',
  },
  epochHint: {
    fontSize: 13,
    lineHeight: 20,
    textAlign: 'right',
  },
  epochBtn: {
    marginTop: 4,
    minHeight: 48,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  epochBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
    textAlign: 'center',
  },
});
