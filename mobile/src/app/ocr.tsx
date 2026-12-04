import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  StyleSheet,
  ActivityIndicator,
  ScrollView,
  useColorScheme,
} from 'react-native';
import { CameraView, Camera } from 'expo-camera';
import { getMobilePalette } from '@/constants/theme';
import { sendPhoneOcrInvoice } from '../services/syncService';

export default function MobileOcrScreen() {
  const scheme = useColorScheme();
  const palette = getMobilePalette(scheme);
  const cameraRef = useRef<CameraView | null>(null);

  const [hasPermission, setHasPermission] = useState<boolean | null>(null);
  const [mode, setMode] = useState<'camera' | 'text'>('camera');
  const [invoiceText, setInvoiceText] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [lastSuccess, setLastSuccess] = useState<boolean | null>(null);

  useEffect(() => {
    void Camera.requestCameraPermissionsAsync().then(({ status }) => {
      setHasPermission(status === 'granted');
    });
  }, []);

  const handleCaptureAndSend = async () => {
    if (!cameraRef.current || isProcessing) return;
    setIsProcessing(true);
    setStatusMsg('جاري التقاط وتحليل الفاتورة بالذكاء الاصطناعي...');
    setLastSuccess(null);
    try {
      const photo = await cameraRef.current.takePictureAsync({
        base64: true,
        quality: 0.7,
      });
      if (!photo?.base64) {
        setStatusMsg('تعذر التقاط بيانات الصورة، يرجى المحاولة مرة أخرى.');
        setLastSuccess(false);
        return;
      }
      const res = await sendPhoneOcrInvoice({
        imageBase64: photo.base64,
        mimeType: 'image/jpeg',
      });
      setLastSuccess(res.ok);
      setStatusMsg(res.message);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSendText = async () => {
    if (isProcessing || !invoiceText.trim()) return;
    setIsProcessing(true);
    setStatusMsg('جاري تحليل نص الفاتورة وإرساله للحاسوب...');
    setLastSuccess(null);
    try {
      const res = await sendPhoneOcrInvoice({ text: invoiceText });
      setLastSuccess(res.ok);
      setStatusMsg(res.message);
      if (res.ok) setInvoiceText('');
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: palette.bg }]}>
      <Text style={[styles.headerTitle, { color: palette.text }]}>
        مسح فواتير الموردين (OCR)
      </Text>

      <View style={styles.modeSwitch}>
        <TouchableOpacity
          style={[styles.modeBtn, mode === 'camera' && styles.modeBtnActive]}
          onPress={() => setMode('camera')}
        >
          <Text style={[styles.modeBtnText, mode === 'camera' && styles.modeBtnTextActive]}>
            تصوير بالكاميرا
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.modeBtn, mode === 'text' && styles.modeBtnActive]}
          onPress={() => setMode('text')}
        >
          <Text style={[styles.modeBtnText, mode === 'text' && styles.modeBtnTextActive]}>
            إدخال نصي
          </Text>
        </TouchableOpacity>
      </View>

      {statusMsg && (
        <View
          style={[
            styles.banner,
            lastSuccess === false ? styles.bannerError : styles.bannerSuccess,
          ]}
        >
          <Text
            style={[
              styles.bannerText,
              lastSuccess === false ? styles.bannerTextError : styles.bannerTextSuccess,
            ]}
          >
            {statusMsg}
          </Text>
        </View>
      )}

      {mode === 'camera' ? (
        <View style={styles.cameraWrapper}>
          {hasPermission === false ? (
            <View style={styles.centerCard}>
              <Text style={[styles.infoText, { color: palette.text }]}>
                إذن الكاميرا غير ممنوح لتصوير الفواتير.
              </Text>
              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={() => void Camera.requestCameraPermissionsAsync()}
              >
                <Text style={styles.primaryBtnText}>طلب إذن الكاميرا</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <>
              <CameraView ref={cameraRef} style={styles.camera} facing="back" />
              <TouchableOpacity
                disabled={isProcessing}
                style={[styles.captureBtn, isProcessing && styles.btnDisabled]}
                onPress={() => void handleCaptureAndSend()}
              >
                {isProcessing ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Text style={styles.primaryBtnText}>التقاط وإرسال للحاسوب</Text>
                )}
              </TouchableOpacity>
            </>
          )}
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.textSection}>
          <TextInput
            multiline
            numberOfLines={8}
            value={invoiceText}
            onChangeText={setInvoiceText}
            placeholder="ألصق نص أو بنود فاتورة المورد هنا..."
            placeholderTextColor="#94a3b8"
            style={[styles.textInput, { color: palette.text, backgroundColor: palette.surface }]}
          />
          <TouchableOpacity
            disabled={isProcessing || !invoiceText.trim()}
            style={[
              styles.primaryBtn,
              (isProcessing || !invoiceText.trim()) && styles.btnDisabled,
            ]}
            onPress={() => void handleSendText()}
          >
            {isProcessing ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.primaryBtnText}>تحليل وإرسال للـ POS</Text>
            )}
          </TouchableOpacity>
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, paddingTop: 48 },
  headerTitle: { fontSize: 18, fontWeight: 'bold', textAlign: 'center', marginBottom: 12 },
  modeSwitch: {
    flexDirection: 'row-reverse',
    marginHorizontal: 16,
    marginBottom: 10,
    backgroundColor: '#e2e8f0',
    borderRadius: 12,
    padding: 4,
    gap: 6,
  },
  modeBtn: { flex: 1, paddingVertical: 10, borderRadius: 9, alignItems: 'center' },
  modeBtnActive: { backgroundColor: '#4f46e5' },
  modeBtnText: { fontSize: 13, fontWeight: '600', color: '#475569' },
  modeBtnTextActive: { color: '#fff' },
  banner: {
    marginHorizontal: 16,
    marginBottom: 10,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  bannerSuccess: { backgroundColor: '#ecfdf5', borderColor: '#a7f3d0' },
  bannerError: { backgroundColor: '#fef2f2', borderColor: '#fecaca' },
  bannerText: { fontSize: 13, fontWeight: '600', textAlign: 'center' },
  bannerTextSuccess: { color: '#065f46' },
  bannerTextError: { color: '#991b1b' },
  cameraWrapper: { flex: 1, position: 'relative', marginHorizontal: 16, marginBottom: 80 },
  camera: { flex: 1, borderRadius: 16, overflow: 'hidden' },
  captureBtn: {
    position: 'absolute',
    bottom: 20,
    alignSelf: 'center',
    backgroundColor: '#4f46e5',
    paddingHorizontal: 24,
    paddingVertical: 14,
    borderRadius: 28,
    elevation: 4,
  },
  textSection: { paddingHorizontal: 16, paddingBottom: 100, gap: 12 },
  textInput: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 14,
    padding: 14,
    minHeight: 180,
    textAlign: 'right',
    textAlignVertical: 'top',
    fontSize: 14,
  },
  primaryBtn: {
    backgroundColor: '#4f46e5',
    paddingVertical: 14,
    paddingHorizontal: 20,
    borderRadius: 12,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#fff', fontSize: 14, fontWeight: 'bold' },
  btnDisabled: { opacity: 0.5 },
  centerCard: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12 },
  infoText: { fontSize: 14, textAlign: 'center' },
});
