import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  Button,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  Modal,
  Alert,
  useColorScheme,
} from 'react-native';
import { CameraView, Camera } from 'expo-camera';
import { getMobilePalette } from '@/constants/theme';
import { useInventoryStore } from '../store/inventoryStore';
import { useCatalogStore } from '../store/catalogStore';
import { pushUnsyncedItems, sendLiveBarcodeScan } from '../services/syncService';

export default function ScannerScreen() {
  const scheme = useColorScheme();
  const palette = getMobilePalette(scheme);
  const [hasPermission, setHasPermission] = useState<boolean | null>(null);
  const [scanMode, setScanMode] = useState<'audit' | 'live'>('audit');
  const [lastScanMessage, setLastScanMessage] = useState<string | null>(null);
  const [lastScannedProduct, setLastScannedProduct] = useState<{
    name: string;
    barcode: string;
    price?: string;
  } | null>(null);
  const [isSendingLive, setIsSendingLive] = useState(false);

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

  useEffect(() => {
    const getPermissions = async () => {
      const { status } = await Camera.requestCameraPermissionsAsync();
      setHasPermission(status === 'granted');
    };
    void getPermissions();
  }, []);

  const processBarcode = async (data: string) => {
    const cleanBarcode = (data || '').trim();
    if (!cleanBarcode) return;

    const resolved = resolveScannedBarcode(cleanBarcode);
    const catalogProd = resolved?.product;
    const prodName = catalogProd?.name || 'صنف غير مسجل بالكتالوج';
    const priceCents = resolved?.totalPriceCents ?? catalogProd?.sellPriceCents;
    const priceText = priceCents ? `${(priceCents / 100).toFixed(2)} د.ج` : undefined;

    setLastScannedProduct({
      name: resolved?.packLabel ? `${prodName} (${resolved.packLabel})` : prodName,
      barcode: cleanBarcode,
      price: priceText,
    });

    if (scanMode === 'live') {
      setIsSendingLive(true);
      const res = await sendLiveBarcodeScan(cleanBarcode);
      setIsSendingLive(false);
      setLastScanMessage(res.message);
      return;
    }

    const addedQty = resolved?.qty && resolved.qty > 0 ? resolved.qty : 1;
    // Audit mode: continuous registration without blocking dialogs
    addItem(catalogProd?.barcode || cleanBarcode, addedQty);
    const qtyLabel = resolved?.isScale ? `${addedQty} كغ` : `+${addedQty}`;
    setLastScanMessage(`✅ تم تسجيل الباركود: ${cleanBarcode} (${qtyLabel})`);
  };

  const handleBarCodeScanned = async ({ data }: { type: string; data: string }) => {
    const now = Date.now();
    const cleanBarcode = (data || '').trim();

    // Prevent re-triggering on identical barcode within 1200ms
    if (cleanBarcode === lastBarcodeRef.current && now - lastTimeRef.current < 1200) {
      return;
    }

    lastBarcodeRef.current = cleanBarcode;
    lastTimeRef.current = now;

    await processBarcode(cleanBarcode);
  };

  const handleManualSubmit = async () => {
    const clean = manualBarcode.trim();
    const qty = Math.max(1, parseInt(manualQty.trim() || '1', 10) || 1);
    if (!clean) return;

    if (scanMode === 'live') {
      await processBarcode(clean);
    } else {
      const resolved = resolveScannedBarcode(clean);
      const catalogProd = resolved?.product;
      const effectiveQty =
        manualQty.trim() !== '1' || !resolved ? qty : resolved.qty > 0 ? resolved.qty : qty;
      addItem(catalogProd?.barcode || clean, effectiveQty);
      setLastScannedProduct({
        name: resolved?.packLabel
          ? `${catalogProd?.name || clean} (${resolved.packLabel})`
          : catalogProd?.name || 'صنف غير مسجل بالكتالوج',
        barcode: clean,
      });
      setLastScanMessage(`✅ تم إدخال ${clean} يدويًا (+${effectiveQty})`);
    }

    setManualBarcode('');
    setManualQty('1');
    setShowManualModal(false);
  };

  if (hasPermission === null)
    return (
      <View style={[styles.container, { backgroundColor: palette.bg }]}>
        <Text style={[styles.centerText, { color: palette.text }]}>
          جاري طلب إذن استخدام الكاميرا...
        </Text>
      </View>
    );
  if (hasPermission === false)
    return (
      <View style={[styles.container, { backgroundColor: palette.bg }]}>
        <Text style={[styles.centerText, { color: palette.text }]}>تعذر الوصول إلى الكاميرا</Text>
      </View>
    );

  const pendingCount = scannedItems.filter(i => !i.isSynced).length;

  return (
    <View style={[styles.container, { backgroundColor: palette.bg }]}>
      <Text style={[styles.header, { color: palette.text }]}>
        {scanMode === 'live' ? 'ماسح الكاشير المباشر (Live)' : 'ماسح الجرد المستمر (Audit)'}
      </Text>

      <View style={[styles.modeSwitchContainer, { backgroundColor: palette.surfaceMuted }]}>
        <TouchableOpacity
          style={[styles.modeButton, scanMode === 'audit' && styles.modeButtonActive]}
          onPress={() => {
            setScanMode('audit');
            setLastScanMessage(null);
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
            setLastScanMessage(null);
          }}
        >
          <Text
            style={[
              styles.modeButtonText,
              { color: palette.textSecondary },
              scanMode === 'live' && styles.modeButtonTextActive,
            ]}
          >
            كاشير فوري (Live)
          </Text>
        </TouchableOpacity>
      </View>

      {/* Product HUD Info Banner */}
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
          <View style={styles.hudDetailsRow}>
            <Text style={[styles.hudBarcode, { color: palette.textMuted }]}>
              {lastScannedProduct.barcode}
            </Text>
            {lastScannedProduct.price && (
              <Text style={[styles.hudPrice, { color: palette.emerald }]}>
                {lastScannedProduct.price}
              </Text>
            )}
          </View>
        </View>
      )}

      {lastScanMessage && (
        <View
          style={[
            styles.banner,
            {
              backgroundColor: palette.emeraldSoftBg,
              borderColor: palette.emeraldSoftBorder,
            },
          ]}
        >
          <Text style={[styles.bannerText, { color: palette.emeraldSoftText }]}>
            {lastScanMessage}
          </Text>
        </View>
      )}

      <View style={styles.cameraContainer}>
        <CameraView
          onBarcodeScanned={isSendingLive ? undefined : handleBarCodeScanned}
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

        {/* Viewfinder Reticle Overlay */}
        <View style={styles.overlay}>
          <View style={styles.reticle} />
          <TouchableOpacity
            style={styles.manualEntryBtn}
            onPress={() => setShowManualModal(true)}
          >
            <Text style={styles.manualEntryText}>⌨️ إدخال باركود يدوي</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Manual Barcode Entry Modal */}
      <Modal
        visible={showManualModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowManualModal(false)}
      >
        <View style={styles.modalBackdrop}>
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
              placeholder="اكتب الباركود هنا..."
              placeholderTextColor="#94a3b8"
              value={manualBarcode}
              onChangeText={setManualBarcode}
              keyboardType="number-pad"
              autoFocus
            />
            {scanMode === 'audit' && (
              <View style={styles.qtyRow}>
                <Text style={[styles.qtyLabel, { color: palette.text }]}>الكمية:</Text>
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
                  keyboardType="number-pad"
                />
              </View>
            )}
            <View style={styles.modalActions}>
              <TouchableOpacity
                style={[styles.modalBtn, styles.modalSubmitBtn]}
                onPress={handleManualSubmit}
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
        </View>
      </Modal>

      <View style={[styles.footer, { backgroundColor: palette.surface, borderTopWidth: 1, borderTopColor: palette.border }]}>
        {scanMode === 'audit' ? (
          <>
            <Text style={[styles.status, { color: palette.textSecondary }]}>
              بانتظار المزامنة: {pendingCount}
            </Text>
            <Button
              title={'مزامنة الآن'}
              onPress={async () => {
                const res = await pushUnsyncedItems();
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
              }}
              disabled={pendingCount === 0}
            />
          </>
        ) : (
          <Text style={[styles.status, { color: palette.textSecondary }]}>
            الوضع الفوري: يرسل المسح مباشرةً لشاشة الحاسوب
          </Text>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  centerText: { textAlign: 'center', marginTop: 40, fontSize: 16 },
  header: {
    fontSize: 20,
    fontWeight: 'bold',
    textAlign: 'center',
    paddingTop: 20,
    paddingBottom: 10,
    color: '#0f172a',
  },
  modeSwitchContainer: {
    flexDirection: 'row-reverse',
    marginHorizontal: 16,
    marginBottom: 8,
    backgroundColor: '#f1f5f9',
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
  modeButtonText: { fontSize: 13, fontWeight: '600', color: '#475569' },
  modeButtonTextActive: { color: '#fff' },
  hudCard: {
    marginHorizontal: 16,
    marginBottom: 6,
    padding: 12,
    backgroundColor: '#f8fafc',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  hudTitle: { fontSize: 14, fontWeight: 'bold', color: '#1e293b', textAlign: 'right' },
  hudDetailsRow: {
    flexDirection: 'row-reverse',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  hudBarcode: { fontSize: 12, fontFamily: 'monospace', color: '#64748b' },
  hudPrice: { fontSize: 13, fontWeight: 'bold', color: '#059669' },
  banner: {
    marginHorizontal: 16,
    marginBottom: 6,
    padding: 8,
    borderRadius: 8,
    backgroundColor: '#ecfdf5',
    borderWidth: 1,
    borderColor: '#a7f3d0',
  },
  bannerText: { fontSize: 12, color: '#065f46', textAlign: 'center', fontWeight: '600' },
  cameraContainer: { flex: 1, position: 'relative' },
  overlay: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'center',
    alignItems: 'center',
  },
  reticle: {
    width: 250,
    height: 160,
    borderWidth: 2,
    borderColor: '#4f46e5',
    borderRadius: 16,
    backgroundColor: 'rgba(79, 70, 229, 0.05)',
  },
  manualEntryBtn: {
    position: 'absolute',
    bottom: 24,
    backgroundColor: 'rgba(15, 23, 42, 0.82)',
    paddingHorizontal: 20,
    paddingVertical: 11,
    borderRadius: 24,
  },
  manualEntryText: { color: '#fff', fontSize: 13, fontWeight: 'bold' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'center',
    padding: 20,
  },
  modalContent: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 20,
    elevation: 5,
  },
  modalTitle: { fontSize: 16, fontWeight: 'bold', marginBottom: 12, textAlign: 'center' },
  modalInput: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 10,
    padding: 12,
    fontSize: 15,
    marginBottom: 12,
    textAlign: 'center',
  },
  qtyRow: {
    flexDirection: 'row-reverse',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginBottom: 12,
  },
  qtyLabel: { fontSize: 14, fontWeight: 'bold' },
  qtyInput: { width: 88, marginBottom: 0 },
  modalActions: { flexDirection: 'row-reverse', gap: 10, marginTop: 8 },
  modalBtn: { flex: 1, paddingVertical: 12, borderRadius: 10, alignItems: 'center' },
  modalSubmitBtn: { backgroundColor: '#4f46e5' },
  modalCancelBtn: { backgroundColor: '#f1f5f9' },
  modalBtnText: { color: '#fff', fontWeight: 'bold', fontSize: 14 },
  footer: {
    padding: 16,
    flexDirection: 'row-reverse',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  status: { fontSize: 14, color: '#334155', fontWeight: '600' },
});
