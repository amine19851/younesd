import React, { useState, useEffect } from 'react';
import { View, Text, Button, StyleSheet, TouchableOpacity, Alert } from 'react-native';
import { CameraView, Camera } from 'expo-camera';
import { useInventoryStore } from '../store/inventoryStore';
import { pushUnsyncedItems, sendLiveBarcodeScan } from '../services/syncService';

export default function ScannerScreen() {
  const [hasPermission, setHasPermission] = useState<boolean | null>(null);
  const [scanned, setScanned] = useState(false);
  const [scanMode, setScanMode] = useState<'audit' | 'live'>('audit');
  const [lastScanMessage, setLastScanMessage] = useState<string | null>(null);
  const [isSendingLive, setIsSendingLive] = useState(false);

  const scannedItems = useInventoryStore(state => state.scannedItems);
  const addItem = useInventoryStore(state => state.addItem);

  useEffect(() => {
    const getPermissions = async () => {
      const { status } = await Camera.requestCameraPermissionsAsync();
      setHasPermission(status === 'granted');
    };
    void getPermissions();
  }, []);

  const handleBarCodeScanned = async ({ data }: { type: string; data: string }) => {
    setScanned(true);
    if (scanMode === 'live') {
      setIsSendingLive(true);
      const res = await sendLiveBarcodeScan(data);
      setIsSendingLive(false);
      setLastScanMessage(res.message);
      if (!res.ok) {
        Alert.alert('تنبيه المسح المباشر', res.message);
      }
      return;
    }

    addItem(data, 1);
    setLastScanMessage(`تم تسجيل الباركود في الجرد: ${data}`);
    Alert.alert('تم المسح', `تم مسح الباركود: ${data}`);
  };

  if (hasPermission === null) return <Text>جاري طلب إذن استخدام الكاميرا...</Text>;
  if (hasPermission === false) return <Text>تعذر الوصول إلى الكاميرا</Text>;

  const pendingCount = scannedItems.filter(i => !i.isSynced).length;

  return (
    <View style={styles.container}>
      <Text style={styles.header}>
        {scanMode === 'live' ? 'ماسح الكاشير المباشر' : 'ماسح الجرد الأعمى'}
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
            جرد أعمى (تخزين)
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

      {lastScanMessage && (
        <View style={styles.banner}>
          <Text style={styles.bannerText}>{lastScanMessage}</Text>
        </View>
      )}

      <View style={styles.cameraContainer}>
        <CameraView
          onBarcodeScanned={scanned || isSendingLive ? undefined : handleBarCodeScanned}
          barcodeScannerSettings={{
            barcodeTypes: ['ean13', 'ean8', 'upc_a', 'upc_e', 'qr'],
          }}
          style={StyleSheet.absoluteFill}
        />
        {scanned && (
          <View style={styles.buttonContainer}>
            <Button
              title={isSendingLive ? 'جاري الإرسال...' : 'اضغط للمسح مجدداً'}
              onPress={() => setScanned(false)}
              disabled={isSendingLive}
            />
          </View>
        )}
      </View>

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
  header: { fontSize: 22, fontWeight: 'bold', textAlign: 'center', paddingTop: 16, paddingBottom: 10 },
  modeSwitchContainer: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginBottom: 10,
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
  banner: {
    marginHorizontal: 16,
    marginBottom: 8,
    padding: 10,
    borderRadius: 8,
    backgroundColor: '#eef2ff',
    borderWidth: 1,
    borderColor: '#c7d2fe',
  },
  bannerText: { fontSize: 13, color: '#312e81', textAlign: 'center', fontWeight: '600' },
  cameraContainer: { flex: 1, position: 'relative' },
  buttonContainer: { position: 'absolute', bottom: 20, alignSelf: 'center' },
  footer: {
    padding: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  status: { fontSize: 14, color: '#334155' },
});
