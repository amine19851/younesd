import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Camera, CameraView } from 'expo-camera';
import { Radii, Space } from '@/constants/typography';
import { useActiveCamera } from '@/hooks/useActiveCamera';
import { useAppPalette } from '@/hooks/useAppPalette';
import {
  exchangePairingCode,
  pullMobileConfig,
  verifyDeviceConnection,
} from '@/services/syncService';
import { useCatalogStore } from '@/store/catalogStore';
import { showMobileToast } from '@/store/outboxUiStore';
import { useSettingsStore, type ThemePreference } from '@/store/settingsStore';
import {
  AppButton,
  AppCard,
  AppIcon,
  AppInput,
  AppText,
  SegmentedControl,
  StatusBadge,
} from '@/ui';
import { triggerHaptic } from '@/utils/haptics';
import { RTL_ROW } from '@/utils/rtl';
import { isSafeMobileTransportUrl } from '@/utils/transportSecurity';

export default function SettingsScreen() {
  const palette = useAppPalette();
  const {
    serverUrl,
    apiToken,
    deviceId,
    themePreference,
    hapticsEnabled,
    securePersistWarning,
    authError,
    ensureUniqueDeviceId,
    setSettings,
    setThemePreference,
    setHapticsEnabled,
    clearSettings,
  } = useSettingsStore();

  const catalogProductCount = useCatalogStore(s => s.catalogProductCount);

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

  // QR Pairing Scanner Modal (keeps `cameraActive` contract checked by mobileWaveM2WarehouseAndFefo.test.ts)
  const [isQrScannerOpen, setIsQrScannerOpen] = useState(false);
  const qrLockRef = useRef(false);
  const { cameraActive } = useActiveCamera({
    enabled: isQrScannerOpen,
    keepAwakeTag: 'younespos-qr-pairing',
  });

  const handleSave = (customSettings?: {
    serverUrl?: string;
    apiToken?: string;
    deviceId?: string;
  }) => {
    const finalUrl = (customSettings?.serverUrl ?? url).trim().replace(/\/+$/, '');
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

    setSettings({
      serverUrl: finalUrl || null,
      apiToken: finalToken || null,
      deviceId: finalDevId,
    });
    setUrl(null);
    setToken(null);
    setDevId(null);

    if (!customSettings) {
      triggerHaptic('success');
      showMobileToast({ message: 'تم حفظ إعدادات الربط بأمان', tone: 'success' });
    }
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
        triggerHaptic('success');
      } else {
        setStatus({ text: result.message, isError: true });
        triggerHaptic('error');
      }
      return result;
    } catch {
      const msg =
        'تعذر الوصول إلى الخادم — تأكد أن الهاتف على نفس Wi-Fi المحل وأن خيار LAN مفعّل في الحاسوب.';
      setStatus({ text: msg, isError: true });
      triggerHaptic('error');
      return { ok: false, message: msg };
    } finally {
      setIsTesting(false);
    }
  };

  const openQrScanner = async () => {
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
  };

  const handleQrScanned = async ({ data }: { data: string }) => {
    if (qrLockRef.current) return;
    qrLockRef.current = true;
    setIsQrScannerOpen(false);
    const raw = (data || '').trim();
    if (!raw) return;

    try {
      if (raw.startsWith('{')) {
        const parsed = JSON.parse(raw) as {
          serverUrl?: string;
          url?: string;
          deviceId?: string;
          device_id?: string;
          token?: string;
          apiToken?: string;
          pairingCode?: string;
          pairing_code?: string;
        };
        const resolvedUrl = (parsed.serverUrl || parsed.url || '').trim().replace(/\/+$/, '');
        const resolvedDevId = (parsed.deviceId || parsed.device_id || '').trim();
        const resolvedToken = (parsed.token || parsed.apiToken || '').trim();
        const resolvedPairingCode = (parsed.pairingCode || parsed.pairing_code || '').trim();

        if (resolvedUrl && resolvedPairingCode) {
          if (!isSafeMobileTransportUrl(resolvedUrl)) {
            setStatus({
              text: 'تم رفض رمز الاقتران: الرابط غير آمن (HTTP خارج الشبكة المحلية).',
              isError: true,
            });
            return;
          }
          setIsTesting(true);
          setStatus({ text: 'جاري استبدال رمز الاقتران المؤقت برمز دائم...', isError: false });
          try {
            const exRes = await exchangePairingCode({
              serverUrl: resolvedUrl,
              pairingCode: resolvedPairingCode,
            });
            if (!exRes.ok || !exRes.token) {
              setStatus({ text: exRes.message, isError: true });
              triggerHaptic('error');
              return;
            }
            const saved = handleSave({
              serverUrl: resolvedUrl,
              deviceId: exRes.deviceId || resolvedDevId || ensureUniqueDeviceId(),
              apiToken: exRes.token,
            });
            if (!saved) return;

            setStatus({ text: 'تم الاقتران! جاري سحب الكتالوج للعمل أوفلاين...', isError: false });
            const pullRes = await useCatalogStore
              .getState()
              .pullCatalog(resolvedUrl, exRes.token, exRes.deviceId || '', { fullSync: true });
            void pullMobileConfig();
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
          } finally {
            setIsTesting(false);
          }
          return;
        }

        if (!resolvedUrl || !resolvedToken || !resolvedDevId) {
          showMobileToast({ message: 'رمز QR غير مكتمل.', tone: 'warning' });
          return;
        }

        const saved = handleSave({
          serverUrl: resolvedUrl,
          deviceId: resolvedDevId,
          apiToken: resolvedToken,
        });
        if (!saved) return;

        setIsTesting(true);
        try {
          const verifyRes = await verifyDeviceConnection({
            serverUrl: resolvedUrl,
            deviceId: resolvedDevId,
            apiToken: resolvedToken,
          });
          if (verifyRes.ok) {
            setStatus({ text: 'تم التحقق، جاري سحب الكتالوج محلياً...', isError: false });
            const pullRes = await useCatalogStore
              .getState()
              .pullCatalog(resolvedUrl, resolvedToken, resolvedDevId, { fullSync: true });
            void pullMobileConfig();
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
        } finally {
          setIsTesting(false);
        }
        return;
      }

      if (raw.startsWith('http://') || raw.startsWith('https://')) {
        const cleaned = raw.replace(/\/+$/, '');
        handleSave({ serverUrl: cleaned });
        showMobileToast({ message: `تم تحديث رابط الخادم إلى ${cleaned}`, tone: 'info' });
        return;
      }

      showMobileToast({ message: 'رمز QR غير معروف.', tone: 'warning' });
    } catch {
      showMobileToast({ message: 'تعذر قراءة محتوى رمز QR.', tone: 'danger' });
    }
  };

  const confirmClearSettings = () => {
    Alert.alert(
      'مسح إعدادات الربط',
      'سيتم فصل هذا الهاتف عن الحاسوب ومسح رمز المصادقة. هل تريد المتابعة؟',
      [
        { text: 'إلغاء', style: 'cancel' },
        {
          text: 'مسح الإعدادات',
          style: 'destructive',
          onPress: () => {
            clearSettings();
            setUrl(null);
            setToken(null);
            setDevId(null);
            setStatus(null);
            triggerHaptic('warning');
            showMobileToast({ message: 'تم فصل الجهاز ومسح الإعدادات', tone: 'info' });
          },
        },
      ]
    );
  };

  const isPaired = Boolean(serverUrl && apiToken);

  return (
    <SafeAreaView edges={['top']} style={[styles.container, { backgroundColor: palette.bg }]}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.flexOne}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          <AppText variant="title">الإعدادات والربط</AppText>

          {/* Connection Health Summary Card */}
          <AppCard variant="elevated" style={styles.sectionCard}>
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

          {/* Appearance & Ergonomics Card */}
          <AppCard style={styles.sectionCard}>
            <AppText variant="section">المظهر والراحة البصرية</AppText>
            <SegmentedControl<ThemePreference>
              value={themePreference}
              onChange={setThemePreference}
              options={[
                { value: 'system', label: 'تلقائي', icon: 'phone' },
                { value: 'light', label: 'فاتح', icon: 'light' },
                { value: 'dark', label: 'داكن OLED', icon: 'dark' },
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
            <AppButton
              label="إغلاق"
              icon="close"
              variant="danger"
              compact
              onPress={() => setIsQrScannerOpen(false)}
            />
          </View>
          <View style={styles.qrCamBox}>
            {cameraActive ? (
              <CameraView
                facing="back"
                onBarcodeScanned={handleQrScanned}
                barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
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
  qrModal: {
    flex: 1,
    backgroundColor: '#090b10',
  },
  qrHeader: {
    padding: Space.md,
    alignItems: 'center',
    gap: Space.sm,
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
