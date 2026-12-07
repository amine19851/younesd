import React, { useState } from 'react';
import {
  StyleSheet,
  View,
  Text,
  FlatList,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  useColorScheme,
} from 'react-native';
import { getMobilePalette } from '@/constants/theme';
import { useInventoryStore } from '../store/inventoryStore';
import { useCatalogStore } from '../store/catalogStore';
import { useSettingsStore } from '../store/settingsStore';
import { pushUnsyncedItems } from '../services/syncService';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';

export default function ReviewScreen() {
  const scheme = useColorScheme();
  const palette = getMobilePalette(scheme);
  const { scannedItems, clearSyncedItems, updateQuantity, removeItem } =
    useInventoryStore();
  const { isConfigured, serverUrl, apiToken, deviceId } = useSettingsStore();
  const {
    findProduct,
    pullCatalog,
    isLoading: isCatalogLoading,
    syncCursorSince,
    productsByBarcode,
  } = useCatalogStore();
  const hasCachedCatalog =
    Boolean(syncCursorSince) && Object.keys(productsByBarcode).length > 0;

  const [isPushing, setIsPushing] = useState(false);
  const [activeFilter, setActiveFilter] = useState<'all' | 'unsynced' | 'synced'>('all');

  const unsyncedItems = scannedItems.filter(i => !i.isSynced);
  const syncedItems = scannedItems.filter(i => i.isSynced);

  const displayedItems =
    activeFilter === 'unsynced'
      ? unsyncedItems
      : activeFilter === 'synced'
        ? syncedItems
        : scannedItems;

  const handleSync = async () => {
    if (!isConfigured()) {
      Alert.alert('تنبيه', 'يرجى إعداد الخادم والمصادقة في شاشة الإعدادات أولاً.');
      return;
    }
    setIsPushing(true);
    const res = await pushUnsyncedItems();
    setIsPushing(false);
    if (res.ok) {
      Alert.alert(
        'مزامنة الجرد',
        res.syncedCount > 0
          ? `تمت مزامنة ${res.syncedCount} عنصر بنجاح إلى الخادم.`
          : 'جميع العناصر متزامنة بالفعل.'
      );
    } else {
      Alert.alert('فشل المزامنة', res.error || 'تعذر إرسال البيانات إلى الخادم.');
    }
  };

  const handlePullCatalog = async (fullSync = false) => {
    if (!serverUrl || !apiToken) {
      Alert.alert('تنبيه', 'يرجى إعداد الخادم والرمز في الإعدادات أولاً.');
      return;
    }
    const res = await pullCatalog(serverUrl, apiToken, deviceId || 'device-expo-mobile', {
      fullSync,
    });
    if (res.success) {
      const mode = useCatalogStore.getState().lastSyncMode;
      if (mode === 'delta') {
        Alert.alert(
          'تحديث الكتالوج السريع',
          res.count > 0
            ? `تم تحديث ${res.count} صنف عبر المزامنة التفاضلية.`
            : 'الكتالوج محدث بالفعل؛ لا توجد تغييرات جديدة منذ آخر سحب.'
        );
      } else {
        Alert.alert('تحديث الكتالوج', `تم بنجاح سحب وتحديث ${res.count} صنف بالكامل من الخادم.`);
      }
    } else {
      Alert.alert('خطأ', res.error || 'فشل سحب الكتالوج');
    }
  };

  const renderItem = ({ item }: { item: (typeof scannedItems)[0] }) => {
    const catalogItem = findProduct(item.barcode);
    const prodName = catalogItem?.name || 'صنف غير مدرج بالكتالوج';
    const priceText = catalogItem?.sellPriceCents
      ? `${(catalogItem.sellPriceCents / 100).toFixed(2)} د.ج`
      : null;

    return (
      <View
        style={[
          styles.itemRow,
          { backgroundColor: palette.surface, borderColor: palette.border },
        ]}
      >
        <View style={styles.itemDetails}>
          <Text style={[styles.itemName, { color: palette.text }]} numberOfLines={1}>
            {prodName}
          </Text>
          <View style={styles.metaRow}>
            <Text style={[styles.barcodeText, { color: palette.textMuted }]}>{item.barcode}</Text>
            {priceText && (
              <Text style={[styles.priceText, { color: palette.emerald }]}>{priceText}</Text>
            )}
            <Text
              style={[
                styles.itemStatus,
                item.isSynced
                  ? { backgroundColor: palette.emeraldSoftBg, color: palette.emeraldSoftText }
                  : { backgroundColor: palette.amberSoftBg, color: palette.amberSoftText },
              ]}
            >
              {item.isSynced ? 'متزامن' : 'معلق'}
            </Text>
          </View>
        </View>

        {/* Quantity Controls & Delete */}
        <View style={styles.controlsRow}>
          <TouchableOpacity
            style={[
              styles.qtyBtn,
              { backgroundColor: palette.surfaceMuted, borderColor: palette.border },
            ]}
            onPress={() => updateQuantity(item.id, item.quantity + 1)}
          >
            <Text style={[styles.qtyBtnText, { color: palette.text }]}>+</Text>
          </TouchableOpacity>
          <Text style={[styles.qtyValue, { color: palette.text }]}>{item.quantity}</Text>
          <TouchableOpacity
            style={[
              styles.qtyBtn,
              { backgroundColor: palette.surfaceMuted, borderColor: palette.border },
            ]}
            onPress={() => updateQuantity(item.id, item.quantity - 1)}
          >
            <Text style={[styles.qtyBtnText, { color: palette.text }]}>-</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.deleteBtn} onPress={() => removeItem(item.id)}>
            <Text style={styles.deleteBtnText}>🗑️</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  return (
    <ThemedView style={[styles.container, { backgroundColor: palette.bg }]}>
      <ThemedText type="title" style={[styles.title, { color: palette.text }]}>
        مراجعة قراءات الجرد
      </ThemedText>

      {/* Top Action Bar */}
      <View style={styles.topBar}>
        <TouchableOpacity
          style={[
            styles.pullBtn,
            {
              backgroundColor: palette.primarySoftBg,
              borderColor: palette.primarySoftBorder,
            },
          ]}
          onPress={() => handlePullCatalog(false)}
          disabled={isCatalogLoading}
        >
          {isCatalogLoading ? (
            <ActivityIndicator size="small" color={palette.primary} />
          ) : (
            <Text style={[styles.pullBtnText, { color: palette.primarySoftText }]}>
              {hasCachedCatalog ? '⚡ تحديث الكتالوج (سريع)' : '🔄 سحب الكتالوج من الخادم'}
            </Text>
          )}
        </TouchableOpacity>

        {hasCachedCatalog && (
          <TouchableOpacity
            style={[
              styles.fullSyncBtn,
              {
                backgroundColor: palette.surfaceMuted,
                borderColor: palette.border,
              },
            ]}
            onPress={() => handlePullCatalog(true)}
            disabled={isCatalogLoading}
          >
            <Text style={[styles.fullSyncBtnText, { color: palette.textSecondary }]}>
              ♻️ مزامنة كاملة
            </Text>
          </TouchableOpacity>
        )}
      </View>

      {/* Stats and Filter Tabs */}
      <View style={[styles.stats, { backgroundColor: palette.surfaceMuted }]}>
        <TouchableOpacity
          style={[
            styles.filterTab,
            activeFilter === 'all' && [
              styles.filterTabActive,
              { backgroundColor: palette.surface },
            ],
          ]}
          onPress={() => setActiveFilter('all')}
        >
          <Text
            style={[
              styles.filterText,
              { color: palette.textMuted },
              activeFilter === 'all' && [styles.filterTextActive, { color: palette.text }],
            ]}
          >
            الكل ({scannedItems.length})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[
            styles.filterTab,
            activeFilter === 'unsynced' && [
              styles.filterTabActive,
              { backgroundColor: palette.surface },
            ],
          ]}
          onPress={() => setActiveFilter('unsynced')}
        >
          <Text
            style={[
              styles.filterText,
              { color: palette.textMuted },
              activeFilter === 'unsynced' && [styles.filterTextActive, { color: palette.text }],
            ]}
          >
            معلق ({unsyncedItems.length})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[
            styles.filterTab,
            activeFilter === 'synced' && [
              styles.filterTabActive,
              { backgroundColor: palette.surface },
            ],
          ]}
          onPress={() => setActiveFilter('synced')}
        >
          <Text
            style={[
              styles.filterText,
              { color: palette.textMuted },
              activeFilter === 'synced' && [styles.filterTextActive, { color: palette.text }],
            ]}
          >
            متزامن ({syncedItems.length})
          </Text>
        </TouchableOpacity>
      </View>

      <FlatList
        data={displayedItems}
        keyExtractor={item => item.id}
        renderItem={renderItem}
        ListEmptyComponent={
          <Text style={[styles.empty, { color: palette.textMuted }]}>
            لا توجد عناصر مسجلة في هذا القسم
          </Text>
        }
      />

      {/* Bottom Actions */}
      <View style={styles.actions}>
        <TouchableOpacity
          style={[
            styles.button,
            styles.syncBtn,
            (isPushing || unsyncedItems.length === 0) && styles.btnDisabled,
          ]}
          onPress={handleSync}
          disabled={isPushing || unsyncedItems.length === 0}
        >
          <Text style={styles.buttonText}>
            {isPushing ? 'جاري المزامنة...' : `مزامنة المعلق (${unsyncedItems.length})`}
          </Text>
        </TouchableOpacity>

        {syncedItems.length > 0 && (
          <TouchableOpacity
            style={[styles.button, styles.clearBtn]}
            onPress={clearSyncedItems}
          >
            <Text style={styles.buttonText}>مسح المتزامنة</Text>
          </TouchableOpacity>
        )}
      </View>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 16,
    backgroundColor: '#f8fafc',
  },
  title: {
    textAlign: 'center',
    marginBottom: 12,
    fontSize: 20,
    fontWeight: 'bold',
  },
  topBar: {
    flexDirection: 'row-reverse',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 10,
    alignItems: 'center',
  },
  pullBtn: {
    backgroundColor: '#eef2ff',
    borderWidth: 1,
    borderColor: '#c7d2fe',
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 12,
  },
  pullBtnText: {
    color: '#4338ca',
    fontWeight: '700',
    fontSize: 13,
  },
  fullSyncBtn: {
    backgroundColor: '#f1f5f9',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 12,
  },
  fullSyncBtnText: {
    color: '#334155',
    fontWeight: '600',
    fontSize: 12,
  },
  stats: {
    flexDirection: 'row-reverse',
    backgroundColor: '#e2e8f0',
    borderRadius: 12,
    padding: 4,
    marginBottom: 12,
  },
  filterTab: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    borderRadius: 9,
  },
  filterTabActive: {
    backgroundColor: '#fff',
    elevation: 1,
  },
  filterText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748b',
  },
  filterTextActive: {
    color: '#0f172a',
    fontWeight: 'bold',
  },
  itemRow: {
    flexDirection: 'row-reverse',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 12,
    marginBottom: 8,
    backgroundColor: '#fff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  itemDetails: {
    flex: 1,
    alignItems: 'flex-end',
    marginLeft: 10,
  },
  itemName: {
    fontSize: 14,
    fontWeight: 'bold',
    color: '#1e293b',
    textAlign: 'right',
  },
  metaRow: {
    flexDirection: 'row-reverse',
    gap: 8,
    marginTop: 4,
    alignItems: 'center',
  },
  barcodeText: {
    fontSize: 11,
    fontFamily: 'monospace',
    color: '#64748b',
  },
  priceText: {
    fontSize: 11,
    fontWeight: 'bold',
    color: '#059669',
  },
  itemStatus: {
    fontSize: 10,
    fontWeight: 'bold',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  synced: {
    backgroundColor: '#dcfce7',
    color: '#15803d',
  },
  pending: {
    backgroundColor: '#fef3c7',
    color: '#b45309',
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  qtyBtn: {
    width: 38,
    height: 38,
    backgroundColor: '#f1f5f9',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qtyBtnText: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#334155',
  },
  qtyValue: {
    fontSize: 15,
    fontWeight: 'bold',
    minWidth: 28,
    textAlign: 'center',
    color: '#0f172a',
  },
  deleteBtn: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 2,
  },
  deleteBtnText: {
    fontSize: 15,
  },
  empty: {
    textAlign: 'center',
    marginTop: 40,
    fontSize: 14,
    color: '#94a3b8',
  },
  actions: {
    flexDirection: 'row-reverse',
    gap: 10,
    paddingTop: 12,
  },
  button: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  syncBtn: {
    backgroundColor: '#4f46e5',
  },
  clearBtn: {
    backgroundColor: '#64748b',
  },
  btnDisabled: {
    opacity: 0.5,
  },
  buttonText: {
    color: '#fff',
    fontWeight: 'bold',
    fontSize: 14,
  },
});
