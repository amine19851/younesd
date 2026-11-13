import React, { useState, useEffect } from 'react';
import { View, Text, Button, StyleSheet } from 'react-native';
import { CameraView, Camera } from 'expo-camera';
import { useInventoryStore } from '../store/inventoryStore';
import { pushUnsyncedItems } from '../services/syncService';

export default function ScannerScreen() {
  const [hasPermission, setHasPermission] = useState<boolean | null>(null);
  const [scanned, setScanned] = useState(false);

  const scannedItems = useInventoryStore(state => state.scannedItems);
  const addItem = useInventoryStore(state => state.addItem);

  useEffect(() => {
    const getPermissions = async () => {
      const { status } = await Camera.requestCameraPermissionsAsync();
      setHasPermission(status === 'granted');
    };
    getPermissions();
  }, []);

  const handleBarCodeScanned = ({ type, data }: { type: string; data: string }) => {
    setScanned(true);
    addItem(data, 1);
    alert(`تم المسح: ${data}`);
  };

  if (hasPermission === null) return <Text>جاري طلب إذن استخدام الكاميرا...</Text>;
  if (hasPermission === false) return <Text>تعذر الوصول إلى الكاميرا</Text>;

  const pendingCount = scannedItems.filter(i => !i.isSynced).length;

  return (
    <View style={styles.container}>
      <Text style={styles.header}>ماسح الجرد الأعمى</Text>
      <View style={styles.cameraContainer}>
        <CameraView
          onBarcodeScanned={scanned ? undefined : handleBarCodeScanned}
          barcodeScannerSettings={{
            barcodeTypes: ['ean13', 'ean8', 'upc_a', 'upc_e', 'qr'],
          }}
          style={StyleSheet.absoluteFillObject}
        />
        {scanned && (
          <View style={styles.buttonContainer}>
            <Button title={'اضغط للمسح مجدداً'} onPress={() => setScanned(false)} />
          </View>
        )}
      </View>
      <View style={styles.footer}>
        <Text style={styles.status}>بانتظار المزامنة: {pendingCount}</Text>
        <Button title={'مزامنة الآن'} onPress={pushUnsyncedItems} disabled={pendingCount === 0} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff' },
  header: { fontSize: 24, fontWeight: 'bold', textAlign: 'center', padding: 20 },
  cameraContainer: { flex: 1, position: 'relative' },
  buttonContainer: { position: 'absolute', bottom: 20, alignSelf: 'center' },
  footer: {
    padding: 20,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  status: { fontSize: 16 },
});
