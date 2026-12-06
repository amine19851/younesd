import React, { useState } from 'react';
import {
  StyleSheet,
  TextInput,
  View,
  Button,
  Text,
  TouchableOpacity,
  Modal,
  Alert,
  useColorScheme,
} from 'react-native';
import { CameraView, Camera } from 'expo-camera';
import { getMobilePalette } from '@/constants/theme';
import { useSettingsStore } from '../store/settingsStore';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { buildMobileAuthHeaders } from '../services/mobileAuthHeaders';

export default function SettingsScreen() {
  const scheme = useColorScheme();
  const palette = getMobilePalette(scheme);
  const { serverUrl, apiToken, deviceId, setSettings, clearSettings } = useSettingsStore();
  const [draftUrl, setUrl] = useState<string | null>(null);
  const [draftToken, setToken] = useState<string | null>(null);
  const [draftDevId, setDevId] = useState<string | null>(null);
  const url = draftUrl ?? serverUrl ?? '';
  const token = draftToken ?? apiToken ?? '';
  const devId = draftDevId ?? deviceId ?? 'device-expo-mobile';
  const [status, setStatus] = useState<string | null>(null);

  // QR Pairing Scanner Modal
  const [isQrScannerOpen, setIsQrScannerOpen] = useState(false);

  const handleSave = (customSettings?: {
    serverUrl?: string;
    apiToken?: string;
    deviceId?: string;
  }) => {
    const finalUrl = (customSettings?.serverUrl ?? url).replace(/\/+$/, '');
    const finalToken = customSettings?.apiToken ?? token;
    const finalDevId = customSettings?.deviceId ?? devId;

    setSettings({
      serverUrl: finalUrl,
      apiToken: finalToken,
      deviceId: finalDevId,
    });
    setUrl(null);
    setToken(null);
    setDevId(null);
    setStatus('✅ تم حفظ الإعدادات بنجاح');
  };

  const handleClear = () => {
    clearSettings();
    setUrl(null);
    setToken(null);
    setDevId(null);
    setStatus('تم مسح الإعدادات');
  };

  const testConnection = async (overrideUrl?: string, overrideToken?: string) => {
    try {
      const targetUrl = (overrideUrl || url).trim().replace(/\/+$/, '');
      const targetToken = (overrideToken || token).trim();

      if (!targetUrl) {
        setStatus('يرجى إدخال رابط الخادم أولاً');
        return;
      }
      const targetDevId = (devId || deviceId || '').trim();
      setStatus('جاري فحص الاتصال...');
      const res = await fetchWithTimeout(
        targetUrl + '/api/mobile/health',
        {
          headers: targetToken
            ? buildMobileAuthHeaders({
                apiToken: targetToken,
                deviceId: targetDevId,
                includeContentType: false,
              })
            : undefined,
        },
        8_000
      );
      if (res.ok) {
        setStatus('✅ نجاح: الاتصال بالخادم سليم ومصادق');
      } else {
        setStatus(`❌ فشل: الخادم رد بالرمز (${res.status})`);
      }
    } catch (err) {
      const reason =
        err instanceof Error && err.message.includes('Timeout') ? ' (انتهت المهلة)' : '';
      setStatus(`❌ خطأ: تعذر الوصول إلى الخادم عبر الشبكة${reason}`);
    }
  };

  const openQrScanner = async () => {
    const { status: perm } = await Camera.requestCameraPermissionsAsync();
    if (perm !== 'granted') {
      Alert.alert('تنبيه', 'إذن استخدام الكاميرا مطلوب لمسح رمز الربط.');
      return;
    }
    setIsQrScannerOpen(true);
  };

  const handleQrScanned = async ({ data }: { data: string }) => {
    setIsQrScannerOpen(false);
    const raw = (data || '').trim();
    if (!raw) return;

    try {
      // 1. Check if payload is JSON pairing credentials
      if (raw.startsWith('{') && raw.endsWith('}')) {
        const parsed = JSON.parse(raw) as {
          serverUrl?: string;
          url?: string;
          deviceId?: string;
          device_id?: string;
          token?: string;
          apiToken?: string;
        };

        const resolvedUrl = (parsed.serverUrl || parsed.url || '').trim().replace(/\/+$/, '');
        const resolvedDevId = (parsed.deviceId || parsed.device_id || devId || 'device-expo-mobile').trim();
        const resolvedToken = (parsed.token || parsed.apiToken || '').trim();

        if (resolvedUrl) setUrl(resolvedUrl);
        if (resolvedDevId) setDevId(resolvedDevId);
        if (resolvedToken) setToken(resolvedToken);

        handleSave({
          serverUrl: resolvedUrl,
          deviceId: resolvedDevId,
          apiToken: resolvedToken,
        });

        await testConnection(resolvedUrl, resolvedToken);
        Alert.alert('تم الاقتران', 'تم مسح وحفظ بيانات الربط بنجاح.');
        return;
      }

      // 2. Fallback: raw URL
      if (raw.startsWith('http://') || raw.startsWith('https://')) {
        const cleaned = raw.replace(/\/+$/, '');
        setUrl(cleaned);
        handleSave({ serverUrl: cleaned });
        await testConnection(cleaned);
        Alert.alert('تم مسح الرابط', `تم تحديث رابط الخادم إلى:\n${cleaned}`);
        return;
      }

      Alert.alert('تنبيه', `محتوى الرمز الممسوح:\n${raw}`);
    } catch {
      Alert.alert('خطأ', 'تعذر قراءة محتوى رمز الاستجابة السريعة (QR).');
    }
  };

  return (
    <ThemedView style={[styles.container, { backgroundColor: palette.bg }]}>
      <ThemedText type="title" style={[styles.title, { color: palette.text }]}>
        إعدادات الربط بالخادم
      </ThemedText>

      {/* Quick QR Scan Action */}
      <TouchableOpacity style={styles.qrScanBtn} onPress={openQrScanner}>
        <Text style={styles.qrScanBtnText}>📷 مسح رمز الاقتران السريع (QR Code)</Text>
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
        <ThemedText style={[styles.label, { color: palette.textSecondary }]}>
          رابط الخادم (Server URL):
        </ThemedText>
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
          keyboardType="url"
        />

        <ThemedText style={[styles.label, { color: palette.textSecondary }]}>
          معرف الجهاز (Device ID):
        </ThemedText>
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
        />

        <ThemedText style={[styles.label, { color: palette.textSecondary }]}>
          رمز المصادقة (API Token):
        </ThemedText>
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
          secureTextEntry
        />

        <View style={styles.buttons}>
          <Button title="حفظ الإعدادات" onPress={() => handleSave()} />
          <Button title="فحص الاتصال" onPress={() => testConnection()} color="#ff9500" />
          <Button title="مسح" onPress={handleClear} color="red" />
        </View>

        {status && <Text style={[styles.status, { color: palette.text }]}>{status}</Text>}
      </View>

      {/* QR Scanner Camera Modal */}
      <Modal
        visible={isQrScannerOpen}
        animationType="slide"
        onRequestClose={() => setIsQrScannerOpen(false)}
      >
        <View style={styles.cameraModal}>
          <CameraView
            onBarcodeScanned={handleQrScanned}
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            style={StyleSheet.absoluteFill}
          />
          <View style={styles.cameraOverlay}>
            <Text style={styles.cameraHint}>
              وجّه الكاميرا نحو رمز QR المعروض في شاشة الحاسوب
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
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 20,
    justifyContent: 'center',
    backgroundColor: '#fff',
  },
  title: {
    textAlign: 'center',
    marginBottom: 16,
    fontSize: 20,
    fontWeight: 'bold',
  },
  qrScanBtn: {
    backgroundColor: '#4f46e5',
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 14,
    alignItems: 'center',
    marginBottom: 20,
    elevation: 2,
  },
  qrScanBtnText: {
    color: '#fff',
    fontWeight: 'bold',
    fontSize: 14,
  },
  form: {
    gap: 8,
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    backgroundColor: '#fff',
  },
  label: {
    fontSize: 13,
    fontWeight: 'bold',
    color: '#334155',
    textAlign: 'right',
  },
  input: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 10,
    padding: 11,
    fontSize: 14,
    marginBottom: 8,
    backgroundColor: '#f8fafc',
    color: '#0f172a',
  },
  buttons: {
    flexDirection: 'row-reverse',
    justifyContent: 'space-between',
    marginTop: 12,
    gap: 8,
  },
  status: {
    marginTop: 16,
    textAlign: 'center',
    fontWeight: 'bold',
    fontSize: 14,
    color: '#0f172a',
  },
  cameraModal: {
    flex: 1,
    backgroundColor: '#000',
  },
  cameraOverlay: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 60,
  },
  cameraHint: {
    color: '#fff',
    fontSize: 15,
    fontWeight: 'bold',
    backgroundColor: 'rgba(0,0,0,0.6)',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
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
    backgroundColor: 'rgba(255,255,255,0.9)',
    paddingVertical: 12,
    paddingHorizontal: 32,
    borderRadius: 24,
  },
  cameraCloseText: {
    color: '#0f172a',
    fontWeight: 'bold',
    fontSize: 15,
  },
});
