import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import Constants from 'expo-constants';
import { Camera, CameraView, type BarcodeSettings } from 'expo-camera';
import { Radii, Space } from '@/constants/typography';
import { getOutboxStats } from '@/db';
import { useActiveCamera } from '@/hooks/useActiveCamera';
import { useAppPalette } from '@/hooks/useAppPalette';
import { CatalogSyncProgressBanner } from '@/components/CatalogSyncProgressBanner';
import {
  clearDiagnosticEntries,
  formatDiagnosticReport,
  loadDiagnosticEntries,
  type DiagnosticLogEntry,
} from '@/services/diagnosticLogger';
import { discoverMovedLanServer } from '@/services/lanDiscovery';
import {
  exchangePairingCode,
  fetchMobileExpiringBatches,
  fetchMobilePurchaseOrders,
  pullMobileConfig,
  pushUnsyncedItems,
  verifyDeviceConnection,
} from '@/services/syncService';
import { useCatalogStore } from '@/store/catalogStore';
import { useInventoryStore } from '@/store/inventoryStore';
import { useOcrQueueStore } from '@/store/ocrQueueStore';
import { showMobileToast } from '@/store/outboxUiStore';
import type { MobileThemePreset } from '@/constants/palette';
import {
  useSettingsStore,
  type MobileSoundProfile,
  type ThemePreference,
} from '@/store/settingsStore';
import {
  AppButton,
  AppCard,
  AppIcon,
  AppInput,
  AppText,
  BrandMark,
  SegmentedControl,
  StatusBadge,
} from '@/ui';
import { triggerHaptic } from '@/utils/haptics';
import { playScanFeedbackSound } from '@/utils/scanSound';
import { normalizeServerOriginUrl, parseMobileQrPayload } from '@/utils/pairingQr';
import { RTL_ROW } from '@/utils/rtl';
import { isSafeMobileTransportUrl } from '@/utils/transportSecurity';

const QR_BARCODE_SCANNER_SETTINGS: BarcodeSettings = {
  barcodeTypes: ['qr'],
};

export default function SettingsScreen() {
  const palette = useAppPalette();
  const router = useRouter();
  const { autoScanQr } = useLocalSearchParams<{ autoScanQr?: string }>();
  const autoScanHandledRef = useRef(false);
  const serverUrl = useSettingsStore(s => s.serverUrl);
  const apiToken = useSettingsStore(s => s.apiToken);
  const deviceId = useSettingsStore(s => s.deviceId);
  const serverFingerprint = useSettingsStore(s => s.serverFingerprint);
  const themePreference = useSettingsStore(s => s.themePreference);
  const themePreset = useSettingsStore(s => s.themePreset);
  const hapticsEnabled = useSettingsStore(s => s.hapticsEnabled);
  const scanSoundEnabled = useSettingsStore(s => s.scanSoundEnabled);
  const soundProfile = useSettingsStore(s => s.soundProfile);
  const soundVolume = useSettingsStore(s => s.soundVolume);
  const securePersistWarning = useSettingsStore(s => s.securePersistWarning);
  const authError = useSettingsStore(s => s.authError);
  const ensureUniqueDeviceId = useSettingsStore(s => s.ensureUniqueDeviceId);
  const setSettings = useSettingsStore(s => s.setSettings);
  const setThemePreference = useSettingsStore(s => s.setThemePreference);
  const setThemePreset = useSettingsStore(s => s.setThemePreset);
  const setHapticsEnabled = useSettingsStore(s => s.setHapticsEnabled);
  const setScanSoundEnabled = useSettingsStore(s => s.setScanSoundEnabled);
  const setSoundProfile = useSettingsStore(s => s.setSoundProfile);
  const setSoundVolume = useSettingsStore(s => s.setSoundVolume);
  const clearSettings = useSettingsStore(s => s.clearSettings);

  const catalogProductCount = useCatalogStore(s => s.catalogProductCount);
  const unsyncedCountsTotal = useInventoryStore(
    s => s.scannedItems.filter(i => !i.isSynced && !i.deadLetterReason).length
  );
  const pendingOcrTotal = useOcrQueueStore(s => s.pendingDrafts.length);
  const appVersion = Constants.expoConfig?.version ?? '1.5.0';
  const appBuildCode = Constants.expoConfig?.android?.versionCode ?? 12;
  const [diagEntries, setDiagEntries] = useState<DiagnosticLogEntry[]>([]);
  const [showDiagLogs, setShowDiagLogs] = useState(false);

  useEffect(() => {
    let active = true;
    void loadDiagnosticEntries()
      .then(entries => {
        if (active) setDiagEntries(entries);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!deviceId) {
      ensureUniqueDeviceId();
    }
  }, [deviceId, ensureUniqueDeviceId]);

  const [draftUrl, setUrl] = useState<string | null>(null);
  const [draftToken, setToken] = useState<string | null>(null);
  const [draftDevId, setDevId] = useState<string | null>(null);
  const url = draftUrl ?? serverUrl ?? '';
  const token = draftToken ?? apiToken ?? '';
  const devId = draftDevId ?? deviceId ?? '';

  const [status, setStatus] = useState<{ text: string; isError: boolean } | null>(null);
  const [isTesting, setIsTesting] = useState(false);
  const [isDiscoveringLan, setIsDiscoveringLan] = useState(false);

  // QR Pairing Scanner Modal (keeps `cameraActive` contract checked by mobileWaveM2WarehouseAndFefo.test.ts)
  const [isQrScannerOpen, setIsQrScannerOpen] = useState(false);
  const [qrTorchEnabled, setQrTorchEnabled] = useState(false);
  const resetQrTorch = useCallback(() => setQrTorchEnabled(false), []);
  const qrLockRef = useRef(false);
  const { cameraActive } = useActiveCamera({
    enabled: isQrScannerOpen,
    keepAwakeTag: 'younespos-qr-pairing',
    onDeactivate: resetQrTorch,
  });

  const getPendingUnsyncedTotal = async (): Promise<number> => {
    const inv = useInventoryStore.getState();
    const unsyncedCounts = inv.scannedItems.filter(i => !i.isSynced && !i.deadLetterReason).length;
    const pendingGhosts = inv.ghostItems.filter(g => g.status === 'pending').length;
    const outboxStats = await getOutboxStats().catch(() => null);
    return unsyncedCounts + pendingGhosts + (outboxStats?.pending ?? 0);
  };

  const commitSaveSettings = (finalUrl: string, finalToken: string, finalDevId: string, silent: boolean) => {
    setSettings({
      serverUrl: finalUrl || null,
      apiToken: finalToken || null,
      deviceId: finalDevId,
    });
    setUrl(null);
    setToken(null);
    setDevId(null);

    if (!silent) {
      triggerHaptic('success');
      showMobileToast({ message: 'تم حفظ إعدادات الربط بأمان', tone: 'success' });
    }
  };

  const handleSave = (customSettings?: {
    serverUrl?: string;
    apiToken?: string;
    deviceId?: string;
  }) => {
    const rawUrl = (customSettings?.serverUrl ?? url).trim();
    const normalizedOrigin = rawUrl ? normalizeServerOriginUrl(rawUrl) : '';
    const finalUrl = (normalizedOrigin || rawUrl).replace(/\/+$/, '');
    const finalToken = (customSettings?.apiToken ?? token).trim();
    const finalDevId = (customSettings?.deviceId ?? devId).trim() || ensureUniqueDeviceId();

    if (finalUrl && !/^https?:\/\/.+/i.test(finalUrl)) {
      showMobileToast({
        message: 'يجب أن يبدأ رابط الخادم بـ http:// أو https://',
        tone: 'danger',
      });
      return false;
    }

    if (finalUrl && !isSafeMobileTransportUrl(finalUrl)) {
      setStatus({
        text: 'تم رفض الرابط: يُسمح بـ HTTP فقط لعناوين الشبكة المحلية (192.168.x.x). للاتصال خارج المحل استخدم HTTPS.',
        isError: true,
      });
      triggerHaptic('error');
      return false;
    }

    const prevOrigin = (serverUrl || '').trim().replace(/\/+$/, '');
    const isChangingServerManually =
      !customSettings && Boolean(prevOrigin) && Boolean(finalUrl) && prevOrigin !== finalUrl;

    if (isChangingServerManually) {
      void getPendingUnsyncedTotal().then(pendingTotal => {
        if (pendingTotal > 0) {
          Alert.alert(
            'توجد عمليات لم تُزامن بعد',
            `لديك ${pendingTotal} عملية معلّقة على الخادم السابق (${prevOrigin}). يُنصح بمزامنتها قبل تغيير عنوان الخادم.`,
            [
              { text: 'إلغاء', style: 'cancel' },
              {
                text: 'مزامنة الآن أولاً',
                onPress: () => {
                  void pushUnsyncedItems({ ignoreBackoff: true, autoDiscoverLan: true }).then(res => {
                    showMobileToast({
                      message: res.ok
                        ? `تمت مزامنة ${res.syncedCount} عنصر بنجاح`
                        : res.error || 'تعذرت المزامنة قبل تغيير الخادم',
                      tone: res.ok ? 'success' : 'danger',
                    });
                  });
                },
              },
              {
                text: 'تغيير الخادم على أي حال',
                style: 'destructive',
                onPress: () => commitSaveSettings(finalUrl, finalToken, finalDevId, false),
              },
            ]
          );
        } else {
          commitSaveSettings(finalUrl, finalToken, finalDevId, false);
        }
      });
      return true;
    }

    commitSaveSettings(finalUrl, finalToken, finalDevId, Boolean(customSettings));
    return true;
  };

  const runVerification = async (override?: {
    serverUrl?: string;
    apiToken?: string;
    deviceId?: string;
  }) => {
    const targetUrl = (override?.serverUrl ?? url).trim().replace(/\/+$/, '');
    const targetToken = (override?.apiToken ?? token).trim();
    const targetDevId = (override?.deviceId ?? devId).trim() || ensureUniqueDeviceId();

    if (!targetUrl) {
      setStatus({ text: 'يرجى إدخال رابط الخادم أولاً.', isError: true });
      return { ok: false, message: 'رابط الخادم غير مضبوط' };
    }
    if (!isSafeMobileTransportUrl(targetUrl)) {
      const msg =
        'يُمنع الاتصال عبر HTTP خارج الشبكة المحلية (LAN). استخدم عنوان Wi-Fi محلي أو HTTPS.';
      setStatus({ text: msg, isError: true });
      return { ok: false, message: msg };
    }

    setIsTesting(true);
    setStatus({ text: 'جاري التحقق من الخادم وصلاحية الجهاز...', isError: false });
    try {
      const result = await verifyDeviceConnection({
        serverUrl: targetUrl,
        apiToken: targetToken,
        deviceId: targetDevId,
      });
      if (result.ok) {
        // Auto-persist verified connection settings so user doesn't lose them
        handleSave({ serverUrl: targetUrl, apiToken: targetToken, deviceId: targetDevId });
        setStatus({ text: result.message, isError: false });
        void pullMobileConfig();
        playScanFeedbackSound('checkout');
        triggerHaptic('success');
      } else {
        setStatus({ text: result.message, isError: true });
        playScanFeedbackSound('error');
        triggerHaptic('error');
      }
      return result;
    } catch {
      const msg =
        'تعذر الوصول إلى الخادم — تأكد أن الهاتف على نفس Wi-Fi المحل وأن خيار LAN مفعّل في الحاسوب.';
      setStatus({ text: msg, isError: true });
      playScanFeedbackSound('error');
      triggerHaptic('error');
      return { ok: false, message: msg };
    } finally {
      setIsTesting(false);
    }
  };

  const openQrScanner = useCallback(async () => {
    try {
      const { status: camStatus } = await Camera.requestCameraPermissionsAsync();
      if (camStatus !== 'granted') {
        showMobileToast({
          message: 'يلزم منح إذن الكاميرا لمسح رمز الاقتران QR.',
          tone: 'warning',
        });
        return;
      }
      qrLockRef.current = false;
      setIsQrScannerOpen(true);
    } catch {
      showMobileToast({ message: 'تعذر فتح الكاميرا على هذا الجهاز.', tone: 'danger' });
    }
  }, []);

  useEffect(() => {
    if (autoScanQr === '1' && !autoScanHandledRef.current) {
      autoScanHandledRef.current = true;
      router.setParams({ autoScanQr: undefined });
      void openQrScanner();
    }
  }, [autoScanQr, openQrScanner, router]);

  const handleDiscoverLanServer = async () => {
    if (isDiscoveringLan || isTesting) return;
    setIsDiscoveringLan(true);
    setStatus({ text: 'جاري البحث السريع عن عنوان الحاسوب الجديد على شبكة Wi-Fi...', isError: false });
    try {
      const res = await discoverMovedLanServer({
        previousServerUrl: url || serverUrl,
        apiToken: token || apiToken,
        deviceId: devId || deviceId,
        ignoreCooldown: true,
      });
      if (res.found && res.serverUrl) {
        setUrl(null);
        triggerHaptic('success');
        setStatus({
          text: `✅ تم العثور على الحاسوب وتحديث الرابط تلقائياً إلى ${res.serverUrl}`,
          isError: false,
        });
        showMobileToast({
          message: `تم تحديث عنوان الحاسوب تلقائياً إلى ${res.serverUrl}`,
          tone: 'success',
        });
        void pullMobileConfig({ serverUrl: res.serverUrl });
      } else {
        triggerHaptic('warning');
        setStatus({
          text: 'لم يُعثر على الخادم على الشبكة الفرعية — تأكد أن الحاسوب مفتوح وأن Wi-Fi (LAN) مفعّل.',
          isError: true,
        });
      }
    } catch {
      triggerHaptic('error');
      setStatus({
        text: 'تعذر البحث على الشبكة المحلية — تأكد من اتصال Wi-Fi.',
        isError: true,
      });
    } finally {
      setIsDiscoveringLan(false);
    }
  };

  const handleQrScanned = async ({ data }: { data: string }) => {
    if (qrLockRef.current) return;
    qrLockRef.current = true;
    setIsQrScannerOpen(false);
    const parsedQr = parseMobileQrPayload(data);

    if (parsedQr.kind === 'rejected') {
      triggerHaptic('warning');
      setStatus({ text: parsedQr.message, isError: true });
      showMobileToast({ message: parsedQr.message, tone: 'warning', durationMs: 4200 });
      return;
    }

    if (parsedQr.kind === 'server_url_only') {
      handleSave({ serverUrl: parsedQr.serverUrl });
      showMobileToast({
        message: `تم تحديث رابط الخادم إلى ${parsedQr.serverUrl}`,
        tone: 'info',
      });
      return;
    }

    if (parsedQr.kind === 'pairing_v2') {
      setIsTesting(true);
      setStatus({ text: 'جاري استبدال رمز الاقتران المؤقت برمز دائم...', isError: false });
      try {
        const exRes = await exchangePairingCode({
          serverUrl: parsedQr.serverUrl,
          pairingCode: parsedQr.pairingCode,
          ...(parsedQr.deviceId ? { deviceId: parsedQr.deviceId } : {}),
          ...(parsedQr.deviceName ? { deviceName: parsedQr.deviceName } : {}),
        });
        if (!exRes.ok || !exRes.token) {
          setStatus({ text: exRes.message, isError: true });
          triggerHaptic('error');
          return;
        }
        const finalDevId = exRes.deviceId || parsedQr.deviceId || ensureUniqueDeviceId();
        const saved = handleSave({
          serverUrl: parsedQr.serverUrl,
          deviceId: finalDevId,
          apiToken: exRes.token,
        });
        if (!saved) return;

        setStatus({ text: 'تم الاقتران! جاري سحب الإعدادات والكتالوج أوفلاين...', isError: false });
        // Sequential sync avoids 4-way SQLite write contention and ensures scaleConfig lands before page 0
        await pullMobileConfig({
          serverUrl: parsedQr.serverUrl,
          apiToken: exRes.token,
          deviceId: finalDevId,
        }).catch(() => null);
        const pullRes = await useCatalogStore
          .getState()
          .pullCatalog(parsedQr.serverUrl, exRes.token, finalDevId, {
            fullSync: true,
            restartFromZero: true,
          });
        await fetchMobilePurchaseOrders().catch(() => null);
        await fetchMobileExpiringBatches({ days: 90, location: 'all' }).catch(() => null);
        triggerHaptic('success');
        if (pullRes.success) {
          setStatus({
            text: `تم الاقتران بنجاح وتحميل ${pullRes.count} صنف للعمل بدون إنترنت.`,
            isError: false,
          });
          showMobileToast({
            message: `تم ربط الهاتف وسحب ${pullRes.count} صنف بنجاح`,
            tone: 'success',
          });
        } else {
          setStatus({
            text: `تم الاقتران بنجاح، لكن تعذر سحب الكتالوج الآن (${pullRes.error || 'خطأ شبكة'}).`,
            isError: true,
          });
        }
      } catch (err) {
        triggerHaptic('error');
        setStatus({
          text: err instanceof Error ? err.message : 'حدث خطأ أثناء الاقتران وسحب الكتالوج.',
          isError: true,
        });
      } finally {
        setIsTesting(false);
      }
      return;
    }

    // pairing_legacy
    const saved = handleSave({
      serverUrl: parsedQr.serverUrl,
      deviceId: parsedQr.deviceId,
      apiToken: parsedQr.token,
    });
    if (!saved) return;

    setIsTesting(true);
    try {
      const verifyRes = await verifyDeviceConnection({
        serverUrl: parsedQr.serverUrl,
        deviceId: parsedQr.deviceId,
        apiToken: parsedQr.token,
      });
      if (verifyRes.ok) {
        setStatus({ text: 'تم التحقق، جاري سحب الإعدادات والكتالوج...', isError: false });
        await pullMobileConfig({
          serverUrl: parsedQr.serverUrl,
          apiToken: parsedQr.token,
          deviceId: parsedQr.deviceId,
        }).catch(() => null);
        const pullRes = await useCatalogStore
          .getState()
          .pullCatalog(parsedQr.serverUrl, parsedQr.token, parsedQr.deviceId, {
            fullSync: true,
            restartFromZero: true,
          });
        await fetchMobilePurchaseOrders().catch(() => null);
        await fetchMobileExpiringBatches({ days: 90, location: 'all' }).catch(() => null);
        triggerHaptic('success');
        setStatus({
          text: pullRes.success
            ? `تم الربط بنجاح وتحميل ${pullRes.count} صنف للعمل أوفلاين.`
            : verifyRes.message,
          isError: false,
        });
        showMobileToast({ message: 'تم ربط الهاتف بالحاسوب بنجاح', tone: 'success' });
      } else {
        setStatus({ text: verifyRes.message, isError: true });
        triggerHaptic('error');
      }
    } catch (err) {
      triggerHaptic('error');
      setStatus({
        text: err instanceof Error ? err.message : 'حدث خطأ أثناء التحقق وسحب الكتالوج.',
        isError: true,
      });
    } finally {
      setIsTesting(false);
    }
  };

  const executeClearSettings = () => {
    clearSettings();
    setUrl(null);
    setToken(null);
    setDevId(null);
    setStatus(null);
    triggerHaptic('warning');
    showMobileToast({ message: 'تم فصل الجهاز ومسح الإعدادات', tone: 'info' });
  };

  const confirmClearSettings = () => {
    void getPendingUnsyncedTotal().then(pendingTotal => {
      if (pendingTotal > 0) {
        Alert.alert(
          'تحذير: توجد بيانات لم تُرفع للحاسوب',
          `لديك ${pendingTotal} عملية غير متزامنة (جرد / استلام / تحويل / أصناف مجهولة). فصل الهاتف الآن سيوقف رفعها حتى تعيد الربط.`,
          [
            { text: 'إلغاء', style: 'cancel' },
            {
              text: 'مزامنة الآن أولاً',
              onPress: () => {
                void pushUnsyncedItems({ ignoreBackoff: true, autoDiscoverLan: true }).then(res => {
                  showMobileToast({
                    message: res.ok
                      ? `تمت مزامنة ${res.syncedCount} عنصر بنجاح`
                      : res.error || 'تعذرت المزامنة حالياً',
                    tone: res.ok ? 'success' : 'danger',
                  });
                });
              },
            },
            {
              text: 'فصل ومسح على أي حال',
              style: 'destructive',
              onPress: executeClearSettings,
            },
          ]
        );
        return;
      }

      Alert.alert(
        'مسح إعدادات الربط',
        'سيتم فصل هذا الهاتف عن الحاسوب ومسح رمز المصادقة. هل تريد المتابعة؟',
        [
          { text: 'إلغاء', style: 'cancel' },
          {
            text: 'مسح الإعدادات',
            style: 'destructive',
            onPress: executeClearSettings,
          },
        ]
      );
    });
  };

  const isPaired = Boolean(serverUrl && apiToken);

  return (
    <SafeAreaView edges={['top']} style={[styles.container, { backgroundColor: palette.bg }]}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flexOne}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          <AppText variant="title">الإعدادات والربط</AppText>

          {/* Connection Radar Summary Card (UI-PRO-1) */}
          <AppCard
            variant="elevated"
            accentColor={isPaired ? palette.emerald : palette.amber}
            style={styles.sectionCard}
          >
            <View style={[styles.healthHeader, { flexDirection: RTL_ROW }]}>
              <View
                style={[
                  styles.healthIcon,
                  {
                    backgroundColor: isPaired ? palette.emeraldSoftBg : palette.amberSoftBg,
                  },
                ]}
              >
                <AppIcon
                  name={isPaired ? 'shield' : 'wifiOff'}
                  size={24}
                  color={isPaired ? palette.emerald : palette.amber}
                />
              </View>
              <View style={styles.flexOne}>
                <AppText variant="section">
                  {isPaired ? 'الهاتف مقترن بالحاسوب' : 'الهاتف غير مرتبط بعد'}
                </AppText>
                <AppText variant="caption" tone="muted" numberOfLines={1}>
                  {serverUrl || 'امسح رمز QR من الحاسوب للبدء خلال 15 ثانية'}
                </AppText>
              </View>
              <StatusBadge
                label={`${catalogProductCount} صنف`}
                tone={catalogProductCount > 0 ? 'emerald' : 'neutral'}
              />
            </View>

            <AppButton
              label="مسح رمز QR من الحاسوب للإقران السريع"
              icon="qr"
              variant="primary"
              fullWidth
              loading={isTesting}
              onPress={() => void openQrScanner()}
            />
          </AppCard>

          {authError ? (
            <AppCard variant="danger" style={styles.alertCard}>
              <AppText variant="captionBold" style={{ color: palette.dangerSoftText }}>
                {authError.message}
              </AppText>
            </AppCard>
          ) : null}

          {securePersistWarning ? (
            <AppCard variant="amber" style={styles.alertCard}>
              <AppText variant="captionBold" style={{ color: palette.amberSoftText }}>
                {securePersistWarning}
              </AppText>
            </AppCard>
          ) : null}

          {status ? (
            <AppCard variant={status.isError ? 'danger' : 'primary'} style={styles.alertCard}>
              <AppText
                variant="captionBold"
                style={{
                  color: status.isError ? palette.dangerSoftText : palette.primarySoftText,
                }}
              >
                {status.text}
              </AppText>
            </AppCard>
          ) : null}

          {/* Appearance & Ergonomics Card (UI-PRO-1 Studio Theme Presets) */}
          <AppCard accentColor={palette.primary} style={styles.sectionCard}>
            <AppText variant="section">المظهر والهوية البصرية (Obsidian Emerald Pro)</AppText>
            <SegmentedControl<ThemePreference>
              value={themePreference}
              onChange={setThemePreference}
              options={[
                { value: 'dark', label: 'داكن OLED', icon: 'dark' },
                { value: 'light', label: 'نهاري', icon: 'light' },
                { value: 'system', label: 'تلقائي', icon: 'phone' },
              ]}
            />
            <SegmentedControl<MobileThemePreset>
              value={themePreset}
              onChange={nextPreset => {
                setThemePreset(nextPreset);
                if (nextPreset === 'nordic-daylight') {
                  setThemePreference('light');
                } else {
                  setThemePreference('dark');
                }
              }}
              options={[
                { value: 'obsidian-emerald', label: 'زمردي Pro' },
                { value: 'nordic-daylight', label: 'نهاري' },
                { value: 'royal-indigo', label: 'نيلي ملكي' },
                { value: 'tactile-gloves', label: 'ميداني' },
              ]}
            />
            <View style={[styles.switchRow, { flexDirection: RTL_ROW }]}>
              <View style={styles.flexOne}>
                <AppText variant="bodyMedium">الاهتزاز اللمسي عند المسح والأزرار</AppText>
                <AppText variant="caption" tone="muted">
                  تأكيد لمسي فوري عند قراءة الباركود أو وقوع خطأ
                </AppText>
              </View>
              <Switch
                value={hapticsEnabled}
                onValueChange={setHapticsEnabled}
                trackColor={{ false: palette.borderStrong, true: palette.primary }}
                thumbColor="#ffffff"
              />
            </View>
          </AppCard>

          {/* Audio & Supermarket Chime Control Card (AUD-360-1) */}
          <AppCard accentColor={palette.primary} style={styles.sectionCard}>
            <View style={[styles.switchRow, { flexDirection: RTL_ROW }]}>
              <View style={styles.flexOne}>
                <AppText variant="section">الصوتيات ونغمة الماسح (PCM 44.1kHz)</AppText>
                <AppText variant="caption" tone="muted">
                  تشغيل نغمة ليزر أصلية واضحة عند المسح والمستودع والمراجعة وOCR
                </AppText>
              </View>
              <Switch
                value={scanSoundEnabled}
                onValueChange={enabled => {
                  setScanSoundEnabled(enabled);
                  if (enabled) {
                    playScanFeedbackSound('success', { ignoreDisabled: true });
                  }
                }}
                trackColor={{ false: palette.borderStrong, true: palette.primary }}
                thumbColor="#ffffff"
              />
            </View>

            <SegmentedControl<MobileSoundProfile>
              value={soundProfile}
              onChange={next => {
                setSoundProfile(next);
                playScanFeedbackSound('success', { ignoreDisabled: true, profileOverride: next });
              }}
              options={[
                { value: 'zebra-laser', label: 'ليزر Zebra' },
                { value: 'crystal-pos', label: 'بلورية' },
                { value: 'industrial-warehouse', label: 'مستودع قوية' },
              ]}
            />

            <View style={[styles.btnRow, { flexDirection: RTL_ROW }]}>
              {([50, 75, 85, 100] as const).map(vol => {
                const active = soundVolume === vol;
                return (
                  <Pressable
                    key={vol}
                    accessibilityRole="button"
                    accessibilityLabel={`شدة الصوت ${vol}%`}
                    onPress={() => {
                      setSoundVolume(vol);
                      playScanFeedbackSound('success', {
                        ignoreDisabled: true,
                        volumeOverride: vol,
                      });
                    }}
                    style={[
                      styles.volChip,
                      {
                        backgroundColor: active ? palette.primary : palette.surfaceMuted,
                        borderColor: active ? palette.primary : palette.border,
                      },
                    ]}
                  >
                    <AppText
                      variant="captionBold"
                      tabularNums
                      style={{ color: active ? '#ffffff' : palette.text }}
                    >
                      {vol}%
                    </AppText>
                  </Pressable>
                );
              })}
            </View>

            <View style={[styles.btnRow, { flexDirection: RTL_ROW }]}>
              <AppButton
                label="تجربة نجاح"
                variant="emerald"
                compact
                onPress={() => playScanFeedbackSound('success', { ignoreDisabled: true })}
                style={styles.flexOne}
              />
              <AppButton
                label="تجربة تنبيه"
                variant="soft"
                compact
                onPress={() => playScanFeedbackSound('warning', { ignoreDisabled: true })}
                style={styles.flexOne}
              />
              <AppButton
                label="تجربة خطأ"
                variant="danger"
                compact
                onPress={() => playScanFeedbackSound('error', { ignoreDisabled: true })}
                style={styles.flexOne}
              />
            </View>
          </AppCard>

          {/* Manual Server Credentials Card */}
          <AppCard style={styles.sectionCard}>
            <AppText variant="section">إعدادات الخادم اليدوية</AppText>
            <AppInput
              label="رابط الخادم (LAN IP أو HTTPS)"
              icon="wifi"
              value={url}
              onChangeText={setUrl}
              placeholder="http://192.168.1.50:3000"
              autoCapitalize="none"
              autoCorrect={false}
              ltr
              mono
            />
            <AppInput
              label="معرّف الجهاز (Device ID)"
              icon="phone"
              value={devId}
              onChangeText={setDevId}
              placeholder="device-expo-xxxxxx"
              autoCapitalize="none"
              autoCorrect={false}
              ltr
              mono
            />
            <AppInput
              label="رمز المصادقة (API Token)"
              icon="shield"
              value={token}
              onChangeText={setToken}
              placeholder="أدخل رمز الجهاز أو امسح QR"
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
              allowToggleSecret
              ltr
              mono
            />

            <View style={[styles.btnRow, { flexDirection: RTL_ROW }]}>
              <AppButton
                label="حفظ"
                icon="check"
                variant="primary"
                onPress={() => handleSave()}
                style={styles.flexOne}
              />
              <AppButton
                label="فحص الاتصال"
                icon="wifi"
                variant="emerald"
                loading={isTesting}
                onPress={() => void runVerification()}
                style={styles.flexOne}
              />
            </View>

            {isPaired ? (
              <AppButton
                label="تغيير IP الراوتر؟ بحث تلقائي عن الحاسوب على Wi-Fi"
                icon="search"
                variant="soft"
                compact
                fullWidth
                loading={isDiscoveringLan}
                onPress={() => void handleDiscoverLanServer()}
              />
            ) : null}
          </AppCard>

          {/* Live Catalog Sync Progress Banner */}
          <CatalogSyncProgressBanner />

          {/* About & Diagnostics Card */}
          <AppCard style={styles.sectionCard}>
            <View style={[styles.healthHeader, { flexDirection: RTL_ROW }]}>
              <BrandMark size={44} elevated />
              <View style={styles.flexOne}>
                <AppText variant="section">YounesPOS Mobile</AppText>
                <AppText variant="caption" tone="muted">
                  الإصدار v{appVersion} (Build {appBuildCode}) • SQLite Offline Engine
                </AppText>
              </View>
              <StatusBadge label={`v${appVersion}`} tone="primary" />
            </View>
            <View style={[styles.diagGrid, { flexDirection: RTL_ROW }]}>
              <View style={[styles.diagBox, { backgroundColor: palette.surfaceMuted }]}>
                <AppText variant="bodyBold" tabularNums align="center">
                  {catalogProductCount}
                </AppText>
                <AppText variant="micro" tone="muted" align="center">
                  الكتالوج
                </AppText>
              </View>
              <View style={[styles.diagBox, { backgroundColor: palette.surfaceMuted }]}>
                <AppText variant="bodyBold" tabularNums align="center">
                  {unsyncedCountsTotal}
                </AppText>
                <AppText variant="micro" tone="muted" align="center">
                  جرد معلق
                </AppText>
              </View>
              <View style={[styles.diagBox, { backgroundColor: palette.surfaceMuted }]}>
                <AppText variant="bodyBold" tabularNums align="center">
                  {pendingOcrTotal}
                </AppText>
                <AppText variant="micro" tone="muted" align="center">
                  فواتير OCR
                </AppText>
              </View>
            </View>
            {serverFingerprint ? (
              <AppText variant="mono" tone="muted" numberOfLines={1}>
                Server Fingerprint: {serverFingerprint}
              </AppText>
            ) : null}

            {/* Local Crash & Diagnostics Blackbox */}
            <View style={[styles.btnRow, { flexDirection: RTL_ROW }]}>
              <AppButton
                label={
                  diagEntries.length > 0
                    ? `سجل التشخيص (${diagEntries.length})`
                    : 'سجل التشخيص (سليم)'
                }
                icon={diagEntries.length > 0 ? 'warning' : 'shield'}
                variant="soft"
                compact
                style={styles.flexOne}
                onPress={() => {
                  void loadDiagnosticEntries()
                    .then(entries => {
                      setDiagEntries(entries);
                      setShowDiagLogs(prev => !prev);
                    })
                    .catch(() => {});
                }}
              />
              <AppButton
                label="مشاركة التقرير"
                icon="sync"
                variant="secondary"
                compact
                onPress={() => {
                  const report = formatDiagnosticReport({
                    appVersion,
                    buildCode: appBuildCode,
                    catalogCount: catalogProductCount,
                    serverFingerprint,
                  });
                  void Share.share({
                    title: 'YounesPOS Mobile Diagnostics',
                    message: report,
                  }).catch(() => {});
                }}
              />
            </View>
            {showDiagLogs ? (
              <View style={[styles.diagLogBox, { backgroundColor: palette.surfaceMuted }]}>
                {diagEntries.length === 0 ? (
                  <AppText variant="caption" tone="muted">
                    لا توجد أخطاء مسجلة — التطبيق يعمل باستقرار تام.
                  </AppText>
                ) : (
                  <>
                    {diagEntries.slice(0, 8).map(entry => (
                      <View key={entry.id} style={styles.diagLogItem}>
                        <AppText variant="micro" tone={entry.level === 'fatal' || entry.level === 'error' ? 'danger' : 'muted'}>
                          [{entry.level.toUpperCase()}] {entry.source} • {entry.at.slice(11, 19)}
                        </AppText>
                        <AppText variant="caption" numberOfLines={2}>
                          {entry.message}
                        </AppText>
                      </View>
                    ))}
                    <AppButton
                      label="مسح سجل التشخيص"
                      icon="delete"
                      variant="ghost"
                      compact
                      onPress={() => {
                        void clearDiagnosticEntries()
                          .then(() => {
                            setDiagEntries([]);
                            showMobileToast({ message: 'تم مسح سجل التشخيص المحلي', tone: 'info' });
                          })
                          .catch(() => {});
                      }}
                    />
                  </>
                )}
              </View>
            ) : null}
          </AppCard>

          {/* Danger Zone */}
          <AppCard variant="muted" style={styles.sectionCard}>
            <AppText variant="captionBold" tone="danger">
              منطقة الخطر
            </AppText>
            <AppButton
              label="فصل الجهاز ومسح إعدادات الربط"
              icon="delete"
              variant="danger"
              fullWidth
              compact
              onPress={confirmClearSettings}
            />
          </AppCard>
        </ScrollView>
      </KeyboardAvoidingView>

      {/* QR Pairing Camera Modal */}
      <Modal
        visible={isQrScannerOpen}
        animationType="slide"
        onRequestClose={() => setIsQrScannerOpen(false)}
      >
        <SafeAreaView style={styles.qrModal}>
          <View style={[styles.qrHeader, { flexDirection: RTL_ROW }]}>
            <AppText variant="section" tone="inverse" style={styles.flexOne}>
              امسح رمز QR من شاشة الحاسوب
            </AppText>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={qrTorchEnabled ? 'إيقاف الفلاش' : 'تشغيل الفلاش'}
              onPress={() => {
                triggerHaptic('light');
                setQrTorchEnabled(v => !v);
              }}
              style={[
                styles.qrTorchBtn,
                {
                  backgroundColor: qrTorchEnabled
                    ? 'rgba(250, 204, 21, 0.25)'
                    : 'rgba(255, 255, 255, 0.14)',
                },
              ]}
            >
              <AppIcon
                name={qrTorchEnabled ? 'flashOn' : 'flashOff'}
                size={20}
                color={qrTorchEnabled ? '#fde047' : '#ffffff'}
              />
            </Pressable>
            <AppButton
              label="إغلاق"
              icon="close"
              variant="danger"
              compact
              onPress={() => {
                setQrTorchEnabled(false);
                setIsQrScannerOpen(false);
              }}
            />
          </View>
          <View style={styles.qrCamBox}>
            {cameraActive ? (
              <CameraView
                facing="back"
                enableTorch={qrTorchEnabled}
                onBarcodeScanned={handleQrScanned}
                barcodeScannerSettings={QR_BARCODE_SCANNER_SETTINGS}
                style={StyleSheet.absoluteFill}
              />
            ) : null}
            <View pointerEvents="none" style={styles.qrFrameWrap}>
              <View style={styles.qrFrame} />
            </View>
          </View>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  flexOne: {
    flex: 1,
  },
  scrollContent: {
    padding: Space.md,
    gap: Space.md,
    paddingBottom: 32,
  },
  sectionCard: {
    gap: Space.sm + 2,
  },
  alertCard: {
    padding: 12,
  },
  healthHeader: {
    alignItems: 'center',
    gap: Space.sm,
  },
  healthIcon: {
    width: 48,
    height: 48,
    borderRadius: Radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  switchRow: {
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingTop: 4,
  },
  btnRow: {
    gap: Space.sm,
  },
  volChip: {
    flex: 1,
    minHeight: 38,
    borderRadius: Radii.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  diagGrid: {
    gap: 8,
  },
  diagBox: {
    flex: 1,
    borderRadius: Radii.md,
    paddingVertical: 8,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  diagLogBox: {
    borderRadius: Radii.md,
    padding: 10,
    gap: 8,
  },
  diagLogItem: {
    gap: 2,
  },
  qrModal: {
    flex: 1,
    backgroundColor: '#090b10',
  },
  qrHeader: {
    padding: Space.md,
    alignItems: 'center',
    gap: Space.sm,
  },
  qrTorchBtn: {
    width: 44,
    height: 44,
    borderRadius: Radii.md,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  qrCamBox: {
    flex: 1,
    position: 'relative',
  },
  qrFrameWrap: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qrFrame: {
    width: 240,
    height: 240,
    borderRadius: Radii.xl,
    borderWidth: 3,
    borderColor: '#6366f1',
    backgroundColor: 'transparent',
  },
});
