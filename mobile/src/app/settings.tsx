import React, { useEffect, useRef, useState } from 'react';
import {
  StyleSheet,
  TextInput,
  View,
  Text,
  TouchableOpacity,
  Modal,
  Alert,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  I18nManager,
  ActivityIndicator,
  useColorScheme,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CameraView, Camera } from 'expo-camera';
import { getMobilePalette } from '@/constants/theme';
import { useActiveCamera } from '../hooks/useActiveCamera';
import { useSettingsStore } from '../store/settingsStore';
import { useCatalogStore } from '../store/catalogStore';
import {
  exchangePairingCode,
  pullMobileConfig,
  verifyDeviceConnection,
} from '../services/syncService';

const RTL_ROW = I18nManager.isRTL ? 'row' : 'row-reverse';

function isPrivateLanOrHttps(rawUrl: string): boolean {
  const lower = rawUrl.trim().toLowerCase();
  if (lower.startsWith('https://')) return true;
  if (!lower.startsWith('http://')) return false;
  return /^http:\/\/(192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|127\.0\.0\.1|localhost|[\w-]+\.local)(:\d+)?(\/|$)/i.test(
    lower
  );
}

export default function SettingsScreen() {
  const scheme = useColorScheme();
  const palette = getMobilePalette(scheme);
  const {
    serverUrl,
    apiToken,
    deviceId,
    securePersistWarning,
    authError,
    ensureUniqueDeviceId,
    setSettings,
    clearSettings,
  } = useSettingsStore();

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

  // QR Pairing Scanner Modal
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
      Alert.alert('رابط غير صالح', 'يجب أن يبدأ رابط الخادم بـ http:// أو https://');
      return false;
    }

    setSettings({
      serverUrl: finalUrl,
      apiToken: finalToken,
      deviceId: finalDevId,
    });
    setUrl(null);
    setToken(null);
    setDevId(null);

    if (finalUrl && !isPrivateLanOrHttps(finalUrl)) {
      setStatus({
        text: '⚠️ تم الحفظ، لكن الرابط يستخدم HTTP خارج الشبكة المحلية؛ يفضّل HTTPS لحماية البيانات.',
        isError: false,
      });
    } else {
      setStatus({ text: '✅ تم حفظ الإعدادات بنجاح', isError: false });
    }
    return true;
  };

  const handleClear = () => {
    clearSettings();
    setUrl(null);
    setToken(null);
    setDevId(null);
    setStatus({ text: 'تم مسح الإعدادات', isError: false });
  };

  const testConnection = async (overrides?: {
    serverUrl?: string;
    apiToken?: string;
    deviceId?: string;
  }) => {
    const targetUrl = (overrides?.serverUrl ?? url).trim().replace(/\/+$/, '');
    const targetToken = (overrides?.apiToken ?? token).trim();
    const targetDevId = (overrides?.deviceId ?? devId).trim() || ensureUniqueDeviceId();

    setIsTesting(true);
    setStatus({ text: 'جاري التحقق من الاتصال والمصادقة...', isError: false });
    const res = await verifyDeviceConnection({
      serverUrl: targetUrl,
      apiToken: targetToken,
      deviceId: targetDevId,
    });
    setIsTesting(false);
    setStatus({ text: res.message, isError: !res.ok });
    if (res.ok) {
      await pullMobileConfig({
        serverUrl: targetUrl,
        apiToken: targetToken,
        deviceId: targetDevId,
      });
    }
    return res;
  };

  const openQrScanner = async () => {
    try {
      const { status: perm } = await Camera.requestCameraPermissionsAsync();
      if (perm !== 'granted') {
        Alert.alert('تنبيه', 'إذن استخدام الكاميرا مطلوب لمسح رمز الربط.');
        return;
      }
      qrLockRef.current = false;
      setIsQrScannerOpen(true);
    } catch {
      Alert.alert('خطأ', 'تعذر تشغيل الكاميرا.');
    }
  };

  const handleQrScanned = async ({ data }: { data: string }) => {
    if (qrLockRef.current) return;
    qrLockRef.current = true;
    setIsQrScannerOpen(false);
    const raw = (data || '').trim();
    if (!raw) return;

    try {
      if (raw.startsWith('{') && raw.endsWith('}')) {
        const parsed = JSON.parse(raw) as {
          type?: string;
          serverUrl?: string;
          url?: string;
          deviceId?: string;
          device_id?: string;
          deviceName?: string;
          pairingCode?: string;
          code?: string;
          token?: string;
          apiToken?: string;
        };

        const resolvedUrl = (parsed.serverUrl || parsed.url || '').trim().replace(/\/+$/, '');
        const resolvedDevId = (parsed.deviceId || parsed.device_id || '').trim();
        const pairingCode = (parsed.pairingCode || parsed.code || '').trim();
        const resolvedToken = (parsed.token || parsed.apiToken || '').trim();

        // M1-B temporary one-time pairing code QR (exchanged safely over HTTPS/LAN for permanent token)
        if (resolvedUrl && pairingCode) {
          setIsTesting(true);
          setStatus({ text: 'جاري استبدال رمز الاقتران المؤقت وتأمين الجهاز...', isError: false });
          const exRes = await exchangePairingCode({
            serverUrl: resolvedUrl,
            pairingCode,
            deviceId: resolvedDevId || ensureUniqueDeviceId(),
            deviceName: parsed.deviceName,
          });
          if (!exRes.ok || !exRes.token) {
            setIsTesting(false);
            setStatus({ text: exRes.message, isError: true });
            Alert.alert('فشل الاقتران المؤقت', exRes.message);
            return;
          }
          setUrl(null);
          setToken(null);
          setDevId(null);
          const verifyRes = await testConnection({
            serverUrl: resolvedUrl,
            deviceId: exRes.deviceId,
            apiToken: exRes.token,
          });
          if (verifyRes.ok) {
            setStatus({ text: 'تم التحقق، جاري سحب الكتالوج محلياً...', isError: false });
            const pullRes = await useCatalogStore
              .getState()
              .pullCatalog(resolvedUrl, exRes.token, exRes.deviceId || '', { fullSync: true });
            if (pullRes.success && pullRes.count === 0) {
              Alert.alert(
                'تم الاقتران (كتالوج فارغ)',
                `${verifyRes.message}\n\nتنبيه: الكتالوج أعاد 0 أصناف. تأكد من وجود أصناف مسجلة على الخادم.`
              );
            } else if (pullRes.success) {
              Alert.alert(
                'تم الاقتران بنجاح',
                `${verifyRes.message}\nتم تحميل ${pullRes.count} صنف للعمل بدون إنترنت.`
              );
            } else {
              Alert.alert(
                'تم الاقتران',
                `${verifyRes.message}\nتعذر سحب الكتالوج الآن (${pullRes.error || 'خطأ شبكة'}) — يمكنك سحبه من شاشة المراجعة.`
              );
            }
          } else {
            Alert.alert('فشل التحقق بعد الاقتران', verifyRes.message);
          }
          return;
        }

        if (!resolvedUrl || !resolvedToken || !resolvedDevId) {
          Alert.alert(
            'رمز غير مكتمل',
            'رمز QR لا يحتوي على بيانات الاقتران الكاملة (الرابط والمعرف والرمز). استخدم الرمز من شاشة «مراجعة جرد الهاتف».'
          );
          return;
        }

        const saved = handleSave({
          serverUrl: resolvedUrl,
          deviceId: resolvedDevId,
          apiToken: resolvedToken,
        });
        if (!saved) return;

        const verifyRes = await testConnection({
          serverUrl: resolvedUrl,
          deviceId: resolvedDevId,
          apiToken: resolvedToken,
        });
        if (verifyRes.ok) {
          setStatus({ text: 'تم التحقق، جاري سحب الكتالوج محلياً...', isError: false });
          const pullRes = await useCatalogStore
            .getState()
            .pullCatalog(resolvedUrl, resolvedToken, resolvedDevId, { fullSync: true });
          if (pullRes.success && pullRes.count === 0) {
            Alert.alert(
              'تم الاقتران (كتالوج فارغ)',
              `${verifyRes.message}\n\nتنبيه: الكتالوج أعاد 0 أصناف.`
            );
          } else if (pullRes.success) {
            Alert.alert(
              'تم الاقتران بنجاح',
              `${verifyRes.message}\nتم تحميل ${pullRes.count} صنف للعمل بدون إنترنت.`
            );
          } else {
            Alert.alert(
              'تم الاقتران',
              `${verifyRes.message}\nتعذر سحب الكتالوج الآن؛ يمكنك سحبه من شاشة المراجعة.`
            );
          }
        } else {
          Alert.alert('فشل التحقق بعد المسح', verifyRes.message);
        }
        return;
      }

      if (raw.startsWith('http://') || raw.startsWith('https://')) {
        const cleaned = raw.replace(/\/+$/, '');
        handleSave({ serverUrl: cleaned });
        Alert.alert(
          'تم تحديث الرابط فقط',
          `تم تعيين رابط الخادم إلى:\n${cleaned}\n\nيرجى إدخال معرف الجهاز ورمز المصادقة أو مسح رمز الاقتران من شاشة المخزون.`
        );
        return;
      }

      Alert.alert('رمز غير معروف', `محتوى الرمز الممسوح:\n${raw}`);
    } catch {
      Alert.alert('خطأ', 'تعذر قراءة محتوى رمز الاستجابة السريعة (QR).');
    }
  };

  return (
    <SafeAreaView edges={['top']} style={[styles.container, { backgroundColor: palette.bg }]}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.flexOne}
      >
        <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
          <Text style={[styles.title, { color: palette.text }]}>إعدادات الربط بالخادم</Text>

          {authError && (
            <View
              style={[
                styles.warningBox,
                {
                  backgroundColor:
                    authError.status === 'revoked' ? palette.dangerSoftBg : palette.amberSoftBg,
                  borderColor:
                    authError.status === 'revoked' ? palette.dangerSoftBorder : palette.border,
                },
              ]}
            >
              <Text
                style={[
                  styles.warningText,
                  {
                    color:
                      authError.status === 'revoked'
                        ? palette.dangerSoftText
                        : palette.amberSoftText,
                  },
                ]}
              >
                {authError.message}
              </Text>
            </View>
          )}

          {securePersistWarning && (
            <View
              style={[
                styles.warningBox,
                { backgroundColor: palette.amberSoftBg, borderColor: palette.border },
              ]}
            >
              <Text style={[styles.warningText, { color: palette.amberSoftText }]}>
                {securePersistWarning}
              </Text>
            </View>
          )}

          <TouchableOpacity
            style={[styles.qrScanBtn, { backgroundColor: palette.primary }]}
            onPress={() => void openQrScanner()}
          >
            <Text style={styles.qrScanBtnText}>📷 مسح رمز الاقتران السريع (QR)</Text>
          </TouchableOpacity>

          <View
            style={[
              styles.form,
              {
                backgroundColor: palette.surface,
                borderColor: palette.border,
              },
            ]}
          >
            <Text style={[styles.label, { color: palette.textSecondary }]}>رابط الخادم:</Text>
            <TextInput
              style={[
                styles.input,
                {
                  borderColor: palette.inputBorder,
                  backgroundColor: palette.inputBg,
                  color: palette.text,
                },
              ]}
              value={url}
              onChangeText={setUrl}
              placeholder="http://192.168.1.X:3000"
              placeholderTextColor="#94a3b8"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
            />

            <Text style={[styles.label, { color: palette.textSecondary }]}>معرف الجهاز:</Text>
            <TextInput
              style={[
                styles.input,
                {
                  borderColor: palette.inputBorder,
                  backgroundColor: palette.inputBg,
                  color: palette.text,
                },
              ]}
              value={devId}
              onChangeText={setDevId}
              placeholder="device-expo-mobile"
              placeholderTextColor="#94a3b8"
              autoCapitalize="none"
              autoCorrect={false}
            />

            <Text style={[styles.label, { color: palette.textSecondary }]}>رمز المصادقة:</Text>
            <TextInput
              style={[
                styles.input,
                {
                  borderColor: palette.inputBorder,
                  backgroundColor: palette.inputBg,
                  color: palette.text,
                },
              ]}
              value={token}
              onChangeText={setToken}
              placeholder="أدخل رمز المصادقة هنا"
              placeholderTextColor="#94a3b8"
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
            />

            <View style={[styles.buttons, { flexDirection: RTL_ROW }]}>
              <TouchableOpacity
                style={[styles.actionBtn, { backgroundColor: palette.primary }]}
                onPress={() => handleSave()}
              >
                <Text style={styles.actionBtnText}>حفظ</Text>
              </TouchableOpacity>
              <TouchableOpacity
                disabled={isTesting}
                style={[styles.actionBtn, { backgroundColor: '#d97706' }]}
                onPress={() => void testConnection()}
              >
                {isTesting ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <Text style={styles.actionBtnText}>فحص</Text>
                )}
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.actionBtn, { backgroundColor: '#dc2626' }]}
                onPress={() =>
                  Alert.alert('مسح الإعدادات', 'هل تريد حذف رابط الخادم ورمز المصادقة من الهاتف؟', [
                    { text: 'إلغاء', style: 'cancel' },
                    { text: 'مسح', style: 'destructive', onPress: handleClear },
                  ])
                }
              >
                <Text style={styles.actionBtnText}>مسح</Text>
              </TouchableOpacity>
            </View>

            {status && (
              <View
                style={[
                  styles.statusBox,
                  {
                    backgroundColor: status.isError
                      ? palette.dangerSoftBg
                      : palette.emeraldSoftBg,
                    borderColor: status.isError
                      ? palette.dangerSoftBorder
                      : palette.emeraldSoftBorder,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.status,
                    { color: status.isError ? palette.dangerSoftText : palette.emeraldSoftText },
                  ]}
                >
                  {status.text}
                </Text>
              </View>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <Modal
        visible={isQrScannerOpen}
        animationType="slide"
        onRequestClose={() => setIsQrScannerOpen(false)}
      >
        <View style={styles.cameraModal}>
          {cameraActive && (
            <CameraView
              facing="back"
              onBarcodeScanned={handleQrScanned}
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              style={StyleSheet.absoluteFill}
            />
          )}
          <View style={styles.cameraOverlay}>
            <Text style={styles.cameraHint}>
              وجّه الكاميرا نحو رمز QR في شاشة «مراجعة جرد الهاتف» بالحاسوب
            </Text>
            <View style={styles.cameraReticle} />
            <TouchableOpacity
              style={styles.cameraCloseBtn}
              onPress={() => setIsQrScannerOpen(false)}
            >
              <Text style={styles.cameraCloseText}>إلغاء</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  flexOne: { flex: 1 },
  scrollContent: {
    flexGrow: 1,
    padding: 20,
    justifyContent: 'center',
  },
  title: {
    textAlign: 'center',
    marginBottom: 16,
    fontSize: 20,
    lineHeight: 28,
    fontWeight: 'bold',
  },
  warningBox: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 12,
  },
  warningText: { fontSize: 12, fontWeight: '600', textAlign: 'center', lineHeight: 18 },
  qrScanBtn: {
    paddingVertical: 14,
    paddingHorizontal: 20,
    borderRadius: 14,
    alignItems: 'center',
    marginBottom: 16,
    elevation: 2,
  },
  qrScanBtnText: { color: '#fff', fontWeight: 'bold', fontSize: 14 },
  form: {
    gap: 8,
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
  },
  label: { fontSize: 13, fontWeight: 'bold', textAlign: 'right' },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    fontSize: 14,
    marginBottom: 6,
    textAlign: 'left',
  },
  buttons: { marginTop: 10, gap: 8 },
  actionBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionBtnText: { color: '#fff', fontWeight: 'bold', fontSize: 14 },
  statusBox: {
    marginTop: 12,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  status: { textAlign: 'center', fontWeight: 'bold', fontSize: 13, lineHeight: 19 },
  cameraModal: { flex: 1, backgroundColor: '#000' },
  cameraOverlay: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 60,
    paddingHorizontal: 20,
  },
  cameraHint: {
    color: '#fff',
    fontSize: 14,
    fontWeight: 'bold',
    backgroundColor: 'rgba(0,0,0,0.65)',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 20,
    textAlign: 'center',
  },
  cameraReticle: {
    width: 220,
    height: 220,
    borderWidth: 2,
    borderColor: '#4f46e5',
    borderRadius: 20,
    backgroundColor: 'rgba(79, 70, 229, 0.08)',
  },
  cameraCloseBtn: {
    backgroundColor: 'rgba(255,255,255,0.92)',
    paddingVertical: 12,
    paddingHorizontal: 32,
    borderRadius: 24,
  },
  cameraCloseText: { color: '#0f172a', fontWeight: 'bold', fontSize: 15 },
});
