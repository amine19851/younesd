import { StyleSheet, View, Text, FlatList, TouchableOpacity, Alert } from 'react-native';
import { useInventoryStore } from '../store/inventoryStore';
import { pushUnsyncedItems } from '../services/syncService';
import { useSettingsStore } from '../store/settingsStore';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';

export default function ReviewScreen() {
  const { scannedItems, clearSyncedItems, markAsSynced } = useInventoryStore(); // We'll add remove logic if needed later
  const { isConfigured } = useSettingsStore();

  const unsyncedItems = scannedItems.filter(i => !i.isSynced);
  const syncedItems = scannedItems.filter(i => i.isSynced);

  const handleSync = async () => {
    if (!isConfigured()) {
      Alert.alert('تنبيه', 'يرجى إعداد الخادم والمصادقة في شاشة الإعدادات أولاً.');
      return;
    }
    await pushUnsyncedItems();
    Alert.alert('مزامنة', 'تمت محاولة المزامنة، راجع العناصر المتبقية.');
  };

  const renderItem = ({ item }: { item: any }) => (
    <View style={styles.itemRow}>
      <Text style={styles.itemText}>{item.barcode}</Text>
      <Text style={styles.itemText}>الكمية: {item.quantity}</Text>
      <Text style={[styles.itemStatus, item.isSynced ? styles.synced : styles.pending]}>
        {item.isSynced ? 'متزامن' : 'قيد الانتظار'}
      </Text>
    </View>
  );

  return (
    <ThemedView style={styles.container}>
      <ThemedText type="title" style={styles.title}>
        مراجعة الجرد
      </ThemedText>

      <View style={styles.stats}>
        <Text>بانتظار المزامنة: {unsyncedItems.length}</Text>
        <Text>تمت مزامنتها: {syncedItems.length}</Text>
      </View>

      <FlatList
        data={scannedItems}
        keyExtractor={item => item.id}
        renderItem={renderItem}
        ListEmptyComponent={<Text style={styles.empty}>لا توجد عناصر ممسوحة</Text>}
      />

      <View style={styles.actions}>
        <TouchableOpacity style={[styles.button, styles.syncBtn]} onPress={handleSync}>
          <Text style={styles.buttonText}>مزامنة الآن</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.button, styles.clearBtn]} onPress={clearSyncedItems}>
          <Text style={styles.buttonText}>مسح المتزامنة</Text>
        </TouchableOpacity>
      </View>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 20,
  },
  title: {
    textAlign: 'center',
    marginBottom: 20,
  },
  stats: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 20,
    padding: 10,
    backgroundColor: '#f0f0f0',
    borderRadius: 8,
  },
  itemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    padding: 15,
    borderBottomWidth: 1,
    borderBottomColor: '#eee',
    backgroundColor: '#fff',
  },
  itemText: {
    fontSize: 16,
  },
  itemStatus: {
    fontWeight: 'bold',
  },
  synced: {
    color: 'green',
  },
  pending: {
    color: 'orange',
  },
  empty: {
    textAlign: 'center',
    marginTop: 50,
    color: '#888',
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 20,
  },
  button: {
    flex: 1,
    padding: 15,
    borderRadius: 8,
    alignItems: 'center',
    marginHorizontal: 5,
  },
  syncBtn: {
    backgroundColor: '#007AFF',
  },
  clearBtn: {
    backgroundColor: '#ff3b30',
  },
  buttonText: {
    color: '#fff',
    fontWeight: 'bold',
    fontSize: 16,
  },
});
