import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  Button,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  Modal,
} from 'react-native';
import { CameraView, Camera } from 'expo-camera';
import { useInventoryStore } from '../store/inventoryStore';
import { useCatalogStore } from '../store/catalogStore';
import { pushUnsyncedItems, sendLiveBarcodeScan } from '../services/syncService';

export default function ScannerScreen() {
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
  const findProduct = useCatalogStore(state => state.findProduct);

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

    const catalogProd = findProduct(cleanBarcode);
    const prodName = catalogProd?.name || 'صنف غير مسجل بالكتالوج';
    const priceText = catalogProd?.sellPriceCents
      ? `${(catalogProd.sellPriceCents / 100).toFixed(2)} د.ج`
      : undefined;

    setLastScannedProduct({
      name: prodName,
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

    // Audit mode: continuous registration without blocking dialogs
    addItem(cleanBarcode, 1);
    setLastScanMessage(`✅ تم تسجيل الباركود: ${cleanBarcode} (+1)`);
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
      addItem(clean, qty);
      const catalogProd = findProduct(clean);
      setLastScannedProduct({
        name: catalogProd?.name || 'صنف غير مسجل بالكتالوج',
        barcode: clean,
      });
      setLastScanMessage(`✅ تم إدخال ${clean} يدويًا (+${qty})`);
    }

    setManualBarcode('');
    setManualQty('1');
    setShowManualModal(false);
  };

  if (hasPermission === null) return <Text style={styles.centerText}>جاري طلب إذن استخدام الكاميرا...</Text>;
  if (hasPermission === false) return <Text style={styles.centerText}>تعذر الوصول إلى الكاميرا</Text>;

  const pendingCount = scannedItems.filter(i => !i.isSynced).length;

  return (
    <View style={styles.container}>
      <Text style={styles.header}>
        {scanMode === 'live' ? 'ماسح الكاشير المباشر (Live)' : 'ماسح الجرد المستمر (Audit)'}
      </Text>

      <View style={styles.modeSwitchContainer}>
        <TouchableOpacity
          style={[styles.modeButton, scanMode === 'audit' && styles.modeButtonActive]}
          onPress={() => {
            setScanMode('audit');
            setLastScanMessage(null);
          }}
        >
          <Text style={[styles.modeButtonText, scanMode === 'audit' && styles.modeButtonTextActive]}>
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
          <Text style={[styles.modeButtonText, scanMode === 'live' && styles.modeButtonTextActive]}>
            كاشير فوري (Live)
          </Text>
        </TouchableOpacity>
      </View>

      {/* Product HUD Info Banner */}
      {lastScannedProduct && (
        <View style={styles.hudCard}>
          <Text style={styles.hudTitle} numberOfLines={1}>
            {lastScannedProduct.name}
          </Text>
          <View style={styles.hudDetailsRow}>
            <Text style={styles.hudBarcode}>{lastScannedProduct.barcode}</Text>
            {lastScannedProduct.price && (
              <Text style={styles.hudPrice}>{lastScannedProduct.price}</Text>
            )}
          </View>
        </View>
      )}

      {lastScanMessage && (
        <View style={styles.banner}>
          <Text style={styles.bannerText}>{lastScanMessage}</Text>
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
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>إدخال الباركود يدوياً</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="اكتب الباركود هنا..."
              value={manualBarcode}
              onChangeText={setManualBarcode}
              keyboardType="number-pad"
              autoFocus
            />
            {scanMode === 'audit' && (
              <View style={styles.qtyRow}>
                <Text style={styles.qtyLabel}>الكمية:</Text>
                <TextInput
                  style={[styles.modalInput, styles.qtyInput]}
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
                style={[styles.modalBtn, styles.modalCancelBtn]}
                onPress={() => setShowManualModal(false)}
              >
                <Text style={[styles.modalBtnText, styles.modalCancelText]}>إلغاء</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <View style={styles.footer}>
        {scanMode === 'audit' ? (
          <>
            <Text style={styles.status}>بانتظار المزامنة: {pendingCount}</Text>
            <Button
              title={'مزامنة الآن'}
              onPress={pushUnsyncedItems}
              disabled={pendingCount === 0}
            />
          </>
        ) : (
          <Text style={styles.status}>الوضع الفوري: يرسل المسح مباشرةً لشاشة الحاسوب</Text>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff' },
  centerText: { textAlign: 'center', marginTop: 40, fontSize: 16 },
  header: {
    fontSize: 20,
    fontWeight: 'bold',
    textAlign: 'center',
    paddingTop: 16,
    paddingBottom: 8,
    color: '#0f172a',
  },
  modeSwitchContainer: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginBottom: 8,
    backgroundColor: '#f1f5f9',
    borderRadius: 10,
    padding: 4,
    gap: 6,
  },
  modeButton: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
  },
  modeButtonActive: { backgroundColor: '#4f46e5' },
  modeButtonActiveLive: { backgroundColor: '#059669' },
  modeButtonText: { fontSize: 13, fontWeight: '600', color: '#475569' },
  modeButtonTextActive: { color: '#fff' },
  hudCard: {
    marginHorizontal: 16,
    marginBottom: 6,
    padding: 10,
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
    backgroundColor: 'rgba(15, 23, 42, 0.75)',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 24,
  },
  manualEntryText: { color: '#fff', fontSize: 13, fontWeight: 'bold' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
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
  qtyRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, marginBottom: 12 },
  qtyLabel: { fontSize: 14, fontWeight: 'bold' },
  qtyInput: { width: 80, marginBottom: 0 },
  modalActions: { flexDirection: 'row', gap: 10, marginTop: 8 },
  modalBtn: { flex: 1, paddingVertical: 12, borderRadius: 10, alignItems: 'center' },
  modalSubmitBtn: { backgroundColor: '#4f46e5' },
  modalCancelBtn: { backgroundColor: '#f1f5f9' },
  modalBtnText: { color: '#fff', fontWeight: 'bold', fontSize: 14 },
  modalCancelText: { color: '#475569' },
  footer: {
    padding: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  status: { fontSize: 14, color: '#334155' },
});
