import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  StyleSheet,
  ActivityIndicator,
  ScrollView,
  Image,
  I18nManager,
  KeyboardAvoidingView,
  Platform,
  useColorScheme,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { CameraView, Camera } from 'expo-camera';
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { getMobilePalette } from '@/constants/theme';
import { sendPhoneOcrInvoice } from '../services/syncService';

const RTL_ROW = I18nManager.isRTL ? 'row' : 'row-reverse';

export default function MobileOcrScreen() {
  const [isFocused, setIsFocused] = useState(true);
  useFocusEffect(
    React.useCallback(() => {
      setIsFocused(true);
      return () => setIsFocused(false);
    }, [])
  );
  const scheme = useColorScheme();
  const palette = getMobilePalette(scheme);
  const cameraRef = useRef<CameraView | null>(null);

  const [hasPermission, setHasPermission] = useState<boolean | null>(null);
  const [mode, setMode] = useState<'camera' | 'text'>('camera');
  const [invoiceText, setInvoiceText] = useState('');
  const [previewUri, setPreviewUri] = useState<string | null>(null);
  const [compressedBase64, setCompressedBase64] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [lastSuccess, setLastSuccess] = useState<boolean | null>(null);

  const requestCameraPermission = async () => {
    try {
      const { status } = await Camera.requestCameraPermissionsAsync();
      setHasPermission(status === 'granted');
    } catch {
      setHasPermission(false);
    }
  };

  useEffect(() => {
    let active = true;
    void Camera.requestCameraPermissionsAsync()
      .then(({ status }) => {
        if (active) setHasPermission(status === 'granted');
      })
      .catch(() => {
        if (active) setHasPermission(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const compressInvoiceImage = async (uri: string): Promise<{ uri: string; base64: string }> => {
    const manipulated = await ImageManipulator.manipulateAsync(
      uri,
      [{ resize: { width: 1600 } }],
      {
        compress: 0.72,
        format: ImageManipulator.SaveFormat.JPEG,
        base64: true,
      }
    );
    if (!manipulated.base64) {
      throw new Error('تعذر ضغط بيانات الصورة.');
    }
    return { uri: manipulated.uri, base64: manipulated.base64 };
  };

  const handleCapturePreview = async () => {
    if (!cameraRef.current || isProcessing) return;
    setIsProcessing(true);
    setStatusMsg('جاري التقاط وتحسين وضوح الفاتورة...');
    setLastSuccess(null);
    try {
      const photo = await cameraRef.current.takePictureAsync({
        quality: 0.85,
        skipProcessing: false,
      });
      if (!photo?.uri) {
        setStatusMsg('تعذر التقاط الصورة، يرجى المحاولة مرة أخرى.');
        setLastSuccess(false);
        return;
      }
      const compressed = await compressInvoiceImage(photo.uri);
      setPreviewUri(compressed.uri);
      setCompressedBase64(compressed.base64);
      setStatusMsg('تم التقاط الصورة وضغطها بنجاح. راجعها ثم اضغط إرسال.');
      setLastSuccess(true);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'حدث خطأ أثناء التقاط الصورة.');
      setLastSuccess(false);
    } finally {
      setIsProcessing(false);
    }
  };

  const handlePickFromGallery = async () => {
    if (isProcessing) return;
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        setStatusMsg('إذن الوصول إلى المعرض غير ممنوح.');
        setLastSuccess(false);
        return;
      }
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.9,
      });
      if (picked.canceled || !picked.assets?.[0]?.uri) return;
      setIsProcessing(true);
      setStatusMsg('جاري ضغط صورة الفاتورة المختارة...');
      const compressed = await compressInvoiceImage(picked.assets[0].uri);
      setPreviewUri(compressed.uri);
      setCompressedBase64(compressed.base64);
      setStatusMsg('تم تجهيز الصورة. اضغط إرسال لتحليلها وحفظها على الحاسوب.');
      setLastSuccess(true);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'تعذر قراءة الصورة من المعرض.');
      setLastSuccess(false);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSendCompressedImage = async () => {
    if (!compressedBase64 || isProcessing) return;
    setIsProcessing(true);
    setStatusMsg('جاري تحليل الفاتورة وحفظها على الحاسوب...');
    setLastSuccess(null);
    try {
      const res = await sendPhoneOcrInvoice({
        imageBase64: compressedBase64,
        mimeType: 'image/jpeg',
      });
      setLastSuccess(res.ok);
      setStatusMsg(res.message);
      if (res.ok) {
        setPreviewUri(null);
        setCompressedBase64(null);
      }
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

  const bannerPalette =
    lastSuccess === false
      ? {
          bg: palette.dangerSoftBg,
          border: palette.dangerSoftBorder,
          text: palette.dangerSoftText,
        }
      : {
          bg: palette.emeraldSoftBg,
          border: palette.emeraldSoftBorder,
          text: palette.emeraldSoftText,
        };

  return (
    <SafeAreaView edges={['top']} style={[styles.container, { backgroundColor: palette.bg }]}>
      <Text style={[styles.headerTitle, { color: palette.text }]}>
        مسح فواتير الموردين (OCR)
      </Text>

      <View
        style={[
          styles.modeSwitch,
          { backgroundColor: palette.surfaceMuted, flexDirection: RTL_ROW },
        ]}
      >
        <TouchableOpacity
          style={[styles.modeBtn, mode === 'camera' && { backgroundColor: palette.primary }]}
          onPress={() => setMode('camera')}
        >
          <Text
            style={[
              styles.modeBtnText,
              { color: mode === 'camera' ? '#fff' : palette.textSecondary },
            ]}
          >
            تصوير / معرض
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.modeBtn, mode === 'text' && { backgroundColor: palette.primary }]}
          onPress={() => setMode('text')}
        >
          <Text
            style={[
              styles.modeBtnText,
              { color: mode === 'text' ? '#fff' : palette.textSecondary },
            ]}
          >
            إدخال نصي
          </Text>
        </TouchableOpacity>
      </View>

      {statusMsg && (
        <View
          style={[
            styles.banner,
            { backgroundColor: bannerPalette.bg, borderColor: bannerPalette.border },
          ]}
        >
          <Text style={[styles.bannerText, { color: bannerPalette.text }]}>{statusMsg}</Text>
        </View>
      )}

      {mode === 'camera' ? (
        <View style={styles.cameraWrapper}>
          {previewUri ? (
            <View style={styles.previewBox}>
              <Image source={{ uri: previewUri }} style={styles.previewImage} resizeMode="contain" />
              <View style={[styles.previewActions, { flexDirection: RTL_ROW }]}>
                <TouchableOpacity
                  disabled={isProcessing}
                  style={[
                    styles.primaryBtn,
                    styles.flexOne,
                    { backgroundColor: palette.primary },
                    isProcessing && styles.btnDisabled,
                  ]}
                  onPress={() => void handleSendCompressedImage()}
                >
                  {isProcessing ? (
                    <ActivityIndicator color="#fff" />
                  ) : (
                    <Text style={styles.primaryBtnText}>إرسال وتحليل</Text>
                  )}
                </TouchableOpacity>
                <TouchableOpacity
                  disabled={isProcessing}
                  style={[
                    styles.secondaryBtn,
                    { backgroundColor: palette.surfaceMuted, borderColor: palette.border },
                  ]}
                  onPress={() => {
                    setPreviewUri(null);
                    setCompressedBase64(null);
                    setStatusMsg(null);
                  }}
                >
                  <Text style={[styles.secondaryBtnText, { color: palette.text }]}>إعادة</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : hasPermission === null ? (
            <View style={styles.centerCard}>
              <ActivityIndicator size="large" color={palette.primary} />
              <Text style={[styles.infoText, { color: palette.text }]}>
                جاري التحقق من إذن الكاميرا...
              </Text>
            </View>
          ) : hasPermission === false ? (
            <View style={styles.centerCard}>
              <Text style={[styles.infoText, { color: palette.text }]}>
                إذن الكاميرا غير ممنوح لتصوير الفواتير.
              </Text>
              <TouchableOpacity
                style={[styles.primaryBtn, { backgroundColor: palette.primary }]}
                onPress={() => void requestCameraPermission()}
              >
                <Text style={styles.primaryBtnText}>طلب إذن الكاميرا</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.secondaryBtn,
                  { backgroundColor: palette.surfaceMuted, borderColor: palette.border },
                ]}
                onPress={() => void handlePickFromGallery()}
              >
                <Text style={[styles.secondaryBtnText, { color: palette.text }]}>
                  🖼️ اختيار من المعرض
                </Text>
              </TouchableOpacity>
            </View>
          ) : (
            <>
              {isFocused && (
                <CameraView ref={cameraRef} style={styles.camera} facing="back" />
              )}
              <View style={[styles.captureRow, { flexDirection: RTL_ROW }]}>
                <TouchableOpacity
                  disabled={isProcessing}
                  style={[
                    styles.captureBtn,
                    { backgroundColor: palette.primary },
                    isProcessing && styles.btnDisabled,
                  ]}
                  onPress={() => void handleCapturePreview()}
                >
                  {isProcessing ? (
                    <ActivityIndicator color="#fff" />
                  ) : (
                    <Text style={styles.primaryBtnText}>📸 التقاط الفاتورة</Text>
                  )}
                </TouchableOpacity>
                <TouchableOpacity
                  disabled={isProcessing}
                  style={styles.galleryBtn}
                  onPress={() => void handlePickFromGallery()}
                >
                  <Text style={styles.primaryBtnText}>🖼️ المعرض</Text>
                </TouchableOpacity>
              </View>
            </>
          )}
        </View>
      ) : (
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.flexOne}
        >
          <ScrollView contentContainerStyle={styles.textSection}>
            <TextInput
              multiline
              numberOfLines={8}
              value={invoiceText}
              onChangeText={setInvoiceText}
              placeholder="ألصق نص أو بنود فاتورة المورد هنا..."
              placeholderTextColor="#94a3b8"
              style={[
                styles.textInput,
                {
                  color: palette.text,
                  backgroundColor: palette.surface,
                  borderColor: palette.inputBorder,
                },
              ]}
            />
            <TouchableOpacity
              disabled={isProcessing || !invoiceText.trim()}
              style={[
                styles.primaryBtn,
                { backgroundColor: palette.primary },
                (isProcessing || !invoiceText.trim()) && styles.btnDisabled,
              ]}
              onPress={() => void handleSendText()}
            >
              {isProcessing ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.primaryBtnText}>تحليل وإرسال للحاسوب</Text>
              )}
            </TouchableOpacity>
          </ScrollView>
        </KeyboardAvoidingView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  flexOne: { flex: 1 },
  headerTitle: { fontSize: 19, fontWeight: 'bold', textAlign: 'center', marginVertical: 10 },
  modeSwitch: {
    marginHorizontal: 16,
    marginBottom: 10,
    borderRadius: 12,
    padding: 4,
    gap: 6,
  },
  modeBtn: { flex: 1, paddingVertical: 10, borderRadius: 9, alignItems: 'center' },
  modeBtnText: { fontSize: 13, fontWeight: '700' },
  banner: {
    marginHorizontal: 16,
    marginBottom: 10,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  bannerText: { fontSize: 13, fontWeight: '600', textAlign: 'center' },
  cameraWrapper: { flex: 1, position: 'relative', marginHorizontal: 16, marginBottom: 14 },
  camera: { flex: 1, borderRadius: 16, overflow: 'hidden' },
  captureRow: {
    position: 'absolute',
    bottom: 18,
    left: 12,
    right: 12,
    gap: 10,
    justifyContent: 'center',
  },
  captureBtn: {
    flex: 1,
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderRadius: 24,
    alignItems: 'center',
    elevation: 4,
  },
  galleryBtn: {
    backgroundColor: 'rgba(15, 23, 42, 0.85)',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderRadius: 24,
    alignItems: 'center',
  },
  previewBox: { flex: 1, gap: 12 },
  previewImage: { flex: 1, borderRadius: 16, backgroundColor: '#000' },
  previewActions: { gap: 10 },
  textSection: { paddingHorizontal: 16, paddingBottom: 32, gap: 12 },
  textInput: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    minHeight: 180,
    textAlign: 'right',
    textAlignVertical: 'top',
    fontSize: 14,
  },
  primaryBtn: {
    paddingVertical: 14,
    paddingHorizontal: 20,
    borderRadius: 12,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#fff', fontSize: 14, fontWeight: 'bold' },
  secondaryBtn: {
    paddingVertical: 14,
    paddingHorizontal: 20,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
  },
  secondaryBtnText: { fontSize: 14, fontWeight: 'bold' },
  btnDisabled: { opacity: 0.5 },
  centerCard: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12, padding: 20 },
  infoText: { fontSize: 14, textAlign: 'center', lineHeight: 22 },
});
