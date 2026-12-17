import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  Modal,
  Alert,
  ActivityIndicator,
  I18nManager,
  KeyboardAvoidingView,
  Platform,
  useColorScheme,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { CameraView, Camera } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import { getMobilePalette } from '@/constants/theme';
import { useInventoryStore } from '../store/inventoryStore';
import { useCatalogStore } from '../store/catalogStore';
import { useSettingsStore } from '../store/settingsStore';
import { pushUnsyncedItems, sendLiveBarcodeScan } from '../services/syncService';
import { isEffectivelyOnline, useNetworkStatusStore } from '../services/networkMonitor';
import { formatDzdCents, parseManualQuantity } from '../utils/money';

const RTL_ROW = I18nManager.isRTL ? 'row' : 'row-reverse';

export default function ScannerScreen() {
  const [isFocused, setIsFocused] = useState(true);
  useFocusEffect(
    React.useCallback(() => {
      setIsFocused(true);
      return () => setIsFocused(false);
    }, [])
  );
  const scheme = useColorScheme();
  const palette = getMobilePalette(scheme);

  const [hasPermission, setHasPermission] = useState<boolean | null>(null);
  const [scanMode, setScanMode] = useState<'audit' | 'live'>('audit');
  const [torchEnabled, setTorchEnabled] = useState(false);
  const [scanPaused, setScanPaused] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{
    text: string;
    tone: 'success' | 'error' | 'warning';
  } | null>(null);
  const [lastScannedProduct, setLastScannedProduct] = useState<{
    name: string;
    barcode: string;
    price?: string;
  } | null>(null);
  const [isSendingLive, setIsSendingLive] = useState(false);
  const [isPushing, setIsPushing] = useState(false);

  // Manual entry modal
  const [showManualModal, setShowManualModal] = useState(false);
  const [manualBarcode, setManualBarcode] = useState('');
  const [manualQty, setManualQty] = useState('1');

  // Cooldown ref to prevent repeated firing on the exact same barcode within 1.2s
  const lastBarcodeRef = useRef<string>('');
  const lastTimeRef = useRef<number>(0);

  const scannedItems = useInventoryStore(state => state.scannedItems);
  const addItem = useInventoryStore(state => state.addItem);
  const resolveScannedBarcode = useCatalogStore(state => state.resolveScannedBarcode);
  const scaleConfig = useSettingsStore(state => state.scaleConfig);
  const authError = useSettingsStore(state => state.authError);
  const networkStatus = useNetworkStatusStore();
  const isOnline = isEffectivelyOnline(networkStatus);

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

  const triggerHaptic = (kind: 'success' | 'error') => {
    try {
      void Haptics.notificationAsync(
        kind === 'success'
          ? Haptics.NotificationFeedbackType.Success
          : Haptics.NotificationFeedbackType.Error
      );
    } catch {
      // ignore when haptics unsupported
    }
  };

  const resolveWithStoreScale = (barcode: string) =>
    resolveScannedBarcode(
      barcode,
      scaleConfig
        ? {
            weightPrefixes: scaleConfig.weightPrefixes,
            pricePrefixes: scaleConfig.pricePrefixes,
            validateChecksum: scaleConfig.validateChecksum,
            priceDivisor: scaleConfig.priceDivisor,
          }
        : undefined
    );

  const processBarcode = async (data: string) => {
    const cleanBarcode = (data || '').trim();
    if (!cleanBarcode) return;

    const resolved = resolveWithStoreScale(cleanBarcode);
    const catalogProd = resolved?.product;
    const prodName = catalogProd?.name || 'صنف غير مسجل بالكتالوج';
    const priceCents = resolved?.totalPriceCents ?? catalogProd?.sellPriceCents;
    const currency = scaleConfig?.currency || 'DZD';
    const priceText =
      priceCents !== undefined && Number.isFinite(priceCents)
        ? formatDzdCents(priceCents, currency)
        : undefined;

    setLastScannedProduct({
      name: resolved?.packLabel ? `${prodName} (${resolved.packLabel})` : prodName,
      barcode: cleanBarcode,
      price: priceText,
    });

    if (scanMode === 'live') {
      setIsSendingLive(true);
      const res = await sendLiveBarcodeScan(cleanBarcode);
      setIsSendingLive(false);
      if (res.productName) {
        setLastScannedProduct(prev => ({
          name: res.productName!,
          barcode: cleanBarcode,
          price: prev?.price,
        }));
      }
      if (!res.ok) {
        triggerHaptic('error');
        setStatusBanner({ text: res.message, tone: 'error' });
      } else if (res.found === false) {
        triggerHaptic('error');
        setStatusBanner({ text: res.message, tone: 'warning' });
      } else {
        triggerHaptic('success');
        setStatusBanner({ text: res.message, tone: 'success' });
      }
      return;
    }

    const addedQty = resolved?.qty && resolved.qty > 0 ? resolved.qty : 1;
    addItem(catalogProd?.barcode || cleanBarcode, addedQty);
    triggerHaptic('success');
    const qtyLabel = resolved?.isScale ? `${addedQty} كغ` : `+${addedQty}`;
    setStatusBanner({
      text: `✅ تم تسجيل الباركود: ${cleanBarcode} (${qtyLabel})`,
      tone: 'success',
    });
  };

  const handleBarCodeScanned = async ({ data }: { type: string; data: string }) => {
    if (scanPaused || isSendingLive || !isFocused) return;
    const now = Date.now();
    const cleanBarcode = (data || '').trim();
    if (!cleanBarcode) return;

    if (cleanBarcode === lastBarcodeRef.current && now - lastTimeRef.current < 1200) {
      return;
    }

    lastBarcodeRef.current = cleanBarcode;
    lastTimeRef.current = now;

    await processBarcode(cleanBarcode);
  };

  const handleManualSubmit = async () => {
    const clean = manualBarcode.trim();
    if (!clean) {
      Alert.alert('تنبيه', 'يرجى إدخال رقم الباركود أولاً.');
      return;
    }

    if (scanMode === 'live') {
      await processBarcode(clean);
    } else {
      const parsedQty = parseManualQuantity(manualQty, 1);
      if (parsedQty === null) {
        Alert.alert('كمية غير صالحة', 'يرجى إدخال رقم صحيح أو عشري موجب (مثل 0 أو 1.250).');
        return;
      }
      const resolved = resolveWithStoreScale(clean);
      const catalogProd = resolved?.product;
      const isDefaultQty = manualQty.trim() === '' || manualQty.trim() === '1';
      const effectiveQty =
        !isDefaultQty || !resolved ? parsedQty : resolved.qty > 0 ? resolved.qty : parsedQty;
      addItem(catalogProd?.barcode || clean, effectiveQty);
      triggerHaptic('success');
      const currency = scaleConfig?.currency || 'DZD';
      const priceCents = resolved?.totalPriceCents ?? catalogProd?.sellPriceCents;
      setLastScannedProduct({
        name: resolved?.packLabel
          ? `${catalogProd?.name || clean} (${resolved.packLabel})`
          : catalogProd?.name || 'صنف غير مسجل بالكتالوج',
        barcode: clean,
        price:
          priceCents !== undefined && Number.isFinite(priceCents)
            ? formatDzdCents(priceCents, currency)
            : undefined,
      });
      setStatusBanner({
        text: `✅ تم إدخال ${clean} يدوياً (${effectiveQty})`,
        tone: 'success',
      });
    }

    setManualBarcode('');
    setManualQty('1');
    setShowManualModal(false);
  };

  const handleSyncNow = async () => {
    if (isPushing) return;
    setIsPushing(true);
    const res = await pushUnsyncedItems();
    setIsPushing(false);
    if (res.ok) {
      Alert.alert(
        'مزامنة الجرد',
        res.syncedCount > 0
          ? `تمت مزامنة ${res.syncedCount} عنصر بنجاح.`
          : 'جميع العناصر متزامنة بالفعل.'
      );
    } else {
      Alert.alert('فشل المزامنة', res.error || 'تعذر الاتصال بالخادم.');
    }
  };

  const pendingCount = scannedItems.filter(i => !i.isSynced).length;

  const bannerColors =
    statusBanner?.tone === 'error'
      ? {
          bg: palette.dangerSoftBg,
          border: palette.dangerSoftBorder,
          text: palette.dangerSoftText,
        }
      : statusBanner?.tone === 'warning'
        ? {
            bg: palette.amberSoftBg,
            border: palette.border,
            text: palette.amberSoftText,
          }
        : {
            bg: palette.emeraldSoftBg,
            border: palette.emeraldSoftBorder,
            text: palette.emeraldSoftText,
          };

  return (
    <SafeAreaView edges={['top']} style={[styles.container, { backgroundColor: palette.bg }]}>
      <View
        style={{
          flexDirection: RTL_ROW,
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 8,
        }}
      >
        <Text style={[styles.header, { color: palette.text, marginBottom: 0 }]}>
          {scanMode === 'live' ? 'ماسح الكاشير المباشر' : 'ماسح الجرد المستمر'}
        </Text>
        <View
          style={{
            paddingHorizontal: 10,
            paddingVertical: 4,
            borderRadius: 999,
            backgroundColor: isOnline ? palette.emeraldSoftBg : palette.amberSoftBg,
          }}
        >
          <Text
            style={{
              fontSize: 11,
              fontWeight: '700',
              color: isOnline ? palette.emeraldSoftText : palette.amberSoftText,
            }}
          >
            {isOnline ? '🟢 متصل' : '🟠 أوفلاين'}
          </Text>
        </View>
      </View>

      {authError && (
        <View
          style={{
            marginBottom: 8,
            padding: 10,
            borderRadius: 10,
            borderWidth: 1,
            backgroundColor:
              authError.status === 'revoked' ? palette.dangerSoftBg : palette.amberSoftBg,
            borderColor:
              authError.status === 'revoked' ? palette.dangerSoftBorder : palette.border,
          }}
        >
          <Text
            style={{
              fontSize: 12,
              fontWeight: '700',
              textAlign: 'right',
              color:
                authError.status === 'revoked' ? palette.dangerSoftText : palette.amberSoftText,
            }}
          >
            {authError.message}
          </Text>
        </View>
      )}

      <View
        style={[
          styles.modeSwitchContainer,
          { backgroundColor: palette.surfaceMuted, flexDirection: RTL_ROW },
        ]}
      >
        <TouchableOpacity
          style={[styles.modeButton, scanMode === 'audit' && styles.modeButtonActive]}
          onPress={() => {
            setScanMode('audit');
            setStatusBanner(null);
          }}
        >
          <Text
            style={[
              styles.modeButtonText,
              { color: palette.textSecondary },
              scanMode === 'audit' && styles.modeButtonTextActive,
            ]}
          >
            جرد مستمر (تخزين)
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.modeButton, scanMode === 'live' && styles.modeButtonActiveLive]}
          onPress={() => {
            setScanMode('live');
            setStatusBanner(null);
          }}
        >
          <Text
            style={[
              styles.modeButtonText,
              { color: palette.textSecondary },
              scanMode === 'live' && styles.modeButtonTextActive,
            ]}
          >
            كاشير فوري
          </Text>
        </TouchableOpacity>
      </View>

      {lastScannedProduct && (
        <View
          style={[
            styles.hudCard,
            { backgroundColor: palette.surface, borderColor: palette.border },
          ]}
        >
          <Text style={[styles.hudTitle, { color: palette.text }]} numberOfLines={1}>
            {lastScannedProduct.name}
          </Text>
          <View style={[styles.hudDetailsRow, { flexDirection: RTL_ROW }]}>
            <Text style={[styles.hudBarcode, { color: palette.textMuted }]}>
              {lastScannedProduct.barcode}
            </Text>
            {lastScannedProduct.price ? (
              <Text style={[styles.hudPrice, { color: palette.emerald }]}>
                {lastScannedProduct.price}
              </Text>
            ) : null}
          </View>
        </View>
      )}

      {statusBanner && (
        <View
          style={[
            styles.banner,
            {
              backgroundColor: bannerColors.bg,
              borderColor: bannerColors.border,
            },
          ]}
        >
          <Text style={[styles.bannerText, { color: bannerColors.text }]}>
            {statusBanner.text}
          </Text>
        </View>
      )}

      <View style={styles.cameraContainer}>
        {hasPermission === null ? (
          <View style={styles.permissionBox}>
            <ActivityIndicator size="large" color={palette.primary} />
            <Text style={[styles.centerText, { color: palette.text }]}>
              جاري طلب إذن استخدام الكاميرا...
            </Text>
          </View>
        ) : hasPermission === false ? (
          <View style={styles.permissionBox}>
            <Text style={[styles.centerText, { color: palette.text }]}>
              تعذر الوصول إلى الكاميرا. امنح الإذن أو استخدم الإدخال اليدوي أدناه.
            </Text>
            <TouchableOpacity
              style={[styles.permBtn, { backgroundColor: palette.primary }]}
              onPress={() => void requestCameraPermission()}
            >
              <Text style={styles.manualEntryText}>طلب إذن الكاميرا</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.manualEntryBtnStatic}
              onPress={() => setShowManualModal(true)}
            >
              <Text style={styles.manualEntryText}>⌨️ إدخال باركود يدوي</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            {isFocused && (
              <CameraView
                facing="back"
                enableTorch={torchEnabled}
                onBarcodeScanned={
                  scanPaused || isSendingLive ? undefined : handleBarCodeScanned
                }
                barcodeScannerSettings={{
                  barcodeTypes: [
                    'ean13',
                    'ean8',
                    'upc_a',
                    'upc_e',
                    'qr',
                    'code128',
                    'code39',
                    'itf14',
                  ],
                }}
                style={StyleSheet.absoluteFill}
              />
            )}

            <View style={styles.overlay}>
              <View style={[styles.topControls, { flexDirection: RTL_ROW }]}>
                <TouchableOpacity
                  style={[styles.chipBtn, torchEnabled && styles.chipBtnActive]}
                  onPress={() => setTorchEnabled(prev => !prev)}
                >
                  <Text style={styles.chipText}>{torchEnabled ? '🔦 إيقاف الفلاش' : '🔦 الفلاش'}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.chipBtn, scanPaused && styles.chipBtnWarning]}
                  onPress={() => setScanPaused(prev => !prev)}
                >
                  <Text style={styles.chipText}>{scanPaused ? '▶️ استئناف المسح' : '⏸️ إيقاف مؤقت'}</Text>
                </TouchableOpacity>
              </View>

              <View
                style={[
                  styles.reticle,
                  scanPaused && { borderColor: '#f59e0b', backgroundColor: 'rgba(245,158,11,0.08)' },
                ]}
              />

              <TouchableOpacity
                style={styles.manualEntryBtn}
                onPress={() => setShowManualModal(true)}
              >
                <Text style={styles.manualEntryText}>⌨️ إدخال باركود يدوي</Text>
              </TouchableOpacity>
            </View>
          </>
        )}
      </View>

      {/* Manual Barcode Entry Modal */}
      <Modal
        visible={showManualModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowManualModal(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalBackdrop}
        >
          <View style={[styles.modalContent, { backgroundColor: palette.surface }]}>
            <Text style={[styles.modalTitle, { color: palette.text }]}>إدخال الباركود يدوياً</Text>
            <TextInput
              style={[
                styles.modalInput,
                {
                  borderColor: palette.inputBorder,
                  backgroundColor: palette.inputBg,
                  color: palette.text,
                },
              ]}
              placeholder="اكتب الباركود هنا (أرقام أو أحرف)..."
              placeholderTextColor="#94a3b8"
              value={manualBarcode}
              onChangeText={setManualBarcode}
              keyboardType="default"
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="done"
              onSubmitEditing={() => void handleManualSubmit()}
              autoFocus
            />
            {scanMode === 'audit' && (
              <View style={[styles.qtyRow, { flexDirection: RTL_ROW }]}>
                <Text style={[styles.qtyLabel, { color: palette.text }]}>الكمية / الوزن:</Text>
                <TextInput
                  style={[
                    styles.modalInput,
                    styles.qtyInput,
                    {
                      borderColor: palette.inputBorder,
                      backgroundColor: palette.inputBg,
                      color: palette.text,
                    },
                  ]}
                  value={manualQty}
                  onChangeText={setManualQty}
                  keyboardType="decimal-pad"
                  placeholder="0"
                  placeholderTextColor="#94a3b8"
                />
              </View>
            )}
            <View style={[styles.modalActions, { flexDirection: RTL_ROW }]}>
              <TouchableOpacity
                style={[styles.modalBtn, styles.modalSubmitBtn]}
                onPress={() => void handleManualSubmit()}
              >
                <Text style={styles.modalBtnText}>إضافة</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.modalBtn,
                  styles.modalCancelBtn,
                  { backgroundColor: palette.surfaceMuted },
                ]}
                onPress={() => setShowManualModal(false)}
              >
                <Text style={[styles.modalBtnText, { color: palette.textSecondary }]}>إلغاء</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <View
        style={[
          styles.footer,
          {
            backgroundColor: palette.surface,
            borderTopWidth: 1,
            borderTopColor: palette.border,
            flexDirection: RTL_ROW,
          },
        ]}
      >
        {scanMode === 'audit' ? (
          <>
            <Text style={[styles.status, { color: palette.textSecondary }]}>
              بانتظار المزامنة: {pendingCount}
            </Text>
            <TouchableOpacity
              style={[
                styles.syncNowBtn,
                { backgroundColor: palette.primary },
                (pendingCount === 0 || isPushing) && styles.btnDisabled,
              ]}
              onPress={() => void handleSyncNow()}
              disabled={pendingCount === 0 || isPushing}
            >
              {isPushing ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <Text style={styles.syncNowText}>مزامنة الآن</Text>
              )}
            </TouchableOpacity>
          </>
        ) : (
          <Text style={[styles.status, { color: palette.textSecondary }]}>
            الوضع الفوري: يرسل المسح مباشرةً لشاشة الكاشير
          </Text>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  permissionBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 14,
  },
  centerText: { textAlign: 'center', fontSize: 15, lineHeight: 22 },
  permBtn: { paddingHorizontal: 22, paddingVertical: 12, borderRadius: 12 },
  header: {
    fontSize: 19,
    fontWeight: 'bold',
    textAlign: 'center',
    paddingTop: 10,
    paddingBottom: 8,
  },
  modeSwitchContainer: {
    marginHorizontal: 16,
    marginBottom: 8,
    borderRadius: 12,
    padding: 4,
    gap: 6,
  },
  modeButton: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 9,
    alignItems: 'center',
  },
  modeButtonActive: { backgroundColor: '#4f46e5' },
  modeButtonActiveLive: { backgroundColor: '#059669' },
  modeButtonText: { fontSize: 13, fontWeight: '700' },
  modeButtonTextActive: { color: '#fff' },
  hudCard: {
    marginHorizontal: 16,
    marginBottom: 6,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  hudTitle: { fontSize: 14, fontWeight: 'bold', textAlign: 'right' },
  hudDetailsRow: {
    justifyContent: 'space-between',
    marginTop: 4,
  },
  hudBarcode: { fontSize: 12, fontFamily: 'monospace' },
  hudPrice: { fontSize: 13, fontWeight: 'bold' },
  banner: {
    marginHorizontal: 16,
    marginBottom: 6,
    padding: 8,
    borderRadius: 8,
    borderWidth: 1,
  },
  bannerText: { fontSize: 12, textAlign: 'center', fontWeight: '600' },
  cameraContainer: { flex: 1, position: 'relative' },
  overlay: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 20,
  },
  topControls: {
    gap: 10,
    paddingHorizontal: 16,
  },
  chipBtn: {
    backgroundColor: 'rgba(15, 23, 42, 0.72)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
  },
  chipBtnActive: { backgroundColor: '#d97706' },
  chipBtnWarning: { backgroundColor: '#059669' },
  chipText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  reticle: {
    width: 250,
    height: 160,
    borderWidth: 2,
    borderColor: '#4f46e5',
    borderRadius: 16,
    backgroundColor: 'rgba(79, 70, 229, 0.05)',
  },
  manualEntryBtn: {
    backgroundColor: 'rgba(15, 23, 42, 0.85)',
    paddingHorizontal: 20,
    paddingVertical: 11,
    borderRadius: 24,
  },
  manualEntryBtnStatic: {
    backgroundColor: '#334155',
    paddingHorizontal: 20,
    paddingVertical: 11,
    borderRadius: 12,
  },
  manualEntryText: { color: '#fff', fontSize: 13, fontWeight: 'bold' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'center',
    padding: 20,
  },
  modalContent: {
    borderRadius: 16,
    padding: 20,
    elevation: 5,
  },
  modalTitle: { fontSize: 16, fontWeight: 'bold', marginBottom: 12, textAlign: 'center' },
  modalInput: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    fontSize: 15,
    marginBottom: 12,
    textAlign: 'center',
  },
  qtyRow: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginBottom: 12,
  },
  qtyLabel: { fontSize: 14, fontWeight: 'bold' },
  qtyInput: { width: 100, marginBottom: 0 },
  modalActions: { gap: 10, marginTop: 8 },
  modalBtn: { flex: 1, paddingVertical: 12, borderRadius: 10, alignItems: 'center' },
  modalSubmitBtn: { backgroundColor: '#4f46e5' },
  modalCancelBtn: {},
  modalBtnText: { color: '#fff', fontWeight: 'bold', fontSize: 14 },
  footer: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  status: { fontSize: 14, fontWeight: '600' },
  syncNowBtn: {
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 10,
    minWidth: 110,
    alignItems: 'center',
  },
  syncNowText: { color: '#fff', fontSize: 13, fontWeight: 'bold' },
  btnDisabled: { opacity: 0.45 },
});
